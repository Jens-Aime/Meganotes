import type { Page } from "../model/types";
import { renderPdfPage } from "../pdf/pdf";
import { drawStrokes, drawTemplate, isDark } from "./render";
import { drawItems, drawTapes, loadImage } from "./items";
import type { BBox } from "./geometry";

/** Safari holds on to the memory of a canvas long after nobody uses it, unless it is made empty. */
export function freeCanvas(c: HTMLCanvasElement | null | undefined) {
  if (c) c.width = c.height = 0;
}

/** Background (paper + template + PDF) for a page at `scale` px/pt. */
export async function renderBase(page: Page, scale: number): Promise<HTMLCanvasElement> {
  const w = Math.max(1, Math.round(page.width * scale));
  const h = Math.max(1, Math.round(page.height * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  drawTemplate(ctx, page);
  if (page.pdf) {
    try {
      const pdf = await renderPdfPage(page.pdf.fileId, page.pdf.pageIndex, scale, page.pdf.turn);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(pdf, 0, 0, w, h);
      freeCanvas(pdf);
    } catch (e) {
      console.warn("PDF render failed", e);
    }
  }
  return c;
}

/** Page content (items + ink) on top of an existing base. */
export function renderInk(
  target: HTMLCanvasElement,
  base: HTMLCanvasElement | null,
  page: Page,
  scale: number,
  exclude?: Set<string>,
  onImage?: () => void,
  faint?: Set<string>,
) {
  const ctx = target.getContext("2d")!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, target.width, target.height);
  if (base) ctx.drawImage(base, 0, 0, target.width, target.height);
  else {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawTemplate(ctx, page);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  drawPageContent(ctx, page, exclude, onImage, faint);
}

/** Strokes in `faint` are only hinted at (what comes later in a recording). */
export function drawPageContent(ctx: CanvasRenderingContext2D, page: Page, exclude?: Set<string>, onImage?: () => void, faint?: Set<string>) {
  drawItems(ctx, page.items, { exclude, onImage });
  const strokes = exclude?.size || faint ? page.strokes.filter((s) => !exclude?.has(s.id) && !faint?.has(s.id)) : page.strokes;
  if (faint) {
    ctx.save();
    ctx.globalAlpha = 0.14;
    drawStrokes(ctx, page.strokes.filter((s) => faint.has(s.id) && s.kind === "pen"), isDark(page.paper));
    ctx.restore();
  }
  drawStrokes(ctx, strokes, isDark(page.paper));
  drawTapes(ctx, page.items, exclude);
}

/** Full page image, e.g. for the tutor or thumbnails. */
export async function renderPageImage(page: Page, maxSide: number, region?: BBox): Promise<HTMLCanvasElement> {
  await Promise.all((page.items ?? []).filter((i) => i.type === "image").map((i) => loadImage(i.fileId)));
  const r = region ?? { x: 0, y: 0, w: page.width, h: page.height };
  const scale = Math.min(maxSide / Math.max(r.w, r.h), 4);
  const fullBase = await renderBase(page, scale);
  const full = document.createElement("canvas");
  full.width = fullBase.width;
  full.height = fullBase.height;
  renderInk(full, fullBase, page, scale);
  freeCanvas(fullBase);
  if (!region) return full;
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(r.w * scale));
  out.height = Math.max(1, Math.round(r.h * scale));
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = page.paper;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(full, -r.x * scale, -r.y * scale);
  freeCanvas(full);
  return out;
}
