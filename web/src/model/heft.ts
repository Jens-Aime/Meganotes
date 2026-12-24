// A notebook that goes from hand to hand. What is sent contains the notebook with its
// pages and files, but nothing personal around it: no folder, cards, recordings, notes
// of the tutor or times of writing.
//
// If it comes back, it is brought together with the own one. Every sending is a version
// with a name; a notebook knows which versions it contains ("seen") and the device keeps
// what the last few looked like. The newest one both sides know shows who changed what,
// so even something erased by the others stays erased.
import { pack, unpack } from "../sync/codec";
import { merge, mergeOrder, same, type Rec } from "../sync/merge";
import { applyRemote, db, getNotebook, getPages, packPage, unpackPage, type RemoteChange, type Version } from "./db";
import { uid } from "./ids";
import { relink } from "./jump";
import { cleanIds, cleanNotebook, cleanPage, cleanType } from "./sanitize";
import { flushAll, pencil } from "./saver";
import type { Notebook, Page, StoredFile, Stroke } from "./types";

const KEEP = 4;
const MAX_SEEN = 60;

export interface Heft {
  version: string;
  /** all versions it contains, including its own */
  seen: string[];
  notebook: Notebook;
  pages: Page[];
  files: StoredFile[];
}

const book = (v: unknown) => v as Rec;

/** A page as others get to see it, always in the same form so it can be compared. */
export function bare(p: Page): Page {
  return cleanPage({ ...p, marks: [], strokes: p.strokes.map(({ t: _t, ...s }) => s) })!;
}

export const filesOf = (pages: Page[]) =>
  new Set(pages.flatMap((p) => [...(p.pdf ? [p.pdf.fileId] : []), ...(p.items ?? []).flatMap((i) => (i.type === "image" ? [i.fileId] : []))]));

export async function makeHeft(id: string): Promise<Heft> {
  await flushAll();
  const nb = await getNotebook(id);
  if (!nb) throw new Error("Das Heft gibt es nicht mehr.");
  const pages = (await getPages(nb)).map(bare);
  const d = await db();
  const files: StoredFile[] = [];
  for (const f of filesOf(pages)) {
    const file = await d.get("files", f);
    if (file) files.push(file);
  }
  const version = uid();
  const { title, cover, createdAt, updatedAt, lastPage } = nb;
  return {
    version,
    seen: [...(nb.seen ?? []), version].slice(-MAX_SEEN),
    notebook: { id, title, cover, createdAt, updatedAt, lastPage, pageIds: pages.map((p) => p.id) },
    pages,
    files,
  };
}

export const heftSize = (h: Heft) => h.files.reduce((n, f) => n + f.data.size, 0);

/** Files travel without their name: it may say more than the person wants to. */
export const packHeft = (h: Heft) =>
  pack({ app: "meganotes", format: 1, ...h, pages: h.pages.map(packPage), files: h.files.map(({ id, type, data }) => ({ id, type, data })) });

/** From anywhere, so nothing in it is taken for granted. */
export function readHeft(bytes: Uint8Array<ArrayBuffer>): Heft {
  const broken = () => new Error("Das Heft ist beschädigt.");
  let h: Record<string, unknown>;
  try {
    h = unpack(bytes) as Record<string, unknown>;
  } catch {
    throw broken();
  }
  if (h?.app !== "meganotes") throw broken();
  if (h.format !== 1) throw new Error("Dieses Heft braucht eine neuere Version von Meganotes. Lade die App neu.");
  try {
    const raw = h.notebook as Notebook;
    const pages = (h.pages as Page[]).slice(0, 5000).flatMap((p) => {
      const c = cleanPage(unpackPage({ ...p, notebookId: raw.id }));
      return c ? [bare(c)] : [];
    });
    const notebook = cleanNotebook(raw, new Set(pages.map((p) => p.id)));
    const version = cleanIds([h.version])[0];
    if (!notebook || !version) throw broken();
    const files = (h.files as StoredFile[]).flatMap((f): StoredFile[] => {
      const type = cleanType(f.type);
      return cleanIds([f.id]).length && f.data instanceof Blob ? [{ id: f.id, name: "", type, data: new Blob([f.data], { type }) }] : [];
    });
    const by = new Map(pages.map((p) => [p.id, p]));
    const used = notebook.pageIds.map((x) => by.get(x)!);
    const there = new Set(files.map((f) => f.id));
    for (const f of filesOf(used)) if (!there.has(f)) throw broken();
    const { id, title, cover, pageIds, createdAt, updatedAt, lastPage } = notebook;
    return { version, seen: [...new Set([...cleanIds(h.seen).slice(-MAX_SEEN), version])], notebook: { id, title, cover, pageIds, createdAt, updatedAt, lastPage }, pages: used, files };
  } catch {
    throw broken();
  }
}

