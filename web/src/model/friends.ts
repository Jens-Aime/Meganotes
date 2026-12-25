// Friends without accounts. Everybody has a letterbox on the server whose address is only
// passed on by QR code or to people who were accepted. Whoever knows an address can drop
// encrypted notes into it: "I'd like to be your friend" or "here is a notebook". Notebooks of
// strangers are thrown away unseen, and nobody becomes a friend without a tap on this device.
//
// A user name leads to a public key only. A request by name is encrypted for that key and holds
// the address of whoever asks; the answer ("yes") goes there and brings the other address.
// Names, letterboxes and friends are kept in the database and shared with the own devices.
import { useSyncExternalStore } from "react";
import { deriveKeys, newCode, open, readCode, seal } from "../sync/codec";
import { refreshAccount, setAccount } from "../tutor/account";
import { db, onRemoteChanges } from "./db";
import { readLink, sha, SignInNeeded, type SentLink } from "./links";
import { cleanHandle, openFor, newKeyPair, sealFor } from "./names";
import type { Person, Said } from "./types";

/** Shared notebooks have longer codes, so both can be typed into the same field. */
export const ROOM_CODE = 20;
export const readRoomLink = (text: string) => readCode(/projekt=([\w-]+)/i.exec(text)?.[1] ?? text, ROOM_CODE);

const KEY = "meganotes.friends.v1";
const SALT = "meganotes-friend-1";
const NOTE = "note";
const LENGTH = 16;
const EVERY = 60_000;
const SOON = 5000;
/** nobody is still waiting at the door after that */
export const ASK_LASTS = 30 * 60_000;
export const LIVE_LONGEST = 4 * 3_600_000;
/** a request nobody answered; the server has thrown it away by then */
const FORGET = 45 * 86_400_000;

export interface Friend {
  address: string;
  name: string;
  handle?: string;
}
interface Came {
  n: number;
  address: string;
  name: string;
  /** the own letterbox it was in */
  box: string;
}
export type Note = Came &
  ({ kind: "hello"; handle?: string; token?: string } | { kind: "heft"; code: string; title: string; pages: number } | { kind: "room" | "space"; code: string; title: string } | { kind: "ask" });
/** A friend who is in a room for learning right now, see presence.ts. */
export interface Live {
  address: string;
  name: string;
  subject: string;
  /** says which room it is, but only to those who know that room */
  tag: string;
  /** what the clock says: see seatOf in spaces.ts */
  clock: unknown;
  today: unknown;
  /** when that was, and until when it holds; by the clock of this device */
  at: number;
  until: number;
  /** the own letterbox it was in */
  box: string;
}

type Own = Extract<Person, { kind: "own" }>;
type Asked = Extract<Person, { kind: "asked" }>;
type Known = Extract<Person, { kind: "friend" }>;
export type Pact = Extract<Person, { kind: "pact" }>;
export type TheirPact = Extract<Person, { kind: "theirs" }> & { name: string };
export type Post = Extract<Person, { kind: "post" }>;
type TakenBack = Extract<Person, { kind: "gone" }>;

