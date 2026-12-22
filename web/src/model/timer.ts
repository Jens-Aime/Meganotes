// The learning clock. Everything is worked out from points in time, so it stays right when
// the iPad sleeps or the app is closed in between.
import { useEffect, useSyncExternalStore } from "react";
import { nowPlaying, play, sound, wakeSound, type Ambient } from "./ambient";
import { getRecording } from "./audio";
import { logSession } from "./log";
import { MIN } from "./study";
import type { Session } from "./types";

export type RhythmId = "kurz" | "pomodoro" | "stunde" | "uni" | "tief" | "eigen" | "stoppuhr" | "timer";
export interface Rhythm {
  id: RhythmId;
  name: string;
  /** minutes; 0 = open end */
  work: number;
  rest: number;
}
export const RHYTHMS: Rhythm[] = [
  { id: "kurz", name: "Kurz", work: 15, rest: 5 },
  { id: "pomodoro", name: "Pomodoro", work: 25, rest: 5 },
  { id: "stunde", name: "Schulstunde", work: 45, rest: 15 },
  { id: "uni", name: "Uni", work: 50, rest: 10 },
  { id: "tief", name: "Tief", work: 90, rest: 20 },
  { id: "eigen", name: "Eigener", work: 30, rest: 5 },
];
/** every fourth break is longer */
const ROUNDS = 4;
/** without a tap, time after the planned end only counts for so long */
const OVERTIME = 10 * MIN;
/** the stopwatch stops by itself if nobody has looked at it for so long */
const FORGOTTEN = 90 * MIN;

interface Place {
  folderId: string | null;
  notebookId: string | null;
}
export interface Timer {
  id: RhythmId;
  work: number;
  rest: number;
  phase: "work" | "rest";
  from: number;
  /** paused since */
  held: number | null;
  /** time spent paused in this phase */
  lost: number;
  /** joined somebody who had begun so much earlier: this time was not worked here */
  head?: number;
  round: number;
  place: Place;
  parts: (Place & { ms: number })[];
  /** last time the clock was on screen */
  seen: number;
  /** the end was announced */
  rung: boolean;
}
interface State {
  timer: Timer | null;
  last: { id: RhythmId; work: number; rest: number; count: number };
  goal: number;
  sound: boolean;
  /** background while learning */
  ambient: Ambient | null;
}

const KEY = "meganotes.timer.v1";
let state: State = { timer: null, last: { id: "pomodoro", work: 30, rest: 5, count: 90 }, goal: 60, sound: true, ambient: null };
try {
  state = { ...state, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
} catch {
  /* start anew */
}
const listeners = new Set<() => void>();
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* runs on until the app is closed */
  }
  listeners.forEach((l) => l());
  background();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getTimer = () => state.timer;
export const onClock = (l: () => void) => subscribe(l);
export const useClock = () => useSyncExternalStore(subscribe, () => state);

export const elapsed = (t: Timer, now = Date.now()) => Math.max(0, (t.held ?? now) - t.from - t.lost);
const worked = (t: Timer) => Math.max(0, elapsed(t) - (t.head ?? 0));
/** What has been worked in the running phase; it only becomes a session when the phase ends. */
export const underWay = (t: Timer | null) => (t?.phase === "work" ? worked(t) : 0);
/** length of the running phase, 0 = open end */
export const planned = (t: Timer) => (t.phase === "work" ? t.work : restMinutes(t)) * MIN;
function restMinutes(t: Timer) {
  if (t.work === 0) return t.rest; // set when the break begins
  return t.round % ROUNDS === 0 && t.rest < 15 ? Math.min(30, t.rest * 3) : t.rest;
}
export const remaining = (t: Timer, now = Date.now()) => planned(t) - elapsed(t, now);

export function clockText(ms: number) {
  const s = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(s / 3600);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${h ? `${h}:${two(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${two(s % 60)}`;
}

// ------------------------------------------------------------------ sound

function ring(up: boolean) {
  const audio = sound();
  if (!state.sound || !audio) return;
  const notes = up ? [523, 659, 784] : [784, 659, 523];
  notes.forEach((f, i) => {
    const at = audio.currentTime + i * 0.22;
    const o = audio.createOscillator(),
      g = audio.createGain();
    o.type = "sine";
    o.frequency.value = f;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.16, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 1.1);
    o.connect(g).connect(audio.destination);
    o.start(at);
    o.stop(at + 1.2);
  });
}
export const setSound = (sound: boolean) => (wakeSound(), set({ sound }));
/** until when a sound is played to try it out */
let trial = 0;
export function setAmbient(ambient: Ambient | null) {
  wakeSound();
  trial = ambient && !state.timer ? Date.now() + 6000 : 0;
  set({ ambient });
}
/** Only while learning: quiet in the break, and never in a recording. */
function background() {
  const t = state.timer;
  if (t) trial = 0;
  const on = (t ? t.phase === "work" && !t.held : Date.now() < trial) && !getRecording();
  play(on ? state.ambient : null);
}
export const setGoal = (goal: number) => set({ goal: Math.max(5, Math.min(600, goal)) });

// ------------------------------------------------------------------ running

