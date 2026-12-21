import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { getFile, saveFile } from "../model/db";
import { uid } from "../model/ids";
import type { Page } from "../model/types";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const docs = new Map<string, Promise<PDFDocumentProxy>>();

async function loadDoc(fileId: string): Promise<PDFDocumentProxy> {
  let p = docs.get(fileId);
  if (!p) {
    p = (async () => {
      const f = await getFile(fileId);
      if (!f) throw new Error("PDF-Datei nicht gefunden");
      const data = new Uint8Array(await f.data.arrayBuffer());
      return pdfjs.getDocument({ data }).promise;
    })();
    docs.set(fileId, p);
    p.catch(() => docs.delete(fileId));
  }
  return p;
}

/** Import a PDF file: stores the bytes and returns one page per PDF page. */
export async function importPdf(file: File): Promise<{ fileId: string; pages: Page[] }> {
  const fileId = uid();
  await saveFile({ id: fileId, name: file.name, type: file.type || "application/pdf", data: file });
  const doc = await loadDoc(fileId);
  const pages: Page[] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const pg = await doc.getPage(i + 1);
    const vp = pg.getViewport({ scale: 1 });
    pages.push({
      id: uid(),
      notebookId: "",
      width: vp.width,
      height: vp.height,
      template: "blank",
      paper: "#ffffff",
      pdf: { fileId, pageIndex: i },
      strokes: [],
      updatedAt: Date.now(),
    });
  }
  return { fileId, pages };
}

/** Render one PDF page into a fresh canvas at `scale` device pixels per point. */
export async function renderPdfPage(fileId: string, pageIndex: number, scale: number): Promise<HTMLCanvasElement> {
  const doc = await loadDoc(fileId);
  const pg = await doc.getPage(pageIndex + 1);
  const vp = pg.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));
  await pg.render({ canvas, viewport: vp }).promise;
  return canvas;
}

/** Extract the text layer of a PDF page (helps the tutor understand worksheets). */
export async function pdfPageText(fileId: string, pageIndex: number): Promise<string> {
  try {
    const doc = await loadDoc(fileId);
    const pg = await doc.getPage(pageIndex + 1);
    const tc = await pg.getTextContent();
    return tc.items
      .map((it) => ("str" in it ? it.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    return "";
  }
}

/** PDF user space → page coordinates (top-left origin), incl. rotation, crop box and user unit. */
export async function pdfPageTransform(fileId: string, pageIndex: number): Promise<number[]> {
  const doc = await loadDoc(fileId);
  return (await doc.getPage(pageIndex + 1)).getViewport({ scale: 1 }).transform;
}