interface State {
  me: { address: string; name: string; handle?: string } | null;
  friends: Friend[];
  /** asked by user name, no answer yet */
  asked: { token: string; handle: string }[];
  /** what friends (and one self) are showing, newest first */
  posts: Post[];
  /** what friends said to an own post, by its id */
  hearts: Map<string, { name: string; said: Said; about?: number }[]>;
  /** this week of the friends who show it */
  weeks: { address: string; name: string; week: string; ms: number; days: number }[];
  /** the own promise, and those of friends */
  pact: Pact | null;
  pacts: TheirPact[];
  /** the own week is shown to friends */
  showsWeek: boolean;
  /** who is learning right now */
  live: Live[];
  /** friends may see when one is learning */
  visible: boolean;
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

// ------------------------------------------------------------------ what is known

let people = new Map<string, Person>();
let state: State = { me: null, friends: [], asked: [], posts: [], hearts: new Map(), weeks: [], pact: null, pacts: [], showsWeek: false, live: [], visible: true, inbox: [] };
const listeners = new Set<() => void>();

const owns = () => [...people.values()].filter((p): p is Own => "kind" in p && p.kind === "own").sort((a, b) => Number(!!b.handle) - Number(!!a.handle) || a.since - b.since || (a.address < b.address ? -1 : 1));
const knows = () => [...people.values()].filter((p): p is Known => "kind" in p && p.kind === "friend");
const entries = () => [...people.values()];
const asks = () => [...people.values()].filter((p): p is Asked => "kind" in p && p.kind === "asked");

function show(inbox = state.inbox, live = state.live) {
  const [main] = owns();
  const mine = new Set(owns().map((o) => o.address));
  const name = (people.get("me") as { name?: string } | undefined)?.name;
  const friendly = new Map(knows().map((f) => [f.address, f.name]));
  const hearts: State["hearts"] = new Map();
  for (const p of entries()) if ("kind" in p && p.kind === "heart") hearts.set(p.post, [...(hearts.get(p.post) ?? []), { name: p.name, said: p.said ?? "heart", about: p.about }]);
  state = {
    me: main && name ? { address: main.address, name, ...(main.handle ? { handle: main.handle } : {}) } : null,
    friends: knows()
      .filter((f) => !mine.has(f.address))
      .map(({ address, name, handle }) => ({ address, name, ...(handle ? { handle } : {}) }))
      .sort((a, b) => a.name.localeCompare(b.name, "de")),
    asked: asks()
      .sort((a, b) => a.at - b.at)
      .map(({ token, handle }) => ({ token, handle })),
    // under the name they have here; nothing of people who are no longer friends
    posts: entries()
      .filter((p): p is Post => "kind" in p && p.kind === "post" && p.until > Date.now() && (p.from === null || friendly.has(p.from)))
      .map((p) => (p.from === null ? { ...p, name: name ?? "" } : { ...p, name: friendly.get(p.from)! }))
      .sort((a, b) => b.at - a.at),
    hearts,
    weeks: entries().flatMap((p) => ("kind" in p && p.kind === "week" && friendly.has(p.from) ? [{ address: p.from, name: friendly.get(p.from)!, week: p.week, ms: p.ms, days: p.days }] : [])).sort((a, b) => a.name.localeCompare(b.name, "de")),
    pact: (people.get("pact") as Pact | undefined) ?? null,
    pacts: entries().flatMap((p) => ("kind" in p && p.kind === "theirs" && friendly.has(p.from) ? [{ ...p, name: friendly.get(p.from)! }] : [])).sort((a, b) => a.name.localeCompare(b.name, "de")),
    showsWeek: !!(people.get("me") as { week?: boolean } | undefined)?.week,
    // under the name they have here; somebody with several letterboxes gets the news once
    live: [...new Map(live.filter((l) => l.until > Date.now() && friendly.has(l.address)).map((l) => [l.address, { ...l, name: friendly.get(l.address)! }])).values()].sort((a, b) => a.name.localeCompare(b.name, "de")),
    visible: !(people.get("me") as { hidden?: boolean } | undefined)?.hidden,
    inbox,
  };
  listeners.forEach((l) => l());
}
/** So the names are there at once when the app starts. */
function remember() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ me: state.me && { ...state.me, secret: owns()[0].secret }, friends: state.friends, people: [...people.values()] }));
  } catch {
    /* they are in the database */
  }
}

let before: { me?: { address: string; secret: string; name: string }; friends?: unknown[]; people?: Person[] } = {};
try {
  before = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  if (Array.isArray(before.people)) people = new Map(before.people.map((p) => [p.id, p]));
  show();
} catch {
  /* start anew */
}

