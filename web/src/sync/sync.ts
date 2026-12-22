// Keeps this device in step with the others: fetches what changed there, brings it
// together with what changed here and sends the result. Everything leaves the device
// encrypted (codec.ts); the server only knows names without meaning and revisions.
import { useSyncExternalStore } from "react";
import { applyRemote, binned, db, deleteNotebook, getNotebook, packPage, unpackPage, type RemoteChange, type SyncState } from "../model/db";
import { pencil } from "../model/saver";
import type { Notebook, Page } from "../model/types";
import { refreshAccount, setAccount } from "../tutor/account";
import { deriveKeys, fingerprint, newCode, open, OVERHEAD, pack, packetName, seal, TooNew, unpack, type Keys } from "./codec";
import { uid } from "../model/ids";
import { cleanTags, common, MARKS, merge, same, type Rec } from "./merge";
import { nextVersion, SYNCED, tracker, type SyncedStore } from "./track";

const KEY = "meganotes.sync.v1";
const CHUNK = 4 * 1024 * 1024;
const PARALLEL = 4;
const ALL = [...SYNCED, "outbox", "bases", "syncState", "bin"] as const;

export type Problem = "offline" | "signin" | "gone" | "full" | "device-full" | "update" | "server";

export interface SyncStatus {
  /** the sync code, null = off */
  code: string | null;
  busy: boolean;
  done: number;
  total: number;
  last: number;
  problem: Problem | null;
}

let status: SyncStatus = { code: null, busy: false, done: 0, total: 0, last: 0, problem: null };
try {
  const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
  if (typeof s?.code === "string") status = { ...status, code: s.code, last: Number(s.last) || 0 };
} catch {
  /* ignore */
}
const listeners = new Set<() => void>();
function set(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
}
function remember() {
  if (status.code) localStorage.setItem(KEY, JSON.stringify({ code: status.code, last: status.last }));
  else localStorage.removeItem(KEY);
}
export const useSync = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
  );
tracker.on = () => !!status.code;

// ------------------------------------------------------------------ talking to the server

class SyncError extends Error {
  constructor(public problem: Problem) {
    super(problem);
  }
}

async function call(path: string, init: RequestInit = {}, allow: number[] = []): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let r: Response;
    try {
      r = await fetch(`./api/sync/${path}`, { cache: "no-store", ...init });
    } catch {
      // a short drop-out (lift, change of Wi-Fi) is not worth mentioning
      if (attempt > 0 || !navigator.onLine) throw new SyncError("offline");
      await new Promise((ok) => setTimeout(ok, 1000));
      continue;
    }
    if (r.ok || allow.includes(r.status)) return r;
    if ((r.status === 429 || r.status === 502 || r.status === 503) && attempt < 3) {
      await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1)));
      continue;
    }
    if (r.status === 401) {
      setAccount({ signedIn: false });
      throw new SyncError("signin");
    }
    throw new SyncError(r.status === 507 ? "full" : "server");
  }
}

interface Listing {
  rev: number;
  items: { n: string; r: number; s: number; d: 0 | 1 }[];
}

async function list(vault: string, since: number): Promise<Listing | null> {
  const r = await call(`${vault}?since=${since}`, {}, [404]);
  return r.status === 404 ? null : r.json();
}

async function download(keys: Keys, name: string): Promise<{ rev: number; plain: Uint8Array<ArrayBuffer> } | null> {
  const r = await call(`${keys.vault}/${name}`, {}, [404]);
  if (r.status === 404) return null;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await r.arrayBuffer());
  } catch {
    throw new SyncError("offline");
  }
  return { rev: Number(r.headers.get("x-rev")), plain: await open(keys, name, bytes) };
}

type Upload = { rev: number } | { conflict: { rev: number; size: number; deleted: boolean } };

async function upload(keys: Keys, name: string, base: number, body: Uint8Array<ArrayBuffer> | null): Promise<Upload> {
  const headers: Record<string, string> = { "x-base": String(base), "content-type": "application/octet-stream" };
  if (!body) headers["x-deleted"] = "1";
  const r = await call(`${keys.vault}/${name}`, { method: "PUT", headers, body }, [409, 404]);
  if (r.status === 404) throw new SyncError("gone");
  const j = await r.json();
  return r.status === 409 ? { conflict: j } : { rev: j.rev };
}

