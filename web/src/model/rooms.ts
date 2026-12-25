// Working on a notebook together. Everybody keeps a complete copy; changes travel through
// a room on the server (room.mjs) as encrypted packets, much like between the devices of
// one person (sync.ts). Differences to that:
//   - only what belongs to the notebook is shared: pages, files, title, flashcards. Folder,
//     learning progress, notes of the tutor, recordings stay private.
//   - every packet says who made it, so people can see what the others have done
//   - while the notebook is open there is a live line: strokes show up as soon as the
//     pencil is lifted, and everyone sees who is there and where
import { useSyncExternalStore } from "react";
import { deriveKeys, newCode, open, pack, packetName, seal, TooNew, unpack, type Keys } from "../sync/codec";
import { cleanTags, common, MARKS, merge, mergeOrder, same, type Rec } from "../sync/merge";
import { getAccount, refreshAccount, setAccount } from "../tutor/account";
import { applyRemote, binned, changeNotebook, db, getNotebook, onLocalChanges, onRemoteChanges, packPage, unpackPage, type RemoteChange, type RoomState } from "./db";
import { cleanName, getMe, ROOM_CODE } from "./friends";
import { adopt, bare, content, filesOf } from "./heft";
import { uid } from "./ids";
import { askPush, deviceName, leaveNote, mutePush, oldSubscription, subscription, wants, type PushNote } from "./push";
import { onSaved } from "./log";
import { progress } from "./plan";
import { sha, SignInNeeded } from "./links";
import { cleanCard, cleanExam, cleanIds, cleanPage, cleanPart, cleanStroke, cleanType } from "./sanitize";
import { pencil, pendingPage } from "./saver";
import type { Card, Exam, Notebook, Page, Room, Stroke } from "./types";

const SALT = "meganotes-room-1";
const CHUNK = 4 * 1024 * 1024;
const MAX_PLAIN = 60 * 1024 * 1024;
const LIVE = "live";
/** nothing heard for so long: no longer there */
const AWAY = 45_000;
/** a stroke seen live that no packet has confirmed by then was taken back */
const UNCONFIRMED = 20_000;
export const WRITING = 4000;

export interface Person {
  id: string;
  name: string;
}
export interface Here extends Person {
  client: string;
  page: string | null;
  /** last sign of writing */
  ink: number;
  seen: number;
}
export interface Activity {
  by: string;
  at: number;
  page: string;
}
/** What a member shares about the exam everybody is learning for. */
export interface Part {
  topics: string;
  asked: string;
  done: number;
}
export interface RoomView {
  id: string;
  code: string;
  owner: boolean;
  me: string;
  members: Person[];
  here: Here[];
  activity: Activity[];
  parts: Map<string, Part>;
  /** changes by others since this person last looked */
  news: number;
  problem: "offline" | "ended" | "full" | "signin" | "server" | null;
  busy: boolean;
}

// ------------------------------------------------------------------ what the interface sees

let views = new Map<string, RoomView>();
const listeners = new Set<() => void>();
const notify = () => {
  views = new Map(views);
  listeners.forEach((l) => l());
};
export const useRooms = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => views,
  );

export interface News {
  room: string;
  title: string;
  who: string;
  /** their id */
  by: string;
  kind: "wrote" | "joined" | "here";
}
export const NEWS_EVENT = "meganotes:room-news";
const tell = (n: News) => window.dispatchEvent(new CustomEvent<News>(NEWS_EVENT, { detail: n }));

// ------------------------------------------------------------------ server

class RoomError extends Error {
  constructor(public problem: NonNullable<RoomView["problem"]>) {
    super(problem);
  }
}
const client = uid();

async function call(path: string, init: RequestInit = {}, allow: number[] = []) {
  let r: Response;
  for (let i = 0; ; i++) {
    try {
      r = await fetch(`./api/room/${path}`, { cache: "no-store", ...init, headers: { "x-client": client, ...init.headers } });
    } catch {
      throw new RoomError("offline");
    }
    if (![429, 502, 503].includes(r.status) || i >= 3) break;
    await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
  }
  if (r.ok || allow.includes(r.status)) return r;
  if (r.status === 401) {
    setAccount({ maySend: false });
    throw new RoomError("signin");
  }
  throw new RoomError(r.status === 507 ? "full" : r.status === 404 ? "ended" : "server");
}

/** The notebook itself has a fixed name, so an invitation can be shown without searching. */
const nameFor = (keys: Keys, kind: string, id: string) => packetName(keys, "r", kind === "notebook" ? kind : `${kind}/${id}`);

interface Envelope {
  kind: "page" | "notebook" | "file" | "card" | "member" | "exam" | "part";
  id: string;
  by: string;
  value: Rec;
  /** marks of this packet and those before it, newest last */
  tags?: string[];
}

const rec = (v: unknown) => v as Rec;
const book = (nb: Notebook): Rec => ({ id: nb.id, title: nb.title, cover: nb.cover, pageIds: nb.pageIds });
const card = ({ id, front, back, image, imageSide, cover, hint, createdAt }: Card): Rec => ({ id, front, back, createdAt, ...(image ? { image } : {}), ...(imageSide ? { imageSide } : {}), ...(cover ? { cover } : {}), ...(hint ? { hint } : {}) });
const examOf = (e: Exam): Rec => rec({ title: e.title, day: e.day });
const partOf = (e: Exam): Rec => rec(cleanPart({ topics: e.topics, asked: e.asked, done: progress(e.plan) }));
/** Whether a covering tape is lifted is up to everyone. */
const open_ = (p: Page): Page => ({ ...p, items: (p.items ?? []).map((i) => (i.type === "tape" && i.open ? (({ open: _o, ...x }) => x)(i) : i)) });
const pageOf = (p: Page) => open_(bare(p));
/** What is being sent, kept until the answer is there: it may arrive although the connection breaks off. */
const SENT = "sent";
const sentKey = (room: string, name: string) => `${room}/${SENT}/${name}`;
const looseBase = (s?: RoomState): Rec | null => (!s?.base || s.gone ? null : s.kind === "page" ? rec(unpackPage(s.base as unknown as Page)) : s.base);
const sameContent = (kind: string, a: Rec, b: Rec) => (kind === "page" ? same(content(a as unknown as Page), content(b as unknown as Page)) : same(a, b));

/** Changes that came through a room, so they aren't taken for new ones. */
const mine = new WeakSet<RemoteChange[]>();
const own = (write: () => Promise<RemoteChange[]>) => async () => {
  const c = await write();
  mine.add(c);
  return c;
};

/** Not while something is being moved or erased: it must not change under the pencil. */
async function calm() {
  while (pencil.busy()) await new Promise((ok) => setTimeout(ok, 100));
}

// ------------------------------------------------------------------ one room