const snapshot = (h: Heft): Version => ({
  id: h.version,
  notebookId: h.notebook.id,
  at: Date.now(),
  title: h.notebook.title,
  pageIds: h.notebook.pageIds,
  pages: h.pages.map(packPage),
});

/** Has really left the device: from now on it is something others may build on. */
export async function wasSent(h: Heft) {
  await applyRemote(async () => {
    const tx = (await db()).transaction(["notebooks", "versions"], "readwrite");
    const before = await tx.objectStore("notebooks").get(h.notebook.id);
    if (!before) return [];
    const after = { ...before, seen: [...new Set([...(before.seen ?? []), h.version])].slice(-MAX_SEEN) };
    void tx.objectStore("notebooks").put(after);
    void tx.objectStore("versions").put(snapshot(h));
    await prune(tx.objectStore("versions").index("byNotebook"), h.notebook.id, (id) => void tx.objectStore("versions").delete(id));
    await tx.done;
    return [{ store: "notebooks", id: after.id, before: book(before), after: book(after) }];
  });
}

async function prune(index: { getAll(id: string): Promise<Version[]> }, notebookId: string, drop: (id: string) => void) {
  const all = await index.getAll(notebookId);
  all.sort((a, b) => b.at - a.at).slice(KEEP).forEach((v) => drop(v.id));
}

export const content = (p: Page) => ({ ...p, updatedAt: 0 });

/** Three-way merge of the pages; `mine` keep what is only theirs (tutor notes, times). */
export function joinPages(mine: Page[], theirs: Page[], base: { pageIds: string[]; pages: Page[] } | null): Page[] {
  const by = (l: Page[]) => new Map(l.map((p) => [p.id, p]));
  const own = by(mine),
    L = by(mine.map(bare)),
    R = by(theirs),
    B = by((base?.pages ?? []).map((p) => bare(unpackPage(p))));
  // deleted by one, but written on by the other: it stays
  const baseIds = (base?.pageIds ?? []).filter((id) => {
    const b = B.get(id),
      left = L.get(id) ?? R.get(id);
    return !b || (L.has(id) && R.has(id)) || !left || same(content(left), content(b));
  });
  return mergeOrder(baseIds, mine.map((p) => p.id), theirs.map((p) => p.id)).flatMap((id): Page[] => {
    const o = own.get(id),
      l = L.get(id),
      r = R.get(id);
    if (!o || !l) return r ? [r] : [];
    if (!r) return [o];
    const m = merge("pages", B.has(id) ? book(B.get(id)) : null, book(l), book(r)) as unknown as Page;
    if (same(content(m), content(l))) return [o];
    return [adopt(o, l, m, r.updatedAt)];
  });
}

/** `m` with what is only `o`'s: tutor notes and times of writing. `l` is `o` without them. */
export function adopt(o: Page, l: Page, m: Page, theirs: number): Page {
  const plain = new Map(l.strokes.map((s) => [s.id, s])),
    full = new Map(o.strokes.map((s) => [s.id, s]));
  const strokes = m.strokes.map((s): Stroke => {
    const f = full.get(s.id);
    if (!f) return s;
    return same(plain.get(s.id), s) ? f : f.t === undefined ? s : { ...s, t: f.t };
  });
  return { ...m, strokes, marks: o.marks, updatedAt: Math.max(o.updatedAt, theirs) + 1 };
}

/** The own copy of a notebook that has arrived, if there is one. */
export const ownHeft = (h: Heft) => getNotebook(h.notebook.id);

/**
 * Takes a notebook in. If it is already here, both are brought together unless `separate`.
 * Returns where to go on: the first page with something new.
 */
