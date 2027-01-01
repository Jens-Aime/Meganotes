import { openDB, unwrap, type DBSchema, type IDBPDatabase, type IDBPObjectStore, type StoreNames } from "idb";
import type { Card, Exam, Lesson, Folder, Grade, Notebook, Page, Person, Point, Recording, Room, SavedElement, Session, StoredFile, Stroke, Template, Todo } from "./types";
import { A4 } from "./types";
import { calendarPages } from "../ink/calendar";
import { uid } from "./ids";
import { HISTORY_DAYS, HISTORY_MAX, thinOut, worthKeeping, type Kept } from "./history";
import { relink } from "./jump";
import { trackChanges } from "../sync/track";
import { tellWindows, watchWindows } from "./windows";
import { merge, type Rec, type Try } from "../sync/merge";

interface MegaDB extends DBSchema {
  notebooks: { key: string; value: Notebook };
  pages: { key: string; value: Page; indexes: { byNotebook: string } };
  files: { key: string; value: StoredFile };
  folders: { key: string; value: Folder };
  /** rendered page previews, so opening the library doesn't re-render every PDF */
  thumbs: { key: string; value: { id: string; key: string; url: string } };
  /** the person's own reusable drawings */
  elements: { key: string; value: SavedElement };
  /** audio recordings; while one is running, its sound is in audioChunks */
  audio: { key: string; value: Recording; indexes: { byNotebook: string } };
  audioChunks: { key: [string, number]; value: { id: string; n: number; data: Blob } };
  /** flashcards */
  cards: { key: string; value: Card; indexes: { byNotebook: string } };
  /** what the AI read in the handwriting of a page (key = page id) */
  ink: { key: string; value: { id: string; stamp: string; text: string } };
  /** text of each PDF page, for searching (key = file id) */
  texts: { key: string; value: { id: string; pages: string[] } };
  /** syncing, see sync/track.ts and sync/sync.ts */
  outbox: { key: string; value: { key: string; v: string } };
  bases: { key: string; value: { key: string; base: Rec | null; tries?: Try[] } };
  syncState: { key: string; value: SyncState };
  /** time spent learning, exams and things to do, see study.ts */
  sessions: { key: string; value: Session };
  exams: { key: string; value: Exam };
  todos: { key: string; value: Todo };
  lessons: { key: string; value: Lesson };
  grades: { key: string; value: Grade };
  /** who this person is for others, and the friends, see friends.ts */
  people: { key: string; value: Person };
  /** shared notebooks and what this device knows about their packets, see rooms.ts */
  rooms: { key: string; value: Room };
  roomState: { key: string; value: RoomState; indexes: { byRoom: string } };
  /** what a notebook looked like when it was last sent or received, see heft.ts */
  versions: { key: string; value: Version; indexes: { byNotebook: string } };
  /** deleted pages, only on this device, see TRASH_DAYS */
  bin: { key: string; value: Binned; indexes: { byNotebook: string } };
  /** earlier states of pages, only on this device, see history.ts */
  history: { key: [string, number]; value: Kept; indexes: { byNotebook: string } };
}

/** A deleted page (packed) and where it was. */
export interface Binned {
  id: string;
  notebookId: string;
  index: number;
  at: number;
  page: Page;
}
/** What to keep of a page that is being deleted; nothing if it was empty. */
export const binned = (page: Page, index: number): Binned | null =>
  page.strokes.length || page.items?.length || page.pdf ? { id: page.id, notebookId: page.notebookId, index: Math.max(0, index), at: Date.now(), page } : null;

export interface Version {
  id: string;
  notebookId: string;
  at: number;
  title: string;
  pageIds: string[];
  /** packed */
  pages: Page[];
}

