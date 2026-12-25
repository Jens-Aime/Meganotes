// Friends see who is learning right now, in a room or alone with the clock, and can ask to join. Only friends get to
// know, encrypted like every other note, and it ends by itself: a note says how long it is good
// for, not until when (the clocks of two devices may differ). It never names the room.
import { useSyncExternalStore } from "react";
import { ASK_LASTS, askToJoin, dismiss, dropNote, getFriends, Gone, hurry, LIVE_LONGEST, onFriends, type Note } from "./friends";
import { clockState, enter, getSubject, getToday, invite, makeSpace, onSpaces, roomNamed, tagOf, whereAmI } from "./spaces";
import { getTimer, onClock, planned, remaining } from "./timer";

/** without a running clock nobody knows whether one is still there */
const GOOD_FOR = 10 * 60_000;
const RENEW = 4 * 60_000;
const SPARE = 2 * 60_000;

/** Friends were told and have to hear it when one leaves, even if the app was closed in between. */
const TOLD = "meganotes.live.v1";
const wasTold = (v?: boolean) => {
  try {
    if (v === undefined) return !!localStorage.getItem(TOLD);
    if (v) localStorage.setItem(TOLD, "1");
    else localStorage.removeItem(TOLD);
  } catch {
    /* it ends by itself */
  }
  return !!v;
};

let told = "";
let until = 0;
/** after a failure not at once again with every event */
let notBefore = 0;
/** a letterbox that no longer exists needs no second try */
const failed = (r: PromiseSettledResult<unknown>[]) => r.some((x) => x.status === "rejected" && !(x.reason instanceof Gone));
async function tellFriends() {
  const { me, friends, visible } = getFriends();
  const space = whereAmI();
  const t = getTimer();
  const learning = !!space || !!t;
  // somebody may ask to join
  hurry("learning", learning, 15);
  if (!me || !navigator.onLine) return;
  if (!learning || !visible) {
    told = "";
    if (!wasTold() || Date.now() < notBefore) return;
    const r = await Promise.allSettled(friends.map((f) => dropNote(f.address, { kind: "live", off: true }, "live")));
    if (failed(r)) notBefore = Date.now() + 30_000;
    else wasTold(false);
    return;
  }
  if (!friends.length) return;
  // learning with a book beside the locked iPad is learning, too
  const left = t && !t.held && planned(t) ? remaining(t) : 0;
  const good = Math.min(LIVE_LONGEST, Math.max(GOOD_FOR, left + SPARE));
  const news = JSON.stringify([space?.id, getSubject(), t && [t.phase, t.from, t.held, t.work], friends.map((f) => f.address)]);
  if (news === told && (until - Date.now() > RENEW || document.visibilityState !== "visible")) return;
  told = news;
  until = Date.now() + good;
  wasTold(true);
  const r = await Promise.allSettled(friends.map(async (f) => dropNote(f.address, { kind: "live", for: good, subject: getSubject(), w: clockState(), t: getToday(), tag: space ? await tagOf(space.code, f.address) : "" }, "live")));
  if (failed(r)) until = Math.min(until, Date.now() + RENEW + 30_000); // again soon
}

let soon = 0;
let due = 0;
/** one after the other, so that "gone" never arrives before "there" */
let line = Promise.resolve();
export function startPresence() {
  // the earlier time counts: with one event after the other it would never be told otherwise
  const later = (ms: number) => {
    const at = Date.now() + ms;
    if (soon && due <= at) return;
    clearTimeout(soon);
    due = at;
    soon = window.setTimeout(() => {
      soon = 0;
      line = line.then(tellFriends).catch(() => {});
    }, ms);
  };
  later(3000);
  onSpaces(() => later(1500));
  onFriends(() => later(1500));
  onClock(() => later(1500));
  setInterval(() => later(0), 60_000);
  window.addEventListener("online", () => later(1500));
}

// ------------------------------------------------------------------ asking

/** whom one has asked, and when */
let asked = new Map<string, number>();
const listeners = new Set<() => void>();
function setAsked(m: Map<string, number>) {
  asked = m;
  hurry("asked", !!m.size);
  listeners.forEach((l) => l());
}
export const useAsked = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => asked,
  );
const forget = (address: string) => asked.has(address) && setAsked(new Map([...asked].filter(([a]) => a !== address)));

export async function ask(address: string) {
  setAsked(new Map(asked).set(address, Date.now()));
  try {
    await askToJoin(address);
  } catch (e) {
    forget(address);
    throw e;
  }
  setTimeout(() => forget(address), ASK_LASTS);
}
// the answer is an invitation like every other
onFriends(() => getFriends().inbox.forEach((x) => x.kind === "space" && forget(x.address)));

/** Lets somebody in who has asked. Whoever was learning alone gets a room for the two of them. */
export async function letIn(note: Note) {
  let id = whereAmI()?.id;
  if (!id) {
    const name = `${getFriends().me!.name} & ${note.name}`.slice(0, 40);
    id = roomNamed(name) ?? (await makeSpace(name));
    enter(id);
  }
  await invite(id, note);
  dismiss(note);
}
