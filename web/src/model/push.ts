// Messages when the app is closed ("Peter arbeitet gerade daran"). The server sends only ids;
// title and names are left for the service worker in a small note on this device (public/sw.js).
import { useSyncExternalStore } from "react";
import { sha } from "./links";

const KEY = "meganotes.push.v1";
/** has to be the same in public/sw.js */
const NOTE = "meganotes-push";
interface State {
  on: boolean;
  /** notebooks that stay silent */
  off: string[];
  /** name of this device for the server, see push.mjs */
  device: string;
}
let state: State = { on: false, off: [], device: "" };
try {
  state = { ...state, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
} catch {
  /* off */
}
const listeners = new Set<() => void>();
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* until the app is closed */
  }
  listeners.forEach((l) => l());
}
export const usePush = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
/** On the iPad only after the app was put on the home screen. */
export const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const allowed = () => canPush() && Notification.permission === "granted";
export const wants = (notebookId: string, s = state) => s.on && allowed() && !s.off.includes(notebookId);
export const deviceName = () => (state.on && allowed() ? state.device : "");

/** Has to be called from a tap. */
export async function askPush(notebookId: string) {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Mitteilungen sind für Meganotes ausgeschaltet. In den Einstellungen des Geräts kannst du sie erlauben.");
  set({ on: true, off: state.off.filter((x) => x !== notebookId) });
}
export const mutePush = (notebookId: string) => set({ off: [...state.off.filter((x) => x !== notebookId), notebookId] });

const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** The address the push service has given this device, for this server. */
export async function subscription(key: string): Promise<PushSubscriptionJSON> {
  const manager = (await navigator.serviceWorker.ready).pushManager;
  const applicationServerKey = bytes(key);
  let sub = await manager.getSubscription();
  const old = sub?.options.applicationServerKey;
  if (sub && old && new Uint8Array(old).join() !== applicationServerKey.join()) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await manager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const device = (await sha(sub.endpoint)).slice(0, 32);
  if (device !== state.device) set({ device });
  return sub.toJSON();
}
export const oldSubscription = async () => (canPush() ? ((await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.endpoint ?? null) : null);

export interface PushNote {
  id: string;
  title: string;
  names: Record<string, string>;
}
/** `rooms`: name of the room on the server → what to show */
export async function leaveNote(rooms: Record<string, PushNote>) {
  await (await caches.open(NOTE)).put("./push-note", new Response(JSON.stringify(rooms), { headers: { "content-type": "application/json" } }));
}

// what was reported is seen now
const seen = () => {
  if (document.visibilityState !== "visible" || !state.on) return;
  void (navigator as Navigator & { clearAppBadge?: () => Promise<void> }).clearAppBadge?.().catch(() => {});
  void navigator.serviceWorker?.getRegistration().then(async (r) => (await r?.getNotifications())?.forEach((n) => n.close())).catch(() => {});
};
document.addEventListener("visibilitychange", seen);
seen();
navigator.serviceWorker?.addEventListener("message", (e) => {
  if (typeof e.data?.open === "string") location.hash = `#/nb/${encodeURIComponent(e.data.open)}`;
});
