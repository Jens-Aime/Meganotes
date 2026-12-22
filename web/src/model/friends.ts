// Friends without accounts. Everybody has a letterbox on the server whose address is only
// passed on by QR code. Whoever knows an address can drop encrypted notes into it: "I'd
// like to be your friend" or "here is a notebook". Notebooks of strangers are thrown away
// unseen, and nobody becomes a friend without a tap on this device.
import { useSyncExternalStore } from "react";
import { deriveKeys, newCode, open, readCode, seal } from "../sync/codec";
import { refreshAccount, getAccount, setAccount } from "../tutor/account";
import { readLink, sha, SignInNeeded, type SentLink } from "./links";

/** Shared notebooks have longer codes, so both can be typed into the same field. */
export const ROOM_CODE = 20;
export const readRoomLink = (text: string) => readCode(/projekt=([\w-]+)/i.exec(text)?.[1] ?? text, ROOM_CODE);

const KEY = "meganotes.friends.v1";
const SALT = "meganotes-friend-1";
const NOTE = "note";
const LENGTH = 16;
const EVERY = 60_000;

export interface Friend {
  address: string;
  name: string;
}
export type Note =
  | { n: number; kind: "hello"; address: string; name: string }
  | { n: number; kind: "heft"; address: string; name: string; code: string; title: string; pages: number }
  | { n: number; kind: "room"; address: string; name: string; code: string; title: string };

interface State {
  me: { address: string; secret: string; name: string } | null;
  friends: Friend[];
  inbox: Note[];
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, max) : "");
export const cleanName = (v: unknown) => text(v, 30);
const cleanFriend = (v: unknown): Friend[] => {
  const f = v as Friend | null;
  const address = typeof f?.address === "string" ? readCode(f.address, LENGTH) : null;
  const name = cleanName(f?.name);
  return address && name ? [{ address, name }] : [];
};

let state: State = { me: null, friends: [], inbox: [] };
try {
  const s = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  const me = cleanFriend(s.me)[0];
  state = { ...state, me: me && typeof s.me.secret === "string" ? { ...me, secret: s.me.secret } : null, friends: Array.isArray(s.friends) ? s.friends.flatMap(cleanFriend) : [] };
} catch {
  /* start anew */
}
const listeners = new Set<() => void>();
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  if (patch.me !== undefined || patch.friends) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ me: state.me, friends: state.friends }));
    } catch {
      /* stays until the app is closed */
    }
  }
  listeners.forEach((l) => l());
}
export const getMe = () => state.me;
export const useFriends = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );

class Gone extends Error {}

async function call(path: string, init: RequestInit = {}) {
  let r: Response;
  try {
    r = await fetch(`./api/box/${path}`, { cache: "no-store", ...init });
  } catch {
    throw new Error("Keine Verbindung. Bist du online?");
  }
  if (r.ok) return r;
  if (r.status === 401) {
    setAccount({ maySend: false });
    throw new SignInNeeded();
  }
  const message = (await r.json().catch(() => null))?.error ?? "Das hat nicht geklappt. Bitte versuch es noch einmal.";
  throw r.status === 404 ? new Gone(message) : new Error(message);
}

const keysOf = (address: string) => deriveKeys(address, SALT);

async function drop(address: string, note: Record<string, unknown>) {
  const keys = await keysOf(address);
  const { me } = state;
  const body = await seal(keys, NOTE, new TextEncoder().encode(JSON.stringify({ ...note, from: me!.address, name: me!.name })));
  await call(keys.vault, { method: "POST", body, headers: { "content-type": "application/octet-stream" } });
}

/** Sets up the own letterbox (once) under a name others will see. */
export async function introduce(name: string) {
  const clean = cleanName(name);
  if (!clean) return;
  if (state.me) return set({ me: { ...state.me, name: clean } });
  await refreshAccount();
  if (!getAccount().maySend) throw new SignInNeeded();
  const me = { address: newCode(LENGTH), secret: newCode(), name: clean };
  await call((await keysOf(me.address)).vault, { method: "PUT", headers: { "x-read": await sha(me.secret) } });
  set({ me });
}

const base = () => new URL("./", document.baseURI).href.split("#")[0];
export const myInvitation = () => state.me && `${base()}#freund=${state.me.address}&name=${encodeURIComponent(state.me.name)}`;

