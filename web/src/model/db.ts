import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Folder, Notebook, Page, Point, StoredFile, Stroke, Template } from "./types";
import { A4 } from "./types";
import { uid } from "./ids";

interface MegaDB extends DBSchema {
  notebooks: { key: string; value: Notebook };
  pages: { key: string; value: Page; indexes: { byNotebook: string } };
  files: { key: string; value: StoredFile };
  folders: { key: string; value: Folder };
  /** rendered page previews, so opening the library doesn't re-render every PDF */
  thumbs: { key: string; value: { id: string; key: string; url: string } };
  /** text of each PDF page, for searching (key = file id) */
  texts: { key: string; value: { id: string; pages: string[] } };
}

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

export function db() {
  if (!dbp) {
    dbp = openDB<MegaDB>("meganotes", 3, {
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
      },
      // a newer version of the app wants to upgrade in another tab: let it
      blocking(_cur, _next, ev) {
        (ev.target as IDBDatabase).close();
        dbp = null;
      },
      terminated() {
        dbp = null;
      },
    });
  }
  return dbp;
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
  await (await db()).put("notebooks", nb);
}

export async function getPages(nb: Notebook): Promise<Page[]> {
  const d = await db();
  const pages = await Promise.all(nb.pageIds.map((id) => d.get("pages", id)));
  return pages.filter((p): p is Page => !!p).map(unpackPage);
}

export async function getPage(id: string) {
  const p = await (await db()).get("pages", id);
  return p && unpackPage(p);
}

export async function savePage(p: Page) {
  await (await db()).put("pages", packPage(p));
}

export async function deletePage(id: string) {
  await (await db()).delete("pages", id);
}

/** Permanently removes a notebook with its pages, PDFs and images. */
export async function deleteNotebook(nb: Notebook) {
  const d = await db();
  const tx = d.transaction(["notebooks", "pages", "files", "thumbs", "texts"], "readwrite");
  const fileIds = new Set<string>();
  for (const pid of nb.pageIds) {
    const p = await tx.objectStore("pages").get(pid);
    if (p?.pdf) fileIds.add(p.pdf.fileId);
    for (const it of p?.items ?? []) if (it.type === "image") fileIds.add(it.fileId);
    await tx.objectStore("pages").delete(pid);
    await tx.objectStore("thumbs").delete(pid);
  }
  for (const f of fileIds) {
    await tx.objectStore("files").delete(f);
    await tx.objectStore("texts").delete(f);
  }
  await tx.objectStore("notebooks").delete(nb.id);
  await tx.done;
}

export const TRASH_DAYS = 30;

/** Empties notebooks that have been in the trash for more than TRASH_DAYS. */
export async function purgeTrash() {
  const limit = Date.now() - TRASH_DAYS * 86400000;
  for (const nb of await (await db()).getAll("notebooks")) {
    if (nb.trashedAt && nb.trashedAt < limit) await deleteNotebook(nb);
  }
}

/** Adds pages (and the PDF they come from) to a notebook in one step. */
export async function addPages(nb: Notebook, pages: Page[], file?: StoredFile) {
  const d = await db();
  const tx = d.transaction(["notebooks", "pages", "files"], "readwrite");
  if (file) void tx.objectStore("files").put(file);
  for (const p of pages) void tx.objectStore("pages").put(packPage(p));
  void tx.objectStore("notebooks").put(nb);
  await tx.done;
}

export async function listFolders(): Promise<Folder[]> {
  const all = await (await db()).getAll("folders");
  return all.sort((a, b) => a.name.localeCompare(b.name, "de"));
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
  const pages = opts.pages ?? [newPage(id, opts.template, opts.paper, opts.width && opts.height ? { width: opts.width, height: opts.height } : A4)];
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
