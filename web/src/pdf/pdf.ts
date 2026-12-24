import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { db, getFile } from "../model/db";
import { uid } from "../model/ids";
import type { Page, StoredFile } from "../model/types";
import type { Word } from "./words";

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

/** A PDF made by "Als Datei" carries the notebook it was made from under this name. */
export const HEFT_FILE = "heft.meganotes";

async function heftIn(doc: PDFDocumentProxy): Promise<Uint8Array<ArrayBuffer> | undefined> {
  for (const [id, a] of (await doc.getAttachments().catch(() => null)) ?? []) {
    if (a.filename !== HEFT_FILE) continue;
    const bytes = await doc.getAttachmentContent(id).catch(() => null);
    return bytes ? new Uint8Array(bytes) : undefined;
  }
}

/** Reads a PDF and returns one page per PDF page. Nothing is stored yet. */
export async function importPdf(file: File): Promise<{ file: StoredFile; pages: Page[]; heft?: Uint8Array<ArrayBuffer> }> {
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
    return { file: stored, pages, heft: await heftIn(doc) };
  } finally {
    void doc.loadingTask.destroy();
  }
}

const view = (pg: PDFPageProxy, turn = 0, o: { scale: number; offsetX?: number; offsetY?: number } = { scale: 1 }) => pg.getViewport({ ...o, rotation: (pg.rotate + turn) % 360 });

/** Render one PDF page into a fresh canvas at `scale` device pixels per point. */
export function renderPdfPage(fileId: string, pageIndex: number, scale: number, turn?: number): Promise<HTMLCanvasElement> {
  return withDoc(fileId, async (doc) => {
    const pg = await doc.getPage(pageIndex + 1);
    const vp = view(pg, turn, { scale });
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
  turn?: number,
): Promise<HTMLCanvasElement> {
  return withDoc(fileId, async (doc) => {
    const pg = await doc.getPage(pageIndex + 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(r.w * scale));
    canvas.height = Math.max(1, Math.ceil(r.h * scale));
    await pg.render({ canvas, viewport: view(pg, turn, { scale, offsetX: -r.x * scale, offsetY: -r.y * scale }) }).promise;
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

/** The words of a page and where they stand (page coordinates), in reading order. */
export function pdfWords(fileId: string, pageIndex: number, turn?: number): Promise<Word[]> {
  return withDoc(fileId, async (doc) => {
    const pg = await doc.getPage(pageIndex + 1);
    const vp = view(pg, turn);
    const tc = await pg.getTextContent();
    const ctx = document.createElement("canvas").getContext("2d")!;
    const out: Word[] = [];
    let end: { x: number; y: number; h: number } | null = null;
    for (const it of tc.items) {
      if (!("str" in it) || !it.str) continue;
      const m = pdfjs.Util.transform(vp.transform, it.transform);
      const h = Math.hypot(m[2], m[3]);
      const unit = Math.hypot(vp.transform[0], vp.transform[1]);
      const [ux, uy] = [m[0], m[1]].map((v) => v / (Math.hypot(m[0], m[1]) || 1));
      const long = it.width * unit;
      if (!h || !long) continue;
      ctx.font = `20px ${tc.styles[it.fontName]?.fontFamily ?? "sans-serif"}`;
      const full = ctx.measureText(it.str).width || 1;
      const joins = !!end && Math.hypot(m[4] - end.x, m[5] - end.y) < h * 0.18 && Math.abs(h - end.h) < h * 0.5;
      for (const part of it.str.matchAll(/\S+/g)) {
        const at = (n: number) => (ctx.measureText(it.str.slice(0, n)).width / full) * long;
        const [from, to] = [at(part.index), at(part.index + part[0].length)];
        // the four corners, whichever way the text runs
        const xs: number[] = [],
          ys: number[] = [];
        for (const d of [from, to])
          for (const up of [-0.24 * h, 0.82 * h]) {
            xs.push(m[4] + ux * d + uy * up);
            ys.push(m[5] + uy * d - ux * up);
          }
        const [x, y] = [Math.min(...xs), Math.min(...ys)];
        out.push({ text: part[0], x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, ...(joins && part.index === 0 && out.length ? { glued: true } : {}) });
      }
      end = /\s$/.test(it.str) || it.hasEOL ? null : { x: m[4] + ux * long, y: m[5] + uy * long, h };
    }
    return out;
  });
}

/** PDF user space → page coordinates (top-left origin), incl. rotation, crop box and user unit. */
export function pdfPageTransform(fileId: string, pageIndex: number, turn?: number): Promise<number[]> {
  return withDoc(fileId, async (doc) => view(await doc.getPage(pageIndex + 1), turn).transform);
}

export interface OutlineEntry {
  title: string;
  depth: number;
  pageIndex: number;
}

type Dest = string | unknown[] | null | undefined;

async function destPage(doc: PDFDocumentProxy, dest: Dest): Promise<number | null> {
  const d = typeof dest === "string" ? await doc.getDestination(dest) : dest;
  const ref = d?.[0];
  const i = typeof ref === "number" ? ref : ref ? await doc.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0]) : -1;
  return i >= 0 && i < doc.numPages ? i : null;
}

const outlines = new Map<string, Promise<OutlineEntry[]>>();

/** Table of contents of a PDF, flattened. */
export function pdfOutline(fileId: string): Promise<OutlineEntry[]> {
  let o = outlines.get(fileId);
  if (!o) {
    o = withDoc(fileId, async (doc) => {
      const out: OutlineEntry[] = [];
      type Node = { title: string; dest: Dest; items: Node[] };
      const walk = async (nodes: Node[], depth: number) => {
        for (const n of nodes) {
          if (out.length >= 1000 || depth > 8) return;
          const pageIndex = await destPage(doc, n.dest).catch(() => null);
          if (pageIndex !== null && n.title.trim()) out.push({ title: n.title.trim(), depth, pageIndex });
          await walk(n.items ?? [], depth + 1);
        }
      };
      await walk(((await doc.getOutline()) ?? []) as unknown as Node[], 0);
      return out;
    }).catch(() => []);
    outlines.set(fileId, o);
  }
  return o;
}

export type PdfLink = { url: string } | { pageIndex: number };

/** The link at a point of a PDF page, if there is one. */
export function pdfLinkAt(fileId: string, pageIndex: number, x: number, y: number, turn?: number): Promise<PdfLink | null> {
  return withDoc(fileId, async (doc) => {
    const pg = await doc.getPage(pageIndex + 1);
    const [a, b, c, d, e, f] = view(pg, turn).transform;
    for (const an of await pg.getAnnotations()) {
      if (an.subtype !== "Link" || !Array.isArray(an.rect)) continue;
      const [x1, y1, x2, y2] = an.rect;
      const xs = [a * x1 + c * y1 + e, a * x2 + c * y2 + e],
        ys = [b * x1 + d * y1 + f, b * x2 + d * y2 + f];
      if (x < Math.min(...xs) - 3 || x > Math.max(...xs) + 3 || y < Math.min(...ys) - 3 || y > Math.max(...ys) + 3) continue;
      // only ordinary web and mail addresses, a PDF comes from anywhere
      if (typeof an.url === "string" && /^(https?|mailto):/i.test(an.url)) return { url: an.url };
      const to = await destPage(doc, an.dest).catch(() => null);
      if (to !== null) return { pageIndex: to };
    }
    return null;
  }).catch(() => null);
}
