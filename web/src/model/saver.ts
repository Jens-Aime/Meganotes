// Saves pages shortly after they change. Lives outside React so nothing is lost
// when the editor closes, and keeps retrying (visibly) if the device refuses to save.
import { useSyncExternalStore } from "react";
import { onRemoteChanges, savePage } from "./db";
import { merge, type Rec } from "../sync/merge";
import type { Page } from "./types";

const DELAY = 800;
/** Even if someone writes without a pause (here or in a shared notebook), nothing stays unsaved for longer. */
const LATEST = 1500;
const RETRY = 4000;
/** set by the editor: true while the pencil is touching the page */
export const pencil = { down: () => false, busy: () => false };

const pending = new Map<string, Page>();
const timers = new Map<string, number>();
/** since when there is something unsaved */
const since = new Map<string, number>();
let error: string | null = null;
const listeners = new Set<() => void>();

function setError(e: string | null) {
  if (e === error) return;
  error = e;
  listeners.forEach((l) => l());
}

export function saveErrorText(e: unknown) {
  return (e as DOMException)?.name === "QuotaExceededError"
    ? "Der Speicher ist voll. Deine letzten Änderungen sind noch nicht gespeichert. Mach auf dem iPad Platz frei und lass Meganotes so lange offen."
    : "Deine letzten Änderungen sind noch nicht gespeichert. Ich versuche es weiter, lass Meganotes so lange offen.";
}

function schedule(id: string, ms: number) {
  clearTimeout(timers.get(id));
  timers.set(id, window.setTimeout(() => (pencil.down() ? schedule(id, 300) : void flushPage(id)), ms));
}

/** `theirs`: something arrived from elsewhere. That must not put off saving what was written here. */
export function queuePage(p: Page, theirs = false) {
  const waiting = pending.has(p.id) && since.has(p.id);
  pending.set(p.id, p);
  if (theirs && waiting) return;
  const now = Date.now();
  if (!since.has(p.id)) since.set(p.id, now);
  schedule(p.id, Math.min(DELAY, Math.max(0, since.get(p.id)! + LATEST - now)));
}

async function flushPage(id: string) {
  const p = pending.get(id);
  if (!p) return;
  clearTimeout(timers.get(id));
  since.delete(id);
  try {
    await savePage(p);
    // only done if nothing newer arrived while writing
    if (pending.get(id) === p) pending.delete(id);
    if (!pending.size) setError(null);
  } catch (e) {
    setError(saveErrorText(e));
    if (pending.has(id)) schedule(id, RETRY);
  }
}

export async function flushAll() {
  await Promise.all([...pending.keys()].map(flushPage));
  if (pending.size) throw new Error(error ?? "Noch nicht alles gespeichert.");
}

/** Forget a page that is being deleted. */
export function discardPage(id: string) {
  pending.delete(id);
  since.delete(id);
  clearTimeout(timers.get(id));
  if (!pending.size) setError(null);
}

/** Newest version of a page that may not have reached the database yet. */
export function pendingPage(id: string) {
  return pending.get(id);
}

/** For everything that isn't a page (titles, last page …): report, don't swallow. */
export function guard(p: Promise<unknown>) {
  p.catch((e) => setError(saveErrorText(e)));
}

export function useSaveError() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => error,
  );
}

// another device changed a page that still has unsaved strokes here: keep both
onRemoteChanges((changes) => {
  for (const c of changes) {
    const mine = c.store === "pages" && pending.get(c.id);
    if (mine && c.after) queuePage(merge("pages", c.before ?? null, mine as unknown as Rec, c.after) as unknown as Page, true);
  }
});

const quiet = () => void flushAll().catch(() => {});
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && quiet());
window.addEventListener("pagehide", quiet);
window.addEventListener("beforeunload", (e) => {
  if (error && pending.size) e.preventDefault();
});
