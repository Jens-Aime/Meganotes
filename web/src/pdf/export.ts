import {
  PDFDocument,
  PDFString,
  rgb,
  BlendMode,
  StandardFonts,
  LineCapStyle,
  concatTransformationMatrix,
  degrees,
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
import { targetOf, type Target } from "../model/jump";
import { getFile } from "../model/db";
import type { Notebook, Page, PageItem } from "../model/types";
import { FILL_ALPHA, HIGHLIGHT_ALPHA, insideSvg, isDark, strokeSvg } from "../ink/render";
import { templateShapes } from "../ink/templates";
import { LINE_HEIGHT, TEXT_PAD, boxRadius, drawTextItem, itemBox, wrapText } from "../ink/items";
import { renderPageImage } from "../ink/pageRender";
import { HEFT_FILE, pdfPageTransform, renderPdfPage } from "./pdf";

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

/** Following operators draw an item turned around its centre; undo with popGraphicsState. */
function turn(out: PDFPage, it: PageItem, h: number) {
  const b = itemBox(it);
  const cx = b.x + b.w / 2,
    cy = h - b.y - b.h / 2,
    c = Math.cos(-(it.rot ?? 0)),
    s = Math.sin(-(it.rot ?? 0));
  out.pushOperators(pushGraphicsState(), concatTransformationMatrix(c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy));
}

async function drawItemsPdf(doc: PDFDocument, out: PDFPage, page: Page, font: PDFFont, bold: PDFFont) {
  const h = page.height;
  const ordered = [...(page.items ?? [])].sort((a, b) => (a.type === "image" ? 0 : 1) - (b.type === "image" ? 0 : 1));
  for (const it of ordered) {
    if (it.type === "tape") continue; // on top of the ink, see drawTapes
    turn(out, it, h);
    await drawItemPdf(doc, out, it, h, it.type === "text" && it.bold ? bold : font);
    out.pushOperators(popGraphicsState());
  }
}

async function drawItemPdf(doc: PDFDocument, out: PDFPage, it: Exclude<PageItem, { type: "tape" }>, h: number, font: PDFFont) {
    if (it.type === "image") {
      const f = await getFile(it.fileId);
      if (!f) return;
      const bytes = new Uint8Array(await f.data.arrayBuffer());
      const img = f.type === "image/png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      out.drawImage(img, { x: it.x, y: h - it.y - it.h, width: it.w, height: it.h });
    } else {
      const lines = wrapText(it).map(plain);
      if (it.math || !encodable(font, lines.join(""))) {
        // draw the whole box as a sharp image so formulas don't turn into "?"
        const b = itemBox(it);
        const c = document.createElement("canvas");
        const k = Math.min(it.math ? 6 : 4, 4000 / Math.max(b.w, b.h));
        c.width = Math.ceil(b.w * k);
        c.height = Math.ceil(b.h * k);
        const ctx = c.getContext("2d")!;
        ctx.setTransform(c.width / b.w, 0, 0, c.height / b.h, (-b.x * c.width) / b.w, (-b.y * c.height) / b.h);
        drawTextItem(ctx, it);
        const img = await doc.embedPng(await canvasBytes(c, "image/png"));
        out.drawImage(img, { x: b.x, y: h - b.y - b.h, width: b.w, height: b.h });
        return;
      }
      if (it.bg) {
        const { h: bh } = itemBox(it),
          r = boxRadius(it),
          w = it.w;
        out.drawSvgPath(`M${r} 0H${w - r}Q${w} 0 ${w} ${r}V${bh - r}Q${w} ${bh} ${w - r} ${bh}H${r}Q0 ${bh} 0 ${bh - r}V${r}Q0 0 ${r} 0Z`, { x: it.x, y: h - it.y, color: parseColor(it.bg).color, borderWidth: 0 });
      }
      const { color, alpha } = parseColor(it.color);
      lines.forEach((l, i) => {
        const line = it.align ? l.trim() : l;
        if (!line) return;
        const free = it.align ? it.w - TEXT_PAD * 2 - font.widthOfTextAtSize(line, it.size) : 0;
        const baseline = it.y + TEXT_PAD + i * it.size * LINE_HEIGHT + it.size * 0.1 + it.size * 0.82;
        const x = it.x + TEXT_PAD + (it.align === "center" ? free / 2 : free);
        out.drawText(line, { x, y: h - baseline, size: it.size, font, color, opacity: alpha });
        if (it.link) out.drawRectangle({ x, y: h - baseline - it.size * 0.22, width: font.widthOfTextAtSize(line.trimEnd(), it.size), height: it.size * 0.06, color, opacity: alpha });
      });
    }
}

function drawInk(out: PDFPage, page: Page) {
  const h = page.height;
  const hl = page.strokes.filter((s) => s.kind === "highlighter");
  const pens = page.strokes.filter((s) => s.kind === "pen");
  for (const s of pens) {
    const inside = insideSvg(s);
    if (inside) out.drawSvgPath(inside, { x: 0, y: h, color: parseColor(s.color).color, opacity: FILL_ALPHA, borderWidth: 0 });
  }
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

export async function exportPdf(nb: Notebook, pages: Page[], heft?: Uint8Array): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  out.setTitle(nb.title);
  out.setCreator("Meganotes");
  const sources = new Map<string, PDFDocument | null>();
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);

  const made = new Map<string, PDFPage>();
  const links: { on: PDFPage; rect: number[]; to: Target }[] = [];

  for (const [index, page] of pages.entries()) {
    let target: PDFPage;
    let place = (x: number, y: number) => [x, page.height - y];
    let mapped = false;
    if (page.pdf) {
      const { fileId, pageIndex, turn: by = 0 } = page.pdf;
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
        if (by) target.setRotation(degrees((target.getRotation().angle + by) % 360));
        // our drawing space (origin bottom-left, page.height tall) → the page's own
        // coordinates, which may be rotated, cropped or scaled
        const [a, b, c, d, e, f] = invert(await pdfPageTransform(fileId, pageIndex, by));
        const h = page.height;
        target.pushOperators(pushGraphicsState(), concatTransformationMatrix(a, b, -c, -d, c * h + e, d * h + f));
        mapped = true;
        place = (x, y) => [a * x - c * (h - y) + c * h + e, b * x - d * (h - y) + d * h + f];
      } else {
        target = out.addPage([page.width, page.height]);
        const img = await out.embedJpg(await canvasBytes(await renderPdfPage(fileId, pageIndex, 2.5, by), "image/jpeg"));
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
    await drawItemsPdf(out, target, page, font, bold);
    drawInk(target, page);
    for (const it of page.items ?? []) {
      if (it.type !== "tape" || it.open) continue;
      turn(target, it, page.height);
      target.drawRectangle({ x: it.x, y: page.height - it.y - it.h, width: it.w, height: it.h, color: parseColor(it.color).color });
      target.pushOperators(popGraphicsState());
    }
    if (mapped) target.pushOperators(popGraphicsState());
    made.set(page.id, target);
    for (const it of page.items ?? []) {
      const to = it.type === "text" && targetOf(it);
      if (!to) continue;
      const { x, y, w, h } = itemBox(it);
      const [c, s] = [Math.cos(it.rot ?? 0), Math.sin(it.rot ?? 0)];
      const at = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([u, v]) => place(x + w / 2 + (u * c - v * s) / 2, y + h / 2 + (u * s + v * c) / 2));
      const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
      links.push({ on: target, rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], to });
    }
  }
  // now that every page exists
  for (const { on, rect, to } of links) {
    const page = "page" in to && made.get(to.page);
    if (!page && !("url" in to)) continue; // leads out of this PDF
    const action = page ? { Dest: [page.ref, "XYZ", null, null, null] } : { A: { Type: "Action", S: "URI", URI: PDFString.of((to as { url: string }).url) } };
    on.node.addAnnot(out.context.register(out.context.obj({ Type: "Annot", Subtype: "Link", Rect: rect, Border: [0, 0, 0], ...action })));
  }
  if (heft) await out.attach(heft, HEFT_FILE, { mimeType: "application/octet-stream" });
  return out.save();
}

