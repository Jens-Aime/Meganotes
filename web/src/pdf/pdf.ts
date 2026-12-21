import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { db, getFile } from "../model/db";
import { uid } from "../model/ids";
import type { Page, StoredFile } from "../model/types";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
export { workerUrl };

// Extra data pdf.js needs for scans (JPEG2000/JBIG2), Asian fonts and PDFs
// without embedded fonts. Copied into the build by vite.config.ts.
const asset = (dir: string) => new URL(`./pdfjs/${dir}/`, document.baseURI).href;

function open(data: Uint8Array) {
  return pdfjs.getDocument({
    data,
    cMapUrl: asset("cmaps"),
    standardFontDataUrl: asset("standard_fonts"),
    wasmUrl: asset("wasm"),
    iccUrl: asset("iccs"),
  }).promise;
}

/** Open documents; only a few stay in memory (an iPad can't hold a whole semester). */
const MAX_OPEN = 2;
const docs = new Map<string, { doc: Promise<PDFDocumentProxy>; users: number; used: number }>();

async function withDoc<T>(fileId: string, fn: (doc: PDFDocumentProxy) => Promise<T>): Promise<T> {
  let e = docs.get(fileId);
  if (!e) {
    e = {
      doc: getFile(fileId).then(async (f) => {
        if (!f) throw new Error("PDF-Datei nicht gefunden");
        return open(new Uint8Array(await f.data.arrayBuffer()));
      }),
      users: 0,
      used: 0,
    };
    docs.set(fileId, e);
  }
  e.users++;
  try {
    return await fn(await e.doc);
  } catch (err) {
    e.doc.catch(() => docs.delete(fileId));
    throw err;
  } finally {
    e.users--;
    e.used = performance.now();
    const idle = [...docs].filter(([, x]) => !x.users).sort((x, y) => x[1].used - y[1].used);
    while (docs.size > MAX_OPEN && idle.length) {
      const [id, x] = idle.shift()!;
      docs.delete(id);
      x.doc.then((doc) => doc.loadingTask.destroy()).catch(() => {});
    }
  }
}

/** Reads a PDF and returns one page per PDF page. Nothing is stored yet. */
export async function importPdf(file: File): Promise<{ file: StoredFile; pages: Page[] }> {
  const bytes = await file.arrayBuffer();
  const id = uid();
  // copy the bytes: a picked file may become unreadable later
  const stored: StoredFile = { id, name: file.name, type: "application/pdf", data: new Blob([bytes], { type: "application/pdf" }) };
  let doc: PDFDocumentProxy;
  try {
    doc = await open(new Uint8Array(bytes));
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === "PasswordException") throw new Error("Die Datei ist mit einem Passwort geschützt.");
    if (name === "InvalidPDFException") throw new Error("Die Datei ist kein lesbares PDF.");
    throw e;
  }
  try {
    const pages: Page[] = [];
    for (let i = 0; i < doc.numPages; i++) {
      const vp = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
      pages.push({
        id: uid(),
        notebookId: "",
        width: vp.width,
        height: vp.height,
        template: "blank",
        paper: "#ffffff",
        pdf: { fileId: id, pageIndex: i },
        strokes: [],
        updatedAt: Date.now(),
      });
    }
    return { file: stored, pages };
  } finally {
    void doc.loadingTask.destroy();
  }
}

/** Render one PDF page into a fresh canvas at `scale` device pixels per point. */
export function renderPdfPage(fileId: string, pageIndex: number, scale: number): Promise<HTMLCanvasElement> {
  return withDoc(fileId, async (doc) => {
    const pg = await doc.getPage(pageIndex + 1);
    const vp = pg.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    await pg.render({ canvas, viewport: vp }).promise;
    pg.cleanup();
    return canvas;
  });
}

/** Render only a part of a page (in points), e.g. what is visible when zoomed in. */
export function renderPdfRegion(
  fileId: string,
  pageIndex: number,
  scale: number,
  r: { x: number; y: number; w: number; h: number },
): Promise<HTMLCanvasElement> {
  return withDoc(fileId, async (doc) => {
    const pg = await doc.getPage(pageIndex + 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(r.w * scale));
    canvas.height = Math.max(1, Math.ceil(r.h * scale));
    await pg.render({ canvas, viewport: pg.getViewport({ scale, offsetX: -r.x * scale, offsetY: -r.y * scale }) }).promise;
    return canvas;
  });
}

async function readText(doc: PDFDocumentProxy, pageIndex: number) {
  const tc = await (await doc.getPage(pageIndex + 1)).getTextContent();
  return tc.items
    .map((it) => ("str" in it ? it.str + (it.hasEOL ? " " : "") : ""))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** Extract the text layer of a PDF page (helps the tutor understand worksheets). */
export function pdfPageText(fileId: string, pageIndex: number): Promise<string> {
  return withDoc(fileId, (doc) => readText(doc, pageIndex)).catch(() => "");
}

/** Text of all pages of a PDF, read once and then kept for searching. */
export async function pdfTexts(fileId: string): Promise<string[]> {
  const d = await db();
  const hit = await d.get("texts", fileId);
  if (hit) return hit.pages;
  const pages = await withDoc(fileId, async (doc) => {
    const out: string[] = [];
    for (let i = 0; i < doc.numPages; i++) out.push(await readText(doc, i).catch(() => ""));
    return out;
  }).catch(() => null);
  if (!pages) return [];
  await d.put("texts", { id: fileId, pages }).catch(() => {});
  return pages;
}

/** PDF user space → page coordinates (top-left origin), incl. rotation, crop box and user unit. */
export function pdfPageTransform(fileId: string, pageIndex: number): Promise<number[]> {
  return withDoc(fileId, async (doc) => (await doc.getPage(pageIndex + 1)).getViewport({ scale: 1 }).transform);
}