const read = async () => new Map((await (await db()).getAll("people")).map((p) => [p.id, p]));
const ready: Promise<void> = read()
  .then(async (stored) => {
    const me = cleanFriend(before.me)[0];
    // until 0.48 all this was only in this browser's settings
    if (!stored.size && me && typeof before.me?.secret === "string" && !before.people) {
      const old: Person[] = [
        { id: "me", name: me.name },
        { id: `own:${me.address}`, kind: "own", address: me.address, secret: before.me.secret, since: Date.now(), key: await newKeyPair() },
        ...(Array.isArray(before.friends) ? before.friends.flatMap(cleanFriend) : []).map((f): Person => ({ id: `friend:${f.address}`, kind: "friend", ...f, as: me.address })),
      ];
      const tx = (await db()).transaction("people", "readwrite");
      for (const p of old) void tx.store.put(p);
      await tx.done;
      stored = await read();
    }
    people = stored;
    show();
    remember();
  })
  .catch(() => {});

onRemoteChanges((c) => {
  if (!c.some((x) => x.store === "people")) return;
  void read().then((p) => {
    people = p;
    show();
    remember();
    void lookForPost();
  });
});

export async function change(put: Person[], remove: string[] = []) {
  const tx = (await db()).transaction("people", "readwrite");
  for (const p of put) void tx.store.put(p), people.set(p.id, p);
  for (const id of remove) void tx.store.delete(id), people.delete(id);
  await tx.done;
  show();
  remember();
}

export const getMe = () => state.me;
export const getFriends = () => state;
export const getOwnerKey = () => (people.get("owner") as { key?: string } | undefined)?.key;
/** Somebody wants one to begin. */
export const NUDGE_EVENT = "meganotes:nudge";
export const onFriends = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useFriends = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );

// ------------------------------------------------------------------ talking to the server

export class Gone extends Error {}

