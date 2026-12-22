// Brings new versions to the iPad by itself. An app on the home screen is often only
// woken up, never started again, so it would otherwise run an old version for weeks.
import { useSyncExternalStore } from "react";
import { getRecording } from "./model/audio";
import { flushAll } from "./model/saver";

export const VERSION = "0.22";

const running = document.querySelector<HTMLScriptElement>("script[type=module][src*='/assets/']")?.src.split("/").pop() ?? "";
const TRIED = "meganotes.updated";
const EVERY = 30 * 60_000;

let found = "";
let dismissed = false;
let checkedAt = -1e9;
/** the app has just been opened or brought back: a restart now disturbs nobody */
let openedAt = performance.now();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const inLibrary = () => !/^#\/nb\//.test(location.hash);
/** nothing open that a restart would throw away */
const idle = () =>
  !getRecording() && !document.querySelector(".dialog-backdrop, .toast.action:not(.update)") && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? "");

/** Saves everything, then starts the new version. Without a full save nothing happens. */
export async function applyUpdate() {
  try {
    await flushAll();
  } catch {
    return false;
  }
  try {
    sessionStorage.setItem(TRIED, found);
  } catch {
    /* ignore */
  }
  location.reload();
  return true;
}

/** Restart by itself, but only in the library and only once per version. */
export function updateIfQuiet() {
  let tried = "";
  try {
    tried = sessionStorage.getItem(TRIED) ?? "";
  } catch {
    /* ignore */
  }
  if (found && found !== tried && inLibrary() && idle()) void applyUpdate();
}

export async function checkForUpdate() {
  if (!running || document.visibilityState !== "visible" || performance.now() - checkedAt < 10_000) return;
  checkedAt = performance.now();
  try {
    const r = await fetch("./api/status", { cache: "no-store" });
    if (!r.ok || !r.headers.get("content-type")?.includes("json")) return;
    const { app } = await r.json();
    if (typeof app !== "string" || !app || app === running) return;
    if (app !== found) dismissed = false;
    found = app;
    emit();
    if (performance.now() - openedAt < 15_000) updateIfQuiet();
  } catch {
    /* offline */
  }
}

export function startUpdates() {
  if (!import.meta.env.PROD) return;
  void checkForUpdate();
  setInterval(() => void checkForUpdate(), EVERY);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    openedAt = performance.now();
    void checkForUpdate();
  });
  // leaving a notebook is a good moment, too (wait until it has closed and saved)
  window.addEventListener("hashchange", () => setTimeout(updateIfQuiet, 400));
}

export function dismissUpdate() {
  dismissed = true;
  emit();
}

/** Is a newer version waiting, and should the app mention it? */
export function useUpdate() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => !!found && !dismissed,
  );
}
