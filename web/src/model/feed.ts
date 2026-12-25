// What friends show each other: a notebook to look through and to take along. It goes to all
// friends one has at that moment, encrypted like every other notebook, and is gone after 30
// days. There is no public feed; see PLANUNG.md for what that would need.
import { pack, unpack } from "../sync/codec";
import { renderPageImage } from "../ink/pageRender";
import { listCards } from "./cards";
import { db, getNotebook, getPages } from "./db";
import { change, dropNote, getFriends, showWeek, type Friend, type Pact, type Post } from "./friends";
import { uid } from "./ids";
import { deleteLink, fetchLeft, leave, sendLink } from "./links";
import { onSaved } from "./log";
import { flushAll } from "./saver";
import { addDays, byDay, dayOf, parseDay } from "./study";
import type { Card, Page, Said } from "./types";

const PREVIEW = "preview";
/** pictures of the first pages; the notebook itself comes when somebody takes it */
const SHOWN = 10;
const MOST_CARDS = 60;
const MAX = 12 * 1024 * 1024;

const written = (p: Page) => !!(p.strokes.length || p.items?.length || p.pdf);

/** … and which page each of them is */
async function pictures(pages: Page[]) {
  const out: Blob[] = [];
  const list = pages.map((p, i) => ({ p, n: i + 1 })).filter((x) => written(x.p)).slice(0, SHOWN);
  for (const { p } of list) {
    const c = await renderPageImage(p, 1300);
    out.push(await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Das Heft lässt sich nicht zeigen."))), "image/jpeg", 0.75)));
    c.width = c.height = 0;
  }
  return { images: out, numbers: list.map((x) => x.n) };
}

/** Shows a notebook to all friends. What was shown of it before is replaced. */
export async function publish(notebookId: string, friends: Friend[], before: Post[]) {
  await flushAll();
  const nb = await getNotebook(notebookId);
  if (!nb) throw new Error("Das Heft gibt es nicht mehr.");
  const { images, numbers } = await pictures(await getPages(nb));
  if (!images.length) throw new Error("In diesem Heft steht noch nichts.");
  // questions friends can try right away; the ones with pictures of handwriting stay here
  const cards = (await listCards(notebookId)).filter((c) => c.front && c.back && !c.image).slice(0, MOST_CARDS).map(({ front, back, hint }) => ({ front, back, ...(hint ? { hint } : {}) }));
  const preview = await leave(PREVIEW, await pack({ images, numbers, cards }));
  const link = await sendLink(notebookId);
  const key = uid();
  const post: Post = {
    id: `post:${key}`,
    kind: "post",
    from: null,
    name: "",
    title: nb.title,
    pages: nb.pageIds.length,
    ...(cards.length ? { cards: cards.length } : {}),
    code: link.code,
    preview: preview.code,
    at: Date.now(),
    until: Math.min(link.until, preview.until),
    notebookId,
    secrets: [link, preview].map(({ code, secret }) => ({ code, secret })),
  };
  const { title, pages, code, at, until } = post;
  const told = await Promise.allSettled(friends.map((f) => dropNote(f.address, { kind: "post", id: key, title: title.slice(0, 200), pages, code, preview: preview.code, at, until, cards: cards.length })));
  if (friends.length && told.every((t) => t.status === "rejected")) {
    await Promise.allSettled(post.secrets!.map(deleteLink));
    throw (told[0] as PromiseRejectedResult).reason;
  }
  await change([post]);
  for (const old of before) if (old.from === null && old.notebookId === notebookId) await takeBack(old, friends);
}

/** Nobody can look at it or take it any more; whoever has taken it keeps it. */
export async function takeBack(p: Post, friends: Friend[]) {
  await Promise.all((p.secrets ?? []).map(deleteLink));
  await change([], [p.id]);
  await Promise.allSettled(friends.map((f) => dropNote(f.address, { kind: "unpost", id: p.id.slice(5) })));
}

/** `about`: the page it is about. Saying something else replaces it. */
export async function say(p: Post, said: Said, about?: number) {
  if (!p.from) return;
  await change([{ ...p, liked: undefined, said, about }]);
  const id = p.id.split(":")[2];
  await dropNote(p.from, { kind: "heart", id, said, about }, `said:${id}`).catch(async (e) => {
    await change([p]);
    throw e;
  });
}

export type Quiz = Pick<Card, "front" | "back" | "hint">;
export interface Inside {
  images: string[];
  /** which page each picture shows */
  numbers: number[];
  cards: Quiz[];
}
const seen = new Map<string, Promise<Inside | null>>();
const words = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
/** The pictures (as addresses) and questions; null if they were taken back. */
export function look(p: Post): Promise<Inside | null> {
  let got = seen.get(p.preview);
  if (!got) {
    got = fetchLeft(PREVIEW, p.preview, MAX).then((b) => {
      if (!b) return null;
      const { images, numbers, cards } = unpack(b) as { images?: unknown; numbers?: unknown; cards?: unknown };
      // from somebody else: nothing but pictures and text
      return {
        images: (Array.isArray(images) ? images : []).filter((x): x is Blob => x instanceof Blob).slice(0, SHOWN).map((x) => URL.createObjectURL(new Blob([x], { type: "image/jpeg" }))),
        numbers: Array.from({ length: SHOWN }, (_, i) => (Array.isArray(numbers) && Number.isInteger(numbers[i]) ? numbers[i] : i + 1)),
        cards: (Array.isArray(cards) ? cards : []).slice(0, MOST_CARDS).flatMap((c): Quiz[] => {
          const [front, back, hint] = [words(c?.front, 5000), words(c?.back, 5000), words(c?.hint, 500)];
          return front && back ? [{ front, back, ...(hint ? { hint } : {}) }] : [];
        }),
      };
    });
    seen.set(p.preview, got);
    got.catch(() => seen.delete(p.preview));
  }
  return got;
}

// ------------------------------------------------------------------ the garden friends share

export const thisWeek = () => {
  const today = dayOf(Date.now());
  return addDays(today, -((parseDay(today).getDay() + 6) % 7));
};
export async function ownWeek() {
  const week = thisWeek();
  const days = byDay(await (await db()).getAll("sessions"));
  const list = Array.from({ length: 7 }, (_, i) => days.get(addDays(week, i))?.ms ?? 0);
  return { week, ms: list.reduce((a, b) => a + b, 0), days: list.filter((x) => x >= 10 * 60_000).length };
}
/** Minutes of each day of this week, Monday first. */
export async function ownDays() {
  const week = thisWeek();
  const days = byDay(await (await db()).getAll("sessions"));
  return Array.from({ length: 7 }, (_, i) => Math.floor((days.get(addDays(week, i))?.ms ?? 0) / 60_000));
}
let pactTold = "";
/** Partners hear how it is going, and those who no longer are that it is over. */
async function tellPact() {
  const { friends, pact } = getFriends();
  if (!pact) return;
  const there = (a: string) => friends.some((f) => f.address === a);
  const left: string[] = [];
  for (const a of (pact.bye ?? []).filter(there)) await dropNote(a, { kind: "pact", off: true }, "pact").catch(() => left.push(a));
  if (left.length !== (pact.bye?.length ?? 0)) {
    if (!pact.with.length && !left.length) return change([], ["pact"]);
    await change([{ ...pact, bye: left }]);
  }
  const to = pact.with.filter(there);
  const w = { min: pact.min, days: pact.days, week: thisWeek(), done: await ownDays() };
  const news = JSON.stringify([w, to]);
  if (!to.length || news === pactTold) return;
  pactTold = news;
  const r = await Promise.allSettled(to.map((a) => dropNote(a, { kind: "pact", ...w }, "pact")));
  if (r.some((x) => x.status === "rejected")) pactTold = ""; // again next time
}
export async function promise(min: number, days: number[], partners: string[]) {
  const old = getFriends().pact;
  const gone = [...(old?.with ?? []), ...(old?.bye ?? [])].filter((a) => !partners.includes(a));
  const pact: Pact = { id: "pact", kind: "pact", min, days: [...days].sort(), with: partners, bye: [...new Set(gone)] };
  await change([pact]);
  await tellPact();
}
export const nudge = (address: string) => dropNote(address, { kind: "nudge" }, "nudge");

let told = "";
/** Friends still have a number from here: they have to hear it when one stops, even if that has to wait for a connection. */
const SHOWN_WEEK = "meganotes.week.v1";
const shownWeek = (v?: boolean) => {
  try {
    if (v === undefined) return !!localStorage.getItem(SHOWN_WEEK);
    if (v) localStorage.setItem(SHOWN_WEEK, "1");
    else localStorage.removeItem(SHOWN_WEEK);
  } catch {
    /* ignore */
  }
  return !!v;
};
/** Friends hear how much was learned this week, but only if one wants them to. */
let telling: Promise<void> = Promise.resolve();
/** One after the other: a number still on its way must not arrive behind "no longer". */
const tellWeek = () => (telling = telling.then(sayWeek, sayWeek));
async function sayWeek() {
  const { friends, showsWeek } = getFriends();
  if (!showsWeek) {
    if (!shownWeek()) return;
    const r = await Promise.allSettled(friends.map((f) => dropNote(f.address, { kind: "week", off: true }, "week")));
    if (r.every((x) => x.status === "fulfilled")) shownWeek(false);
    return;
  }
  if (!friends.length) return;
  const w = await ownWeek();
  const news = JSON.stringify([w, friends.map((f) => f.address)]);
  if (news === told) return;
  told = news;
  shownWeek(true);
  const r = await Promise.allSettled(friends.map((f) => dropNote(f.address, { kind: "week", ...w }, "week")));
  if (r.some((x) => x.status === "rejected")) told = ""; // again next time
}
let soon = 0;
let due = 0;
export function startWeek() {
  // the earlier time counts: with one event after the other it would never be told otherwise
  const later = (ms: number) => {
    const at = Date.now() + ms;
    if (soon && due <= at) return;
    clearTimeout(soon);
    due = at;
    soon = window.setTimeout(() => {
      soon = 0;
      void tellWeek().then(tellPact, tellPact).catch(() => {});
    }, ms);
  };
  onSaved((store) => store === "sessions" && later(4000));
  later(8000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && later(4000));
}
export async function shareWeek(on: boolean) {
  await showWeek(on);
  told = "";
  await tellWeek();
}

const LAST = "meganotes.feed.seen.v1";
export const lastLook = () => {
  try {
    return Number(localStorage.getItem(LAST)) || 0;
  } catch {
    return 0;
  }
};
export const looked = () => {
  try {
    localStorage.setItem(LAST, String(Date.now()));
  } catch {
    /* the dot comes back */
  }
};
