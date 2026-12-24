// Picks the AI provider from the settings, so the tutor UI doesn't care which one runs.
import Anthropic from "@anthropic-ai/sdk";
import type { Settings } from "../model/settings";
import { getAccount, setAccount } from "./account";
import { chat as claudeChat, checkPage as claudeCheck, friendlyError, readHandwriting as claudeRead, type ChatTurn, type PageContext } from "./claude";
import { orChat, orCheckPage, orRead, openRouterError } from "./openrouter";
import type { TutorHost } from "./tools";

export function hasKey(s: Settings) {
  if (s.provider === "builtin") return getAccount().signedIn && getAccount().available;
  return s.provider === "openrouter" ? !!s.openrouterKey : !!s.apiKey;
}

/** null = through our own server */
const claudeKey = (s: Settings) => (s.provider === "builtin" ? null : s.apiKey);

export function modelLabel(s: Settings, claudeName: string) {
  return s.provider === "openrouter" ? s.openrouterModel : claudeName;
}

export function checkPage(s: Settings, page: PageContext, signal?: AbortSignal) {
  if (s.provider === "openrouter") {
    return orCheckPage({ apiKey: s.openrouterKey, model: s.openrouterModel, level: s.hintLevel, page, signal });
  }
  return claudeCheck({ apiKey: claudeKey(s), model: s.model, level: s.hintLevel, page, signal });
}

/** Live tutor: quick check of a freshly written snippet with a fast model. */
export function liveCheck(s: Settings, page: PageContext, signal?: AbortSignal) {
  if (s.provider === "openrouter") {
    return orCheckPage({ apiKey: s.openrouterKey, model: s.openrouterModel, level: s.hintLevel, page, signal, live: true });
  }
  return claudeCheck({ apiKey: claudeKey(s), model: s.liveModel, level: s.hintLevel, page, signal, live: true });
}

/** Handwriting to text; `quick` uses the small model, for indexing many pages. */
export function readHandwriting(s: Settings, page: PageContext, o: { quick?: boolean; signal?: AbortSignal } = {}) {
  if (s.provider === "openrouter") return orRead({ apiKey: s.openrouterKey, model: s.openrouterModel, page, signal: o.signal });
  return claudeRead({ apiKey: claudeKey(s), model: o.quick ? s.liveModel : s.model, page, signal: o.signal });
}

export function chat(
  s: Settings,
  o: {
    history: ChatTurn[];
    question: string;
    page?: PageContext;
    onText: (d: string) => void;
    signal?: AbortSignal;
    host?: TutorHost;
    onAction?: (label: string) => void;
  },
) {
  if (s.provider === "openrouter") {
    const { host: _h, onAction: _a, ...rest } = o;
    return orChat({ apiKey: s.openrouterKey, model: s.openrouterModel, level: s.hintLevel, ...rest });
  }
  return claudeChat({ apiKey: claudeKey(s), model: s.model, level: s.hintLevel, ...o });
}

export function errorText(e: unknown, s?: Settings) {
  if (s?.provider === "builtin" && e instanceof Anthropic.APIError && e.status) {
    if (e.status === 401) setAccount({ signedIn: false });
    // our server already answers in plain German
    const own = (e.error as { error?: { message?: string } } | undefined)?.error?.message;
    if ([401, 413, 502].includes(e.status) && own) return own;
    if (e.status === 429 && own && /Tagesbudget|auf einmal/.test(own)) return own;
  }
  return openRouterError(e) ?? friendlyError(e);
}