class Shared {
  keys!: Keys;
  states = new Map<string, RoomState>();
  cursor = 0;
  lookedAt = 0;
  running = false;
  again = false;
  timer = 0;
  dirty: Set<string> | "all" = "all";
  dirtyCards = true;
  dirtyExam = true;
  people = new Map<string, Here>();
  /** strokes of others that came over the live line and are not in a packet yet */
  pending = new Map<string, { page: string; stroke: Stroke; at: number; rubbed?: boolean }>();
  /** packets that couldn't be read, and how often in a row */
  failed = new Map<string, number>();
  /** strokes that were taken back: the news may arrive before the stroke itself */
  taken = new Map<string, number>();
  /** own strokes that were shown on the live line lately */
  shown = new Map<string, { page: string; stroke: Stroke; at: number; undone?: boolean }>();
  page: string | null = null;
  drewAt = 0;
  due = 0;
  /** somebody who is not there was told about the writing */
  rang = 0;
  subscribed = false;
  greeted = new Map<string, number>();
  said = 0;
  told = 0;
  opened = false;
  gone = false;
  problem: RoomView["problem"] = null;
  ready: Promise<void>;

  constructor(public room: Room) {
    this.ready = this.load();
  }

  async load() {
    this.keys = await deriveKeys(this.room.code, SALT);
    const d = await db();
    for (const s of await d.getAllFromIndex("roomState", "byRoom", this.room.id)) {
      if (s.name === "cursor") [this.cursor, this.lookedAt] = [s.rev, s.at ?? 0];
      else if (s.kind === SENT) continue;
      else this.states.set(s.name, s);
      const strokes = s.live?.length ? new Map((s.base?.strokes as Stroke[] | undefined)?.map((x) => [x.id, x])) : null;
      for (const [id, at] of s.live ?? []) if (strokes?.has(id)) this.pending.set(id, { page: s.id, stroke: unpackPage({ strokes: [strokes.get(id)!] } as Page).strokes[0], at });
    }
    this.show();
  }

  show() {
    if (this.gone) return;
    const now = Date.now();
    const all = [...this.states.values()];
    const activity = all.flatMap((s) => (s.kind === "page" && !s.gone && s.by && s.at ? [{ by: s.by, at: s.at, page: s.id }] : [])).sort((a, b) => b.at - a.at);
    views.set(this.room.id, {
      id: this.room.id,
      code: this.room.code,
      owner: !!this.room.kill,
      me: this.room.member,
      members: all.flatMap((s) => (s.kind === "member" && s.base && !s.gone ? [{ id: s.id, name: String(s.base.name) }] : [])),
      here: [...this.people.values()].filter((p) => now - p.seen < AWAY),
      activity: activity.slice(0, 50),
      parts: new Map(all.flatMap((s) => (s.kind === "part" && s.base && !s.gone ? [[s.id, s.base as unknown as Part] as const] : []))),
      news: this.opened ? 0 : activity.filter((a) => a.at > this.lookedAt && a.by !== this.room.member).length,
      problem: this.problem,
      busy: this.running,
    });
    notify();
  }

  nameOf(id: string) {
    return views.get(this.room.id)?.members.find((m) => m.id === id)?.name ?? [...this.people.values()].find((p) => p.id === id)?.name ?? "Jemand";
  }

  // ---------------------------------------------------------------- fetching and sending

  soon(ms = 300) {
    if (this.running) return void (this.again = true);
    const due = Date.now() + ms;
    // never later than already planned: someone may write without a break
    if (this.timer && this.due <= due) return;
    clearTimeout(this.timer);
    this.due = due;
    this.timer = window.setTimeout(() => {
      this.timer = 0; // also if something is running right now: otherwise nothing would ever be planned again
      void this.sync();
    }, ms);
  }

  /** A page was changed here. If the others already see the new strokes, the packet can wait. */
  changed() {
    this.soon(this.people.size && Date.now() - this.drewAt < 1500 ? 3000 : 300);
  }

  /** What the others have, including strokes that are still on their way in a packet. */
  withPending(page: string, base: Rec | null): Rec | null {
    const p = base as unknown as Page | null;
    const more = [...this.pending.values()].filter((x) => x.page === page && !p?.strokes.some((s) => s.id === x.stroke.id));
    return p && more.length ? rec({ ...p, strokes: [...p.strokes, ...more.map((x) => x.stroke)] }) : base;
  }

  /** Kept with the page, so nothing unconfirmed stays after a restart. */
  liveOn(page: string): Pick<RoomState, "live"> {
    const live = [...this.pending].filter(([, x]) => x.page === page).map(([id, x]): [string, number] => [id, x.at]);
    return live.length ? { live } : {};
  }

  async sync(): Promise<void> {
    if (this.gone) return;
    if (this.running) return void (this.again = true);
    this.running = true;
    this.again = false;
    clearTimeout(this.timer);
    this.timer = 0;
    try {
      await this.ready;
      const work = async () => {
        for (let i = 0; i < 8 && !this.gone; i++) {
          await this.pull();
          if (await this.push()) break;
        }
      };
      // two tabs must not send the same thing twice
      if (navigator.locks) await navigator.locks.request(`meganotes-room-${this.room.id}`, work);
      else await work();
      this.problem = null;
      // after a restart it is asked for again: the address may have changed
      if (wants(this.room.id) && !this.subscribed) void this.notify().then(() => connect(), () => {});
      note();
    } catch (e) {
      this.problem = e instanceof RoomError ? e.problem : "server";
      if (!(e instanceof RoomError)) console.error("Gemeinsames Heft:", e);
      this.dirty = "all";
      this.dirtyCards = this.dirtyExam = true;
    } finally {
      this.running = false;
      this.show();
    }
    if (this.again) this.soon();
  }

