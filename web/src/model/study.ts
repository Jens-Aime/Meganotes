// What the learning statistics are made of. Only calculations, no storage (see log.ts).
import type { Session } from "./types";

export const DAY = 86_400_000;
export const MIN = 60_000;

/** The day someone would say it is: work after midnight still belongs to the evening before. */
const NIGHT = 4 * 3_600_000;

const pad = (n: number) => String(n).padStart(2, "0");
/** YYYY-MM-DD in local time */
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const dayOf = (ms: number) => isoDay(new Date(ms - NIGHT));
export const parseDay = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
};
export function addDays(day: string, n: number) {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return isoDay(d);
}
export const daysBetween = (a: string, b: string) => Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / DAY);

export interface DayTotal {
  ms: number;
  cards: number;
}

export function byDay(sessions: Session[]) {
  const out = new Map<string, DayTotal>();
  for (const s of sessions) {
    const k = dayOf(s.at);
    const t = out.get(k) ?? { ms: 0, cards: 0 };
    out.set(k, { ms: t.ms + s.ms, cards: t.cards + (s.n ?? 0) });
  }
  return out;
}

/** enough for the day to count */
const counts = (t?: DayTotal) => !!t && (t.ms >= 10 * MIN || t.cards >= 10);

/**
 * Days in a row. Today only counts once something was done, but doesn't break it before
 * the day is over. One day off a week is fine: nobody should learn with a fever for this.
 */
export function streak(days: Map<string, DayTotal>, today: string) {
  let n = 0;
  let sinceFree = 6;
  let d = counts(days.get(today)) ? today : addDays(today, -1);
  for (let i = 0; i < 4000; i++, d = addDays(d, -1)) {
    if (counts(days.get(d))) {
      n++;
      sinceFree++;
    } else if (sinceFree >= 6 && counts(days.get(addDays(d, -1)))) sinceFree = 0;
    else break;
  }
  return n;
}

export const LEVELS = ["Samenkorn", "Keimling", "Setzling", "Strauch", "Bäumchen", "Birke", "Buche", "Eiche", "Mammutbaum", "Wald"];

/** One point per minute, one per card. Every level takes a bit longer than the one before. */
export function level(sessions: Session[]) {
  const points = Math.floor(sessions.reduce((n, s) => n + s.ms / MIN + (s.n ?? 0), 0));
  const from = (l: number) => 50 * l * (l + 1); // 0, 100, 300, 600, 1000 …
  let l = 0;
  while (points >= from(l + 1)) l++;
  return { level: l + 1, name: LEVELS[Math.min(l, LEVELS.length - 1)], points, from: from(l), to: from(l + 1) };
}

/** Time per folder (null = none), longest first. */
export function byFolder(sessions: Session[]) {
  const out = new Map<string | null, number>();
  for (const s of sessions) for (const p of s.parts ?? []) out.set(p.folderId, (out.get(p.folderId) ?? 0) + p.ms);
  return [...out].sort((a, b) => b[1] - a[1]);
}

export function duration(ms: number) {
  const m = Math.round(ms / MIN);
  return m < 60 ? `${m} Min.` : `${Math.floor(m / 60)} Std.${m % 60 ? ` ${m % 60} Min.` : ""}`;
}

/** "3. Jan."; the year only where one could mix it up. */
export const dateText = (ms: number, now = Date.now()) =>
  new Date(ms).toLocaleDateString("de-DE", { day: "numeric", month: "short", ...(Math.abs(now - ms) < 330 * DAY ? {} : { year: "numeric" }) });

export function dayName(day: string, today: string, long = false) {
  const n = daysBetween(today, day);
  if (n === 0) return "Heute";
  if (n === 1) return "Morgen";
  if (n === -1) return "Gestern";
  return parseDay(day).toLocaleDateString("de-DE", n > 1 && n < 7 ? { weekday: "long" } : { weekday: long ? "long" : "short", day: "numeric", month: long ? "long" : "short" });
}