let place: Place = { folderId: null, notebookId: null };

/** What is being worked on, so the time ends up with the right subject. */
export function setPlace(p: Place) {
  if (p.folderId === place.folderId && p.notebookId === place.notebookId) return;
  const t = state.timer;
  place = p;
  if (t?.phase === "work") set({ timer: { ...closePart(t), place: p } });
}
function closePart(t: Timer, total = worked(t)): Timer {
  const ms = total - t.parts.reduce((n, p) => n + p.ms, 0);
  if (ms <= 0) return t;
  const parts = t.parts.map((p) => ({ ...p }));
  const same = parts.find((p) => p.folderId === t.place.folderId && p.notebookId === t.place.notebookId);
  if (same) same.ms += ms;
  else parts.push({ ...t.place, ms });
  return { ...t, parts };
}

/** `ago`: joining somebody who began so many milliseconds before */
export function start(r: { id: RhythmId; work: number; rest: number }, ago = 0) {
  wakeSound();
  if (state.timer) finish();
  const last = { ...state.last, id: r.id };
  if (r.id === "eigen") Object.assign(last, { work: r.work, rest: r.rest });
  if (r.id === "timer") last.count = r.work;
  set({ last, timer: { id: r.id, work: r.work, rest: r.rest, phase: "work", from: Date.now() - ago, lost: 0, ...(ago ? { head: ago } : {}), held: null, round: 1, place, parts: [], seen: Date.now(), rung: false } });
}

/** Writes down the work of the running phase. */
function record(t: Timer) {
  const plan = t.work * MIN;
  const total = plan ? Math.min(worked(t), plan + OVERTIME - (t.head ?? 0)) : worked(t);
  if (total < MIN) return;
  const { parts } = closePart(t, total);
  const s: Omit<Session, "id"> = { kind: "focus", at: t.from, ms: total, parts: parts.map((p) => ({ ...p, ms: Math.min(p.ms, total) })) };
  // open end: a good stretch of work counts as finished, too
  if (plan && !t.head ? total >= plan - 1000 : total >= 15 * MIN) s.full = true;
  void logSession(s).catch(() => {});
}

export function togglePause() {
  wakeSound();
  const t = state.timer;
  if (!t) return;
  const now = Date.now();
  set({ timer: t.held ? { ...t, held: null, lost: t.lost + now - t.held, seen: now } : { ...t, held: now } });
}

export function takeBreak() {
  wakeSound();
  const t = state.timer;
  if (!t || t.phase !== "work") return;
  record(t);
  // open end: a fifth of the time worked
  const rest = t.work ? t.rest : Math.max(3, Math.min(30, Math.round(elapsed(t) / MIN / 5)));
  set({ timer: { ...t, rest, phase: "rest", from: Date.now(), head: undefined, held: null, lost: 0, parts: [], rung: false, seen: Date.now() } });
}

export function nextRound() {
  wakeSound();
  const t = state.timer;
  if (!t) return;
  if (t.phase === "work") record(t);
  set({ timer: { ...t, phase: "work", from: Date.now(), head: undefined, held: null, lost: 0, round: t.round + 1, place, parts: [], rung: false, seen: Date.now() } });
}

export function finish() {
  const t = state.timer;
  if (!t) return;
  if (t.phase === "work") record(t);
  set({ timer: null });
}

/** Regular look at the clock while the app is on screen. */
function look() {
  const t = state.timer;
  if (!t || document.visibilityState !== "visible") return;
  const now = Date.now();
  if (!t.held && t.phase === "work" && !t.work && now - t.seen > FORGOTTEN) return set({ timer: { ...t, held: t.seen } });
  if (!t.held && planned(t) && !t.rung && remaining(t, now) <= 0) {
    // not hours later, when the app is opened again
    if (remaining(t, now) > -MIN) ring(t.phase === "rest");
    return set({ timer: { ...t, rung: true, seen: now } });
  }
  if (now - t.seen > 20_000) set({ timer: { ...t, seen: now } });
}

let lock: WakeLockSentinel | null = null;
/** A clock that goes dark after two minutes is no use. */
async function keepAwake() {
  const want = !!state.timer && !state.timer.held && document.visibilityState === "visible";
  if (want && !lock) {
    lock = (await navigator.wakeLock?.request("screen").catch(() => null)) ?? null;
    lock?.addEventListener("release", () => (lock = null));
  } else if (!want && lock) {
    void lock.release().catch(() => {});
    lock = null;
  }
}

/** Once, for the whole app. */
export function useTimerEngine() {
  const running = !!useClock().timer;
  useEffect(() => {
    const tick = () => {
      background();
      look();
      void keepAwake();
    };
    tick();
    const t = setInterval(tick, running ? 500 : 2000);
    document.addEventListener("visibilitychange", tick);
    // after a restart or a phone call the sound needs a tap to come back
    const tap = () => state.timer && !sound() && (wakeSound(), setTimeout(background, 300));
    document.addEventListener("click", tap);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
      document.removeEventListener("click", tap);
    };
  }, [running]);
}

// for tests
Object.assign(window, { __sound: nowPlaying });
