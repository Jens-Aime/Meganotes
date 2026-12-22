import { useSyncExternalStore } from "react";

export type HintLevel = "hinweis" | "erklaerung" | "loesung";
export type ModelId = "claude-opus-5-5" | "claude-sonnet-5-5" | "claude-haiku-5-5";

/** builtin = AI of the Meganotes server, the others need a key of one's own */
export type Provider = "builtin" | "anthropic" | "openrouter";

export interface Settings {
  provider: Provider;
  apiKey: string;
  openrouterKey: string;
  openrouterModel: string;
  model: ModelId;
  hintLevel: HintLevel;
  fingerDraw: boolean;
  darkDesk: boolean;
  /** two fingers only move the page, they do not zoom */
  zoomLock: boolean;
  /** pages side by side instead of one below the other */
  sideways: boolean;
  shapeHold: boolean;
  fingerTaps: boolean;
  liveTutor: boolean;
  liveModel: ModelId;
}

const KEY = "meganotes.settings.v1";
const defaults: Settings = {
  provider: "builtin",
  apiKey: "",
  openrouterKey: "",
  openrouterModel: "qwen/qwen3-vl-235b-a22b-instruct",
  model: "claude-opus-5-5",
  hintLevel: "hinweis",
  fingerDraw: false,
  darkDesk: false,
  zoomLock: false,
  sideways: false,
  shapeHold: true,
  fingerTaps: true,
  liveTutor: false,
  liveModel: "claude-haiku-5-5",
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s: Settings = { ...defaults, ...JSON.parse(raw) };
      // people without a key of their own move to the built-in AI
      if ((s.provider === "anthropic" && !s.apiKey) || (s.provider === "openrouter" && !s.openrouterKey)) s.provider = "builtin";
      return s;
    }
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

/** Open-weight models with image input on OpenRouter (IDs can change; any ID can be typed in). */
export const OPEN_MODELS: { id: string; name: string; note: string }[] = [
  { id: "qwen/qwen3-vl-235b-a22b-instruct", name: "Qwen3-VL 235B", note: "stärkstes offenes Modell für Bilder und Handschrift" },
  { id: "qwen/qwen3-vl-30b-a3b-instruct", name: "Qwen3-VL 30B", note: "kleiner, schneller, noch günstiger" },
  { id: "meta-llama/llama-4-maverick", name: "Llama 4 Maverick", note: "Meta, versteht Bilder" },
  { id: "google/gemma-3-27b-it", name: "Gemma 3 27B", note: "Google, sehr günstig" },
];