  async download(name: string) {
    const r = await call(`${this.keys.vault}/${name}`, {}, [404]);
    if (r.status === 404) return null;
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = new Uint8Array(await r.arrayBuffer());
    } catch {
      throw new RoomError("offline");
    }
    return { rev: Number(r.headers.get("x-rev")), plain: await open(this.keys, name, bytes, MAX_PLAIN) };
  }

  /** Reads a packet. What can't be understood is skipped, but its revision is remembered. */
  async read(name: string): Promise<{ state: RoomState; value: Rec | null } | null> {
    const got = await this.download(name).then(
      (x) => (this.failed.delete(name), x),
      (e) => {
        if (e instanceof RoomError) throw e;
        // A wrong key or a newer version stays that way. Anything else may just be this device having
        // a bad moment: skipping the packet then would mean writing over what the others have done.
        const tries = (this.failed.get(name) ?? 0) + 1;
        this.failed.set(name, tries);
        if (!(e instanceof TooNew || (e as DOMException)?.name === "OperationError") && tries < 4) throw new RoomError("server");
        return { rev: -1, plain: null };
      },
    );
    if (!got) return null;
    const blank: RoomState = { key: `${this.room.id}/${name}`, room: this.room.id, name, rev: got.rev, kind: "?", id: "" };
    if (!got.plain) return { state: blank, value: null };
    let e: Envelope;
    try {
      e = unpack(got.plain) as Envelope;
      if (cleanIds([e.id]).length !== 1 || (await nameFor(this.keys, e.kind, e.id)) !== name) throw new Error();
    } catch {
      return { state: blank, value: null };
    }
    const state = { ...blank, kind: e.kind, id: e.id, by: cleanIds([e.by])[0], tags: cleanTags(e.tags) };
    const v = (e.value ?? {}) as Record<string, unknown>;
    let value: Rec | null = null;
    if (e.kind === "page") value = rec(cleanPage(unpackPage({ ...(v as unknown as Page), id: e.id, notebookId: this.room.id, strokes: Array.isArray(v.strokes) ? (v.strokes as Stroke[]) : [] })) ?? null);
    else if (e.kind === "card") {
      const c = cleanCard({ ...v, id: e.id, notebookId: this.room.id });
      const image = v.image instanceof Blob && v.image.size < 2e7 ? new Blob([v.image], { type: cleanType(v.image.type) }) : undefined;
      value = c && card(image ? { ...c, image } : c);
    } else if (e.kind === "member") value = { id: e.id, name: cleanName(v.name) || "Jemand" };
    else if (e.kind === "part") value = rec(cleanPart(v));
    else if (e.kind === "exam" && e.id === this.room.id) {
      const x = cleanExam({ ...v, id: e.id });
      value = x && examOf(x);
    } else if (e.kind === "notebook" && e.id === this.room.id) {
      const color = typeof v.cover === "string" && /^#[0-9a-f]{6}$/i.test(v.cover) ? v.cover : "#2f4b7c";
      value = { id: e.id, title: String(v.title ?? "").slice(0, 300) || "Heft", cover: color, pageIds: [...new Set(cleanIds(v.pageIds))].slice(0, 5000) };
    } else if (e.kind === "file") {
      const d = await db();
      const size = Number(v.size);
      const parts = Number(v.parts);
      if (!(size >= 0 && size < 4e8 && parts >= 0 && parts <= 100)) return { state, value: null };
      if (!(await d.getKey("files", e.id))) {
        const list: Blob[] = [];
        for (let i = 0; i < parts; i++) {
          const c = await this.download(await packetName(this.keys, "c", `${e.id}#${i}`));
          if (!c) return null;
          list.push(new Blob([c.plain]));
        }
        await d.put("files", { id: e.id, name: "", type: cleanType(v.type), data: new Blob(list, { type: cleanType(v.type) }) });
      }
      value = { id: e.id };
    }
    return { state, value };
  }

  async pull(): Promise<void> {
    const l = (await (await call(`${this.keys.vault}?since=${this.cursor}`)).json()) as { rev: number; items: { n: string; r: number; d: 0 | 1 }[] };
    setAccount({ maySend: true });
    if (l.rev < this.cursor) {
      // the server was set back: compare everything anew
      this.states.clear();
      this.cursor = 0;
      this.dirty = "all";
      this.dirtyCards = this.dirtyExam = true;
      const d = await db();
      const tx = d.transaction("roomState", "readwrite");
      for (const k of await tx.store.index("byRoom").getAllKeys(this.room.id)) void tx.store.delete(k);
      await tx.done;
      return this.pull();
    }
    const news = l.items.filter((i) => i.n[0] === "r" && i.r > (this.states.get(i.n)?.rev ?? 0));
    const got: { state: RoomState; value: Rec | null }[] = [];
    const queue = news.filter((i) => !i.d);
    await Promise.all(
      [1, 2, 3, 4].map(async () => {
        for (let i; (i = queue.shift()); ) {
          const r = await this.read(i.n);
          if (r) got.push({ ...r, state: { ...r.state, rev: Math.max(r.state.rev, i.r) } });
        }
      }),
    );
    for (const i of news) {
      const s = this.states.get(i.n);
      if (i.d && s) got.push({ state: { ...s, rev: i.r, gone: true, base: undefined }, value: null });
    }
    if (got.length) await this.take(got);
    if (l.rev !== this.cursor) {
      this.cursor = l.rev;
      await this.mark();
    }
  }

  mark = async () => void (await (await db()).put("roomState", { key: `${this.room.id}/cursor`, room: this.room.id, name: "cursor", kind: "", id: "", rev: this.cursor, at: this.lookedAt }));

  /** Puts what others have done into the database, together with what was done here. */
  async take(got: { state: RoomState; value: Rec | null }[]) {
    await calm();
    const wrote = new Set<string>();
    const joined: Person[] = [];
    await applyRemote(own(async () => {
      const changes: RemoteChange[] = [];
      const id = this.room.id;
      const tx = (await db()).transaction(["notebooks", "pages", "cards", "exams", "roomState", "bin"], "readwrite");
      const now = Date.now();
      const states: RoomState[] = [];
      try {
        const pages = tx.objectStore("pages"),
          cards = tx.objectStore("cards"),
          nbs = tx.objectStore("notebooks");
        const nb = await nbs.get(id);
        if (!nb) return [];
        const order = ["file", "member", "part", "exam", "card", "page", "notebook"];
        let after = nb;
        let edited = false;
        /** pages the others deleted while they were changed here */
        const keep: string[] = [];
        for (const { state, value } of got.sort((a, b) => order.indexOf(a.state.kind) - order.indexOf(b.state.kind))) {
          const old = this.states.get(state.name);
          let base = looseBase(old);
          if (value) {
            const live = (v: Rec) => (state.kind === "page" ? this.withPending(state.id, v)! : v);
            const tries = (await tx.objectStore("roomState").get(sentKey(id, state.name)))?.tries?.filter((x) => !old?.tags?.includes(x.tag)) ?? [];
            base = common(base, old?.tags, tries.map((x) => ({ ...x, base: live(looseBase({ ...state, base: x.base })!) })), state.tags, live(value));
          }
          const others = state.by !== this.room.member;
          // can't be understood: what was known about it stays known
          if (state.kind === "?" && old) {
            states.push({ ...old, rev: Math.max(old.rev, state.rev) });
            continue;
          }
          const next: RoomState = { ...state, at: now };
          states.push(next);
          if (state.kind === "member" && value) {
            next.base = value;
            if (!old && others) joined.push({ id: state.id, name: String(value.name) });
          } else if (state.kind === "part") next.base = value ?? undefined;
          else if (state.kind === "exam" && value) {
            next.base = value;
            const exams = tx.objectStore("exams");
            const mine = (await exams.getAll()).find((x) => x.group === id);
            if (mine) {
              const m = merge("exams", base, examOf(mine), value);
              if (!same(m, value)) this.dirtyExam = true;
              if (same(m, examOf(mine))) continue;
              const full = { ...mine, title: String(m.title), day: String(m.day), plan: m.day === mine.day ? mine.plan : mine.plan.filter((s) => s.done) };
              void exams.put(full);
              changes.push({ store: "exams", id: mine.id, before: rec(mine), after: rec(full) });
            } else if (!old && !this.room.kill) {
              // new to the group: the exam appears here, too (the same on all own devices)
              const full: Exam = { id, title: String(value.title), day: String(value.day), folderIds: [], notebookIds: [id], topics: "", group: id, plan: [], createdAt: now };
              void exams.put(full);
              changes.push({ store: "exams", id, after: rec(full) });
            }
          } else if (state.kind === "file") next.base = value ?? undefined;
          else if (state.kind === "page") {
            const raw = await pages.get(state.id);
            if (raw && raw.notebookId !== id) continue; // the name is taken by a page of another notebook
            const mine = raw && unpackPage(raw);
            const l = mine && pageOf(mine);
            if (!value) {
              if (!state.gone || !mine || !l) continue;
              if (base && sameContent("page", rec(l), base)) {
                const b = binned(raw, nb.pageIds.indexOf(state.id));
                if (b) void tx.objectStore("bin").put(b);
                void pages.delete(state.id);
                changes.push({ store: "pages", id: state.id, before: rec(mine) });
              } else keep.push(state.id);
              continue;
            }
            let r = pageOf(value as unknown as Page);
            // a stroke seen live may be missing in a packet that was made before it
            for (const [s, x] of this.pending) if (x.page === state.id && r.strokes.some((y) => y.id === s)) this.pending.delete(s);
            r = this.withPending(state.id, rec(r)) as unknown as Page;
            next.base = rec(packPage(r));
            Object.assign(next, this.liveOn(state.id));
            if (!mine || !l) {
              if (base && !same(base, r)) this.touch(state.id);
              void pages.put(packPage(r));
              changes.push({ store: "pages", id: r.id, after: rec(r) });
            } else {
              // someone may have sent a stroke along that was already taken back here
              const have = new Set([...l.strokes, ...((base as unknown as Page | null)?.strokes ?? [])].map((x) => x.id));
              const back = [...this.shown.values()].filter((x) => x.page === state.id && !have.has(x.stroke.id)).map((x) => x.stroke);
              const known = base && back.length ? rec({ ...base, strokes: [...(base.strokes as Stroke[]), ...back] }) : base;
              const m = merge("pages", known, rec(l), rec(r)) as unknown as Page;
              if (!sameContent("page", rec(m), rec(r))) this.touch(state.id);
              if (sameContent("page", rec(m), rec(l))) continue;
              const full = adopt(mine, l, m, r.updatedAt);
              const tapes = new Map((mine.items ?? []).map((x) => [x.id, x]));
              full.items = full.items?.map((x) => (x.type === "tape" && (tapes.get(x.id) as { open?: boolean })?.open ? { ...x, open: true } : x));
              void pages.put(packPage(full));
              changes.push({ store: "pages", id: r.id, before: rec(mine), after: rec(full) });
            }
            edited = true;
            if (others && state.by) wrote.add(state.by);
          } else if (state.kind === "card") {
            const mine = await cards.get(state.id);
            if (mine && mine.notebookId !== id) continue;
            if (!value) {
              if (state.gone && mine && base && same(card(mine), base)) {
                void cards.delete(state.id);
                changes.push({ store: "cards", id: state.id, before: rec(mine) });
              } else if (mine) this.dirtyCards = true;
              continue;
            }
            next.base = value;
            const m = mine ? merge("cards", base, card(mine), value) : value;
            if (mine && !same(m, value)) this.dirtyCards = true;
            const { image: _i, imageSide: _s, hint: _h, ...rest } = (mine ?? { notebookId: id, due: now, interval: 0, ease: 2.5, reps: 0 }) as Card;
            const full = { ...rest, ...m } as unknown as Card;
            if (mine && same(mine, full)) continue;
            void cards.put(full);
            changes.push({ store: "cards", id: state.id, before: mine && rec(mine), after: rec(full) });
          } else if (state.kind === "notebook" && value) {
            const there: string[] = [];
            for (const p of value.pageIds as string[]) if ((await pages.get(p))?.notebookId === id) there.push(p);
            next.base = { ...value, pageIds: there };
            const was = (base?.pageIds as string[]) ?? [];
            const baseIds: string[] = [];
            for (const p of was) {
              // deleted there, but written on here: it stays
              const s = [...this.states.values()].find((x) => x.kind === "page" && x.id === p);
              const b = looseBase(s);
              const mine = !there.includes(p) && nb.pageIds.includes(p) ? await pages.get(p) : null;
              if (!(mine && b && !sameContent("page", rec(pageOf(unpackPage(mine))), b))) baseIds.push(p);
            }
            const m = merge("notebooks", base && { ...base, updatedAt: 0 }, { ...book(nb), updatedAt: 1 }, { ...next.base, updatedAt: 0 });
            after = { ...after, title: String(m.title), cover: String(m.cover), pageIds: mergeOrder(baseIds, nb.pageIds, there) };
          }
        }
        for (const p of keep) if (!after.pageIds.includes(p)) after = { ...after, pageIds: [...after.pageIds, p] };
        const own = pagesLost(after, changes);
        if (own) after = { ...after, pageIds: own };
        if (edited || after !== nb) {
          if (edited) after = { ...after, updatedAt: Math.max(now, nb.updatedAt) };
          void nbs.put(after);
          changes.push({ store: "notebooks", id, before: rec(nb), after: rec(after) });
        }
        for (const s of states) {
          void tx.objectStore("roomState").put(s);
          void tx.objectStore("roomState").delete(sentKey(id, s.name));
        }
        await tx.done;
        for (const s of states) this.states.set(s.name, s);
      } catch (e) {
        try {
          tx.abort();
        } catch {
          /* already over */
        }
        await tx.done.catch(() => {});
        throw e;
      }
      return changes;
    }));
    if (this.opened) this.look();
    this.show();
    const now = Date.now();
    // (not when everything is new because this person has just joined)
    if (this.cursor && (joined.length || (wrote.size && !this.opened && !this.people.size && now - this.told > 10 * 60_000))) {
      this.told = now;
      const nb = await getNotebook(this.room.id);
      if (nb && !nb.trashedAt) tell({ room: nb.id, title: nb.title, who: joined[0]?.name ?? this.nameOf([...wrote][0]), by: joined[0]?.id ?? [...wrote][0], kind: joined.length ? "joined" : "wrote" });
    }
  }

  touch(page: string) {
    if (this.dirty !== "all") this.dirty.add(page);
  }

  async upload(name: string, base: number, body: Uint8Array<ArrayBuffer> | null): Promise<number | null> {
    const r = await call(`${this.keys.vault}/${name}`, { method: "PUT", body, headers: { "x-base": String(base), "content-type": "application/octet-stream", ...(body ? {} : { "x-deleted": "1" }) } }, [409]);
    return r.status === 409 ? null : (await r.json()).rev;
  }

  /** Returns false if someone else was faster. */
  async put(kind: Envelope["kind"], id: string, value: Rec | null, state?: RoomState): Promise<boolean> {
    const name = await nameFor(this.keys, kind, id);
    state ??= this.states.get(name);
    const page = kind === "page" ? value : null;
    // what was only seen live is sent by whoever wrote it, and by nobody else
    if (page) value = rec({ ...page, strokes: (page.strokes as Stroke[]).filter((s) => !this.pending.has(s.id)) });
    let base = value && (kind === "page" ? rec(packPage(value as unknown as Page)) : value);
    const tag = uid().slice(0, 8);
    const tags = [...(state?.tags ?? []), tag].slice(-MARKS);
    const packet = base && (await seal(this.keys, name, await pack({ kind, id, by: this.room.member, value: base, tags } satisfies Envelope)));
    const key = sentKey(this.room.id, name);
    const watched = ["page", "card", "notebook", "exam"].includes(kind);
    if (watched && base && !this.gone) {
      const tx = (await db()).transaction("roomState", "readwrite");
      const tries = [...((await tx.store.get(key))?.tries ?? []).slice(-2), { tag, base }];
      void tx.store.put({ key, room: this.room.id, name: key, rev: 0, kind: SENT, id, tries });
      await tx.done;
    }
    const rev = await this.upload(name, state?.rev ?? 0, packet);
    if (rev === null) return false;
    if (page) {
      // what was left out and isn't "only seen" any more has not been sent: it must not count as known
      const sent = new Set((value!.strokes as Stroke[]).map((x) => x.id));
      const strokes = (page.strokes as Stroke[]).filter((x) => sent.has(x.id) || this.pending.has(x.id));
      if (strokes.length < (page.strokes as Stroke[]).length) this.touch(id), (this.again = true);
      base = rec(packPage(this.withPending(id, { ...page, strokes }) as unknown as Page));
    }
    const s: RoomState = { key: `${this.room.id}/${name}`, room: this.room.id, name, rev, kind, id, by: this.room.member, at: Date.now(), tags, ...(base ? { base } : { gone: true }), ...(kind === "page" && base ? this.liveOn(id) : {}) };
    this.states.set(name, s);
    for (let last: RoomState | undefined; !this.gone && last !== this.states.get(name); ) {
      const tx = (await db()).transaction("roomState", "readwrite");
      void tx.store.put((last = this.states.get(name)!));
      if (watched) void tx.store.delete(key);
      await tx.done;
    }
    return true;
  }

  async push(): Promise<boolean> {
    const d = await db();
    const nb = await d.get("notebooks", this.room.id);
    if (!nb || nb.trashedAt || this.gone) return true;
    const by = new Map([...this.states.values()].map((s) => [`${s.kind}/${s.id}`, s]));
    let clean = true;
    const me = { id: this.room.member, name: getMe()?.name ?? "Jemand" };
    const mine = by.get(`member/${me.id}`);
    if (!mine?.base || mine.base.name !== me.name) {
      clean = (await this.put("member", me.id, me)) && clean;
      if (clean && !mine && !this.room.kill) this.ring("joined");
    }

    if (this.dirtyExam) {
      this.dirtyExam = false;
      const e = (await d.getAll("exams")).find((x) => x.group === nb.id);
      const was = { exam: by.get(`exam/${nb.id}`), part: by.get(`part/${me.id}`) };
      if (e && !(was.exam?.base && same(was.exam.base, examOf(e))) && !(await this.put("exam", nb.id, examOf(e), was.exam))) clean = false;
      if (e ? !(was.part?.base && same(was.part.base, partOf(e))) : was.part?.base) clean = (await this.put("part", me.id, e ? partOf(e) : null, was.part)) && clean;
      if (!clean) this.dirtyExam = true;
    }

    const todo = this.dirty === "all" ? nb.pageIds : nb.pageIds.filter((p) => (this.dirty as Set<string>).has(p) || !by.has(`page/${p}`));
    this.dirty = new Set();
    for (const id of todo) {
      const raw = await d.get("pages", id);
      if (!raw) continue;
      const p = pageOf(unpackPage(raw));
      const s = by.get(`page/${id}`);
      const base = looseBase(s);
      // shown at once, but saved a little later: not in the database yet doesn't mean undone
      this.undone(pendingPage(id) ?? p);
      for (const x of p.strokes) if (this.pending.get(x.id)?.rubbed) this.pending.get(x.id)!.rubbed = false; // brought back
      if (base && sameContent("page", base, rec(p))) continue;
      for (const f of filesOf([p])) if (!by.has(`file/${f}`) && !(await this.putFile(f))) clean = false;
      if (!(await this.put("page", id, rec(p), s))) {
        clean = false;
        this.touch(id);
      } else if (s) this.ring("wrote"); // (not when everything is sent for the first time)
    }
    if (this.dirtyCards) {
      this.dirtyCards = false;
      const cards = await d.getAllFromIndex("cards", "byNotebook", nb.id);
      for (const c of cards) {
        const s = by.get(`card/${c.id}`);
        if (s?.base && same(s.base, card(c))) continue;
        if (!(await this.put("card", c.id, card(c), s))) clean = false;
      }
      const have = new Set(cards.map((c) => c.id));
      for (const s of by.values()) if (s.kind === "card" && !s.gone && s.base && !have.has(s.id) && !(await this.put("card", s.id, null, s))) clean = false;
      if (!clean) this.dirtyCards = true;
    }
    const n = by.get(`notebook/${nb.id}`);
    // pages that couldn't be sent yet must not be listed either
    if (clean && !(n?.base && same(n.base, book(nb)))) clean = await this.put("notebook", nb.id, book(nb), n);
    // deleted here: only after nobody's list contains them any more
    if (clean)
      for (const s of by.values())
        if (s.kind === "page" && !s.gone && s.base && !nb.pageIds.includes(s.id) && !(await d.getKey("pages", s.id)) && !(await this.put("page", s.id, null, s))) clean = false;
    return clean;
  }

  /** Those who have closed the app get a message; the server sees to it that it's not too many. */
  ring(kind: "wrote" | "joined") {
    if (kind === "wrote" && Date.now() - this.rang < 10 * 60_000) return;
    this.rang = Date.now();
    void call(`${this.keys.vault}/ring`, { method: "POST", body: JSON.stringify({ member: this.room.member, kind }) }).catch(() => (this.rang = 0));
  }

  /** Messages for this notebook on this device, or none. */
  notify() {
    // one after the other: starting up and tapping the bell may come at the same time
    return (this.asking = this.asking.catch(() => {}).then(() => this.ask()));
  }
  asking: Promise<void> = Promise.resolve();
  async ask() {
    const want = wants(this.room.id);
    if (want === this.subscribed || this.gone) return;
    await this.ready;
    const path = `${this.keys.vault}/push`;
    if (want) {
      const { key } = (await (await call(path)).json()) as { key: string };
      await call(path, { method: "PUT", body: JSON.stringify({ ...(await subscription(key)), member: this.room.member }) });
    } else await this.unsubscribe();
    this.subscribed = want;
  }
  async unsubscribe() {
    const endpoint = await oldSubscription();
    if (endpoint) await call(`${this.keys.vault}/push`, { method: "DELETE", body: JSON.stringify({ endpoint }) }, [404]);
  }

  async putFile(id: string) {
    const file = await (await db()).get("files", id);
    if (!file) return true;
    const parts = Math.ceil(file.data.size / CHUNK);
    for (let i = 0; i < parts; i++) {
      const name = await packetName(this.keys, "c", `${id}#${i}`);
      const plain = new Uint8Array(await file.data.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer());
      await this.upload(name, 0, await seal(this.keys, name, plain, false)); // already there: fine, files never change
    }
    return this.put("file", id, { id, type: file.type, size: file.data.size, parts });
  }

  // ---------------------------------------------------------------- live

  /** The notebook is on screen. */
  enter(page: string | null) {
    this.opened = true;
    this.page = page;
    this.look();
    void this.ready.then(() => void (this.opened && this.hello())).catch(() => {});
    this.soon(0);
  }

  look() {
    this.lookedAt = Date.now();
    void this.ready.then(this.mark).catch(() => {});
    this.show();
  }

  leaveScreen() {
    if (!this.opened) return;
    void this.say({ bye: true });
    this.look();
    this.opened = false;
    this.show();
    this.soon(0);
  }

  /** `keep`: people who come later hear it, too */
  async say(m: Record<string, unknown>, keep = false) {
    if (!line.open) return;
    const body = await seal(this.keys, LIVE, await pack({ p: this.room.member, c: client, n: getMe()?.name ?? "Jemand", ...m }));
    if (body.length > 60_000) return;
    await fetch(`./api/room/${this.keys.vault}/live`, { method: "POST", keepalive: true, body, headers: { "x-client": client, "content-type": "application/octet-stream", ...(keep ? { "x-keep": "1" } : {}) } }).catch(() => {});
  }

  hello() {
    this.said = Date.now();
    return this.say({ g: this.page }, true);
  }

  at(page: string | null) {
    if (page === this.page) return;
    this.page = page;
    void this.hello();
  }

  /** A stroke was finished here: the others see it at once. */
  drew(page: Page, stroke: Stroke) {
    if (!line.open || !this.people.size) return;
    this.drewAt = Date.now();
    const clean = bare({ ...page, strokes: [stroke], items: [] });
    this.shown.set(stroke.id, { page: page.id, stroke: clean.strokes[0], at: this.drewAt });
    void this.say({ g: page.id, s: packPage(clean).strokes[0] });
  }

  /** Own strokes that were shown and are gone again (or back): the others hear it at once. */
  undone(page: Page) {
    if (!this.shown.size) return;
    const there = new Set(page.strokes.map((x) => x.id));
    const gone: string[] = [];
    for (const [x, v] of this.shown) {
      if (v.page === page.id && there.has(x) === !!v.undone) {
        v.undone = !v.undone;
        if (v.undone) gone.push(x);
      }
      if (Date.now() - v.at > 60_000) this.shown.delete(x);
    }
    if (gone.length) void this.say({ g: this.page, d: page.id, x: gone });
  }

  async hear(data: string) {
    let m: Record<string, unknown>;
    try {
      const plain = await open(this.keys, LIVE, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), 2_000_000);
      m = unpack(plain) as Record<string, unknown>;
    } catch {
      return;
    }
    const id = cleanIds([m.p])[0],
      c = cleanIds([m.c])[0];
    if (!id || !c) return;
    const page = cleanIds([m.g])[0] ?? null;
    if (m.bye) this.people.delete(c);
    else {
      const old = this.people.get(c);
      const now = Date.now();
      const name = cleanName(m.n) || "Jemand";
      this.people.set(c, { id, client: c, name, page, ink: m.s ? now : (old?.ink ?? 0), seen: now });
      if (!old && id !== this.room.member && now - (this.greeted.get(id) ?? 0) > 20 * 60_000) {
        this.greeted.set(id, now);
        const nb = await getNotebook(this.room.id);
        if (nb && !nb.trashedAt) tell({ room: nb.id, title: nb.title, who: name, by: id, kind: "here" });
      }
      if (m.s) setTimeout(() => this.show(), WRITING + 100);
    }
    this.show();
    if (m.s && page) await this.ink(page, m.s);
    if (Array.isArray(m.x)) await this.unink(cleanIds([m.d])[0], new Set(cleanIds(m.x)));
  }

  /** `arrived`: the stroke this is about, if one is being added. */
  async live(pageId: string, change: (p: Page) => Page | null, arrived?: Stroke) {
    await calm();
    await applyRemote(own(async () => {
      const tx = (await db()).transaction(["pages", "roomState"], "readwrite");
      const page = await tx.objectStore("pages").get(pageId);
      const state = [...this.states.values()].find((x) => x.kind === "page" && x.id === pageId);
      if (!page || page.notebookId !== this.room.id || !state?.base) return [];
      const before = unpackPage(page);
      const changed = change(before);
      // Nothing to add: its packet was taken in just before, or it was written here and the own
      // message came back after a restart. Or it was taken back while this was waiting.
      if (!changed || (arrived && this.taken.has(arrived.id))) return [];
      // Only now, together with the page. A moment earlier, a stroke of one's own could be left out
      // of a packet that is just being made, although it is nobody else's.
      if (arrived) this.pending.set(arrived.id, { page: pageId, stroke: arrived, at: Date.now() });
      const after = { ...changed, updatedAt: Date.now() };
      const base = unpackPage(state.base as unknown as Page);
      const { live: _live, ...rest } = state;
      const next: RoomState = { ...rest, base: rec(packPage(change(base) ?? base)), ...this.liveOn(pageId) };
      void tx.objectStore("pages").put(packPage(after));
      void tx.objectStore("roomState").put(next);
      // at once: something may be sent at the same time, and must neither overwrite this nor be overwritten
      this.states.set(next.name, next);
      await tx.done.catch((e) => {
        if (this.states.get(next.name) === next) this.states.set(next.name, state);
        if (arrived) this.pending.delete(arrived.id);
        throw e;
      });
      return [{ store: "pages", id: pageId, before: rec(before), after: rec(after) }];
    }));
  }

  /** A stroke that is in no packet yet. It counts as theirs, so it is never sent from here. */
  async ink(pageId: string, raw: unknown) {
    let stroke: Stroke | null = null;
    try {
      stroke = cleanStroke(unpackPage({ strokes: [raw as Stroke] } as Page).strokes[0]) ?? null;
    } catch {
      /* it will come with the packet */
    }
    if (!stroke || this.pending.size > 2000 || this.taken.has(stroke.id)) return;
    const s = stroke;
    const add = (p: Page) => (p.strokes.some((x) => x.id === s.id) ? null : { ...p, strokes: [...p.strokes, s] });
    const base = looseBase([...this.states.values()].find((x) => x.kind === "page" && x.id === pageId)) as unknown as Page | null;
    if (!base || !add(base)) return; // the packet was faster
    await this.live(pageId, add, s);
  }

  /** They took it back before it was in a packet. */
  async unink(pageId: string | undefined, ids: Set<string>) {
    for (const x of ids) if (this.taken.size < 5000) this.taken.set(x, Date.now());
    const mine = new Set([...ids].filter((x) => this.pending.get(x)?.page === pageId));
    if (!pageId || !mine.size) return;
    await this.drop(pageId, mine);
  }

  /**
   * Takes strokes away that were only seen live. Not while something is being sent: in between
   * they would look like strokes that were drawn here, and come back for everyone.
   */
  async drop(page: string, ids: Set<string>) {
    while (this.running) await new Promise((ok) => setTimeout(ok, 50));
    this.running = true;
    try {
      // a packet may have confirmed some of them meanwhile
      const left = new Set([...ids].filter((x) => this.pending.delete(x)));
      if (left.size) await this.live(page, (p) => (p.strokes.some((x) => left.has(x.id)) ? { ...p, strokes: p.strokes.filter((x) => !left.has(x.id)) } : null));
    } finally {
      this.running = false;
      if (this.again) this.soon();
    }
  }

  expiring = false;
  /** Takes away what was seen live but is in no packet, after asking the server once more. */
  async expire() {
    if (this.expiring) return;
    this.expiring = true;
    try {
      while (this.running) await new Promise((ok) => setTimeout(ok, 100));
      await this.sync();
      if (this.problem || this.gone) return;
      const late = new Map<string, Set<string>>();
      for (const [x, v] of this.pending) if (Date.now() - v.at > UNCONFIRMED) late.set(v.page, (late.get(v.page) ?? new Set()).add(x));
      for (const [page, ids] of late) {
        // Rubbed out here before its packet came: that has to be remembered, or it returns with the packet.
        const raw = await (await db()).get("pages", page);
        const there = new Set((pendingPage(page) ?? raw)?.strokes.map((x) => x.id));
        for (const x of ids) {
          const v = this.pending.get(x);
          if (raw && v && (v.rubbed = !there.has(x))) ids.delete(x);
        }
        if (ids.size) await this.drop(page, ids);
      }
    } finally {
      this.expiring = false;
    }
  }

  beat() {
    if (this.opened && Date.now() - this.said > 18_000) void this.hello();
    const now = Date.now();
    for (const [x, at] of this.taken) if (now - at > 5 * 60_000) this.taken.delete(x);
    // if it is real after all, it comes with the packet
    if (!this.problem && [...this.pending.values()].some((v) => !v.rubbed && now - v.at > UNCONFIRMED)) void this.expire().catch(() => {});
    let left = false;
    for (const [c, p] of this.people) if (now - p.seen > AWAY) (this.people.delete(c), (left = true));
    if (left) this.show();
  }

  stop() {
    this.gone = true;
    clearTimeout(this.timer);
    views.delete(this.room.id);
    notify();
  }
}