/** Runs `work` for all items, a few at a time; stops at the first error. */
async function inParallel<T>(items: T[], work: (x: T) => Promise<void>) {
  const queue = [...items];
  let failed = false;
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let x; !failed && (x = queue.shift()) !== undefined; ) {
        await work(x).catch((e) => {
          failed = true;
          throw e;
        });
      }
    }),
  );
}

// ------------------------------------------------------------------ records

const split = (key: string) => {
  const i = key.indexOf("/");
  return [key.slice(0, i) as SyncedStore, key.slice(i + 1)] as const;
};
const isBig = (store: string) => store === "files" || store === "audio";
const loose = (store: string, v: unknown): Rec => (store === "pages" ? (unpackPage(v as Page) as unknown as Rec) : (v as Rec));
const tight = (store: string, v: Rec): never => (store === "pages" ? packPage(v as unknown as Page) : v) as never;

/** Where someone last was in a notebook is up to each device. */
const own = (v: Rec | undefined) => ({
  ...(v?.lastPage !== undefined ? { lastPage: v.lastPage } : {}),
  ...(v?.openedAt !== undefined ? { openedAt: v.openedAt } : {}),
});
const shared = (store: string, v: Rec): Rec => {
  if (store !== "notebooks") return v;
  const { lastPage: _p, openedAt: _o, ...rest } = v;
  return rest as Rec;
};

interface Envelope {
  store: SyncedStore;
  id: string;
  value: Rec;
  parts?: number;
  size?: number;
  type?: string;
  /** marks of this packet and those before it, newest last */
  tags?: string[];
}

/** Not while the pencil is on the page: the page must not change under it. */
async function calm() {
  while (pencil.down()) await new Promise((ok) => setTimeout(ok, 150));
}

// ------------------------------------------------------------------ fetching

interface Incoming {
  state: SyncState;
  store: SyncedStore;
  id: string;
  /** missing = deleted */
  value?: Rec;
}

async function fetchRecord(keys: Keys, name: string): Promise<Incoming | null> {
  const got = await download(keys, name);
  if (!got) return null; // deleted in the meantime; comes with the next listing
  const e = unpack(got.plain) as Envelope;
  if (!(SYNCED as readonly string[]).includes(e.store) || typeof e.id !== "string" || e.value?.id !== e.id) throw new SyncError("update");
  const key = `${e.store}/${e.id}`;
  let value = e.value;
  if (e.parts !== undefined) {
    // immutable: no need to load it again if only the name changed
    const have = (await (await db()).get(e.store as "files", e.id))?.data;
    if (have && have.size === e.size) value = { ...value, data: have };
    else {
      const parts: Blob[] = [];
      for (let i = 0; i < e.parts; i++) {
        const c = await download(keys, await packetName(keys, "c", `${key}#${i}`));
        if (!c) return null;
        parts.push(new Blob([c.plain]));
      }
      value = { ...value, data: new Blob(parts, { type: e.type }) };
    }
  }
  return { state: { name, key, rev: got.rev, parts: e.parts, size: e.size, tags: cleanTags(e.tags) }, store: e.store, id: e.id, value };
}

/** Pages someone else deleted although they were changed here (or the other way round). */
const rescued = new Map<string, string>();