/** What this device knows about a packet on the server. */
export interface SyncState {
  name: string;
  /** "store/id" */
  key: string;
  rev: number;
  /** fingerprint of the content that was sent last */
  hash?: string;
  gone?: boolean;
  /** pieces of a file and its size */
  parts?: number;
  size?: number;
  tags?: string[];
}
/** One packet of a shared notebook as it was when both sides last agreed. */
export interface RoomState {
  /** "room/name" */
  key: string;
  room: string;
  name: string;
  rev: number;
  kind: string;
  id: string;
  /** content on the server; pages are packed */
  base?: Rec;
  gone?: boolean;
  /** who changed it last and when it arrived here */
  by?: string;
  at?: number;
  /** strokes in `base` that were only seen live so far: id and when */
  live?: [string, number][];
  /** marks of this packet and those before it */
  tags?: string[];
  /** only in entries that say what is being sent */
  tries?: Try[];
}
export type MegaDatabase = IDBPDatabase<MegaDB>;

// Strokes are stored with their points packed into a Float32Array. Writing a full
// page is many times faster that way, so saving doesn't interrupt the pencil.
// Strokes never change once drawn, so each one is packed only once.
const packed = new WeakMap<Stroke, Stroke>();

export function packPage(p: Page): Page {
  return {
    ...p,
    strokes: p.strokes.map((s) => {
      let k = packed.get(s);
      if (!k) {
        k = { ...s, points: new Float32Array(s.points.flat()) as unknown as Point[] };
        packed.set(s, k);
      }
      return k;
    }),
  };
}

export function unpackPage(p: Page): Page {
  return {
    ...p,
    strokes: p.strokes.map((s) => {
      const raw = s.points as unknown;
      if (!(raw instanceof Float32Array)) return s; // saved by an older version
      const points: Point[] = [];
      for (let i = 0; i < raw.length; i += 3) points.push([raw[i], raw[i + 1], raw[i + 2]]);
      return { ...s, points };
    }),
  };
}

let dbp: Promise<IDBPDatabase<MegaDB>> | null = null;
let opened: IDBDatabase | null = null;

/** Safari can lose the connection while the app is in the background, not always saying so. */
function lost() {
  if (!opened) return false;
  try {
    opened.transaction("folders");
    return false;
  } catch (e) {
    return (e as DOMException).name === "InvalidStateError";
  }
}

let everOpen = false;
const STUCK = 6000;
/**
 * Safari sometimes never answers when the storage is opened right after the app was closed or
 * reloaded, and everything stays empty. Loading once more helps; nothing is on the screen yet.
 */
function wakeUp() {
  const first = dbp;
  first?.then(() => (everOpen = true), () => {});
  setTimeout(() => {
    if (everOpen || dbp !== first) return;
    try {
      const last = Number(sessionStorage.getItem("meganotes.wake") ?? 0);
      if (Date.now() - last < 60_000) return;
      sessionStorage.setItem("meganotes.wake", String(Date.now()));
    } catch {
      return; // without a memory of it this could go on forever
    }
    location.reload();
  }, STUCK);
}

