// Full-text search through typed text, imported PDFs and handwriting the AI has read.
import { pdfTexts } from "../pdf/pdf";
import { renderPageImage } from "../ink/pageRender";
import { readHandwriting } from "../tutor/ai";
import { canvasToBase64 } from "../tutor/claude";
import { db, getPage, getPages } from "./db";
import { getSettings } from "./settings";
import type { Notebook, Page } from "./types";

export interface Hit {
  notebook: Notebook;
  pageIndex: number;
  before: string;
  match: string;
  after: string;
}

export async function searchPages(
  notebooks: Notebook[],
  query: string,
  onHits: (hits: Hit[]) => void,
  cancelled: () => boolean,
  max = 40,
) {
  const q = query.toLowerCase();
  const hits: Hit[] = [];
  const ink = new Map((await (await db()).getAll("ink")).map((x) => [x.id, x.text]));
  for (const nb of notebooks) {
    for (const [i, p] of (await getPages(nb)).entries()) {
      if (cancelled()) return;
      const typed = (p.items ?? []).flatMap((it) => (it.type === "text" ? [it.text] : [])).join(" ");
      const text = `${typed} ${ink.get(p.id) ?? ""} ${p.pdf ? ((await pdfTexts(p.pdf.fileId))[p.pdf.pageIndex] ?? "") : ""}`.replace(/\s+/g, " ");
      const at = text.toLowerCase().indexOf(q);
      if (at < 0) continue;
      hits.push({
        notebook: nb,
        pageIndex: i,
        before: (at > 40 ? "… " : "") + text.slice(Math.max(0, at - 40), at),
        match: text.slice(at, at + q.length),
        after: text.slice(at + q.length, at + q.length + 60),
      });
      if (hits.length >= max) return onHits([...hits]);
    }
    if (cancelled()) return;
    onHits([...hits]);
  }
}

const hasInk = (p: Page) => p.strokes.filter((s) => s.kind === "pen").length > 3;

export type Unread = string;

/** Pages (their ids) whose handwriting has not been read yet, or has changed since. */
export async function unreadPages(notebooks: Notebook[]): Promise<Unread[]> {
  const stamps = new Map((await (await db()).getAll("ink")).map((x) => [x.id, x.stamp]));
  const out: Unread[] = [];
  for (const nb of notebooks) {
    for (const p of await getPages(nb)) if (hasInk(p) && stamps.get(p.id) !== String(p.updatedAt)) out.push(p.id);
  }
  return out;
}

/** Lets the AI read the handwriting of these pages, so the search finds it. */
export async function readPages(pages: Unread[], onProgress: (done: number) => void, signal: AbortSignal) {
  let done = 0;
  const queue = [...pages];
  const worker = async () => {
    for (let id; (id = queue.shift()) && !signal.aborted; ) {
      const p = await getPage(id);
      if (!p) continue;
      const img = await canvasToBase64(await renderPageImage(p, 1568));
      const text = await readHandwriting(getSettings(), { ...img, label: "" }, { quick: true, signal });
      await (await db()).put("ink", { id: p.id, stamp: String(p.updatedAt), text });
      onProgress(++done);
    }
  };
  await Promise.all([worker(), worker()]);
}
