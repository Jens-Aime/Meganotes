import type { Page, Stroke, Template } from "../model/types";
import { polygonsToPath, polygonsToSvg, strokePolygons } from "./stroke";

const pathCache = new WeakMap<Stroke, Path2D>();

export function strokeSvg(s: Stroke): string {
  return polygonsToSvg(strokePolygons(s));
}

export function strokePath(s: Stroke): Path2D {
  let p = pathCache.get(s);
  if (!p) {
    p = polygonsToPath(strokePolygons(s));
    pathCache.set(s, p);
  }
  return p;
}

export const HIGHLIGHT_ALPHA = 0.38;

/** Draw strokes. ctx must already be in page coordinates. */
export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], dark = false) {
  // highlighter under the ink, like a real marker
  const hl = strokes.filter((s) => s.kind === "highlighter");
  if (hl.length) {
    ctx.save();
    ctx.globalAlpha = HIGHLIGHT_ALPHA;
    if (!dark) ctx.globalCompositeOperation = "multiply";
    for (const s of hl) {
      ctx.fillStyle = s.color;
      ctx.fill(strokePath(s));
    }
    ctx.restore();
  }
  for (const s of strokes) {
    if (s.kind !== "pen") continue;
    ctx.fillStyle = s.color;
    ctx.fill(strokePath(s));
  }
}

export function drawLiveStroke(ctx: CanvasRenderingContext2D, s: Stroke) {
  const path = polygonsToPath(strokePolygons(s));
  ctx.save();
  if (s.kind === "highlighter") ctx.globalAlpha = HIGHLIGHT_ALPHA;
  ctx.fillStyle = s.color;
  ctx.fill(path);
  ctx.restore();
}

export function isDark(paper: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(paper);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255,
    g = (n >> 8) & 255,
    b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 110;
}

export interface TemplateLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
}
export interface TemplateDot {
  x: number;
  y: number;
  r: number;
  color: string;
}

/** Template geometry, shared by canvas rendering and PDF export. */
export function templateShapes(
  template: Template,
  w: number,
  h: number,
  dark: boolean,
): { lines: TemplateLine[]; dots: TemplateDot[] } {
  const line = dark ? "rgba(255,255,255,0.16)" : "#c8d6e8";
  const fine = dark ? "rgba(255,255,255,0.10)" : "#dfe6ee";
  const margin = dark ? "rgba(255,120,120,0.35)" : "#f0b4b4";
  const lines: TemplateLine[] = [];
  const dots: TemplateDot[] = [];
  const mm = 72 / 25.4;
  if (template === "lined" || template === "cornell") {
    const step = 8 * mm;
    const top = template === "cornell" ? 22 * mm : 25 * mm;
    const bottom = template === "cornell" ? h - 50 * mm : h - 10 * mm;
    for (let y = top; y <= bottom; y += step) {
      lines.push({ x1: 0, y1: y, x2: w, y2: y, color: line, width: 0.6 });
    }
    if (template === "lined") {
      lines.push({ x1: 22 * mm, y1: 0, x2: 22 * mm, y2: h, color: margin, width: 0.7 });
    } else {
      const cue = w * 0.3;
      const dark2 = dark ? "rgba(255,255,255,0.35)" : "#9fb3cc";
      lines.push({ x1: cue, y1: top - step, x2: cue, y2: h - 50 * mm, color: dark2, width: 0.9 });
      lines.push({ x1: 0, y1: h - 50 * mm, x2: w, y2: h - 50 * mm, color: dark2, width: 0.9 });
      lines.push({ x1: 0, y1: top - step, x2: w, y2: top - step, color: dark2, width: 0.9 });
    }
  } else if (template === "grid") {
    const step = 5 * mm;
    for (let x = step; x < w; x += step) lines.push({ x1: x, y1: 0, x2: x, y2: h, color: fine, width: 0.5 });
    for (let y = step; y < h; y += step) lines.push({ x1: 0, y1: y, x2: w, y2: y, color: fine, width: 0.5 });
  } else if (template === "dotted") {
    const step = 5 * mm;
    const c = dark ? "rgba(255,255,255,0.3)" : "#b9c4d0";
    for (let y = step; y < h; y += step) for (let x = step; x < w; x += step) dots.push({ x, y, r: 0.75, color: c });
  }
  return { lines, dots };
}

export function drawTemplate(ctx: CanvasRenderingContext2D, page: Page) {
  ctx.fillStyle = page.paper;
  ctx.fillRect(0, 0, page.width, page.height);
  if (page.pdf) return;
  const { lines, dots } = templateShapes(page.template, page.width, page.height, isDark(page.paper));
  for (const l of lines) {
    ctx.strokeStyle = l.color;
    ctx.lineWidth = l.width;
    ctx.beginPath();
    ctx.moveTo(l.x1, l.y1);
    ctx.lineTo(l.x2, l.y2);
    ctx.stroke();
  }
  for (const d of dots) {
    ctx.fillStyle = d.color;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.fill();
  }
}
