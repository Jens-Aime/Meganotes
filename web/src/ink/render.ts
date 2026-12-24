import { isClosed } from "./geometry";
import type { Page, Stroke } from "../model/types";
import { templateShapes } from "./templates";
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
export const FILL_ALPHA = 0.2;
const insides = new WeakMap<Stroke, string>();
/** The inside of a filled shape as an SVG path, "" if it has none (any more). */
export function insideSvg(s: Stroke): string {
  if (!s.fill || s.kind !== "pen") return "";
  let d = insides.get(s);
  if (d === undefined) insides.set(s, (d = isClosed(s) ? `M${s.points.map(([x, y]) => `${+x.toFixed(2)} ${+y.toFixed(2)}`).join("L")}Z` : ""));
  return d;
}

export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], dark = false) {
  for (const s of strokes) {
    const inside = insideSvg(s);
    if (!inside) continue;
    ctx.save();
    ctx.globalAlpha = FILL_ALPHA;
    ctx.fillStyle = s.color;
    ctx.fill(new Path2D(inside));
    ctx.restore();
  }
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

/** `hairline` = thinnest line to draw, so small previews stay readable. */
export function drawTemplate(ctx: CanvasRenderingContext2D, page: Page, hairline = 0) {
  ctx.fillStyle = page.paper;
  ctx.fillRect(0, 0, page.width, page.height);
  if (page.pdf) return;
  const { lines, dots, labels } = templateShapes(page.template, page.width, page.height, isDark(page.paper));
  // one path per colour and width: hundreds of lines cost as much as a few
  const groups = new Map<string, Path2D>();
  for (const l of lines) {
    const key = `${l.color}|${Math.max(hairline, l.width)}`;
    let path = groups.get(key);
    if (!path) groups.set(key, (path = new Path2D()));
    path.moveTo(l.x1, l.y1);
    path.lineTo(l.x2, l.y2);
  }
  for (const [key, path] of groups) {
    const [color, width] = key.split("|");
    ctx.strokeStyle = color;
    ctx.lineWidth = +width;
    ctx.stroke(path);
  }
  if (dots.length) {
    const path = new Path2D();
    for (const d of dots) {
      const r = Math.max(d.r, hairline * 0.7);
      path.moveTo(d.x + r, d.y);
      path.arc(d.x, d.y, r, 0, Math.PI * 2);
    }
    ctx.fillStyle = dots[0].color;
    ctx.fill(path);
  }
  for (const t of labels) {
    ctx.fillStyle = t.color;
    ctx.font = `${t.size}px -apple-system, system-ui, Helvetica, Arial, sans-serif`;
    ctx.fillText(t.text, t.x, t.y);
  }
}
