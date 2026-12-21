// "Draw and hold": turns a rough stroke into a clean line, circle, ellipse,
// triangle, rectangle or polygon.
import type { Point } from "../model/types";

type P = [number, number];

function dist(a: P, b: P) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function pathLength(pts: P[]) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]);
  return l;
}

function perpDist(p: P, a: P, b: P) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (!len) return dist(p, a);
  return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len;
}

/** Ramer–Douglas–Peucker simplification */
export function simplify(pts: P[], eps: number): P[] {
  if (pts.length < 3) return pts.slice();
  let maxD = 0,
    idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD > eps) {
    const a = simplify(pts.slice(0, idx + 1), eps);
    const b = simplify(pts.slice(idx), eps);
    return [...a.slice(0, -1), ...b];
  }
  return [pts[0], pts[pts.length - 1]];
}

function densify(poly: P[], step: number): Point[] {
  const out: Point[] = [];
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1],
      b = poly[i];
    const n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, 0.5]);
  }
  const last = poly[poly.length - 1];
  out.push([last[0], last[1], 0.5]);
  return out;
}

function ellipse(cx: number, cy: number, rx: number, ry: number): Point[] {
  const n = Math.max(48, Math.round((rx + ry) / 2));
  const out: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2 - Math.PI / 2;
    out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t), 0.5]);
  }
  return out;
}

export type ShapeKind = "line" | "circle" | "ellipse" | "triangle" | "rectangle" | "polygon" | "polyline";

export function recognizeShape(points: Point[]): { kind: ShapeKind; points: Point[] } | null {
  if (points.length < 4) return null;
  const pts: P[] = points.map((p) => [p[0], p[1]]);
  const len = pathLength(pts);
  if (len < 12) return null;
  const start = pts[0],
    end = pts[pts.length - 1];
  const gap = dist(start, end);

  // nearly straight → line. The path length alone would be fooled by a trembling hand.
  if (gap / len > 0.9 || (gap > 12 && gap / len > 0.35 && simplify(pts, Math.max(3, gap * 0.05)).length === 2)) return { kind: "line", points: densify([start, end], 4) };

  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const w = maxX - minX,
    h = maxY - minY;
  const closed = gap < Math.max(18, len * 0.18);

  if (closed) {
    const loop = [...pts, start];
    const corners = simplify(loop, Math.max(4, Math.min(w, h) * 0.14));
    const k = corners.length - 1; // closed: last == first
    // circle / ellipse: how evenly are the points spread around the centre?
    const cx = (minX + maxX) / 2,
      cy = (minY + maxY) / 2;
    let err = 0;
    for (const [x, y] of pts) {
      const nx = (x - cx) / (w / 2 || 1),
        ny = (y - cy) / (h / 2 || 1);
      err += Math.abs(Math.hypot(nx, ny) - 1);
    }
    err /= pts.length;
    if (k >= 5 || err < 0.12) {
      if (err < 0.22) {
        const ratio = w / (h || 1);
        if (ratio > 0.85 && ratio < 1.18) {
          const r = (w + h) / 4;
          return { kind: "circle", points: ellipse(cx, cy, r, r) };
        }
        return { kind: "ellipse", points: ellipse(cx, cy, w / 2, h / 2) };
      }
    }
    if (k === 3) return { kind: "triangle", points: densify([...corners.slice(0, 3), corners[0]], 4) };
    if (k === 4) {
      // roughly axis-aligned rectangle → snap to bounding box
      const c = corners.slice(0, 4);
      const aligned = c.every(([x, y]) => (Math.abs(x - minX) < w * 0.22 || Math.abs(x - maxX) < w * 0.22) && (Math.abs(y - minY) < h * 0.22 || Math.abs(y - maxY) < h * 0.22));
      if (aligned)
        return {
          kind: "rectangle",
          points: densify(
            [
              [minX, minY],
              [maxX, minY],
              [maxX, maxY],
              [minX, maxY],
              [minX, minY],
            ],
            4,
          ),
        };
      return { kind: "polygon", points: densify([...c, c[0]], 4) };
    }
    if (k > 4 && k <= 8) return { kind: "polygon", points: densify(corners, 4) };
    return null;
  }

  // open shape with a few corners (angle, arrow, zigzag)
  const simple = simplify(pts, Math.max(4, len * 0.04));
  if (simple.length === 2) return { kind: "line", points: densify([start, end], 4) };
  if (simple.length <= 5) return { kind: "polyline", points: densify(simple, 4) };
  return null;
}

