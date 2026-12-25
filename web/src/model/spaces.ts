// Rooms for learning together: friends see who is there, who is concentrating and who has a
// break. Nobody can look in from outside: a room is reached by invitation from a friend only.
// What people tell each other is encrypted and kept nowhere; there are no messages to write,
// only a few signs. The server knows a room as a number (see room.mjs).
import { useSyncExternalStore } from "react";
import { deriveKeys, newCode, open, pack, packetName, seal, unpack, type Keys } from "../sync/codec";
import { db, onRemoteChanges } from "./db";
import { cleanName, getMe, inviteToSpace, ROOM_CODE, type Friend } from "./friends";
import { uid } from "./ids";
import { sha } from "./links";
import { onSaved } from "./log";
import { askRoom, clientId, listenTo, sayTo, stopListening } from "./rooms";
import { cleanIds } from "./sanitize";
import { dayOf } from "./study";
import { elapsed, getTimer, onClock, planned, RHYTHMS, start, type RhythmId } from "./timer";
import type { Person } from "./types";

type Space = Extract<Person, { kind: "space" }>;
const SALT = "meganotes-space-1";
const LIVE = "live";
const BEAT = 18_000;
/** without a sign for so long, somebody is no longer there */
const AWAY = 45_000;
const LONGEST = 4 * 3_600_000;
export const CHEERS = ["👏", "🔥", "💪", "☕", "👋", "🎉"];

export interface Seat {
  id: string;
  name: string;
  subject: string;
  phase: "work" | "rest" | "here";
  /** when the running phase began (by the clock of this device) and how long it will be; 0 = open end */
  from: number;
  length: number;
  held: boolean;
  /** so others can join in */
  rhythm: { id: RhythmId; work: number; rest: number } | null;
  /** learned today, without the running phase */
  today: number;
  seen: number;
  /** can be heard */
  talks: boolean;
  /** has put the device away while the clock is running: counts as there until then */
  until: number;
}
export interface SpaceView {
  id: string;
  name: string;
  owner: boolean;
  /** the own seat is taken */
  inside: boolean;
  seats: Seat[];
  /** last signs, by the seat they are for */
  cheers: { to: string; from: string; sign: string; at: number }[];
  ended: boolean;
}

let views = new Map<string, SpaceView>();
const listeners = new Set<() => void>();
export const useSpaces = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => views,
  );
/** A sign for this person arrived. */
export const CHEER_EVENT = "meganotes:cheer";

// ------------------------------------------------------------------ the own seat

const INSIDE = "meganotes.space.v1";
const SUBJECT = "meganotes.space.subject.v1";
const keep = (store: () => Storage, key: string, v: string | null) => {
  try {
    if (v) store().setItem(key, v);
    else store().removeItem(key);
  } catch {
    /* only until the app is closed */
  }
};
const kept = (store: () => Storage, key: string) => {
  try {
    return store().getItem(key);
  } catch {
    return null;
  }
};
let inside = kept(() => sessionStorage, INSIDE);
let subject = kept(() => localStorage, SUBJECT) ?? "";
let today = 0;
export const getToday = () => today;
/** the room one is talking in, see talk.ts */
let talking: string | null = null;
export const isTalking = () => !!talking;
export function setTalking(id: string | null) {
  if (talking === id) return;
  talking = id;
  tell();
}

const cleanText = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, max) : "");
export const getSubject = () => subject;
export function setSubject(v: string) {
  subject = cleanText(v, 40);
  keep(() => localStorage, SUBJECT, subject);
  tell();
}

async function countToday() {
  const day = dayOf(Date.now());
  const all = await (await db()).getAll("sessions");
  today = all.filter((s) => s.kind === "focus" && dayOf(s.at) === day).reduce((n, s) => n + s.ms, 0);
}

/** What others get to know about the clock. */
export const clockState = () => {
  const t = getTimer();
  if (!t) return { s: "here" };
  const r = t.phase === "work" && !t.held && t.work ? { id: t.id, work: t.work, rest: t.rest } : null;
  // durations, not times of day: the clocks of two devices may differ
  return { s: t.phase, e: Math.round(elapsed(t)), l: planned(t), h: !!t.held, r };
};

