// The built-in AI: the server holds the key, the app only signs in with an access code.
// The sign-in itself is a cookie that scripts cannot read; here we only remember that it exists.
import { useSyncExternalStore } from "react";

export interface Account {
  /** the server has AI access set up */
  available: boolean;
  signedIn: boolean;
  /** the server can keep devices in step */
  sync: boolean;
  /** the server passes notebooks on as links */
  share?: boolean;
  /** … and this device may send some */
  maySend?: boolean;
  /** a code is set on the server, but it is too short to count */
  codeShort?: boolean;
  /** how many syncs exist there already (known once signed in) */
  vaults?: number;
}

const KEY = "meganotes.account.v1";
export const AI_BASE = new URL("api/ai", document.baseURI).href;

let current: Account = { available: false, signedIn: false, sync: false };
try {
  // so the tutor is ready at once and also after an offline start
  current = { ...current, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
} catch {
  /* ignore */
}
const listeners = new Set<() => void>();

export function setAccount(patch: Partial<Account>) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export const getAccount = () => current;

export function useAccount() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

export async function refreshAccount() {
  try {
    const r = await fetch("./api/status", { cache: "no-store" });
    if (!r.ok || !r.headers.get("content-type")?.includes("json")) return;
    const s = await r.json();
    setAccount({ available: !!s.ai, signedIn: !!s.signedIn, sync: !!s.sync, share: !!s.share, maySend: !!s.maySend, codeShort: !!s.codeShort, vaults: s.vaults });
  } catch {
    /* offline: keep what we know */
  }
}

/** Returns null when it worked, otherwise what went wrong. */
export async function signIn(code: string): Promise<string | null> {
  try {
    const r = await fetch("./api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
    if (r.ok) {
      setAccount({ signedIn: true });
      await refreshAccount();
      return null;
    }
    return (await r.json().catch(() => null))?.error ?? "Das hat nicht geklappt. Bitte versuch es noch einmal.";
  } catch {
    return "Keine Verbindung. Bist du online?";
  }
}

export async function signOut() {
  const r = await fetch("./api/logout", { method: "POST" }).catch(() => null);
  if (r?.ok) setAccount({ signedIn: false });
  return !!r?.ok;
}
