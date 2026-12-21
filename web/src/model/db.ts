import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Notebook, Page, StoredFile, Template } from "./types";
import { A4 } from "./types";
import { uid } from "./ids";

interface MegaDB extends DBSchema {
  notebooks: { key: string; value: Notebook };
  pages: { key: string; value: Page; indexes: { byNotebook: string } };
  files: { key: string; value: StoredFile };
}

let dbp: Promise<IDBPDatabase<MegaDB>> | null = null;

function db() {
  if (!dbp) {
    dbp = openDB<MegaDB>("meganotes", 1, {
      upgrade(d) {
        d.createObjectStore("notebooks", { keyPath: "id" });
        const pages = d.createObjectStore("pages", { keyPath: "id" });
        pages.createIndex("byNotebook", "notebookId");
        d.createObjectStore("files", { keyPath: "id" });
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
  return pages.filter((p): p is Page => !!p);
}

export async function getPage(id: string) {
  return (await db()).get("pages", id);
}

export async function savePage(p: Page) {
  await (await db()).put("pages", p);
}

export async function deletePage(id: string) {
  await (await db()).delete("pages", id);
}

export async function deleteNotebook(nb: Notebook) {
  const d = await db();
  const tx = d.transaction(["notebooks", "pages", "files"], "readwrite");
  const fileIds = new Set<string>();
  for (const pid of nb.pageIds) {
    const p = await tx.objectStore("pages").get(pid);
    if (p?.pdf) fileIds.add(p.pdf.fileId);
    await tx.objectStore("pages").delete(pid);
  }
  for (const f of fileIds) await tx.objectStore("files").delete(f);
  await tx.objectStore("notebooks").delete(nb.id);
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
  pages?: Page[];
}): Promise<Notebook> {
  const id = uid();
  const pages = opts.pages ?? [newPage(id, opts.template, opts.paper)];
  for (const p of pages) p.notebookId = id;
  const nb: Notebook = {
    id,
    title: opts.title,
    cover: opts.cover,
    pageIds: pages.map((p) => p.id),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const d = await db();
  const tx = d.transaction(["notebooks", "pages"], "readwrite");
  for (const p of pages) await tx.objectStore("pages").put(p);
  await tx.objectStore("notebooks").put(nb);
  await tx.done;
  return nb;
}