/** The list without pages whose content is no longer there (never empty). */
function pagesLost(nb: Notebook, changes: RemoteChange[]) {
  const gone = new Set(changes.filter((c) => c.store === "pages" && !c.after).map((c) => c.id));
  const left = nb.pageIds.filter((p) => !gone.has(p));
  return left.length !== nb.pageIds.length ? left : null;
}

// ------------------------------------------------------------------ all rooms

const rooms = new Map<string, Shared>();

/** Titles and names for the messages. */
let noting = 0;
function note() {
  if (!deviceName() || noting) return;
  noting = window.setTimeout(async () => {
    noting = 0;
    const all: Record<string, PushNote> = {};
    for (const s of rooms.values()) {
      const nb = s.keys && (await getNotebook(s.room.id));
      if (nb) all[s.keys.vault] = { id: nb.id, title: nb.title, names: Object.fromEntries((views.get(nb.id)?.members ?? []).map((m) => [m.id, m.name])) };
    }
    await leaveNote(all).catch(() => {});
  }, 500);
}

/** Turns the messages for a notebook on or off. Has to be called from a tap. */
export async function setPush(notebookId: string, on: boolean) {
  const s = rooms.get(notebookId);
  if (!s) return;
  if (on) await askPush(notebookId);
  else mutePush(notebookId);
  try {
    await s.notify();
  } catch (e) {
    if (on) mutePush(notebookId);
    throw e instanceof RoomError ? human(e) : new Error("Mitteilungen gehen auf diesem Gerät gerade nicht.");
  }
  note();
  void connect();
  // the others, too, if this is the first time
  if (on) for (const o of rooms.values()) if (o !== s) void o.notify().catch(() => {});
}