export function db() {
  if (lost()) dbp = opened = null;
  if (!dbp) {
    const start = () => openDB<MegaDB>("meganotes", 13, {
      upgrade(d, oldVersion) {
        if (oldVersion < 1) {
          d.createObjectStore("notebooks", { keyPath: "id" });
          const pages = d.createObjectStore("pages", { keyPath: "id" });
          pages.createIndex("byNotebook", "notebookId");
          d.createObjectStore("files", { keyPath: "id" });
        }
        if (oldVersion < 2) d.createObjectStore("folders", { keyPath: "id" });
        if (oldVersion < 3) {
          d.createObjectStore("thumbs", { keyPath: "id" });
          d.createObjectStore("texts", { keyPath: "id" });
        }
        if (oldVersion < 4) {
          d.createObjectStore("elements", { keyPath: "id" });
          d.createObjectStore("audio", { keyPath: "id" }).createIndex("byNotebook", "notebookId");
          d.createObjectStore("audioChunks", { keyPath: ["id", "n"] });
          d.createObjectStore("cards", { keyPath: "id" }).createIndex("byNotebook", "notebookId");
          d.createObjectStore("ink", { keyPath: "id" });
        }
        if (oldVersion < 5) {
          d.createObjectStore("outbox", { keyPath: "key" });
          d.createObjectStore("bases", { keyPath: "key" });
          d.createObjectStore("syncState", { keyPath: "name" });
        }
        if (oldVersion < 6) d.createObjectStore("versions", { keyPath: "id" }).createIndex("byNotebook", "notebookId");
        if (oldVersion < 7) for (const s of ["sessions", "exams", "todos"] as const) d.createObjectStore(s, { keyPath: "id" });
        if (oldVersion < 8) {
          d.createObjectStore("rooms", { keyPath: "id" });
          d.createObjectStore("roomState", { keyPath: "key" }).createIndex("byRoom", "room");
        }
        if (oldVersion < 9) d.createObjectStore("lessons", { keyPath: "id" });
        if (oldVersion < 10) d.createObjectStore("grades", { keyPath: "id" });
        if (oldVersion < 11) d.createObjectStore("bin", { keyPath: "id" }).createIndex("byNotebook", "notebookId");
        if (oldVersion < 13) d.createObjectStore("people", { keyPath: "id" });
        if (oldVersion < 12) d.createObjectStore("history", { keyPath: ["id", "at"] }).createIndex("byNotebook", "notebookId");
      },
      // a newer version of the app wants to upgrade in another tab: let it
      blocking(_cur, _next, ev) {
        (ev.target as IDBDatabase).close();
        dbp = opened = null;
      },
      terminated() {
        dbp = opened = null;
      },
    });
    // right after the start it may not be ready yet
    const patient = (tries: number): Promise<IDBPDatabase<MegaDB>> =>
      start().catch(async (e) => {
        if (!tries || (e as DOMException)?.name === "VersionError") throw e;
        await new Promise((ok) => setTimeout(ok, 400));
        return patient(tries - 1);
      });
    dbp = patient(3).then((d) => {
      opened = unwrap(d);
      trackChanges(opened);
      tellWindows(opened);
      return d;
    });
    dbp.catch(() => (dbp = null));
    if (!everOpen) wakeUp();
  }
  return dbp;
}

/** One record as another device changed it. Pages are unpacked. */
export interface RemoteChange {
  store: string;
  id: string;
  before?: Rec;
  after?: Rec;
}

const remoteListeners = new Set<(c: RemoteChange[]) => void>();
export function onRemoteChanges(fn: (c: RemoteChange[]) => void) {
  remoteListeners.add(fn);
  return () => void remoteListeners.delete(fn);
}

const localListeners = new Set<(notebookId: string, what: { page?: string; cards?: boolean }) => void>();
/** Something in a notebook was saved on this device. */
export function onLocalChanges(fn: (notebookId: string, what: { page?: string; cards?: boolean }) => void) {
  localListeners.add(fn);
  return () => void localListeners.delete(fn);
}
export const localChange = (notebookId: string, what: { page?: string; cards?: boolean } = {}) => localListeners.forEach((l) => l(notebookId, what));

let applying: Promise<RemoteChange[]> | null = null;

/**
 * While changes from another device are being written, saving waits. What was about to be
 * saved was made from the old version, so afterwards it is merged instead of overwriting.
 */
export async function applyRemote(write: () => Promise<RemoteChange[]>, stored = false) {
  while (applying) await applying.catch(() => {});
  const run = write();
  applying = run;
  try {
    const changes = await run;
    for (const c of changes) {
      if (c.store !== "pages") continue;
      if (c.after) versions.set(c.id, c.after.updatedAt as number);
      else versions.delete(c.id);
    }
    if (!stored) void keepRemote(changes).catch(() => {});
    if (changes.length) remoteListeners.forEach((l) => l(changes));
  } finally {
    applying = null;
  }
}

/** Others can rub out what was written here; another window (`stored`) has seen to it itself. */
async function keepRemote(changes: RemoteChange[]) {
  for (const c of changes) {
    if (c.store !== "pages" || !c.before || !c.after) continue;
    const tx = (await db()).transaction("history", "readwrite");
    await keep(tx.store as unknown as HistoryStore, c.before as unknown as Page, c.after as unknown as Page, packPage);
    await tx.done;
  }
}

const readable = (c: RemoteChange, r?: Rec) => (r && c.store === "pages" ? (unpackPage(r as unknown as Page) as unknown as Rec) : r);
watchWindows((changes) => void applyRemote(async () => changes.map((c) => ({ ...c, before: readable(c, c.before), after: readable(c, c.after) })), true));