/** Somebody at a desk, from what their device says; `at`: when it said so. */
export function seatOf(id: string, name: string, m: Record<string, unknown>, at: number): Seat {
  const w = (m.w ?? {}) as Record<string, unknown>;
  const num = (v: unknown, max: number) => (typeof v === "number" && v > 0 ? Math.min(max, v) : 0);
  const r = w.r as Record<string, unknown> | null;
  const known = r && (RHYTHMS.some((x) => x.id === r.id) || r.id === "timer") && num(r.work, 360) >= 1;
  return {
    id,
    name,
    subject: cleanText(m.j, 40),
    phase: w.s === "work" || w.s === "rest" ? w.s : "here",
    from: at - num(w.e, 24 * 3_600_000),
    length: num(w.l, 24 * 3_600_000),
    held: !!w.h,
    rhythm: known ? { id: r.id as RhythmId, work: num(r.work, 360), rest: num(r.rest, 60) } : null,
    today: num(m.t, 24 * 3_600_000),
    seen: at,
    talks: !!m.v,
    until: at + Math.min(LONGEST, num(m.u, LONGEST)),
  };
}

// ------------------------------------------------------------------ one room

/** How two devices agree on a direct line, see talk.ts. */
export interface Signal {
  space: string;
  from: string;
  type: "offer" | "answer";
  sdp: string;
}
let onSignal: (s: Signal) => void = () => {};
export const hearSignals = (l: typeof onSignal) => void (onSignal = l);
export const sendSignal = (space: string, to: string, type: Signal["type"], sdp: string) => all.get(space)?.say({ x: { to, type, sdp } });
/** Every device that can be heard in a room, but not the own ones. */
export function talkers(id: string) {
  const o = all.get(id);
  return o ? [...o.seats].flatMap(([client, s]) => (s.talks && s.id !== o.space.member ? [{ client, member: s.id, name: s.name }] : [])) : [];
}

class One {
  keys!: Keys;
  seats = new Map<string, Seat>();
  cheers: SpaceView["cheers"] = [];
  heard = new Map<string, number>();
  on = false;
  ended = false;
  said = 0;
  ready: Promise<void>;
  constructor(public space: Space) {
    this.ready = deriveKeys(space.code, SALT).then((k) => {
      this.keys = k;
      listenTo(k.vault, { hear: (d) => void this.hear(d).catch(() => {}), open: (on) => this.line(on), ended: () => ((this.ended = true), show()) });
    });
  }

  get here() {
    return inside === this.space.id;
  }
  line(on: boolean) {
    this.on = on;
    if (on) void (this.here && this.hello());
    else {
      const now = Date.now();
      for (const [c, s] of this.seats) if (s.until < now) this.seats.delete(c);
      show();
    }
  }
  /** `last`: said while leaving, when the own line is already closed */
  async say(m: Record<string, unknown>, stay = false, last = false) {
    await this.ready;
    if ((!this.on && !last) || this.ended) return;
    const body = await seal(this.keys, LIVE, await pack({ p: this.space.member, c: clientId, n: getMe()?.name ?? "Jemand", ...m }));
    await sayTo(this.keys.vault, body, stay);
  }
  hello(extra: Record<string, unknown> = {}, last = false) {
    this.said = Date.now();
    return this.say({ w: clockState(), j: subject, t: today, ...(talking === this.space.id ? { v: 1 } : {}), ...extra }, true, last);
  }