/** Others who use the same line, see spaces.ts; by the name of their room on the server. */
export interface Listener {
  hear: (data: string) => void;
  /** the line is there, or gone */
  open: (on: boolean) => void;
  /** closed for everybody */
  ended: () => void;
}
const listening = new Map<string, Listener>();
export function listenTo(vault: string, l: Listener) {
  listening.set(vault, l);
  void connect();
  if (line.open && line.key.includes(vault)) l.open(true);
}
export function stopListening(vault: string) {
  if (listening.delete(vault)) void connect();
}
/** Passes something on to everybody who is there right now. */
export async function sayTo(vault: string, body: Uint8Array<ArrayBuffer>, keep: boolean) {
  await fetch(`./api/room/${vault}/live`, { method: "POST", keepalive: true, body, headers: { "x-client": client, "content-type": "application/octet-stream", ...(keep ? { "x-keep": "1" } : {}) } }).catch(() => {});
}
/** The same requests with errors people understand. */
export const askRoom = (path: string, init?: RequestInit, allow?: number[]) => call(path, init, allow).catch((e) => Promise.reject(human(e)));
export const clientId = client;

/** One line for all shared notebooks, so the library knows who is working on them. */
const line = { es: null as EventSource | null, key: "", open: false, retry: 0 };

function hangUp() {
  line.es?.close();
  Object.assign(line, { es: null, key: "", open: false });
  clearTimeout(line.retry);
  listening.forEach((l) => l.open(false));
  for (const s of rooms.values()) {
    if (!s.people.size) continue;
    s.people.clear();
    s.show();
  }
}

