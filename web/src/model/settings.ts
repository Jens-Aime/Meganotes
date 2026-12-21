import { useSyncExternalStore } from "react";

export type HintLevel = "hinweis" | "erklaerung" | "loesung";
export type ModelId = "claude-opus-5-5" | "claude-sonnet-5-5" | "claude-haiku-5-5";

export interface Settings {
  apiKey: string;
  model: ModelId;
  hintLevel: HintLevel;
  fingerDraw: boolean;
  darkDesk: boolean;
}

const KEY = "meganotes.settings.v1";
const defaults: Settings = {
  apiKey: "",
  model: "claude-opus-5-5",
  hintLevel: "hinweis",
  fingerDraw: false,
  darkDesk: false,
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaults, ...JSON.parse(raw) };
  } catch {
    /* private mode etc. */
  }
  return { ...defaults };
}

let current = load();
const listeners = new Set<() => void>();

export function getSettings() {
  return current;
}

export function updateSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

export const MODELS: { id: ModelId; name: string; note: string }[] = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", note: "beste Erklärungen · ca. 2 Cent pro Prüfung" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", note: "schnell und gut · ca. 1 Cent" },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", note: "sehr günstig · unter 0,1 Cent" },
];

export const HINT_LEVELS: { id: HintLevel; name: string; note: string }[] = [
  { id: "hinweis", name: "Nur Hinweise", note: "zeigt, wo etwas nicht stimmt, verrät keine Lösung" },
  { id: "erklaerung", name: "Erklärungen", note: "erklärt Fehler und Prinzip, rechnet nicht vor" },
  { id: "loesung", name: "Mit Lösung", note: "darf den richtigen Weg zeigen" },
];
