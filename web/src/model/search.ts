// Full-text search through typed text and imported PDFs (not handwriting).
import { pdfTexts } from "../pdf/pdf";
import { getPages } from "./db";
import type { Notebook } from "./types";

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
  for (const nb of notebooks) {
    for (const [i, p] of (await getPages(nb)).entries()) {
      if (cancelled()) return;
      const typed = (p.items ?? []).flatMap((it) => (it.type === "text" ? [it.text] : [])).join(" ");
      const text = `${typed} ${p.pdf ? ((await pdfTexts(p.pdf.fileId))[p.pdf.pageIndex] ?? "") : ""}`.replace(/\s+/g, " ");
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