async function connect() {
  const all = [...rooms.values()].filter((s) => s.problem !== "ended").sort((a, b) => Number(b.opened) - Number(a.opened) || b.room.createdAt - a.room.createdAt).slice(0, 30 - Math.min(listening.size, 10));
  await Promise.all(all.map((s) => s.ready.catch(() => {})));
  const more = [...listening.keys()].slice(0, 10);
  if (document.visibilityState !== "visible" || all.length + more.length === 0) return hangUp();
  // Safari counts the open line as part of the page, which would then never finish loading
  if (document.readyState !== "complete") return window.addEventListener("load", () => setTimeout(() => void connect()), { once: true });
  const device = deviceName();
  const key = [...all.map((s) => s.keys.vault), ...more].sort().join() + (device && `&push=${device}`);
  if (line.es && line.key === key) return;
  hangUp();
  const es = new EventSource(`./api/room/live?client=${client}&rooms=${key}`);
  Object.assign(line, { es, key });
  const on = (event: string, fn: (s: Shared, data: string) => void, also?: (l: Listener, data: string) => void) =>
    es.addEventListener(event, (e) => {
      const [, id, data] = /^(\S+) (.*)$/.exec((e as MessageEvent<string>).data) ?? [];
      const s = [...rooms.values()].find((x) => x.keys?.vault === id);
      if (line.es !== es) return;
      if (s) fn(s, data);
      const l = listening.get(id ?? "");
      if (l) also?.(l, data);
    });
  on("rev", (s) => s.soon(60));
  on("say", (s, data) => void s.hear(data).catch(() => {}), (l, data) => l.hear(data));
  on("end", (s) => s.soon(0), (l) => l.ended());
  es.onopen = () => {
    line.open = true;
    listening.forEach((l) => l.open(true));
    for (const s of rooms.values()) {
      if (s.opened) void s.hello();
      s.soon(0);
    }
  };
  es.onerror = () => {
    line.open = false;
    // after a refusal the browser gives up for good: try again by hand
    if (es.readyState !== EventSource.CLOSED || line.es !== es) return;
    hangUp();
    line.retry = window.setTimeout(() => void connect(), 10_000);
  };
}