async function apply(batch: Incoming[]) {
  await calm();
  await applyRemote(async () => {
    const changes: RemoteChange[] = [];
    const tx = (await db()).transaction(ALL, "readwrite");
    try {
      for (const { state, store, id, value } of batch) {
        const { key } = state;
        const s = tx.objectStore(store);
        const raw = (await s.get(id as never)) as unknown;
        const mine = raw ? loose(store, raw) : undefined;
        const dirty = (await tx.objectStore("outbox").getKey(key)) !== undefined;
        const was = await tx.objectStore("syncState").get(state.name);
        const kept = dirty ? await tx.objectStore("bases").get(key) : undefined;
        const clean = () => {
          void tx.objectStore("outbox").delete(key);
          void tx.objectStore("bases").delete(key);
        };
        const stillDirty = (b: Rec | null) => {
          void tx.objectStore("outbox").put({ key, v: nextVersion() });
          void tx.objectStore("bases").put({ key, base: b && tight(store, b) });
        };
        void tx.objectStore("syncState").put({ ...state, gone: !value || undefined });

        if (value) {
          const theirs: Rec = store === "notebooks" ? { ...value, ...own(mine) } : loose(store, value);
          const base = common(kept?.base ? loose(store, kept.base) : null, was?.tags, (kept?.tries ?? []).map((x) => ({ ...x, base: loose(store, x.base) })), state.tags, theirs);
          if (dirty && !mine) {
            // deleted here, changed there: only notebooks stay deleted (they were in the trash)
            if (store === "notebooks" || (base && same(base, theirs))) {
              stillDirty(theirs);
              continue;
            }
            if (store === "pages") rescued.set(id, String(theirs.notebookId));
          }
          const after = dirty && mine ? merge(store, base && store === "notebooks" ? { ...base, ...own(mine) } : base, mine, theirs) : theirs;
          if (!dirty || same(after, theirs)) clean();
          else stillDirty(theirs);
          if (mine && same(mine, after)) continue;
          void s.put(tight(store, after));
          changes.push({ store, id, before: mine, after });
        } else {
          if (!mine) {
            clean();
            continue;
          }
          const base = kept?.base ? loose(store, kept.base) : null;
          const edited = dirty && !(base && same(base, mine));
          if (edited || store === "files" || store === "notebooks") {
            // files and notebooks need a closer look, see afterwards()
            if (edited && store === "pages") rescued.set(id, String(mine.notebookId));
            if (edited && !["files", "notebooks"].includes(store)) stillDirty(null);
            continue;
          }
          clean();
          if (store === "pages") {
            // the notebook came first and doesn't list it any more
            const nb = changes.find((c) => c.store === "notebooks" && c.id === mine.notebookId)?.before as unknown as Notebook | undefined;
            const b = binned(raw as Page, nb?.pageIds.indexOf(id) ?? 0);
            if (b) void tx.objectStore("bin").put(b);
          }
          void s.delete(id as never);
          changes.push({ store, id, before: mine });
        }
      }
      await tx.done;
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
  });
}

/** What only makes sense once everything else has arrived. */
async function afterwards(goneFiles: string[], goneNotebooks: string[]) {
  const d = await db();
  for (const id of goneNotebooks) {
    const nb = await getNotebook(id);
    if (!nb) continue;
    await applyRemote(async () => {
      await deleteNotebook(nb);
      return [{ store: "notebooks", id, before: nb as unknown as Rec }];
    });
  }
  if (goneFiles.length) {
    // a copied page may still need the PDF: then it goes back to the server
    const used = new Set<string>();
    for (let c = await d.transaction("pages").store.openCursor(); c; c = await c.continue()) {
      if (c.value.pdf) used.add(c.value.pdf.fileId);
      for (const it of c.value.items ?? []) if (it.type === "image") used.add(it.fileId);
    }
    for (const { page } of await d.getAll("bin")) {
      if (page.pdf) used.add(page.pdf.fileId);
      for (const it of page.items ?? []) if (it.type === "image") used.add(it.fileId);
    }
    for (let c = await d.transaction("history").store.openCursor(); c; c = await c.continue()) {
      for (const it of c.value.page.items ?? []) if (it.type === "image") used.add(it.fileId);
    }
    const tx = d.transaction(["files", "texts", "outbox", "bases"], "readwrite");
    for (const id of goneFiles) {
      const key = `files/${id}`;
      if (used.has(id)) {
        void tx.objectStore("outbox").put({ key, v: nextVersion() });
        void tx.objectStore("bases").put({ key, base: null });
      } else {
        void tx.objectStore("files").delete(id);
        void tx.objectStore("texts").delete(id);
        void tx.objectStore("outbox").delete(key);
        void tx.objectStore("bases").delete(key);
      }
    }
    await tx.done;
  }
  for (const [pageId, notebookId] of rescued) {
    const nb = await getNotebook(notebookId);
    if (nb && !nb.pageIds.includes(pageId)) {
      const after: Notebook = { ...nb, pageIds: [...nb.pageIds, pageId] };
      await applyRemote(async () => {
        await d.put("notebooks", after); // noted as a change of our own
        return [{ store: "notebooks", id: nb.id, before: nb as unknown as Rec, after: after as unknown as Rec }];
      });
    } else if (!nb) await d.delete("pages", pageId);
    rescued.delete(pageId);
  }
}

async function pull(keys: Keys): Promise<void> {
  const d = await db();
  const cursor = (await d.get("syncState", "cursor"))?.rev ?? 0;
  const l = await list(keys.vault, cursor);
  if (!l) throw new SyncError("gone");
  if (l.rev < cursor) {
    // the server was set back to an older state: compare everything again
    await markAll(keys.vault);
    return pull(keys);
  }
  const states = new Map((await d.getAll("syncState")).map((s) => [s.name, s]));
  const news = l.items.filter((i) => i.n[0] === "r" && i.r > (states.get(i.n)?.rev ?? 0));
  const gone: Incoming[] = [];
  for (const i of news) {
    const s = states.get(i.n);
    if (!i.d || !s) continue;
    const [store, id] = split(s.key);
    gone.push({ state: { name: i.n, key: s.key, rev: i.r, parts: s.parts, size: s.size }, store, id });
  }
  const todo = news.filter((i) => !i.d);
  set({ total: status.total + todo.length });
  let batch: Incoming[] = [];
  const notebooks: Incoming[] = [];
  let weight = 0;
  const flush = async () => {
    const b = batch;
    [batch, weight] = [[], 0];
    if (b.length) await apply(b);
  };
  await inParallel(todo, async (i) => {
    const r = await fetchRecord(keys, i.n);
    set({ done: status.done + 1 });
    if (!r) return;
    // notebooks come last, so they never list pages that aren't there yet
    if (r.store === "notebooks") return void notebooks.push(r);
    batch.push(r);
    weight += i.s + (r.state.size ?? 0);
    if (batch.length >= 40 || weight > 8e6) await flush();
  });
  await flush();
  if (notebooks.length || gone.length) await apply([...notebooks, ...gone]);
  const of = (store: string) => gone.filter((g) => g.store === store).map((g) => g.id);
  await afterwards(of("files"), of("notebooks"));
  await d.put("syncState", { name: "cursor", key: "", rev: l.rev });
}

// ------------------------------------------------------------------ sending

/** Returns false if another device was faster and its version has to be fetched first. */
async function push(keys: Keys): Promise<boolean> {
  const d = await db();
  const entries = await d.getAll("outbox");
  set({ total: status.total + entries.length });
  let clean = true;
  // in this order, so other devices never see a page before its PDF or a notebook before its pages
  // … and a page is deleted only after its notebook has stopped listing it: another device that
  // writes on it meanwhile puts it back into the notebook, which must not be undone afterwards
  const there = new Set((await d.getAllKeys("pages")).map((id) => `pages/${id}`));
  const late = entries.filter((e) => split(e.key)[0] === "pages" && !there.has(e.key));
  const groups = [...SYNCED.map((store) => entries.filter((e) => split(e.key)[0] === store && !late.includes(e))), late];
  for (const group of groups) {
    await inParallel(
      group,
      async ({ key }) => {
        if (!(await pushOne(keys, key))) clean = false;
        set({ done: status.done + 1 });
      },
    );
  }
  return clean;
}

async function pushOne(keys: Keys, key: string): Promise<boolean> {
  const [store, id] = split(key);
  const d = await db();
  if (store === "pages") await calm(); // packing a full page would be felt while writing
  const read = d.transaction([store, "outbox"]);
  const v = (await read.objectStore("outbox").get(key))?.v;
  const raw = (await read.objectStore(store).get(id as never)) as Rec | undefined;
  await read.done;
  if (!v) return true;
  const name = await packetName(keys, "r", key);
  let state = await d.get("syncState", name);

  const finish = async (s: SyncState | null, sent: Rec | null) => {
    const tx = d.transaction(["outbox", "bases", "syncState"], "readwrite");
    if (s) void tx.objectStore("syncState").put(s);
    const now = await tx.objectStore("outbox").get(key);
    if (now?.v === v) {
      void tx.objectStore("outbox").delete(key);
      void tx.objectStore("bases").delete(key);
    } else if (now) void tx.objectStore("bases").put({ key, base: sent }); // changed again while sending
    await tx.done;
  };

  if (!raw) {
    if (!state || state.gone) return finish(null, null).then(() => true);
    const r = await upload(keys, name, state.rev, null);
    if ("conflict" in r) return r.conflict.deleted ? finish({ ...state, rev: r.conflict.rev, gone: true }, null).then(() => true) : false;
    for (let i = 0; i < (state.parts ?? 0); i++) {
      const c = await packetName(keys, "c", `${key}#${i}`);
      const piece = await upload(keys, c, 0, null);
      if ("conflict" in piece && !piece.conflict.deleted) await upload(keys, c, piece.conflict.rev, null);
    }
    await finish({ name, key, rev: r.rev, gone: true }, null);
    return true;
  }

  const envelope: Envelope = { store, id, value: shared(store, raw) };
  if (isBig(store)) {
    const { data, ...rest } = raw;
    if (!(data instanceof Blob)) return true; // still recording; it is noted again when finished
    Object.assign(envelope, { value: rest, parts: Math.ceil(data.size / CHUNK), size: data.size, type: data.type });
    if (!(state?.parts !== undefined && state.size === data.size && !state.gone)) await pushPieces(keys, key, data, !!state?.gone);
  } else if (store === "pages" && (raw as unknown as Page).strokes.some((s) => !((s.points as unknown) instanceof Float32Array))) {
    envelope.value = tight("pages", loose("pages", raw)); // saved by an old version
  }

  const plain = await pack(envelope);
  const hash = await fingerprint(plain);
  if (state?.hash === hash && !state.gone) return finish(null, raw).then(() => true);
  const tag = uid().slice(0, 8);
  const tags = [...(state?.tags ?? []), tag].slice(-MARKS);
  const packet = await seal(keys, name, await pack({ ...envelope, tags } satisfies Envelope));
  if (!isBig(store)) {
    // in case it arrives and the answer doesn't
    const tx = d.transaction("bases", "readwrite");
    const kept = await tx.store.get(key);
    if (kept) void tx.store.put({ ...kept, tries: [...(kept.tries ?? []).slice(-2), { tag, base: raw }] });
    await tx.done;
  }
  for (;;) {
    const r = await upload(keys, name, state?.rev ?? 0, packet);
    if ("rev" in r) {
      await finish({ name, key, rev: r.rev, hash, parts: envelope.parts, size: envelope.size, tags }, isBig(store) ? null : raw);
      return true;
    }
    // deleted long before this device joined: simply put it back
    if (!r.conflict.deleted || state) return false;
    state = { name, key, rev: r.conflict.rev };
  }
}

/** Files travel in pieces, so a lost connection only costs the last one. */
async function pushPieces(keys: Keys, key: string, data: Blob, all: boolean) {
  const d = await db();
  for (let i = 0; i * CHUNK < data.size; i++) {
    const name = await packetName(keys, "c", `${key}#${i}`);
    const piece = data.slice(i * CHUNK, (i + 1) * CHUNK);
    const known = await d.get("syncState", name);
    if (!all && known?.size === piece.size) continue;
    const packet = await seal(keys, name, new Uint8Array(await piece.arrayBuffer()), false);
    let r = await upload(keys, name, 0, packet);
    if ("conflict" in r && (r.conflict.deleted || r.conflict.size !== piece.size + OVERHEAD)) r = await upload(keys, name, r.conflict.rev, packet);
    await d.put("syncState", { name, key: "", rev: "rev" in r ? r.rev : r.conflict.rev, size: piece.size });
  }
}

/** Everything on this device counts as new and is compared with the server. */
async function markAll(vault: string) {
  const d = await db();
  const tx = d.transaction(ALL, "readwrite");
  void tx.objectStore("syncState").clear();
  void tx.objectStore("bases").clear();
  void tx.objectStore("outbox").clear();
  void tx.objectStore("syncState").put({ name: "vault", key: vault, rev: 0 });
  for (const store of SYNCED) {
    for (const id of await tx.objectStore(store).getAllKeys()) {
      const key = `${store}/${id}`;
      void tx.objectStore("outbox").put({ key, v: nextVersion() });
      void tx.objectStore("bases").put({ key, base: null });
    }
  }
  await tx.done;
}

// ------------------------------------------------------------------ when to do it

let running = false;
let again = false;
let timer = 0;
let since = 0;
let derived: { code: string; keys: Keys } | null = null;

async function keysFor(code: string) {
  if (derived?.code !== code) derived = { code, keys: await deriveKeys(code) };
  return derived.keys;
}

const oneTab = (work: () => Promise<void>): Promise<void> =>
  navigator.locks ? navigator.locks.request("meganotes-sync", { ifAvailable: true }, (lock) => (lock ? work() : undefined)).then(() => {}) : work();

export async function syncNow(): Promise<void> {
  if (running) return void (again = true);
  const { code } = status;
  if (!code) return;
  running = true;
  again = false;
  clearTimeout(timer);
  since = 0;
  set({ busy: true, done: 0, total: 0 });
  try {
    await oneTab(async () => {
      const keys = await keysFor(code);
      if ((await (await db()).get("syncState", "vault"))?.key !== keys.vault) await markAll(keys.vault);
      for (let round = 0; round < 6 && status.code === code; round++) {
        await pull(keys);
        if (await push(keys)) break;
      }
    });
    if (status.code === code) {
      set({ problem: null, last: Date.now() });
      remember();
    }
  } catch (e) {
    const problem: Problem =
      e instanceof SyncError ? e.problem : e instanceof TooNew ? "update" : (e as DOMException)?.name === "QuotaExceededError" ? "device-full" : "server";
    if (problem === "server") console.error("Sync:", e);
    if (status.code === code) set({ problem });
  } finally {
    running = false;
    set({ busy: false });
  }
  if (again) soon(500);
}

/** After a change: wait for a pause, but not forever. */
function soon(ms = 3000) {
  if (!status.code) return;
  const now = Date.now();
  since ||= now;
  clearTimeout(timer);
  timer = window.setTimeout(() => void syncNow(), Math.max(0, Math.min(ms, since + 40000 - now)));
}

tracker.changed = () => (running ? void (again = true) : soon());

let started = false;
export function startSync() {
  if (started) return;
  started = true;
  const now = () => status.code && void syncNow();
  now();
  window.addEventListener("online", now);
  document.addEventListener("visibilitychange", () => {
    // on leaving: whatever is still waiting; on returning: whatever is new
    if (document.visibilityState === "visible" || since) now();
  });
  setInterval(() => document.visibilityState === "visible" && now(), 30000);
  // switched on or off in another tab
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    const s = e.newValue ? JSON.parse(e.newValue) : null;
    set({ code: s?.code ?? null, last: s?.last ?? 0, problem: null });
  });
}