/**
 * Keep adjusting a recognised shape while the pen stays down: the end of a line
 * follows the pen, closed shapes grow and shrink around their centre.
 * `grab` is where the pen was when the shape snapped, `pen` where it is now.
 */
export function adjustShape(kind: ShapeKind, points: Point[], grab: P, pen: P): Point[] {
  const start: P = [points[0][0], points[0][1]];
  if (kind === "line") {
    return densify([start, level(start, pen)], 4);
  }
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs),
    h = Math.max(...ys) - Math.min(...ys);
  const cx = kind === "polyline" ? start[0] : Math.min(...xs) + w / 2,
    cy = kind === "polyline" ? start[1] : Math.min(...ys) + h / 2;
  const limit = (s: number) => Math.max(0.1, Math.min(12, s));
  const even = limit(Math.hypot(pen[0] - cx, pen[1] - cy) / Math.max(1, Math.hypot(grab[0] - cx, grab[1] - cy)));
  let sx = even,
    sy = even;
  if (kind === "rectangle" || kind === "ellipse") {
    // width and height separately, as far as the pen is off-centre in that direction
    const gx = grab[0] - cx,
      gy = grab[1] - cy;
    sx = Math.abs(gx) > w * 0.2 ? limit((pen[0] - cx) / gx) : 1;
    sy = Math.abs(gy) > h * 0.2 ? limit((pen[1] - cy) / gy) : 1;
  }
  return points.map(([x, y, p]) => [cx + (x - cx) * sx, cy + (y - cy) * sy, p]);
}

/**
 * Is this scribbling back and forth, as when crossing something out by hand?
 * Counts how often the pen turns around along the main direction.
 */
export function isScribble(points: Point[]): boolean {
  if (points.length < 12) return false;
  const pts = simplify(
    points.map((p) => [p[0], p[1]] as P),
    2,
  );
  let turns = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const ax = pts[i][0] - pts[i - 1][0],
      ay = pts[i][1] - pts[i - 1][1],
      bx = pts[i + 1][0] - pts[i][0],
      by = pts[i + 1][1] - pts[i][1];
    if (ax * bx + ay * by < -0.6 * Math.hypot(ax, ay) * Math.hypot(bx, by)) turns++;
  }
  return turns >= 4;
}

export interface Shape {
  kind: "line" | "circle" | "ellipse" | "rectangle" | "polygon" | "polyline";
  corners: P[];
}

const RIGHT = 0.6; // points this close to the box count as on it