async function reload() {
  const all = await (await db()).getAll("rooms");
  for (const r of all) {
    const have = rooms.get(r.id);
    if (have && have.room.code === r.code) continue;
    have?.stop();
    const s = new Shared(r);
    rooms.set(r.id, s);
    s.soon(500);
  }
  for (const [id, s] of rooms) {
    if (all.some((r) => r.id === id)) continue;
    s.stop();
    rooms.delete(id);
  }
  notify();
  void connect();
}

function examChanged(room: string) {
  const s = rooms.get(room);
  if (s) (s.dirtyExam = true), s.soon(1200);
}

let started = false;
export function startRooms() {
  if (started) return;
  started = true;
  void reload().catch(() => {});
  onRemoteChanges((c) => {
    if (mine.has(c)) return;
    if (c.some((x) => x.store === "rooms" || (x.store === "notebooks" && !x.after))) void reload();
    // from another device of the same person
    for (const x of c) {
      if (x.store === "exams") examChanged(String((x.after ?? x.before)?.group));
      const nb = x.store === "notebooks" ? x.id : (x.after ?? x.before)?.notebookId;
      const s = rooms.get(String(nb));
      if (!s) continue;
      if (x.store === "pages") s.touch(x.id);
      if (x.store === "cards") s.dirtyCards = true;
      s.soon(1500);
    }
  });
  onLocalChanges((nb, what) => {
    const s = rooms.get(nb);
    if (!s) return;
    if (what.page) s.touch(what.page);
    if (what.cards) s.dirtyCards = true;
    if (what.page) s.changed();
    else s.soon(1200);
  });
  onSaved((store) => store === "exams" && rooms.forEach((_, id) => examChanged(id)));
  const all = (fn: (s: Shared) => void) => rooms.forEach(fn);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") {
      all((s) => s.opened && void s.say({ bye: true }));
      return hangUp();
    }
    void connect();
    all((s) => s.soon(0));
  });
  window.addEventListener("online", () => (void connect(), all((s) => s.soon(0))));
  // in case the live line doesn't get through
  setInterval(() => document.visibilityState === "visible" && !line.open && all((s) => s.soon(0)), 45_000);
  setInterval(() => all((s) => s.beat()), 5000);
}