// ------------------------------------------------------------------ switching on and off

async function begin(code: string, keys: Keys) {
  await markAll(keys.vault);
  set({ code, problem: null, last: 0 });
  remember();
  void refreshAccount();
  void syncNow();
}

/** Starts a new sync with everything on this device. */
export async function createSync() {
  const code = newCode();
  const keys = await deriveKeys(code);
  await call(keys.vault, { method: "POST" });
  await begin(code, keys);
}

/** Joins the sync of another device; false if there is none with this code. */
export async function joinSync(code: string): Promise<boolean> {
  const keys = await deriveKeys(code);
  if (!(await list(keys.vault, Number.MAX_SAFE_INTEGER))) return false;
  await begin(code, keys);
  return true;
}

/** Puts everything back onto the server after it was deleted there. */
export async function restoreSync() {
  if (!status.code) return;
  const keys = await keysFor(status.code);
  await call(keys.vault, { method: "POST" });
  await begin(status.code, keys);
}

/** The notebooks stay on this device. */
export async function leaveSync(deleteServer: boolean) {
  const { code } = status;
  if (!code) return;
  if (deleteServer) await call((await keysFor(code)).vault, { method: "DELETE" }, [404]);
  set({ code: null, problem: null, last: 0 });
  remember();
  const tx = (await db()).transaction(["outbox", "bases", "syncState"], "readwrite");
  for (const s of ["outbox", "bases", "syncState"] as const) void tx.objectStore(s).clear();
  await tx.done;
  void refreshAccount();
}

export function problemText(p: Problem) {
  return {
    offline: "Gerade keine Verbindung. Es geht von allein weiter, sobald du online bist.",
    signin: "Bitte gib deinen Zugangscode noch einmal ein.",
    gone: "Der Abgleich wurde auf dem Server gelöscht. Deine Hefte auf diesem Gerät sind noch da.",
    full: "Der Speicher auf dem Server ist voll.",
    "device-full": "Der Speicher auf diesem Gerät ist voll.",
    update: "Ein anderes Gerät nutzt eine neuere Version. Schließ Meganotes und öffne es neu.",
    server: "Der Abgleich hat nicht geklappt. Ich versuche es gleich noch einmal.",
  }[p];
}


// for tests, like window.__engine
(window as unknown as { __sync?: unknown }).__sync = { now: syncNow, get: () => status, db, deleteNotebook };