async function call(path: string, init: RequestInit = {}) {
  let r: Response;
  try {
    r = await fetch(`./api/${path}`, { cache: "no-store", ...init });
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
const boxOf = async (address: string) => `box/${(await keysOf(address)).vault}`;
const setUp = async (o: Own) => void (await call(await boxOf(o.address), { method: "PUT", headers: { "x-read": await sha(o.secret) } }));
const binary = { "content-type": "application/octet-stream" };

/** `as`: the own address the other one knows */
async function drop(address: string, note: Record<string, unknown>, as = (people.get(`friend:${address}`) as Known | undefined)?.as, once = "") {
  const keys = await keysOf(address);
  const from = (owns().find((o) => o.address === as) ?? owns()[0]).address;
  const body = await seal(keys, NOTE, new TextEncoder().encode(JSON.stringify({ ...note, from, name: state.me!.name })));
  // the same number every time for the same friend and purpose; it means nothing to the server
  const slot: Record<string, string> = once ? { "x-slot": (await sha(`${once}|${address}|${owns()[0].secret}`)).slice(0, 32) } : {};
  await call(`box/${keys.vault}`, { method: "POST", body, headers: { ...binary, ...slot } });
}

/** A note about something in the feed. */
export const dropNote = (address: string, note: Record<string, unknown>, once = "") => drop(address, note, undefined, once);
const myself = () => people.get("me") as Extract<Person, { id: "me" }> | undefined;
export const showWeek = (week: boolean) => change([{ ...myself(), id: "me", name: state.me!.name, week }]);
export const setVisible = (on: boolean) => change([{ ...myself(), id: "me", name: state.me!.name, hidden: !on }]);

/** Sets up the own letterbox (once) under a name others will see. */
export async function introduce(name: string) {
  await ready;
  const clean = cleanName(name);
  if (!clean) return;
  if (owns().length) return change([{ ...myself(), id: "me", name: clean }]);
  const address = newCode(LENGTH);
  const o: Own = { id: `own:${address}`, kind: "own", address, secret: newCode(), since: Date.now(), key: await newKeyPair() };
  await setUp(o);
  await change([{ id: "me", name: clean }, o]);
}

/** Takes a user name; nobody else can have it from then on. */
export async function takeHandle(input: string) {
  await ready;
  const handle = cleanHandle(input);
  if (!handle) throw new Error("3 bis 15 Zeichen: Buchstaben, Zahlen, Punkt und _.");
  const [o] = owns();
  if (o.handle === handle) return;
  await claim(o, handle);
  await change([{ ...o, handle }]);
}
async function claim(o: Own, handle: string) {
  const send = async () => call(`name/${handle}`, { method: "PUT", body: Uint8Array.from(atob(o.key.pub), (c) => c.charCodeAt(0)), headers: { ...binary, "x-box": (await keysOf(o.address)).vault, "x-read": o.secret } });
  // the server may have lost the letterbox
  await send().catch(async () => (await setUp(o), send()));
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
  await call(await boxOf(f.address));
  await refreshAccount();
}

const isFriend = (address: string) => state.friends.some((f) => f.address === address);
const add = (f: Friend, as: string) => change([{ id: `friend:${f.address}`, kind: "friend", address: f.address, name: f.name, ...(f.handle ? { handle: f.handle } : {}), as }]);

/** Asks someone whose code was scanned. They still have to agree. */
export async function befriend(f: Friend) {
  await ready;
  if (owns().some((o) => o.address === f.address)) throw new Error("Das ist dein eigener Code.");
  const [o] = owns();
  await drop(f.address, { kind: "hello" }, o.address);
  await add(f, o.address);
}

/** Is there somebody with this user name? */
export async function findHandle(handle: string) {
  await ready;
  if (owns().some((o) => o.handle === handle)) throw new Error("Das bist du selbst.");
  if (state.friends.some((f) => f.handle === handle)) throw new Error("Ihr seid schon befreundet.");
  await call(`name/${handle}`);
}

/** Asks somebody by user name. Their address comes with the answer. */
export async function askHandle(handle: string) {
  await findHandle(handle);
  if (asks().some((a) => a.handle === handle)) return;
  const { key } = await (await call(`name/${handle}`)).json();
  const [o] = owns();
  const token = newCode(LENGTH);
  const note = { kind: "hello", from: o.address, name: state.me!.name, token, ...(o.handle ? { handle: o.handle } : {}) };
  await call(`name/${handle}`, { method: "POST", body: await sealFor(key, new TextEncoder().encode(JSON.stringify(note))), headers: binary });
  await change([{ id: `asked:${token}`, kind: "asked", handle, token, at: Date.now() }]);
}
export const cancelAsk = (token: string) => change([], [`asked:${token}`]);

export const removeFriend = (address: string) => change([], [`friend:${address}`]);

export const tellFriend = (f: Friend, link: SentLink, title: string, pages: number) => drop(f.address, { kind: "heft", code: link.code, title: title.slice(0, 200), pages });

export const inviteFriend = (f: Friend, code: string, title: string) => drop(f.address, { kind: "room", code, title: title.slice(0, 200) });
/** … to a room for learning together */
export const inviteToSpace = (f: Friend, code: string, name: string) => drop(f.address, { kind: "space", code, title: name.slice(0, 200) });

/** "May I join you?" They answer with an invitation, or not at all. */
export const askToJoin = (address: string) => drop(address, { kind: "ask" }, undefined, "ask");

async function throwAway(note: { n: number; box: string }) {
  const o = owns().find((x) => x.address === note.box);
  if (o) await call(`${await boxOf(o.address)}/${note.n}`, { method: "DELETE", headers: { "x-read": o.secret } });
}

/** Someone who asked is a friend now. Whoever asked by name still needs the address. */
export async function accept(note: Note & { kind: "hello" }) {
  if (note.token) await answer(note);
  await add(note, note.box);
  dismiss(note);
  // whoever knows somebody who is in is in, too
  void knock(note).catch(() => {});
}
const answer = (note: Note & { kind: "hello" }) => drop(note.address, { kind: "yes", token: note.token }, note.box);

/** Done with a note, whatever came of it. */
export function dismiss(note: Note) {
  done.add(note.n);
  show(state.inbox.filter((x) => x.n !== note.n));
  void throwAway(note).catch(() => {});
}
/** answered here, but maybe not yet thrown away on the server */
const done = new Set<number>();

/** What a note says; `byName`: it was encrypted for the user name, so only a request can be in it. */
async function understand(o: Own, n: number, plain: string, byName: boolean, age: number): Promise<Note | (Live & { kind: "live" }) | null> {
  const v = JSON.parse(plain);
  const f = cleanFriend({ address: v?.from, name: v?.name })[0];
  if (!f || owns().some((x) => x.address === f.address)) return null;
  const came = { n, box: o.address, ...f };
  if (v.kind === "hello") {
    const handle = typeof v.handle === "string" ? cleanHandle(v.handle) : null;
    const token = typeof v.token === "string" && byName ? readCode(v.token, LENGTH) : null;
    const hello: Note = { ...came, kind: "hello", ...(handle ? { handle } : {}), ...(token ? { token } : {}) };
    if (!isFriend(f.address)) return hello;
    // already friends here, but the other side has lost the address
    if (token) await answer(hello as Note & { kind: "hello" });
    return null;
  }
  if (byName) return null;
  if (v.kind === "yes") {
    const a = asks().find((x) => x.token === v.token);
    if (!a) return null;
    await add({ ...f, handle: a.handle }, o.address);
    await cancelAsk(a.token);
    await knock(f).catch(() => {});
    return null;
  }
  if (["post", "unpost", "heart", "week", "pact", "nudge"].includes(v.kind)) {
    if (isFriend(f.address)) await feedNote(f.address, v, Date.now() - age);
    return null;
  }
  if (v.kind === "live" || v.kind === "ask") {
    const known = state.friends.find((x) => x.address === f.address);
    if (!known) return null;
    if (v.kind === "ask") return age < ASK_LASTS ? { ...came, name: known.name, kind: "ask" } : null;
    const left = Math.min(typeof v.for === "number" ? v.for : 0, LIVE_LONGEST) - age;
    return left > 0 ? { kind: "live", address: f.address, name: known.name, subject: text(v.subject, 40), tag: text(v.tag, 64), clock: v.w, today: v.t, at: Date.now() - age, until: Date.now() + left, box: o.address } : null;
  }
  if (v.kind !== "heft" && v.kind !== "room" && v.kind !== "space") return null;
  const code = typeof v.code === "string" ? readCode(v.code, v.kind === "heft" ? LENGTH : ROOM_CODE) : null;
  // under the name it has on this device
  const known = state.friends.find((x) => x.address === f.address);
  if (!code || !known) return null;
  came.name = known.name;
  if (v.kind !== "heft") return { ...came, kind: v.kind, code, title: text(v.title, 200) || (v.kind === "room" ? "Heft" : "Lernraum") };
  return { ...came, kind: "heft", code, title: text(v.title, 200) || "Heft", pages: Math.max(1, Math.min(5000, Math.round(Number(v.pages)) || 1)) };
}

/** At most so many of one friend; the oldest make room. */
const POSTS_EACH = 40;
/** … and of what they took back */
const GONE_EACH = 100;
/** `at`: when it came to the letterbox */
async function feedNote(from: string, v: Record<string, unknown>, at: number) {
  // Simply deleting is not enough: the other own device may have found the thing itself in the
  // letterbox, and a change there beats a deletion here.
  const takenBack = (id: string) => {
    const old = entries().filter((p) => "kind" in p && p.kind === "gone" && p.from === from && p.id !== id) as TakenBack[];
    return change([{ id, kind: "gone", from, at }], old.sort((a, b) => b.at - a.at).slice(GONE_EACH - 1).map((p) => p.id));
  };
  const over = (id: string) => {
    const p = people.get(id);
    return !!p && "kind" in p && p.kind === "gone" && p.at > at;
  };
  const num = (x: unknown, max: number) => (typeof x === "number" && x > 0 ? Math.min(max, Math.round(x)) : 0);
  if (v.kind === "nudge") {
    window.dispatchEvent(new CustomEvent(NUDGE_EVENT, { detail: { address: from, name: state.friends.find((x) => x.address === from)!.name } }));
    return;
  }
  if (v.kind === "pact") {
    const id = `pact:${from}`;
    if (over(id)) return;
    if (v.off) return takenBack(id);
    const list = (x: unknown, n: number, max: number) => (Array.isArray(x) ? x.slice(0, n).map((y) => num(y, max)) : []);
    const days = [...new Set(list(v.days, 7, 6))];
    if (!days.length || typeof v.week !== "string" || !/^\d{4}-\d\d-\d\d$/.test(v.week)) return;
    return change([{ id, kind: "theirs", from, min: Math.max(5, num(v.min, 600)), days, week: v.week, done: Array.from({ length: 7 }, (_, i) => list(v.done, 7, 1440)[i] ?? 0), at }]);
  }
  if (v.kind === "week") {
    const id = `week:${from}`;
    if (over(id)) return;
    if (v.off) return takenBack(id);
    if (typeof v.week !== "string" || !/^\d{4}-\d\d-\d\d$/.test(v.week)) return;
    return change([{ id, kind: "week", from, week: v.week, ms: num(v.ms, 7 * 86_400_000), days: num(v.days, 7), at }]);
  }
  const key = typeof v.id === "string" && /^[\w-]{6,40}$/.test(v.id) ? v.id : null;
  if (!key) return;
  // the address is part of the name: nobody can replace or remove what somebody else shows
  const id = `post:${from}:${key}`;
  if (v.kind === "unpost") return takenBack(id);
  if (v.kind === "heart") {
    const mine = people.get(`post:${key}`);
    if (mine && "kind" in mine && mine.kind === "post" && mine.from === null) await change([{ id: `heart:${key}:${from}`, kind: "heart", post: mine.id, name: state.friends.find((x) => x.address === from)!.name, said: v.said === "help" || v.said === "stuck" ? v.said : "heart", about: num(v.about, 5000) || undefined }]);
    return;
  }
  const [code, preview] = [v.code, v.preview].map((c) => (typeof c === "string" ? readCode(c, LENGTH) : null));
  if (!code || !preview) return;
  const now = Date.now();
  const until = Math.min(typeof v.until === "number" ? v.until : 0, now + 31 * 86_400_000);
  if (until <= now) return;
  // each is shown under a number of its own: once taken back, it doesn't return
  const known = people.get(id);
  if (known && "kind" in known && known.kind === "gone") return;
  const old = entries().filter((p): p is Post => "kind" in p && p.kind === "post" && p.from === from && p.id !== id).sort((a, b) => b.at - a.at).slice(POSTS_EACH - 1);
  const shown = Math.min(now, typeof v.at === "number" && v.at > now - 31 * 86_400_000 ? v.at : now);
  await change([{ id, kind: "post", from, name: "", title: text(v.title, 200) || "Heft", pages: Math.max(1, Math.min(5000, Math.round(Number(v.pages)) || 1)), code, preview, at: shown, until, came: now, cards: num(v.cards, 200) || undefined }], old.map((p) => p.id));
}

async function empty(o: Own): Promise<{ inbox: Note[]; live: Live[] }> {
  const keys = await keysOf(o.address);
  const r = await call(`box/${keys.vault}`, { headers: { "x-read": o.secret } }).catch(async (e) => {
    // the server lost the box (or cleared it after a long time): put it back
    if (e instanceof Gone) await setUp(o);
    else throw e;
  });
  const got = r ? await r.json() : { notes: [], name: null };
  const now = people.get(o.id) as Own | undefined;
  // the server knows best: the name may have been changed on another device
  if (now && got.name && got.name !== now.handle) await change([{ ...now, handle: got.name }]);
  else if (now?.handle && !got.name) await claim(now, now.handle).catch(() => change([{ ...now, handle: undefined }]));
  const inbox: Note[] = [];
  const live: Live[] = [];
  for (const { n, body, age } of got.notes as { n: number; body: string; age?: number }[]) {
    if (done.has(n)) {
      void throwAway({ n, box: o.address }).catch(() => {});
      continue;
    }
    const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
    let note: Awaited<ReturnType<typeof understand>> = null;
    try {
      const forName = await openFor(o.key.priv, bytes);
      note = await understand(o, n, new TextDecoder().decode(forName ?? (await open(keys, NOTE, bytes, 20_000))), !!forName, age ?? 0);
    } catch (e) {
      // no connection while answering: next time
      if (!navigator.onLine || (e instanceof Error && e.message.startsWith("Keine Verbindung"))) continue;
    }
    // stays in the letterbox until it is over or replaced: the other own devices want to know, too
    if (note?.kind === "live") {
      live.push(note);
      continue;
    }
    // a friend may ask twice; everything else that isn't for this device goes
    if (!note || inbox.some((x) => x.kind === "hello" && note.kind === "hello" && x.address === note.address)) void throwAway({ n, box: o.address }).catch(() => {});
    else inbox.push(note);
  }
  return { inbox, live };
}

let looking = false;
/** asked for while looking: something may have arrived behind it */
let lookAgain = false;
export async function lookForPost() {
  await ready;
  if (!state.me || !navigator.onLine) return;
  if (looking) return void (lookAgain = true);
  looking = true;
  lookAgain = false;
  try {
    const all: Note[] = [];
    const live: Live[] = [];
    for (const o of owns()) {
      const got = await empty(o).catch(() => ({ inbox: state.inbox.filter((x) => x.box === o.address), live: state.live.filter((x) => x.box === o.address) }));
      all.push(...got.inbox);
      live.push(...got.live);
    }
    const inbox = all.filter((x) => !done.has(x.n));
    const gist = (l: Live[]) => JSON.stringify(l.map((x) => [x.address, x.subject, x.tag, x.clock]).sort());
    // also when somebody's time has only been prolonged: the list is made with it
    if (JSON.stringify(inbox) !== JSON.stringify(state.inbox) || live.length || gist(live) !== gist(state.live)) show(inbox, live);
    const now = Date.now();
    const old = entries().filter((p) => "kind" in p && (((p.kind === "asked" || p.kind === "gone") && p.at < now - FORGET) || (p.kind === "post" && p.until < now) || (p.kind === "heart" && !people.has(p.post))));
    if (old.length) await change([], old.map((a) => a.id));
  } finally {
    looking = false;
  }
  if (lookAgain) await lookForPost();
}

/** Why news are wanted sooner than usual: somebody is waiting for an answer or looks who is there. */
const reasons = new Map<string, number>();
/** `every`: seconds between two looks */
export const hurry = (why: string, on: boolean, every = 5) => void (on ? reasons.set(why, Math.round((every * 1000) / SOON)) : reasons.delete(why));

export function startPost() {
  const look = () => document.visibilityState === "visible" && void lookForPost();
  look();
  let n = 0;
  const t = setInterval(() => {
    n++;
    if (n % (EVERY / SOON) === 0 || [...reasons.values()].some((r) => n % r === 0)) look();
  }, SOON);
  document.addEventListener("visibilitychange", look);
  window.addEventListener("online", look);
  return () => {
    clearInterval(t);
    document.removeEventListener("visibilitychange", look);
    window.removeEventListener("online", look);
  };
}
