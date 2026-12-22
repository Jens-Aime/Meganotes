// The timetable. Lessons repeat every week, or every other week.
import type { Lesson } from "./types";

export const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
export const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** 1 = Monday … 7 = Sunday */
export const weekday = (d: Date) => ((d.getDay() + 6) % 7) + 1;
export const byTime = (a: Lesson, b: Lesson) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to);
export const onDay = (all: Lesson[], day: number) => all.filter((l) => l.day === day).sort(byTime);

/** The number of the calendar week (ISO 8601: week 1 is the one with the first Thursday). */
export function weekNumber(d: Date) {
  const thursday = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + 4 - weekday(d)));
  return Math.ceil(((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
}
export const inWeek = (l: Lesson, week: number) => l.odd === undefined || l.odd === (week % 2 === 1);
/** What takes place on this date. */
export const onDate = (all: Lesson[], d: Date) => onDay(all, weekday(d)).filter((l) => inWeek(l, weekNumber(d)));

const overlap = (l: Pick<Lesson, "from" | "to">, from: string, to: string) => l.from < to && from < l.to;

/** Where the next lesson of a day goes: school hours are the same every day, so the hours of other days come first. */
export function nextSlot(all: Lesson[], day: number): { from: string; to: string } {
  const here = onDay(all, day);
  const known = [...new Map(all.map((l) => [`${l.from}-${l.to}`, { from: l.from, to: l.to }])).values()].sort((a, b) => a.from.localeCompare(b.from));
  const free = known.find((s) => !here.some((l) => overlap(l, s.from, s.to)) && (!here.length || s.from >= here.at(-1)!.to));
  if (free) return free;
  const last = here.at(-1);
  if (!last) return { from: "08:00", to: "08:45" };
  const long = Math.max(15, minutes(last.to) - minutes(last.from));
  const from = Math.min(minutes(last.to), 23 * 60);
  return { from: clock(from), to: clock(Math.min(from + long, 23 * 60 + 59)) };
}

/** Lessons at the same time stand side by side: place and number of columns. */
export function lanes(day: Lesson[]): Map<string, { lane: number; of: number }> {
  const out = new Map<string, { lane: number; of: number }>();
  let group: Lesson[] = [];
  let until = "";
  const close = () => {
    const ends: string[] = [];
    const at = group.map((l) => {
      let i = ends.findIndex((e) => e <= l.from);
      if (i < 0) i = ends.length;
      ends[i] = l.to;
      return i;
    });
    group.forEach((l, i) => out.set(l.id, { lane: at[i], of: ends.length }));
    group = [];
  };
  for (const l of [...day].sort(byTime)) {
    if (group.length && l.from >= until) close();
    if (!group.length) until = l.to;
    group.push(l);
    if (l.to > until) until = l.to;
  }
  close();
  return out;
}

/** The lesson that is on, or the next one today. */
export function nowOrNext(all: Lesson[], now: Date) {
  const t = clock(now.getHours() * 60 + now.getMinutes());
  const today = onDate(all, now);
  const on = today.find((l) => l.from <= t && t < l.to);
  return { on: on ?? null, next: today.find((l) => l.from > t) ?? null };
}
