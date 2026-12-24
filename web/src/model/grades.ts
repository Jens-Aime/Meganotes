// Marks: what they are called, and averages. Everything counts in the numbers of its own scale.
import type { Grade, Scale } from "./types";

export interface Step {
  label: string;
  value: number;
}
const third = (n: number, max = 6): Step[] => [
  { label: `${n}+`, value: n - 0.3 },
  { label: `${n}`, value: n },
  ...(n < max ? [{ label: `${n}−`, value: n + 0.3 }] : []),
];
const plain = (list: number[]) => list.map((value) => ({ label: value.toLocaleString("de-DE", { minimumFractionDigits: value % 1 || value === 1 ? 1 : 0 }), value }));
const round = (n: number) => Math.round(n * 100) / 100;

export const SCALES: Record<Scale, { name: string; steps: Step[]; /** steps in a row on screen */ row: number; weights: number[]; weightName: (n: number) => string; /** bigger is better */ up?: boolean; /** all marks count by their weight, whatever the subject */ flat?: boolean }> = {
  schule: { name: "1 – 6", steps: [1, 2, 3, 4, 5].flatMap((n) => third(n)).concat({ label: "6+", value: 5.7 }, { label: "6", value: 6 }).map((s) => ({ ...s, value: round(s.value) })), row: 3, weights: [0.5, 1, 2, 3], weightName: (n) => `× ${n === 0.5 ? "½" : n}` },
  punkte: { name: "0 – 15", steps: Array.from({ length: 16 }, (_, i) => ({ label: String(15 - i), value: 15 - i })), row: 4, weights: [0.5, 1, 2, 3], weightName: (n) => `× ${n === 0.5 ? "½" : n}`, up: true },
  uni: { name: "Uni", steps: plain([1, 1.3, 1.7, 2, 2.3, 2.7, 3, 3.3, 3.7, 4, 5]).map((s) => ({ ...s, label: s.value.toFixed(1).replace(".", ",") })), row: 4, weights: [2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 30], weightName: (n) => `${n} LP`, flat: true },
};

export const labelOf = (g: Pick<Grade, "scale" | "value">) => SCALES[g.scale].steps.find((s) => Math.abs(s.value - g.value) < 0.001)?.label ?? average2(g.value);
export const average2 = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function average(list: Pick<Grade, "value" | "weight">[]): number | null {
  const all = list.reduce((n, g) => n + g.weight, 0);
  return all > 0 ? list.reduce((n, g) => n + g.value * g.weight, 0) / all : null;
}

export interface Subject {
  key: string;
  title: string;
  folderId: string | null;
  scale: Scale;
  /** newest first */
  grades: Grade[];
  average: number;
}
const keyOf = (g: Grade) => `${g.scale}/${g.folderId ?? g.title.trim().toLowerCase()}`;
export const newest = (a: Grade, b: Grade) => b.day.localeCompare(a.day) || b.createdAt - a.createdAt;

export function subjects(all: Grade[]): Subject[] {
  const by = new Map<string, Grade[]>();
  for (const g of [...all].sort(newest)) by.set(keyOf(g), [...(by.get(keyOf(g)) ?? []), g]);
  return [...by].map(([key, grades]) => ({ key, title: grades[0].title, folderId: grades[0].folderId, scale: grades[0].scale, grades, average: average(grades)! })).sort((a, b) => a.title.localeCompare(b.title, "de"));
}

/** Over all subjects of the scale used last: at school every subject counts the same, at university by credits. */
export function overall(all: Grade[]): { scale: Scale; average: number } | null {
  if (!all.length) return null;
  const { scale } = [...all].sort(newest)[0];
  const same = all.filter((g) => g.scale === scale);
  const list = SCALES[scale].flat ? same : subjects(same).map((s) => ({ value: s.average, weight: 1 }));
  return { scale, average: average(list)! };
}

/** What the average becomes with each possible next mark (only the plain ones, not + and −). */
export function outlook(s: Subject, weight: number): { label: string; average: number }[] {
  const steps = SCALES[s.scale].steps.filter((x) => (s.scale === "schule" ? Number.isInteger(x.value) : s.scale === "punkte" ? x.value % 3 === 0 : true));
  return steps.map((x) => ({ label: x.label, average: average([...s.grades, { value: x.value, weight }])! }));
}