/** Reads the geometry of an already cleaned-up shape back from its points. */
export function shapeOf(points: Point[]): Shape | null {
  if (points.length < 2) return null;
  const pts = points.map((p) => [p[0], p[1]] as P);
  const corners = simplify(pts, 0.15);
  if (corners.length === 2) return { kind: "line", corners };
  const xs = pts.map((p) => p[0]),
    ys = pts.map((p) => p[1]);
  const x1 = Math.min(...xs),
    x2 = Math.max(...xs),
    y1 = Math.min(...ys),
    y2 = Math.max(...ys);
  if (dist(pts[0], pts[pts.length - 1]) > 0.5) return corners.length <= 9 ? { kind: "polyline", corners } : null;
  corners.pop();
  if (corners.length > 9) {
    // turned ellipses have no simple handles
    const rx = (x2 - x1) / 2,
      ry = (y2 - y1) / 2;
    const round = pts.every(([x, y]) => Math.abs(Math.hypot((x - x1) / (rx || 1) - 1, (y - y1) / (ry || 1) - 1) - 1) < 0.03);
    const mx = x1 + rx,
      my = y1 + ry;
    return round ? { kind: Math.abs(rx - ry) < 0.3 ? "circle" : "ellipse", corners: [[mx, y1], [x2, my], [mx, y2], [x1, my]] } : null;
  }
  const inBox = corners.every(([x, y]) => (x - x1 < RIGHT || x2 - x < RIGHT) && (y - y1 < RIGHT || y2 - y < RIGHT));
  return corners.length === 4 && inBox
    ? { kind: "rectangle", corners: [[x1, y1], [x2, y1], [x2, y2], [x1, y2]] }
    : { kind: "polygon", corners };
}

/** Where to grab a shape: its corners and, last, the middle (moves the whole shape). */
export function shapeHandles(s: Shape): P[] {
  const n = s.corners.length;
  if (s.kind === "polyline" && n > 2) return [...s.corners, s.corners.reduce((a, c) => [a[0] + c[0] / n, a[1] + c[1] / n] as P, [0, 0] as P)];
  const xs = s.corners.map((c) => c[0]),
    ys = s.corners.map((c) => c[1]);
  return [...s.corners, [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]];
}

/** The shape after handle `i` was dragged to `to`. */
export function moveHandle(s: Shape, i: number, to: P): Point[] {
  const c = s.corners;
  if (i >= c.length) {
    const [mx, my] = shapeHandles(s)[c.length];
    return outline({ ...s, corners: c.map(([x, y]) => [x + to[0] - mx, y + to[1] - my]) });
  }
  if (s.kind === "line") {
    const anchor = c[1 - i];
    const end = level(anchor, to);
    return densify(i ? [anchor, end] : [end, anchor], 4);
  }
  if (s.kind === "circle") {
    const [mx, my] = [c[0][0], c[1][1]];
    const r = Math.max(2, dist([mx, my], to));
    return ellipse(mx, my, r, r);
  }
  if (s.kind === "ellipse") {
    // the opposite side stays where it is
    const n = c.map((q) => [...q] as P);
    const axis = i % 2 ? 0 : 1;
    n[i][axis] = to[axis];
    return outline({ ...s, corners: n });
  }
  if (s.kind === "rectangle") {
    const o = c[(i + 2) % 4];
    const x1 = Math.min(o[0], to[0]),
      x2 = Math.max(o[0], to[0]),
      y1 = Math.min(o[1], to[1]),
      y2 = Math.max(o[1], to[1]);
    return outline({ ...s, corners: [[x1, y1], [x2, y1], [x2, y2], [x1, y2]] });
  }
  return outline({ ...s, corners: c.map((q, k) => (k === i ? to : q)) });
}

function outline(s: Shape): Point[] {
  const c = s.corners;
  if (s.kind === "circle" || s.kind === "ellipse") {
    const rx = Math.max(1, Math.abs(c[1][0] - c[3][0]) / 2),
      ry = Math.max(1, Math.abs(c[2][1] - c[0][1]) / 2);
    return ellipse((c[1][0] + c[3][0]) / 2, (c[0][1] + c[2][1]) / 2, rx, ry);
  }
  return densify(s.kind === "line" || s.kind === "polyline" ? c : [...c, c[0]], 4);
}

/** Snaps to exactly level or upright when it is close (about 2.5°). */
function level(from: P, [x, y]: P): P {
  const dx = Math.abs(x - from[0]),
    dy = Math.abs(y - from[1]);
  if (dy < dx * 0.045) return [x, from[1]];
  if (dx < dy * 0.045) return [from[0], y];
  return [x, y];
}