/** No character that a file system doesn't like. */
export const fileName = (title: string, none = "Notizbuch") => (title || none).replace(/[\\/:*?"<>|]/g, "-");

export function downloadBytes(bytes: Uint8Array, name: string, type = "application/pdf") {
  downloadBlob(new Blob([bytes as BlobPart], { type }), name);
}

export function downloadBlob(blob: Blob, name: string) {
  shareFiles([new File([blob], name, { type: blob.type })]);
}

/** Tells the app that files are ready but need one more tap to be shared. */
export const SHARE_EVENT = "meganotes:share";

export function shareFiles(files: File[]) {
  // iPad: the share sheet is the most natural way to save/send a file
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (!nav.canShare?.({ files })) return saveFiles(files);
  nav.share({ files }).catch((e) => {
    const name = (e as DOMException)?.name;
    if (name === "AbortError") return; // closing the share sheet is not an error
    // creating a big file took too long after the tap: ask for another one
    if (name === "NotAllowedError") window.dispatchEvent(new CustomEvent(SHARE_EVENT, { detail: files }));
    else saveFiles(files);
  });
}

function saveFiles(files: File[]) {
  files.forEach((f, i) =>
    setTimeout(() => {
      const url = URL.createObjectURL(f);
      const a = document.createElement("a");
      a.href = url;
      a.download = f.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }, i * 250),
  );
}

/** Pages as pictures, e.g. for a chat. */
export async function exportImages(title: string, pages: { page: Page; index: number }[]): Promise<File[]> {
  const out: File[] = [];
  for (const { page, index } of pages) {
    const c = await renderPageImage(page, 2200);
    out.push(new File([(await canvasBytes(c, "image/png")) as BlobPart], `${title} - Seite ${index + 1}.png`, { type: "image/png" }));
  }
  return out;
}
