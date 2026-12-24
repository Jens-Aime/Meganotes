// Flashcards with growing intervals (a simple form of the SM-2 method).
import { db, localChange } from "./db";
import { uid } from "./ids";
import type { Card } from "./types";

const DAY = 86400000;

export type Grade = "again" | "hard" | "good" | "easy";

export function review(c: Card, g: Grade, now = Date.now()): Card {
  if (g === "again") return { ...c, reps: 0, interval: 0, ease: Math.max(1.3, c.ease - 0.2), due: now };
  const base = c.reps === 0 ? 1 : c.reps === 1 ? 3 : c.interval * c.ease;
  const interval = Math.min(
    365,
    Math.round(g === "hard" ? Math.max(1, c.interval * 1.2) : g === "good" ? Math.max(base, c.interval + 1) : Math.max(4, base * 1.4)),
  );
  const ease = Math.max(1.3, Math.min(3, c.ease + (g === "hard" ? -0.15 : g === "easy" ? 0.15 : 0)));
  // due from early in the morning, not from the minute of today's session
  const day = new Date(now + interval * DAY);
  day.setHours(4, 0, 0, 0);
  return { ...c, reps: c.reps + 1, interval, ease, due: day.getTime() };
}

export function intervalText(c: Card, g: Grade) {
  const d = review(c, g).interval;
  return d === 0 ? "gleich" : d === 1 ? "1 Tag" : d < 60 ? `${d} Tage` : `${Math.round(d / 30)} Monate`;
}

export async function addCards(notebookId: string, list: Pick<Card, "front" | "back" | "image" | "imageSide" | "hint">[]) {
  const tx = (await db()).transaction("cards", "readwrite");
  const now = Date.now();
  list.forEach((c, i) => void tx.store.put({ ...c, id: uid(), notebookId, createdAt: now + i, due: now, interval: 0, ease: 2.5, reps: 0 }));
  await tx.done;
  localChange(notebookId, { cards: true });
}

export async function changeCard(id: string, part: Partial<Card>) {
  const tx = (await db()).transaction("cards", "readwrite");
  const now = await tx.store.get(id);
  if (now) void tx.store.put({ ...now, ...part });
  await tx.done;
  if (now) localChange(now.notebookId, { cards: true });
}

export async function deleteCard(id: string) {
  const d = await db();
  const c = await d.get("cards", id);
  await d.delete("cards", id);
  if (c) localChange(c.notebookId, { cards: true });
}

/** Cards of one notebook, or of all that are not in the trash. */
export async function listCards(notebookId?: string): Promise<Card[]> {
  const d = await db();
  const cards = notebookId ? await d.getAllFromIndex("cards", "byNotebook", notebookId) : await d.getAll("cards");
  const gone = new Set((await d.getAll("notebooks")).filter((n) => n.trashedAt).map((n) => n.id));
  return cards.filter((c) => !gone.has(c.notebookId)).sort((a, b) => a.createdAt - b.createdAt);
}
