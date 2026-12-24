// Earlier states of a page, only on this device. What is about to be overwritten is kept
// now and then, and always when much of it is being taken away.
import type { Page } from "./types";

export interface Kept {
  id: string;
  /** when the page was last changed before it was kept */
  at: number;
  notebookId: string;
  /** packed */
  page: Page;
}

const MIN = 60_000,
  HOUR = 60 * MIN,
  DAY = 24 * HOUR;
const EVERY = 10 * MIN;
const PER_PAGE = 10;
export const HISTORY_DAYS = 30;
/** of all pages together; a full page takes a few hundred kilobytes */
export const HISTORY_MAX = 400;

type Ink = Pick<Page, "strokes" | "items">;

/** Is `old` worth keeping when it becomes `next`? `last`: when the newest kept state is from. */
export function worthKeeping(old: Ink & { updatedAt: number }, next: Ink, last: number | undefined, now: number) {
  const things = [...old.strokes, ...(old.items ?? [])];
  if (!things.length || old.updatedAt === last) return false;
  const left = new Set([...next.strokes, ...(next.items ?? [])].map((x) => x.id));
  const lost = things.filter((x) => !left.has(x.id)).length;
  if (lost >= 5 && lost * 3 >= things.length) return true;
  // the first one as soon as there is something to lose
  return last === undefined ? things.length >= 20 || now - old.updatedAt > EVERY : now - last > EVERY;
}

/** Which states of a page may go: the last hour in full, then one an hour, then one a day. */
export function thinOut(times: number[], now: number): number[] {
  const taken = new Set<string>();
  const stay = new Set<number>();
  for (const t of [...times].sort((a, b) => b - a)) {
    const age = now - t;
    const slot = age < HOUR ? `${t}` : age < DAY ? `h${Math.floor(t / HOUR)}` : `d${Math.floor(t / DAY)}`;
    if (taken.has(slot) || stay.size >= PER_PAGE) continue;
    taken.add(slot);
    stay.add(t);
  }
  return times.filter((t) => !stay.has(t));
}