  async hear(data: string) {
    const m = unpack(await open(this.keys, LIVE, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), 100_000)) as Record<string, unknown>;
    const id = cleanIds([m.p])[0],
      c = cleanIds([m.c])[0];
    if (!id || !c) return;
    const now = Date.now();
    const cheer = m.e as { to?: unknown; x?: unknown } | undefined;
    if (cheer) {
      const to = cleanIds([cheer.to])[0];
      // a few signs, not a drum roll
      if (!to || !CHEERS.includes(String(cheer.x)) || now - (this.heard.get(c) ?? 0) < 400) return;
      this.heard.set(c, now);
      this.cheer(to, id, cleanName(m.n) || "Jemand", String(cheer.x));
      return;
    }
    const x = m.x as Record<string, unknown> | undefined;
    if (x) {
      if (x.to === clientId && (x.type === "offer" || x.type === "answer") && typeof x.sdp === "string") onSignal({ space: this.space.id, from: c, type: x.type, sdp: x.sdp });
      return;
    }
    if (m.bye) this.seats.delete(c);
    else {
      if (!this.seats.has(c) && this.seats.size >= 60) return;
      this.seats.set(c, seatOf(id, cleanName(m.n) || "Jemand", m, now));
    }
    show();
  }
  cheer(to: string, by: string, name: string, sign: string) {
    const at = Date.now();
    this.cheers = [...this.cheers.filter((x) => at - x.at < 4000), { to, from: by, sign, at }].slice(-20);
    show();
    setTimeout(show, 4100);
    if (to === this.space.member && by !== to) window.dispatchEvent(new CustomEvent(CHEER_EVENT, { detail: { space: this.space.id, name, by, sign } }));
  }
  beat() {
    const now = Date.now();
    if (this.here && now - this.said > BEAT) void this.hello();
    let left = false;
    for (const [c, s] of this.seats) if (now - s.seen > AWAY && s.until < now) (this.seats.delete(c), (left = true));
    if (left) show();
  }
  stop() {
    void this.ready.then(() => stopListening(this.keys.vault));
  }
}

const all = new Map<string, One>();

function mine(space: Space): Seat {
  const t = getTimer();
  const now = Date.now();
  return { id: space.member, name: getMe()?.name ?? "", subject, phase: t?.phase ?? "here", from: t ? now - elapsed(t) : now, length: t ? planned(t) : 0, held: !!t?.held, rhythm: null, today, seen: now, talks: talking === space.id, until: 0 };
}

function show() {
  const now = Date.now();
  views = new Map(
    [...all.values()]
      .sort((a, b) => a.space.createdAt - b.space.createdAt)
      .map((o) => {
        const by = new Map<string, Seat>();
        // somebody with two devices has one seat: where the clock is running
        for (const s of o.seats.values()) {
          const old = by.get(s.id);
          if (s.id !== o.space.member && (!old || Number(s.phase !== "here") > Number(old.phase !== "here") || (s.phase === old.phase && s.seen > old.seen))) by.set(s.id, s);
        }
        // … and is heard from any of them
        for (const [id, s] of by) if (!s.talks && [...o.seats.values()].some((x) => x.id === id && x.talks)) by.set(id, { ...s, talks: true });
        const others = [...by.values()].sort((a, b) => a.name.localeCompare(b.name, "de") || (a.id < b.id ? -1 : 1));
        return [
          o.space.id,
          { id: o.space.id, name: o.space.name, owner: !!o.space.kill, inside: o.here, seats: [...(o.here ? [mine(o.space)] : []), ...others], cheers: o.cheers.filter((x) => now - x.at < 4000), ended: o.ended },
        ];
      }),
  );
  listeners.forEach((l) => l());
}

/** Something about the own seat has changed. */
function tell() {
  const o = inside ? all.get(inside) : null;
  if (o) void o.hello();
  show();
}

/** The room one is sitting in. */
export const whereAmI = () => {
  const o = inside ? all.get(inside) : null;
  return o && !o.ended ? o.space : null;
};
/** An own room with this name that is still open. */
export const roomNamed = (name: string) => [...all.values()].find((o) => o.space.kill && !o.ended && o.space.name === name)?.space.id;
export const onSpaces = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
/** Different for every friend, so two of them can't compare; only who knows the code can tell which room it is. */
export const tagOf = async (code: string, friend: string) => (await sha(`${code}|${friend}`)).slice(0, 32);
export async function roomOf(tag: string, me: string) {
  if (tag) for (const o of all.values()) if (!o.ended && (await tagOf(o.space.code, me)) === tag) return o.space.id;
  return null;
}

// ------------------------------------------------------------------ all rooms

async function reload() {
  const spaces = (await (await db()).getAll("people")).filter((p): p is Space => "kind" in p && p.kind === "space");
  for (const s of spaces) if (!all.has(s.id)) all.set(s.id, new One(s));
  for (const [id, o] of all) {
    if (spaces.some((s) => s.id === id)) continue;
    o.stop();
    all.delete(id);
  }
  if (inside && !all.has(inside)) keep(() => sessionStorage, INSIDE, (inside = null));
  show();
}

