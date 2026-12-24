// The way to an exam: new material first, then repeating, a practice test towards the end.
// Everything is computed from the pages there are; only what is done has to be remembered.
import { addDays, daysBetween } from "./study";
import type { PlanStep } from "./types";

export interface Material {
  id: string;
  pages: number;
  cards: boolean;
}

/** Pages of a notebook that no step covers yet, as [from, to], starting with 1. */
function open(m: Material, steps: PlanStep[]): [number, number][] {
  const covered = new Set<number>();
  for (const s of steps) if (s.kind === "pages" && s.notebookId === m.id) for (let p = s.from ?? 1; p <= (s.to ?? 0); p++) covered.add(p);
  const out: [number, number][] = [];
  for (let p = 1; p <= m.pages; p++) {
    if (covered.has(p)) continue;
    const last = out[out.length - 1];
    if (last && last[1] === p - 1) last[1] = p;
    else out.push([p, p]);
  }
  return out;
}

function make(first: string, exam: string, books: Material[], keep: PlanStep[]): PlanStep[] {
  const days = daysBetween(first, exam);
  if (days < 1 || !books.length) return keep;
  const out = [...keep];
  const add = (n: number, s: Omit<PlanStep, "id" | "day">) => {
    const day = addDays(first, n);
    out.push({ id: `${s.kind}-${day}-${s.notebookId ?? ""}${s.from ?? ""}`, day, ...s });
  };
  const todo = books.flatMap((b) => open(b, keep).map(([from, to]) => ({ id: b.id, from, to })));
  let left = todo.reduce((n, t) => n + t.to - t.from + 1, 0);
  // at least two pages a day, and the last third is for repeating
  const learn = Math.min(Math.max(1, Math.round(days * 0.65)), Math.ceil(left / 2));
  for (let d = 0; d < learn && left > 0; d++) {
    let quota = Math.ceil(left / (learn - d));
    left -= quota;
    while (quota > 0 && todo.length) {
      const t = todo[0];
      const n = Math.min(quota, t.to - t.from + 1);
      add(d, { kind: "pages", notebookId: t.id, from: t.from, to: t.from + n - 1 });
      quota -= n;
      t.from += n;
      if (t.from > t.to) todo.shift();
    }
  }
  const test = days >= 4 ? Math.max(learn, days - 2) : -1;
  for (let d = learn, b = 0; d < days; d++) {
    if (d === test) add(d, { kind: "test" });
    else if (d === days - 1) add(d, { kind: "repeat" });
    else add(d, { kind: "repeat", notebookId: books[b++ % books.length].id });
  }
  if (books.some((b) => b.cards)) for (let d = 0; d < days; d++) if (!keep.some((s) => s.kind === "cards" && s.day === addDays(first, d))) add(d, { kind: "cards" });
  return out.sort((x, y) => x.day.localeCompare(y.day));
}

/** The plan as it has to be today: what was missed or written since is spread over the days left. */
export function refreshPlan(plan: PlanStep[], today: string, exam: string, books: Material[]): PlanStep[] {
  const by = new Map(books.map((b) => [b.id, b]));
  const valid = (s: PlanStep) => !s.notebookId || (by.has(s.notebookId) && (s.to ?? 0) <= by.get(s.notebookId)!.pages);
  const missed = plan.some((s) => !s.done && s.day < today);
  const tooLate = plan.some((s) => !s.done && s.day >= exam);
  const more = books.some((b) => open(b, plan).length);
  const lacksCards = books.some((b) => b.cards) && !plan.some((s) => s.kind === "cards") && today < exam;
  if (plan.length && !missed && !tooLate && !more && !lacksCards && plan.every((s) => s.done || valid(s))) return plan;
  const done = plan.filter((s) => s.done);
  // what was planned for today stays, so nothing new appears after ticking something off
  const now = missed || lacksCards ? [] : plan.filter((s) => !s.done && s.day === today && valid(s));
  const started = now.length || done.some((s) => s.day === today);
  if (daysBetween(today, exam) <= 1 || !started) return make(today, exam, books, done);
  return make(addDays(today, 1), exam, books, [...done, ...now]);
}

export const progress = (plan: PlanStep[]) => (plan.length ? plan.filter((s) => s.done).length / plan.length : 0);