export const sharedRoom = (notebookId: string) => rooms.get(notebookId) ?? null;

const base = () => new URL("./", document.baseURI).href.split("#")[0];
export const roomLink = (code: string) => `${base()}#projekt=${code.match(/.{5}/g)!.join("-")}`;

const human = (e: unknown) => {
  if (!(e instanceof RoomError)) return e;
  if (e.problem === "signin") return new SignInNeeded();
  return new Error(PROBLEMS[e.problem]);
};
export const PROBLEMS: Record<NonNullable<RoomView["problem"]>, string> = {
  offline: "Keine Verbindung. Bist du online?",
  ended: "Dieses gemeinsame Heft gibt es nicht mehr.",
  full: "Dieses gemeinsame Heft ist zu groß.",
  signin: "Bitte melde dich mit deinem Zugangscode an.",
  server: "Das hat nicht geklappt. Bitte versuch es noch einmal.",
};

/** Opens a notebook for working together. */
export async function startRoom(notebookId: string): Promise<Room> {
  const have = rooms.get(notebookId);
  if (have) return have.room;
  await refreshAccount();
  if (!getAccount().maySend) throw new SignInNeeded();
  const room: Room = { id: notebookId, code: newCode(ROOM_CODE), kill: newCode(), member: uid(), createdAt: Date.now() };
  try {
    await call((await deriveKeys(room.code, SALT)).vault, { method: "POST", headers: { "x-kill": await sha(room.kill!) } });
  } catch (e) {
    throw human(e);
  }
  await (await db()).put("rooms", room);
  await reload();
  void rooms.get(notebookId)?.sync();
  return room;
}

export interface Invitation {
  code: string;
  title: string;
  cover: string;
  pages: number;
  notebookId: string;
  /** already taking part */
  mine: boolean;
}

/** What is behind an invitation. */
export async function peekRoom(code: string): Promise<Invitation> {
  const probe = new Shared({ id: "-", code, member: "-", createdAt: 0 });
  try {
    await probe.ready;
    const name = await nameFor(probe.keys, "notebook", "");
    let got = await probe.download(name);
    // The invitation can be faster than the notebook, which is still being sent. If the room has
    // ended, asking for its list says so.
    for (const end = Date.now() + 60_000; !got && Date.now() < end; got = await probe.download(name)) {
      await call(`${probe.keys.vault}?since=0`);
      await new Promise((ok) => setTimeout(ok, 1000));
    }
    setAccount({ maySend: true });
    const nb = got && (unpack(got.plain) as Envelope).value;
    const id = cleanIds([nb?.id])[0];
    if (!nb || !id) throw new RoomError(got ? "ended" : "server");
    return { code, notebookId: id, title: String(nb.title).slice(0, 300), cover: /^#[0-9a-f]{6}$/i.test(String(nb.cover)) ? String(nb.cover) : "#2f4b7c", pages: cleanIds(nb.pageIds).length, mine: rooms.get(id)?.room.code === code };
  } catch (e) {
    throw e instanceof RoomError ? human(e) : e instanceof DOMException ? new Error("Die Einladung ist beschädigt.") : e;
  } finally {
    probe.stop();
  }
}

export async function joinRoom(v: Invitation, folderId: string | null): Promise<string> {
  const id = v.notebookId;
  if (v.mine) return id;
  const d = await db();
  const had = await d.get("notebooks", id);
  const now = Date.now();
  // empty at first; the pages arrive with the first exchange
  if (!had) await d.put("notebooks", { id, title: v.title, cover: v.cover, pageIds: [], createdAt: now, updatedAt: now, folderId });
  else if (had.trashedAt) await changeNotebook(id, { trashedAt: null });
  await d.put("rooms", { id, code: v.code, member: uid(), createdAt: now });
  await reload();
  const s = rooms.get(id)!;
  await s.sync();
  const nb = await d.get("notebooks", id);
  if (!s.problem && nb?.pageIds.length) return id;
  const problem = s.problem ?? "server";
  if (!had) await forget(id, true);
  throw human(new RoomError(problem));
}

async function forget(id: string, notebook = false) {
  rooms.get(id)?.stop();
  rooms.delete(id);
  const tx = (await db()).transaction(["rooms", "roomState", "notebooks"], "readwrite");
  void tx.objectStore("rooms").delete(id);
  for (const k of await tx.objectStore("roomState").index("byRoom").getAllKeys(id)) void tx.objectStore("roomState").delete(k);
  if (notebook) void tx.objectStore("notebooks").delete(id);
  await tx.done;
}

/** Everyone keeps the notebook as it is now. `end` closes the room for all. */
export async function leaveRoom(id: string, end: boolean) {
  const s = rooms.get(id);
  if (!s) return;
  try {
    await s.ready;
    if (s.subscribed) await s.unsubscribe().catch(() => {});
    if (end) await call(s.keys.vault, { method: "DELETE", headers: { "x-kill": s.room.kill! } }, [404]);
    else {
      const me = [...s.states.values()].find((x) => x.kind === "member" && x.id === s.room.member);
      if (me) await s.put("member", s.room.member, null, me);
    }
  } catch (e) {
    if (!(e instanceof RoomError && e.problem === "ended")) throw human(e);
  }
  await forget(id);
  notify();
  void connect();
}

(window as unknown as { __rooms?: unknown }).__rooms = { sync: (id: string) => rooms.get(id)?.sync(), get: (id: string) => rooms.get(id), views: () => views };
