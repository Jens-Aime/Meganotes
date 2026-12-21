import {
  PDFDocument,
  rgb,
  BlendMode,
  StandardFonts,
  LineCapStyle,
  concatTransformationMatrix,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  setLineCap,
  setLineWidth,
  setStrokingRgbColor,
  stroke,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { getFile } from "../model/db";
import type { Notebook, Page } from "../model/types";
import { HIGHLIGHT_ALPHA, isDark, strokeSvg } from "../ink/render";
import { templateShapes } from "../ink/templates";
import { LINE_HEIGHT, TEXT_PAD, drawTextItem, itemBBox, wrapText } from "../ink/items";
import { pdfPageTransform, renderPdfPage } from "./pdf";

function parseColor(c: string): { color: ReturnType<typeof rgb>; alpha: number } {
  let m = /^#([0-9a-f]{6})$/i.exec(c);
  if (m) {
    const n = parseInt(m[1], 16);
    return { color: rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255), alpha: 1 };
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(c);
  if (m) {
    const [r, g, b, a] = m[1].split(",").map((s) => parseFloat(s));
    return { color: rgb(r / 255, g / 255, b / 255), alpha: Number.isFinite(a) ? a : 1 };
  }
  return { color: rgb(0, 0, 0), alpha: 1 };
}

/** Typographic characters Helvetica lacks but that have a plain equivalent. */
function plain(text: string) {
  return text.replace(/[−–—]/g, "-").replace(/[„“”]/g, '"').replace(/[‚‘’]/g, "'");
}

/** Helvetica only knows Latin characters; √, ≤, π, emoji … need another way. */
function encodable(font: PDFFont, text: string) {
  try {
    font.encodeText(text.replace(/\n/g, " "));
    return true;
  } catch {
    return false;
  }
}

async function canvasBytes(c: HTMLCanvasElement, type: "image/png" | "image/jpeg") {
  const blob = await new Promise<Blob>((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error("Bild konnte nicht erzeugt werden"))), type, 0.9),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

async function drawItemsPdf(doc: PDFDocument, out: PDFPage, page: Page, font: PDFFont) {
  const h = page.height;
  const ordered = [...(page.items ?? [])].sort((a, b) => (a.type === "image" ? 0 : 1) - (b.type === "image" ? 0 : 1));
  for (const it of ordered) {
    if (it.type === "tape") continue; // on top of the ink, see drawTapes
    if (it.type === "image") {
      const f = await getFile(it.fileId);
      if (!f) continue;
      const bytes = new Uint8Array(await f.data.arrayBuffer());
      const img = f.type === "image/png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      out.drawImage(img, { x: it.x, y: h - it.y - it.h, width: it.w, height: it.h });
    } else {
      const lines = wrapText(it).map(plain);
      if (!encodable(font, lines.join(""))) {
        // draw the whole box as a sharp image so formulas don't turn into "?"
        const b = itemBBox(it);
        const c = document.createElement("canvas");
        c.width = Math.ceil(b.w * 4);
        c.height = Math.ceil(b.h * 4);
        const ctx = c.getContext("2d")!;
        ctx.setTransform(4, 0, 0, 4, -b.x * 4, -b.y * 4);
        drawTextItem(ctx, it);
        const img = await doc.embedPng(await canvasBytes(c, "image/png"));
        out.drawImage(img, { x: b.x, y: h - b.y - b.h, width: b.w, height: b.h });
        continue;
      }
      const { color, alpha } = parseColor(it.color);
      lines.forEach((line, i) => {
        if (!line) return;
        const baseline = it.y + TEXT_PAD + i * it.size * LINE_HEIGHT + it.size * 0.1 + it.size * 0.82;
        out.drawText(line, { x: it.x + TEXT_PAD, y: h - baseline, size: it.size, font, color, opacity: alpha });
      });
    }
  }
}

function drawInk(out: PDFPage, page: Page) {
  const h = page.height;
  const hl = page.strokes.filter((s) => s.kind === "highlighter");
  const pens = page.strokes.filter((s) => s.kind === "pen");
  for (const s of hl) {
    const { color } = parseColor(s.color);
    out.drawSvgPath(strokeSvg(s), { x: 0, y: h, color, opacity: HIGHLIGHT_ALPHA, blendMode: BlendMode.Multiply, borderWidth: 0 });
  }
  for (const s of pens) {
    const { color, alpha } = parseColor(s.color);
    out.drawSvgPath(strokeSvg(s), { x: 0, y: h, color, opacity: alpha, borderWidth: 0 });
  }
}

function push(groups: Map<string, number[][]>, key: string, seg: number[]) {
  const g = groups.get(key);
  if (g) g.push(seg);
  else groups.set(key, [seg]);
}

/** Inverse of a PDF matrix [a b c d e f] */
function invert([a, b, c, d, e, f]: number[]) {
  const k = a * d - b * c;
  return [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k];
}

export async function exportPdf(nb: Notebook, pages: Page[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  out.setTitle(nb.title);
  out.setCreator("Meganotes");
  const sources = new Map<string, PDFDocument | null>();
  const font = await out.embedFont(StandardFonts.Helvetica);

  for (const [index, page] of pages.entries()) {
    let target: PDFPage;
    let mapped = false;
    if (page.pdf) {
      const { fileId, pageIndex } = page.pdf;
      if (!sources.has(fileId)) {
        const f = await getFile(fileId);
        if (!f) throw new Error(`Das Original-PDF zu Seite ${index + 1} fehlt.`);
        // protected or damaged files can't be copied page by page → null = use images
        const src = await PDFDocument.load(await f.data.arrayBuffer(), { ignoreEncryption: true }).catch(() => null);
        sources.set(fileId, src && !src.isEncrypted ? src : null);
      }
      const src = sources.get(fileId);
      const copied = src ? await out.copyPages(src, [pageIndex]).catch(() => null) : null;
      if (copied) {
        target = out.addPage(copied[0]);
        // our drawing space (origin bottom-left, page.height tall) → the page's own
        // coordinates, which may be rotated, cropped or scaled
        const [a, b, c, d, e, f] = invert(await pdfPageTransform(fileId, pageIndex));
        const h = page.height;
        target.pushOperators(pushGraphicsState(), concatTransformationMatrix(a, b, -c, -d, c * h + e, d * h + f));
        mapped = true;
      } else {
        target = out.addPage([page.width, page.height]);
        const img = await out.embedJpg(await canvasBytes(await renderPdfPage(fileId, pageIndex, 2.5), "image/jpeg"));
        target.drawImage(img, { x: 0, y: 0, width: page.width, height: page.height });
      }
    } else {
      target = out.addPage([page.width, page.height]);
      const paper = parseColor(page.paper);
      target.drawRectangle({ x: 0, y: 0, width: page.width, height: page.height, color: paper.color });
      const { lines, dots, labels } = templateShapes(page.template, page.width, page.height, isDark(page.paper));
      // plain PDF operators, grouped by look, keep even millimetre paper small
      const groups = new Map<string, number[][]>();
      for (const l of lines) push(groups, `${l.color}|${l.width}`, [l.x1, l.y1, l.x2, l.y2]);
      for (const d of dots) push(groups, `${d.color}|${d.r * 2}|dot`, [d.x, d.y, d.x, d.y]);
      for (const [key, segs] of groups) {
        const [hex, width, dot] = key.split("|");
        const { red, green, blue } = parseColor(hex).color;
        target.pushOperators(
          pushGraphicsState(),
          setStrokingRgbColor(red, green, blue),
          setLineWidth(+width),
          setLineCap(dot ? LineCapStyle.Round : LineCapStyle.Butt), // a dot is a line of length 0
          ...segs.flatMap(([x1, y1, x2, y2]) => [moveTo(x1, page.height - y1), lineTo(x2, page.height - y2)]),
          stroke(),
          popGraphicsState(),
        );
      }
      for (const t of labels) target.drawText(t.text, { x: t.x, y: page.height - t.y, size: t.size, font, color: parseColor(t.color).color });
    }
    await drawItemsPdf(out, target, page, font);
    drawInk(target, page);
    for (const it of page.items ?? []) {
      if (it.type !== "tape" || it.open) continue;
      target.drawRectangle({ x: it.x, y: page.height - it.y - it.h, width: it.w, height: it.h, color: parseColor(it.color).color });
    }
    if (mapped) target.pushOperators(popGraphicsState());
  }
  return out.save();
}

export function downloadBytes(bytes: Uint8Array, name: string, type = "application/pdf") {
  downloadBlob(new Blob([bytes as BlobPart], { type }), name);
}

export function downloadBlob(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type });
  // iPad: the share sheet is the most natural way to save/send a file
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    nav.share({ files: [file], title: name }).catch((e) => {
      // closing the share sheet is not an error
      if ((e as DOMException)?.name !== "AbortError") fallback();
    });
    return;
  }
  fallback();
  function fallback() {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