async function rebased<T extends { id: string }>(store: string, value: T): Promise<T> {
  while (applying) {
    const changes = await applying.catch(() => [] as RemoteChange[]);
    const c = changes.find((x) => x.store === store && x.id === value.id);
    if (c?.after) value = merge(store, c.before ?? null, value as unknown as Rec, c.after) as unknown as T;
    await null;
  }
  return value;
}

/** Ask the browser not to evict our data (important on iPad Safari). */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch {
    /* ignore */
  }
}

export async function listNotebooks(): Promise<Notebook[]> {
  const all = await (await db()).getAll("notebooks");
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getNotebook(id: string) {
  return (await db()).get("notebooks", id);
}

export async function saveNotebook(nb: Notebook) {
  await (await db()).put("notebooks", await rebased("notebooks", nb));
  localChange(nb.id);
}

/** Changes only this. A whole notebook from the screen could be older than what others have added since. */
export async function changeNotebook(id: string, part: Partial<Notebook>) {
  const tx = (await db()).transaction("notebooks", "readwrite");
  const now = await tx.store.get(id);
  if (now) void tx.store.put({ ...now, ...part });
  await tx.done;
  if (now) localChange(id);
}

export async function getPages(nb: Notebook): Promise<Page[]> {
  const d = await db();
  const pages = await Promise.all(nb.pageIds.map((id) => d.get("pages", id)));
  const found = pages.filter((p): p is Page => !!p);
  for (const p of found) versions.set(p.id, p.updatedAt);
  return found.map(unpackPage);
}

export async function getPage(id: string) {
  const p = await (await db()).get("pages", id);
  if (p) versions.set(id, p.updatedAt);
  return p && unpackPage(p);
}

export interface Face {
  width: number;
  height: number;
  paper: string;
}
const known = new Map<string, { stamp: string; face: Face | null }>();

/** The notebooks that start with a page of a PDF, by id. Reads a few at a time and keeps nothing of the ink. */
export async function getFaces(list: Notebook[]): Promise<Map<string, Face>> {
  const d = await db();
  const out = new Map<string, Face>();
  const queue = [...list];
  const worker = async () => {
    for (let nb; (nb = queue.shift()); ) {
      const id = nb.pageIds[0];
      if (!id) continue;
      const stamp = `${id}:${nb.updatedAt}`;
      let k = known.get(nb.id);
      if (k?.stamp !== stamp) {
        const p = await d.get("pages", id);
        k = { stamp, face: p?.pdf && !p.pdf.repeat ? { width: p.width, height: p.height, paper: p.paper } : null };
        known.set(nb.id, k);
      }
      if (k.face) out.set(nb.id, k.face);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out;
}

type HistoryStore = IDBPObjectStore<MegaDB, ArrayLike<StoreNames<MegaDB>>, "history", "readwrite">;

/** Before a page is overwritten; packing it is only worth it if it is really kept. */
async function keep(store: HistoryStore, old: Page, next: Page, pack = (p: Page) => p) {
  const now = Date.now();
  const times = (await store.getAllKeys(IDBKeyRange.bound([old.id, 0], [old.id, Infinity]))).map(([, at]) => at);
  if (!worthKeeping(old, next, times.at(-1), now)) return;
  void store.put({ id: old.id, at: old.updatedAt, notebookId: old.notebookId, page: pack(old) });
  for (const at of thinOut([...times, old.updatedAt], now)) void store.delete([old.id, at]);
}

/** Earlier states of a page, newest first. */
export async function listHistory(pageId: string): Promise<Page[]> {
  const all = await (await db()).getAll("history", IDBKeyRange.bound([pageId, 0], [pageId, Infinity]));
  return all.reverse().map((k) => unpackPage(k.page));
}

/** The stored version of each page this window knows (`updatedAt`). */
const versions = new Map<string, number>();
const TRIES = 12;

/**
 * Another window may have saved the same page a moment ago, and its message is still on the
 * way. Writing over that would bring back what was undone there, so this waits for the message.
 */
export async function savePage(p: Page) {
  let value = p;
  const off = onRemoteChanges((changes) => {
    for (const c of changes) if (c.store === "pages" && c.id === p.id && c.after) value = merge("pages", c.before ?? null, value as unknown as Rec, c.after) as unknown as Page;
  });
  try {
    for (let tries = 0; ; tries++) {
      while (applying) {
        await applying.catch(() => {});
        await null; // until everybody has been told
      }
      const tx = (await db()).transaction(["pages", "history"], "readwrite");
      const store = tx.objectStore("pages");
      const there = await store.get(p.id);
      const knew = versions.get(p.id);
      // (while closing there is no time to wait)
      if (there && knew !== undefined && there.updatedAt !== knew && document.visibilityState === "visible") {
        if (tries < TRIES) {
          await tx.done;
          await new Promise((ok) => setTimeout(ok, 80));
          continue;
        }
        // the message is lost: at least nothing that was written gets lost
        value = merge("pages", null, value as unknown as Rec, unpackPage(there) as unknown as Rec) as unknown as Page;
      }
      versions.set(p.id, value.updatedAt);
      try {
        if (there) await keep(tx.objectStore("history"), there, value);
        await store.put(packPage(value));
        await tx.done;
      } catch (e) {
        if (knew === undefined) versions.delete(p.id);
        else versions.set(p.id, knew);
        await tx.done.catch(() => {});
        throw e;
      }
      break;
    }
  } finally {
    off();
  }
  localChange(p.notebookId, { page: p.id });
}

/** The page stays in the bin for a while, as it is on the screen. */
export async function deletePage(page: Page, index: number) {
  const tx = (await db()).transaction(["pages", "bin"], "readwrite");
  const b = binned(packPage(page), index);
  if (b) void tx.objectStore("bin").put(b);
  void tx.objectStore("pages").delete(page.id);
  await tx.done;
}

/** Deleted pages of a notebook, last one first. */
export async function listBin(notebookId: string): Promise<Binned[]> {
  const d = await db();
  const there = new Set(await d.getAllKeysFromIndex("pages", "byNotebook", notebookId)); // brought back meanwhile
  return (await d.getAllFromIndex("bin", "byNotebook", notebookId))
    .filter((b) => !there.has(b.id))
    .sort((a, b) => b.at - a.at || a.index - b.index)
    .map((b) => ({ ...b, page: unpackPage(b.page) }));
}

export async function emptyBin(ids: string[]) {
  const tx = (await db()).transaction("bin", "readwrite");
  for (const id of ids) void tx.store.delete(id);
  await tx.done;
}

/** Permanently removes a notebook with everything that belongs only to it. */
export async function deleteNotebook(nb: Notebook) {
  const d = await db();
  const tx = d.transaction(["notebooks", "pages", "files", "thumbs", "texts", "ink", "audio", "audioChunks", "cards", "versions", "rooms", "roomState", "bin", "history"], "readwrite");
  const mine = new Set(nb.pageIds);
  const fileIds = new Set<string>();
  const stillUsed = new Set<string>();
  for (let c = await tx.objectStore("pages").openCursor(); c; c = await c.continue()) {
    const into = mine.has(c.value.id) ? fileIds : stillUsed; // copied pages share their PDF
    if (c.value.pdf) into.add(c.value.pdf.fileId);
    for (const it of c.value.items ?? []) if (it.type === "image") into.add(it.fileId);
  }
  for (const b of await tx.objectStore("bin").getAll()) {
    const into = b.notebookId === nb.id ? fileIds : stillUsed;
    if (b.page.pdf) into.add(b.page.pdf.fileId);
    for (const it of b.page.items ?? []) if (it.type === "image") into.add(it.fileId);
    if (b.notebookId === nb.id) void tx.objectStore("bin").delete(b.id);
  }
  for (const pid of nb.pageIds) {
    for (const store of ["pages", "thumbs", "ink"] as const) void tx.objectStore(store).delete(pid);
  }
  for (const f of fileIds) {
    if (stillUsed.has(f)) continue;
    void tx.objectStore("files").delete(f);
    void tx.objectStore("texts").delete(f);
  }
  for (const id of await tx.objectStore("audio").index("byNotebook").getAllKeys(nb.id)) {
    void tx.objectStore("audio").delete(id);
    void tx.objectStore("audioChunks").delete(IDBKeyRange.bound([id, 0], [id, Infinity]));
  }
  for (const id of await tx.objectStore("cards").index("byNotebook").getAllKeys(nb.id)) void tx.objectStore("cards").delete(id);
  for (const id of await tx.objectStore("versions").index("byNotebook").getAllKeys(nb.id)) void tx.objectStore("versions").delete(id);
  for (const key of await tx.objectStore("roomState").index("byRoom").getAllKeys(nb.id)) void tx.objectStore("roomState").delete(key);
  for (const key of await tx.objectStore("history").index("byNotebook").getAllKeys(nb.id)) void tx.objectStore("history").delete(key);
  if (await tx.objectStore("rooms").getKey(nb.id)) void tx.objectStore("rooms").delete(nb.id);
  void tx.objectStore("notebooks").delete(nb.id);
  await tx.done;
}

export const TRASH_DAYS = 30;
export const daysLeft = (deletedAt: number) => Math.max(1, Math.ceil(TRASH_DAYS - (Date.now() - deletedAt) / 86400000));

/** Empties what has been in the trash for more than TRASH_DAYS. */
export async function purgeTrash() {
  const limit = Date.now() - TRASH_DAYS * 86400000;
  for (const nb of await (await db()).getAll("notebooks")) {
    if (nb.trashedAt && nb.trashedAt < limit) await deleteNotebook(nb);
  }
  await emptyBin((await (await db()).getAll("bin")).filter((b) => b.at < limit).map((b) => b.id));
  const past = (await db()).transaction("history", "readwrite");
  const keys = (await past.store.getAllKeys()).sort((a, b) => b[1] - a[1]);
  keys.forEach((k, i) => (i >= HISTORY_MAX || k[1] < Date.now() - HISTORY_DAYS * 86400000) && void past.store.delete(k));
  await past.done;
}

const STRAY = "meganotes.stray";

/** Pages with writing that no notebook lists, for a day or longer, go back to the end of theirs. */
export async function bringBackStrays() {
  const d = await db();
  const notebooks = await d.getAll("notebooks");
  const listed = new Set(notebooks.flatMap((n) => n.pageIds));
  const stray = (await d.getAllKeys("pages")).filter((id) => !listed.has(id));
  if (!stray.length && !localStorage.getItem(STRAY)) return;
  // at first it may just be on its way from another device
  const known = JSON.parse(localStorage.getItem(STRAY) ?? "{}") as Record<string, number>;
  const now = Date.now();
  const since = Object.fromEntries(stray.map((id) => [id, known[id] ?? now]));
  for (const id of stray) {
    if (now - since[id] < 86400000) continue;
    const page = await d.get("pages", id);
    if (!page || !(page.strokes.length || page.items?.length)) continue;
    const tx = d.transaction("notebooks", "readwrite");
    const nb = await tx.store.get(page.notebookId);
    if (nb && !nb.pageIds.includes(id)) void tx.store.put({ ...nb, pageIds: [...nb.pageIds, id] });
    await tx.done;
  }
  localStorage.setItem(STRAY, JSON.stringify(since));
}

/** Adds pages (and the PDF they come from) to a notebook in one step. */
export async function addPages(nb: Notebook, pages: Page[], file?: StoredFile) {
  const d = await db();
  nb = await rebased("notebooks", nb);
  const tx = d.transaction(["notebooks", "pages", "files"], "readwrite");
  if (file) void tx.objectStore("files").put(file);
  for (const p of pages) void tx.objectStore("pages").put(packPage(p));
  void tx.objectStore("notebooks").put(nb);
  await tx.done;
  for (const p of pages) versions.set(p.id, p.updatedAt);
  for (const p of pages) localChange(nb.id, { page: p.id });
}

export async function listFolders(): Promise<Folder[]> {
  const all = await (await db()).getAll("folders");
  return all.sort((a, b) => a.name.localeCompare(b.name, "de"));
}

/**
 * Two devices can move and delete folders at the same time. Whatever would end up in a
 * folder that no longer exists, or in a circle, is shown at the top level.
 */
export function reachable(notebooks: Notebook[], folders: Folder[]) {
  const by = new Map(folders.map((f) => [f.id, { ...f }]));
  for (const f of by.values()) {
    const seen = new Set([f.id]);
    for (let p = f.parentId; p; p = by.get(p)?.parentId) {
      if (seen.has(p) || !by.has(p)) {
        if (p === f.parentId || seen.has(p)) f.parentId = null;
        break;
      }
      seen.add(p);
    }
  }
  return {
    folders: [...by.values()],
    notebooks: notebooks.map((n) => (n.folderId && !by.has(n.folderId) ? { ...n, folderId: null } : n)),
  };
}

export async function saveFolder(f: Folder) {
  await (await db()).put("folders", f);
}

/** Deletes a folder; its notebooks and subfolders move up one level. */
export async function deleteFolder(id: string) {
  const d = await db();
  const tx = d.transaction(["folders", "notebooks"], "readwrite");
  const folder = await tx.objectStore("folders").get(id);
  const parent = folder?.parentId ?? null;
  for (const nb of await tx.objectStore("notebooks").getAll()) {
    if (nb.folderId === id) await tx.objectStore("notebooks").put({ ...nb, folderId: parent });
  }
  for (const f of await tx.objectStore("folders").getAll()) {
    if (f.parentId === id) await tx.objectStore("folders").put({ ...f, parentId: parent });
  }
  await tx.objectStore("folders").delete(id);
  await tx.done;
}

export async function saveFile(f: StoredFile) {
  await (await db()).put("files", f);
}

export async function getFile(id: string) {
  return (await db()).get("files", id);
}

export function newPage(
  notebookId: string,
  template: Template,
  paper = "#ffffff",
  size = A4,
): Page {
  return {
    id: uid(),
    notebookId,
    width: size.width,
    height: size.height,
    template,
    paper,
    strokes: [],
    updatedAt: Date.now(),
  };
}

/** The same notebook once more, with everything written in it. The PDF behind it is shared. */
export async function copyNotebook(nb: Notebook, title: string): Promise<Notebook> {
  const id = uid();
  const now = Date.now();
  const old = await getPages(nb);
  const fresh = old.map((p): Page => ({ ...p, id: uid(), notebookId: id, updatedAt: now, marks: [], strokes: p.strokes.map((s) => ({ ...s, id: uid() })), items: p.items?.map((i) => ({ ...i, id: uid() })) }));
  const pages = relink(fresh, new Map(old.map((p, i) => [p.id, fresh[i].id])));
  const copy: Notebook = { id, title, cover: nb.cover, folderId: nb.folderId ?? null, pageIds: pages.map((p) => p.id), createdAt: now, updatedAt: now, ...(nb.made ? { made: nb.made } : {}) };
  await addPages(copy, pages);
  return copy;
}

export async function createNotebook(opts: {
  title: string;
  cover: string;
  template: Template;
  paper: string;
  width?: number;
  height?: number;
  pages?: Page[];
  folderId?: string | null;
  createdAt?: number;
  /** the PDF the pages come from; stored together with them or not at all */
  file?: StoredFile;
}): Promise<Notebook> {
  const id = uid();
  const size = opts.width && opts.height ? { width: opts.width, height: opts.height } : A4;
  const start = /^cal-y-(\d{4}-\d\d)$/.exec(opts.template)?.[1];
  const pages =
    opts.pages ??
    (start
      ? [...calendarPages(start), { template: "dotted", name: "Notizen" }].map((c) => ({ ...newPage(id, c.template, opts.paper, size), ...(c.name ? { bookmark: c.name } : {}) }))
      : [newPage(id, opts.template, opts.paper, size)]);
  for (const p of pages) p.notebookId = id;
  const nb: Notebook = {
    id,
    title: opts.title,
    cover: opts.cover,
    pageIds: pages.map((p) => p.id),
    createdAt: opts.createdAt ?? Date.now(),
    updatedAt: opts.createdAt ?? Date.now(),
    folderId: opts.folderId ?? null,
  };
  await addPages(nb, pages, opts.file);
  return nb;
}