export async function takeHeft(h: Heft, { separate = false, folderId = null as string | null } = {}): Promise<{ id: string; page: number }> {
  await flushAll();
  while (pencil.down()) await new Promise((ok) => setTimeout(ok, 150));
  let result = { id: "", page: 0 };
  await applyRemote(async () => {
    const tx = (await db()).transaction(["notebooks", "pages", "files", "versions"], "readwrite");
    const nbs = tx.objectStore("notebooks"),
      pageStore = tx.objectStore("pages"),
      versions = tx.objectStore("versions");
    const changes: RemoteChange[] = [];
    try {
      for (const f of h.files) if (!(await tx.objectStore("files").getKey(f.id))) void tx.objectStore("files").put(f);
      const now = Date.now();
      const have = await nbs.get(h.notebook.id);
      if (have && !separate) {
        const mine: Page[] = [];
        for (const id of have.pageIds) {
          const p = await pageStore.get(id);
          if (p) mine.push(unpackPage(p));
        }
        const known = (await versions.index("byNotebook").getAll(have.id)).filter((v) => h.seen.includes(v.id));
        const base = known.sort((a, b) => b.at - a.at)[0] ?? null;
        const pages = joinPages(mine, await owned(h.pages, have.id, (id) => pageStore.get(id)), base);
        const old = new Map(mine.map((p) => [p.id, p]));
        const news = pages.filter((p) => old.get(p.id) !== p);
        for (const p of news) {
          void pageStore.put(packPage(p));
          changes.push({ store: "pages", id: p.id, before: old.has(p.id) ? book(old.get(p.id)) : undefined, after: book(p) });
        }
        const pageIds = pages.map((p) => p.id);
        for (const p of mine) {
          if (pageIds.includes(p.id)) continue;
          void pageStore.delete(p.id);
          changes.push({ store: "pages", id: p.id, before: book(p) });
        }
        const page = Math.max(0, pages.findIndex((p) => news.includes(p)));
        const after: Notebook = {
          ...have,
          title: base && base.title === have.title ? h.notebook.title : have.title,
          pageIds,
          trashedAt: null,
          seen: [...new Set([...(have.seen ?? []), ...h.seen])].slice(-MAX_SEEN),
          updatedAt: news.length || !same(pageIds, have.pageIds) ? now : have.updatedAt,
          lastPage: page,
        };
        void nbs.put(after);
        changes.push({ store: "notebooks", id: after.id, before: book(have), after: book(after) });
        void versions.put(snapshot(h));
        await prune(versions.index("byNotebook"), have.id, (id) => void versions.delete(id));
        result = { id: after.id, page };
      } else {
        // a page may only exist once: a second copy gets names of its own
        let copy = !!have;
        for (const p of h.pages) copy ||= ((await pageStore.get(p.id))?.notebookId ?? h.notebook.id) !== h.notebook.id;
        const id = copy ? uid() : h.notebook.id;
        const fresh = h.pages.map((p) => ({ ...p, id: copy ? uid() : p.id, notebookId: id }));
        const pages = copy ? relink(fresh, new Map(h.pages.map((p, i) => [p.id, fresh[i].id]))) : fresh;
        const at = new Map(h.pages.map((p, i) => [p.id, pages[i]]));
        for (const p of pages) void pageStore.put(packPage(p));
        const page = Math.min(h.notebook.lastPage ?? 0, h.notebook.pageIds.length - 1);
        const nb: Notebook = {
          ...h.notebook,
          id,
          pageIds: h.notebook.pageIds.map((x) => at.get(x)!.id),
          createdAt: now,
          updatedAt: now,
          folderId,
          lastPage: page,
          ...(copy ? {} : { seen: h.seen }),
        };
        void nbs.put(nb);
        if (!copy) void versions.put(snapshot(h));
        changes.push({ store: "notebooks", id, after: book(nb) });
        result = { id, page };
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
  return result;
}

/** Leaves out pages whose name is already taken by a page of another notebook. */
async function owned(pages: Page[], notebookId: string, get: (id: string) => Promise<Page | undefined>) {
  const out: Page[] = [];
  for (const p of pages) {
    const there = await get(p.id);
    out.push(there && there.notebookId !== notebookId ? { ...p, id: uid() } : p);
  }
  return out;
}
