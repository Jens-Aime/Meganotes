import type { Page } from "../model/types";
import { renderPdfPage } from "../pdf/pdf";
import { drawStrokes, drawTemplate, isDark } from "./render";
import type { BBox } from "./geometry";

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
      const pdf = await renderPdfPage(page.pdf.fileId, page.pdf.pageIndex, scale);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(pdf, 0, 0, w, h);
    } catch (e) {
      console.warn("PDF render failed", e);
    }
  }
  return c;
}

/** Ink on top of an existing base. */
export function renderInk(
  target: HTMLCanvasElement,
  base: HTMLCanvasElement | null,
  page: Page,
  scale: number,
  exclude?: Set<string>,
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
  const strokes = exclude?.size ? page.strokes.filter((s) => !exclude.has(s.id)) : page.strokes;
  drawStrokes(ctx, strokes, isDark(page.paper));
}

/** Full page image, e.g. for the tutor or thumbnails. */
export async function renderPageImage(page: Page, maxSide: number, region?: BBox): Promise<HTMLCanvasElement> {
  const r = region ?? { x: 0, y: 0, w: page.width, h: page.height };
  const scale = Math.min(maxSide / Math.max(r.w, r.h), 4);
  const fullBase = await renderBase(page, scale);
  const full = document.createElement("canvas");
  full.width = fullBase.width;
  full.height = fullBase.height;
  renderInk(full, fullBase, page, scale);
  if (!region) return full;
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(r.w * scale));
  out.height = Math.max(1, Math.round(r.h * scale));
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = page.paper;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(full, -r.x * scale, -r.y * scale);
  return out;
}
