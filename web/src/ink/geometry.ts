import type { Stroke } from "../model/types";

export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const bboxCache = new WeakMap<Stroke, BBox>();

export function strokeBBox(s: Stroke): BBox {
  let b = bboxCache.get(s);
  if (b) return b;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y] of s.points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const pad = s.size;
  b = { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
  bboxCache.set(s, b);
  return b;
}

export function unionBBox(boxes: BBox[]): BBox | null {
  if (!boxes.length) return null;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax,
    dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px,
    y = ay + t * dy - py;
  return x * x + y * y;
}

/** Does a circle at (x,y) with radius r touch the stroke? */
/** Does the line come back to where it began, so that it has an inside? */
export function isClosed({ points: p, size }: Pick<Stroke, "points" | "size">) {
  if (p.length < 4) return false;
  const gap = Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]);
  const xs = p.map((q) => q[0]),
    ys = p.map((q) => q[1]);
  const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  return extent > 4 && gap <= Math.max(size * 1.5, extent * 0.12);
}

export function hitStroke(s: Stroke, x: number, y: number, r: number): boolean {
  const b = strokeBBox(s);
  if (x < b.x - r || x > b.x + b.w + r || y < b.y - r || y > b.y + b.h + r) return false;
  const rr = (r + s.size / 2) ** 2;
  const pts = s.points;
  if (pts.length === 1) return (pts[0][0] - x) ** 2 + (pts[0][1] - y) ** 2 <= rr;
  for (let i = 1; i < pts.length; i++) {
    if (distToSegmentSq(x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= rr) return true;
  }
  return false;
}

export function pointInPolygon(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function strokeInLasso(s: Stroke, poly: [number, number][]): boolean {
  let inside = 0;
  const step = Math.max(1, Math.floor(s.points.length / 40));
  let n = 0;
  for (let i = 0; i < s.points.length; i += step) {
    n++;
    if (pointInPolygon(s.points[i][0], s.points[i][1], poly)) inside++;
  }
  return n > 0 && inside / n >= 0.5;
}

export function translateStroke(s: Stroke, dx: number, dy: number): Stroke {
  return { ...s, points: s.points.map(([x, y, p]) => [x + dx, y + dy, p] as [number, number, number]) };
}

/** Does a line drawn through the writing touch this stroke? */
export function strokeCrossed(s: Stroke, path: [number, number][], r: number) {
  return path.some(([x, y]) => hitStroke(s, x, y, r));
}

/**
 * The writing that belongs together with a stroke: the word it is part of or,
 * with a wider gap, the whole line. `gap` is relative to the height of the writing.
 */
export function connected(strokes: Stroke[], seed: Set<string>, gap: number): Set<string> {
  const ids = new Set(seed);
  const start = unionBBox(strokes.filter((s) => ids.has(s.id)).map(strokeBBox));
  if (!start) return ids;
  let box = start;
  for (let grew = true; grew; ) {
    grew = false;
    const h = Math.max(10, Math.min(box.h, 40));
    for (const s of strokes) {
      if (ids.has(s.id) || s.shape || s.kind !== "pen") continue;
      const b = strokeBBox(s);
      if (b.h > h * 3 || b.w > h * 14) continue; // a drawing, not writing
      const apart = Math.max(b.x - (box.x + box.w), box.x - (b.x + b.w));
      if (apart > h * gap) continue;
      // on the same line: dots and accents may sit a little above
      const over = Math.min(b.y + b.h, box.y + box.h) - Math.max(b.y, box.y);
      if (over < Math.min(b.h, box.h) * 0.4 && !(b.h < h * 0.4 && over > -h * 0.45)) continue;
      // don't creep into the lines above and below
      const next = unionBBox([box, b])!;
      if (next.h > Math.max(start.h, 10) * 2.6) continue;
      ids.add(s.id);
      box = next;
      grew = true;
    }
  }
  return ids;
}
