// Notebooks opened since the app was started, shown as tabs.
import { useSyncExternalStore } from "react";

export interface Tab {
  id: string;
  title: string;
}

const KEY = "meganotes.tabs";
const MAX = 8;
const listeners = new Set<() => void>();

let tabs: Tab[] = (() => {
  try {
    const t = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    return Array.isArray(t) ? t.filter((x) => typeof x?.id === "string" && typeof x.title === "string") : [];
  } catch {
    return [];
  }
})();

function set(t: Tab[]) {
  tabs = t;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(t));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

/** Adds the notebook, or updates its title if it is already open. */
export function openTab(id: string, title: string) {
  const old = tabs.find((t) => t.id === id);
  if (old?.title === title) return;
  set(old ? tabs.map((t) => (t.id === id ? { id, title } : t)) : [...tabs, { id, title }].slice(-MAX));
}

/** Closes a tab and returns the one to show instead. */
export function closeTab(id: string): Tab | undefined {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return undefined;
  const rest = tabs.filter((t) => t.id !== id);
  set(rest);
  return rest[Math.min(i, rest.length - 1)];
}

export function useTabs() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => tabs,
  );
}