let started = false;
export function startSpaces() {
  if (started) return;
  started = true;
  void countToday()
    .then(reload)
    .catch(() => {});
  onRemoteChanges((c) => {
    if (c.some((x) => x.store === "people")) void reload();
    if (c.some((x) => x.store === "sessions")) void countToday().then(tell);
  });
  onSaved((store) => store === "sessions" && void countToday().then(tell));
  let was = "";
  onClock(() => {
    const t = getTimer();
    const now = t ? `${t.phase}${t.from}${t.held}${t.work}` : "";
    if (now !== was) (was = now), tell();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") return void countToday().then(tell);
    const o = inside ? all.get(inside) : null;
    const t = getTimer();
    // learning with a book beside the locked iPad is learning, too
    const left = t && !t.held && planned(t) ? planned(t) - elapsed(t) : 0;
    // whoever is talking is still there, whatever is in front
    if (o && talking) return void o.hello({ u: 2 * 60_000 }, true);
    if (o) void (left > 0 ? o.hello({ u: Math.round(left) }, true) : o.say({ bye: true }, false, true));
  });
  setInterval(() => all.forEach((o) => o.beat()), 5000);
}

export function enter(id: string) {
  if (inside && inside !== id) goOut();
  keep(() => sessionStorage, INSIDE, (inside = id));
  tell();
}
export function goOut() {
  const o = inside ? all.get(inside) : null;
  keep(() => sessionStorage, INSIDE, (inside = null));
  if (o) void o.say({ bye: true }, false, true);
  show();
}

export function cheer(id: string, to: string, sign: string) {
  const o = all.get(id);
  if (!o) return;
  void o.say({ e: { to, x: sign } });
  o.cheer(to, o.space.member, "", sign);
}

/** Begins where the other one is, so both have their break at the same time. */
export function joinClock(s: Seat) {
  if (s.rhythm) start(s.rhythm, Math.max(0, Date.now() - s.from));
}
export const canJoin = (s: Seat) => !!s.rhythm && !s.held && s.length - (Date.now() - s.from) > 60_000;

const NAME = "space";

export async function makeSpace(name: string): Promise<string> {
  const space: Space = { id: `space:${uid()}`, kind: "space", code: newCode(ROOM_CODE), name: cleanText(name, 40) || "Lernraum", kill: newCode(), member: uid(), createdAt: Date.now() };
  const keys = await deriveKeys(space.code, SALT);
  await askRoom(keys.vault, { method: "POST", headers: { "x-kill": await sha(space.kill!), "x-small": "1" } });
  const packet = await packetName(keys, "r", NAME);
  await askRoom(`${keys.vault}/${packet}`, { method: "PUT", body: await seal(keys, packet, await pack({ name: space.name })), headers: { "x-base": "0", "content-type": "application/octet-stream" } });
  await (await db()).put("people", space);
  await reload();
  return space.id;
}

/** Takes an invitation; the room gets the name it was given by whoever made it. */
export async function joinSpace(code: string): Promise<string> {
  const have = [...all.values()].find((o) => o.space.code === code);
  if (have) return have.space.id;
  const keys = await deriveKeys(code, SALT);
  const packet = await packetName(keys, "r", NAME);
  const r = await askRoom(`${keys.vault}/${packet}`, {}, [404]);
  if (r.status === 404) throw new Error("Diesen Lernraum gibt es nicht mehr.");
  const { name } = unpack(await open(keys, packet, new Uint8Array(await r.arrayBuffer()), 10_000)) as { name?: unknown };
  const space: Space = { id: `space:${uid()}`, kind: "space", code, name: cleanText(name, 40) || "Lernraum", member: uid(), createdAt: Date.now() };
  await (await db()).put("people", space);
  await reload();
  return space.id;
}

export const invite = (id: string, f: Friend) => {
  const o = all.get(id)!;
  return inviteToSpace(f, o.space.code, o.space.name);
};

/** Whoever made it closes it for everybody, the others only leave. */
export async function leaveSpace(id: string) {
  const o = all.get(id);
  if (!o) return;
  if (inside === id) goOut();
  await o.ready;
  if (o.space.kill && !o.ended) await askRoom(o.keys.vault, { method: "DELETE", headers: { "x-kill": o.space.kill } }, [404]);
  await (await db()).delete("people", id);
  await reload();
}

// for tests
Object.assign(window, { __spaces: () => [...views.values()] });
