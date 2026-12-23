// Recommendations: somebody shows Meganotes to others with a link of their own (#von=mia). The
// name greets whoever comes by it, and the server counts: came, began, stayed. This device only
// remembers which link it was, and tells each of the three things once.
import { useSyncExternalStore } from "react";
import { deriveKeys, newCode, readCode, seal } from "../sync/codec";
import { refreshAccount } from "../tutor/account";
import { change, getOwnerKey } from "./friends";
import { makeHeft, packHeft, wasSent } from "./heft";
import { sha } from "./links";
import { onSaved } from "./log";

const KEY = "meganotes.from.v1";
const DAY = 86_400_000;
/** came back after so long: stayed */
const STAYED = 7;

export interface From {
  id: string;
  name: string;
  /** a notebook made for the people who come by this link */
  title: string;
  heft: string;
  at: number;
  told: ("visit" | "start" | "stay")[];
  began?: number;
  /** has been greeted */
  met?: boolean;
}

let from: From | null = null;
try {
  const f = JSON.parse(localStorage.getItem(KEY) ?? "null");
  if (f && typeof f.id === "string" && typeof f.name === "string" && Array.isArray(f.told)) from = f;
} catch {
  /* came by itself */
}
const listeners = new Set<() => void>();
function set(f: From) {
  from = f;
  try {
    localStorage.setItem(KEY, JSON.stringify(f));
  } catch {
    /* counted once more at most */
  }
  listeners.forEach((l) => l());
}
export const useFrom = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => from,
  );

export const readFrom = (hash: string) => /^#von=([a-z0-9_.-]{2,30})/i.exec(hash)?.[1].toLowerCase() ?? null;

async function tell(kind: From["told"][number]) {
  if (!from || from.told.includes(kind)) return;
  const f = from;
  set({ ...f, told: [...f.told, kind], ...(kind === "start" ? { began: Date.now() } : {}) });
  await fetch(`./api/partner/${f.id}/${kind}`, { method: "POST", keepalive: true }).catch(() => {});
}

/** Someone came by the link of `id`. Whoever recommended it first stays the one who did. */
export async function arrive(id: string): Promise<boolean> {
  const r = await fetch(`./api/partner/${id}`, { cache: "no-store" }).catch(() => null);
  if (!r?.ok) return false;
  const p = await r.json().catch(() => null);
  if (typeof p?.name !== "string") return false;
  const heft = typeof p.heft === "string" ? (readCode(p.heft, 16) ?? "") : "";
  const same = from?.id === id;
  if (!from || same) set({ ...(same ? from! : { at: Date.now(), told: [] }), id, name: p.name.slice(0, 40), title: String(p.title ?? "").slice(0, 80), heft });
  void refreshAccount();
  await tell("visit");
  return true;
}
/** The first own notebook or the first round of learning. */
export const began = () => void tell("start");
export const greeted = () => from && !from.met && set({ ...from, met: true });

export function startCounting() {
  onSaved((store) => store === "sessions" && began());
  if (from?.began && Date.now() - from.began >= STAYED * DAY) void tell("stay");
}

// ------------------------------------------------------------------ for whoever runs Meganotes

export interface Partner {
  id: string;
  name: string;
  title: string;
  heft: string;
  off: boolean;
  since: number;
  sums: Partial<Record<"visit" | "start" | "stay", number>>;
  days: { kind: string; day: number; n: number }[];
}
export class NotOwner extends Error {}

async function ask(path: string, method = "GET", body?: unknown) {
  let key = getOwnerKey();
  if (!key) await change([{ id: "owner", kind: "owner", key: (key = newCode()) }]);
  let r: Response;
  try {
    r = await fetch(`./api/${path}`, { method, cache: "no-store", headers: { "x-owner": key, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Error("Keine Verbindung. Bist du online?");
  }
  const j = await r.json().catch(() => null);
  if (r.ok) return j;
  throw new (r.status === 403 ? NotOwner : Error)(j?.error ?? "Das hat nicht geklappt. Bitte versuch es noch einmal.");
}
export const listPartners = async (): Promise<Partner[]> => (await ask("partners")).partners;
export const savePartner = (p: Pick<Partner, "id" | "name" | "title" | "heft" | "off">) => ask(`partner/${p.id}`, "PUT", { name: p.name, title: p.title, heft: p.heft, off: p.off });
export const deletePartner = (id: string) => ask(`partner/${id}`, "DELETE");
export const saveAbout = (a: { imprint: string; privacy: string }) => ask("about", "PUT", a);
export const getAbout = async (): Promise<{ imprint: string; privacy: string }> => {
  const r = await fetch("./api/about", { cache: "no-store" }).catch(() => null);
  return r?.ok ? r.json() : { imprint: "", privacy: "" };
};

export const partnerLink = (id: string) => `${new URL("./", document.baseURI).href.split("#")[0]}#von=${id}`;

/** Leaves a notebook on the server for years, so it can be part of a recommendation. */
export async function layOut(notebookId: string): Promise<string> {
  const h = await makeHeft(notebookId);
  const code = newCode(16);
  const keys = await deriveKeys(code, "meganotes-share-1");
  const body = await seal(keys, "heft", await packHeft(h));
  const r = await fetch(`./api/share/${keys.vault}`, { method: "PUT", body, headers: { "content-type": "application/octet-stream", "x-kill": await sha(newCode()), "x-keep": "1" } });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "Das hat nicht geklappt. Bitte versuch es noch einmal.");
  await wasSent(h);
  return code;
}

// ------------------------------------------------------------------ browsers inside other apps

/**
 * Instagram, TikTok and others open links in a browser of their own. Nothing can be installed
 * there, and what is written stays behind in it.
 */
export const insideOtherApp = () => {
  const m = /Instagram|musical_ly|BytedanceWebview|TikTok|FBA[NV]|Snapchat|LinkedInApp|Pinterest/i.exec(navigator.userAgent)?.[0] ?? "";
  if (!m) return null;
  if (/insta/i.test(m)) return "Instagram";
  if (/musical|byte|tiktok/i.test(m)) return "TikTok";
  if (/FBA/i.test(m)) return "Facebook";
  return m.replace("App", "");
};
