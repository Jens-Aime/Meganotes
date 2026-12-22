import type { Folder } from "./types";
import { getPages, listFolders, listNotebooks, reachable } from "./db";
import { flushAll } from "./saver";
import { ZipWriter } from "./zip";

/** Every notebook (or only these) as an ordinary PDF, in the folders it lies in. */
export async function takeout(progress: (done: number, all: number) => void, only?: Set<string>) {
  const { exportPdf } = await import("../pdf/export");
  await flushAll();
  const all = reachable(await listNotebooks(), await listFolders());
  const list = all.notebooks.filter((n) => !n.trashedAt && (!only || only.has(n.id))).sort((a, b) => a.title.localeCompare(b.title, "de", { numeric: true }));
  const by = new Map(all.folders.map((f) => [f.id, f]));
  const zip = new ZipWriter();
  const failed: string[] = [];
  for (const [i, nb] of list.entries()) {
    progress(i, list.length);
    const path = [nb.title];
    for (let f: Folder | undefined = by.get(nb.folderId ?? ""); f; f = by.get(f.parentId ?? "")) path.unshift(f.name);
    let bytes;
    try {
      bytes = await exportPdf(nb, await getPages(nb));
    } catch (e) {
      console.warn("PDF", e);
      failed.push(nb.title);
      continue;
    }
    zip.add(path, ".pdf", bytes as Uint8Array<ArrayBuffer>);
  }
  return { blob: zip.finish(), count: zip.count, failed };
}
