// Full backup of all notebooks, pages, folders and files as one JSON file,
// so nothing is lost if the browser clears its storage.
import { openDB } from "idb";
import type { Folder, Notebook, Page } from "./types";

interface BackupFile {
  app: "meganotes";
  version: 1;
  createdAt: string;
  notebooks: Notebook[];
  pages: Page[];
  folders: Folder[];
  files: { id: string; name: string; type: string; data: string }[];
}

async function blobToBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

function base64ToBlob(data: string, type: string): Blob {
  const bin = atob(data);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return new Blob([buf], { type });
}

async function open() {
  // same database and version as db.ts; opening it here only reads/writes
  return openDB("meganotes", 2);
}

export async function createBackup(): Promise<Blob> {
  const d = await open();
  const files = await d.getAll("files");
  const backup: BackupFile = {
    app: "meganotes",
    version: 1,
    createdAt: new Date().toISOString(),
    notebooks: await d.getAll("notebooks"),
    pages: await d.getAll("pages"),
    folders: await d.getAll("folders"),
    files: await Promise.all(
      files.map(async (f: { id: string; name: string; type: string; data: Blob }) => ({
        id: f.id,
        name: f.name,
        type: f.type,
        data: await blobToBase64(f.data),
      })),
    ),
  };
  return new Blob([JSON.stringify(backup)], { type: "application/json" });
}

/** Restores a backup. Existing notebooks with the same id are overwritten, others stay. */
export async function restoreBackup(file: File): Promise<{ notebooks: number }> {
  const data = JSON.parse(await file.text()) as BackupFile;
  if (data.app !== "meganotes" || !Array.isArray(data.notebooks)) throw new Error("Das ist keine Meganotes-Sicherung.");
  const d = await open();
  const tx = d.transaction(["notebooks", "pages", "folders", "files"], "readwrite");
  for (const f of data.files ?? []) {
    await tx.objectStore("files").put({ id: f.id, name: f.name, type: f.type, data: base64ToBlob(f.data, f.type) });
  }
  for (const f of data.folders ?? []) await tx.objectStore("folders").put(f);
  for (const p of data.pages ?? []) await tx.objectStore("pages").put(p);
  for (const n of data.notebooks) await tx.objectStore("notebooks").put(n);
  await tx.done;
  return { notebooks: data.notebooks.length };
}