export type Scanned = { room: string } | { code: string } | { friend: Friend };
/** What a QR code, a link or a typed code stands for. */
export function readInvitation(input: string): Scanned | null {
  const m = /[#&]freund=([\w-]+)&name=([^&\s]+)/i.exec(input);
  if (m) {
    let name = "";
    try {
      name = decodeURIComponent(m[2]);
    } catch {
      /* no name, no friend */
    }
    const friend = cleanFriend({ address: m[1], name })[0];
    return friend ? { friend } : null;
  }
  const room = readRoomLink(input);
  if (room) return { room };
  const code = readLink(input);
  return code ? { code } : null;
}

/** Knocks: is there such a person? Also lets a new device in (see server.mjs). */
export async function knock(f: Friend) {
  await call((await keysOf(f.address)).vault);
  setAccount({ maySend: true });
}

const isFriend = (address: string) => state.friends.some((f) => f.address === address);
const add = ({ address, name }: Friend) => set({ friends: [...state.friends.filter((f) => f.address !== address), { address, name }].sort((a, b) => a.name.localeCompare(b.name, "de")) });

/** Asks someone whose code was scanned. They still have to agree. */
export async function befriend(f: Friend) {
  if (f.address === state.me?.address) throw new Error("Das ist dein eigener Code.");
  await drop(f.address, { kind: "hello" });
  add(f);
}

export const removeFriend = (address: string) => set({ friends: state.friends.filter((f) => f.address !== address) });

export const tellFriend = (f: Friend, link: SentLink, title: string, pages: number) => drop(f.address, { kind: "heft", code: link.code, title: title.slice(0, 200), pages });

export const inviteFriend = (f: Friend, code: string, title: string) => drop(f.address, { kind: "room", code, title: title.slice(0, 200) });

async function throwAway(n: number) {
  const { me } = state;
  if (me) await call(`${(await keysOf(me.address)).vault}/${n}`, { method: "DELETE", headers: { "x-read": me.secret } });
}

/** Done with a note, whatever came of it. */
export function dismiss(note: Note, accept = false) {
  if (accept && note.kind === "hello") add(note);
  done.add(note.n);
  set({ inbox: state.inbox.filter((x) => x.n !== note.n) });
  void throwAway(note.n).catch(() => {});
}
/** answered here, but maybe not yet thrown away on the server */
const done = new Set<number>();

function understand(n: number, plain: string): Note | null {
  const v = JSON.parse(plain);
  const f = cleanFriend({ address: v?.from, name: v?.name })[0];
  if (!f || f.address === state.me?.address) return null;
  if (v.kind === "hello") return isFriend(f.address) ? null : { n, kind: "hello", ...f };
  if (v.kind !== "heft" && v.kind !== "room") return null;
  const code = typeof v.code === "string" ? readCode(v.code, v.kind === "room" ? ROOM_CODE : LENGTH) : null;
  if (!code) return null;
  // under the name it has on this device
  const known = state.friends.find((x) => x.address === f.address);
  if (known && v.kind === "room") return { n, kind: "room", ...known, code, title: text(v.title, 200) || "Heft" };
  return known ? { n, kind: "heft", ...known, code, title: text(v.title, 200) || "Heft", pages: Math.max(1, Math.min(5000, Math.round(Number(v.pages)) || 1)) } : null;
}

let looking = false;
export async function lookForPost() {
  const { me } = state;
  if (!me || looking || !navigator.onLine) return;
  looking = true;
  try {
    const keys = await keysOf(me.address);
    const { notes } = await (await call(keys.vault, { headers: { "x-read": me.secret } })).json();
    const inbox: Note[] = [];
    for (const { n, body } of notes as { n: number; body: string }[]) {
      if (done.has(n)) {
        void throwAway(n).catch(() => {});
        continue;
      }
      const note = await open(keys, NOTE, Uint8Array.from(atob(body), (c) => c.charCodeAt(0)), 20_000)
        .then((b) => understand(n, new TextDecoder().decode(b)))
        .catch(() => null);
      // a friend may ask twice; everything else that isn't for this device goes
      if (!note || inbox.some((x) => x.kind === "hello" && note.kind === "hello" && x.address === note.address)) void throwAway(n).catch(() => {});
      else inbox.push(note);
    }
    if (JSON.stringify(inbox) !== JSON.stringify(state.inbox)) set({ inbox });
  } catch (e) {
    // the server lost the box (or cleared it after a long time): put it back
    if (e instanceof Gone) await call((await keysOf(me.address)).vault, { method: "PUT", headers: { "x-read": await sha(me.secret) } }).catch(() => {});
  } finally {
    looking = false;
  }
}

export function startPost() {
  const look = () => document.visibilityState === "visible" && void lookForPost();
  look();
  const t = setInterval(look, EVERY);
  document.addEventListener("visibilitychange", look);
  window.addEventListener("online", look);
  return () => {
    clearInterval(t);
    document.removeEventListener("visibilitychange", look);
    window.removeEventListener("online", look);
  };
}
