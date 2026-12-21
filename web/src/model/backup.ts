// Full backup of all notebooks, pages, folders, PDFs and images in one file.
// Layout: "MEGANOT2" | header length (uint32) | JSON header | raw file contents.
// The PDFs are appended as they are instead of being packed into JSON, so even
// gigabytes of slides don't have to fit into memory.
import { db, packPage, unpackPage } from "./db";
import { flushAll } from "./saver";
import type { Folder, Notebook, Page } from "./types";

const MAGIC = "MEGANOT2";
const LAST_KEY = "meganotes.lastBackup";

interface Header {
  createdAt: string;
  notebooks: Notebook[];
  pages: Page[];
  folders: Folder[];
  files: { id: string; name: string; type: string; size: number }[];
}

export async function createBackup(): Promise<Blob> {
  await flushAll();
  const d = await db();
  const files = await d.getAll("files");
  const header: Header = {
    createdAt: new Date().toISOString(),
    notebooks: await d.getAll("notebooks"),
    pages: (await d.getAll("pages")).map(unpackPage),
    folders: await d.getAll("folders"),
    files: files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.data.size })),
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const len = new DataView(new ArrayBuffer(4));
  len.setUint32(0, json.length, true);
  return new Blob([MAGIC, len.buffer, json, ...files.map((f) => f.data)], { type: "application/octet-stream" });
}

async function writeMeta(h: Pick<Header, "notebooks" | "pages" | "folders">) {
  const tx = (await db()).transaction(["notebooks", "pages", "folders"], "readwrite");
  for (const f of h.folders ?? []) void tx.objectStore("folders").put(f);
  for (const p of h.pages ?? []) void tx.objectStore("pages").put(packPage(p));
  for (const n of h.notebooks) void tx.objectStore("notebooks").put(n);
  await tx.done;
}

/** Restores a backup. Notebooks contained in it are replaced, all others stay. */
export async function restoreBackup(file: File): Promise<{ notebooks: number }> {
  const invalid = () => new Error("Das ist keine vollständige Meganotes-Sicherung.");
  const d = await db();
  if ((await file.slice(0, MAGIC.length).text()) === MAGIC) {
    const start = MAGIC.length + 4;
    const len = new DataView(await file.slice(MAGIC.length, start).arrayBuffer()).getUint32(0, true);
    let h: Header;
    try {
      h = JSON.parse(await file.slice(start, start + len).text());
    } catch {
      throw invalid();
    }
    let pos = start + len;
    // check completeness before touching anything
    if (h.files.reduce((n, f) => n + f.size, pos) !== file.size) throw invalid();
    for (const f of h.files) {
      const data = new Blob([await file.slice(pos, pos + f.size).arrayBuffer()], { type: f.type });
      await d.put("files", { id: f.id, name: f.name, type: f.type, data });
      pos += f.size;
    }
    await writeMeta(h);
    return { notebooks: h.notebooks.length };
  }
  // version 1: plain JSON with base64 files
  let old: { app?: string; files?: { id: string; name: string; type: string; data: string }[] } & Header;
  try {
    old = JSON.parse(await file.text());
  } catch {
    throw invalid();
  }
  if (old.app !== "meganotes" || !Array.isArray(old.notebooks)) throw invalid();
  for (const f of old.files ?? []) {
    const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
    await d.put("files", { id: f.id, name: f.name, type: f.type, data: new Blob([bytes], { type: f.type }) });
  }
  await writeMeta(old);
  return { notebooks: old.notebooks.length };
}

export function lastBackup(): number {
  try {
    return Number(localStorage.getItem(LAST_KEY)) || 0;
  } catch {
    return 0;
  }
}

export function markBackup() {
  try {
    localStorage.setItem(LAST_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}
