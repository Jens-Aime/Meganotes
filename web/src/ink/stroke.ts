// Turns pencil samples into the shape of the ink.
//
// 1. Clean the samples: iPads deliver them in packets, and at packet borders the
//    pencil can seem to jump back a little.
// 2. Smooth towards both neighbours, so the line gets calmer without lagging
//    behind the tip.
// 3. Build the outline from pieces that all wind the same way. Filled with the
//    non-zero rule such pieces can only add ink, never cancel each other out, so
//    there are no gaps however wildly the pen moves.
import type { Point, Stroke } from "../model/types";

/** Largest allowed distance between the ideal curve and our polygon, in points. */
const TOLERANCE = 0.025;

type Shape = Pick<Stroke, "kind" | "pen" | "size" | "sim" | "points" | "res" | "shape" | "dash">;

const THINNING = { fountain: 0.55, ballpoint: 0.15, brush: 0.85 };

/** Puts samples that arrived in the wrong order at a packet border back in order. */
function untangle(src: Point[]): Point[] {
  const p = src.slice();
  for (let i = 1; i + 2 < p.length; i++) {
    const [a, b, c, d] = [p[i - 1], p[i], p[i + 1], p[i + 2]];
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      vx = c[0] - b[0],
      vy = c[1] - b[1],
      wx = d[0] - c[0],
      wy = d[1] - c[1];
    const u = Math.hypot(ux, uy),
      v = Math.hypot(vx, vy),
      w = Math.hypot(wx, wy);
    // forward – a short step straight back – forward again
    if (v > 0 && v < u && v < w && ux * vx + uy * vy < -0.8 * u * v && vx * wx + vy * wy < -0.8 * v * w) {
      p[i] = c;
      p[i + 1] = b;
    }
  }
  return p;
}

interface Line {
  x: number[];
  y: number[];
  r: number[];
}

function centerline(s: Shape): Line {
  const marker = s.kind === "highlighter";
  const res = s.res ?? 0.6; // size of a screen pixel on the page while drawing
  const soft = s.shape ? 0 : Math.min(1.2, res * (marker ? 2.4 : 1.5));

  const raw = s.shape ? s.points : untangle(s.points);
  const x = [raw[0][0]],
    y = [raw[0][1]],
    p = [raw[0][2]];
  for (let i = 1; i < raw.length; i++) {
    const n = x.length - 1;
    const d = Math.hypot(raw[i][0] - x[n], raw[i][1] - y[n]);
    if (d < 1e-3 || (d < soft * 0.3 && i < raw.length - 1)) {
      p[n] = Math.max(p[n], raw[i][2]); // keep the force of a dot
      continue;
    }
    x.push(raw[i][0]);
    y.push(raw[i][1]);
    p.push(raw[i][2]);
  }
  const n = x.length;
  const at = [0];
  for (let i = 1; i < n; i++) at.push(at[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]));
  const total = at[n - 1];

  if (s.sim) {
    // no real pressure (finger, mouse): slow = thick, fast = thin
    let q = 0.5;
    for (let i = 0; i < n; i++) {
      const speed = i ? Math.min(1, (at[i] - at[i - 1]) / (s.size * 2)) : 0;
      q = p[i] = q + (0.62 - 0.35 * speed - q) * 0.25;
    }
  }

  // position: Gaussian over the neighbours along the line; the ends stay put.
  // Fast movements leave samples far apart, so they are smoothed over more distance,
  // but real corners (as in a zigzag) are kept.
  let sx = x,
    sy = y;
  if (soft && n > 2) {
    sx = x.slice();
    sy = y.slice();
    for (let i = 1; i < n - 1; i++) {
      const before = at[i] - at[i - 1],
        after = at[i + 1] - at[i];
      const straight = ((x[i] - x[i - 1]) * (x[i + 1] - x[i]) + (y[i] - y[i - 1]) * (y[i + 1] - y[i])) / (before * after);
      const reachable = straight > 0.6 ? Math.min((before + after) * 0.32, soft * 4) : 0;
      const sigma = Math.min(Math.max(soft, reachable), at[i] / 2, (total - at[i]) / 2);
      const k = 1 / (2 * sigma * sigma);
      let w = 1,
        ax = x[i],
        ay = y[i];
      for (const dir of [-1, 1]) {
        for (let j = i + dir; j >= 0 && j < n; j += dir) {
          const d = at[j] - at[i];
          if (Math.abs(d) > sigma * 2.5) break;
          const g = Math.exp(-d * d * k);
          w += g;
          ax += x[j] * g;
          ay += y[j] * g;
        }
      }
      sx[i] = ax / w;
      sy[i] = ay / w;
    }
  }

  // pressure changes gently, forwards and backwards along the line
  const reach = s.size + res * 4;
  for (let i = 1; i < n; i++) p[i] += (p[i - 1] - p[i]) * Math.exp(-(at[i] - at[i - 1]) / reach) * 0.85;
  for (let i = n - 2; i >= 0; i--) p[i] += (p[i + 1] - p[i]) * Math.exp(-(at[i + 1] - at[i]) / reach) * 0.85;
  const thin = marker ? 0 : THINNING[s.pen ?? "fountain"];
  const r = p.map((q) => Math.max(s.size * 0.12, s.size * (0.5 - thin * (0.5 - q))));

  if (s.shape || n < 3) return { x: sx, y: sy, r };

  // curve through the points (centripetal Catmull–Rom)
  const out: Line = { x: [sx[0]], y: [sy[0]], r: [r[0]] };
  const dt = Array.from({ length: n - 1 }, (_, i) => Math.sqrt(Math.hypot(sx[i + 1] - sx[i], sy[i + 1] - sy[i])) || 1e-3);
  const tangent = (i: number, seg: number, v: number[]) => {
    const own = (v[seg + 1] - v[seg]) / dt[seg];
    if (i === 0 || i === n - 1) return own;
    const turn = (sx[i] - sx[i - 1]) * (sx[i + 1] - sx[i]) + (sy[i] - sy[i - 1]) * (sy[i + 1] - sy[i]);
    if (turn <= 0) return own; // a real corner stays a corner
    return (v[i] - v[i - 1]) / dt[i - 1] - (v[i + 1] - v[i - 1]) / (dt[i - 1] + dt[i]) + (v[i + 1] - v[i]) / dt[i];
  };
  for (let i = 0; i < n - 1; i++) {
    const t = dt[i];
    const ax = tangent(i, i, sx) * t,
      ay = tangent(i, i, sy) * t,
      bx = tangent(i + 1, i, sx) * t,
      by = tangent(i + 1, i, sy) * t;
    const dx = sx[i + 1] - sx[i],
      dy = sy[i + 1] - sy[i];
    // how far the curve leaves the straight line decides how finely it is cut
    const bend = Math.max(Math.hypot(ax - dx, ay - dy), Math.hypot(bx - dx, by - dy));
    const steps = Math.max(1, Math.min(24, Math.ceil(Math.sqrt(bend / (4 * TOLERANCE)))));
    for (let k = 1; k <= steps; k++) {
      const u = k / steps,
        u2 = u * u,
        u3 = u2 * u;
      const h1 = 2 * u3 - 3 * u2 + 1,
        h2 = u3 - 2 * u2 + u,
        h3 = 3 * u2 - 2 * u3,
        h4 = u3 - u2;
      out.x.push(h1 * sx[i] + h2 * ax + h3 * sx[i + 1] + h4 * bx);
      out.y.push(h1 * sy[i] + h2 * ay + h3 * sy[i + 1] + h4 * by);
      out.r.push(r[i] + (r[i + 1] - r[i]) * u);
    }
  }
  return out;
}

function arc(out: number[], cx: number, cy: number, r: number, nx: number, ny: number, dx: number, dy: number, sweep = Math.PI) {
  const steps = Math.max(4, Math.ceil(sweep / (2 * Math.acos(Math.max(0.5, 1 - TOLERANCE / r)))));
  for (let k = 0; k <= steps; k++) {
    const a = (sweep * k) / steps,
      c = Math.cos(a) * r,
      s = Math.sin(a) * r;
    out.push(cx + nx * c + dx * s, cy + ny * c + dy * s);
  }
}

/** Cuts a broken line into its visible pieces. */
function dashes(s: Shape): Shape[] {
  const dot = s.dash === "dot";
  const on = dot ? 0 : 5 + s.size * 2,
    off = dot ? 2.5 + s.size * 1.6 : 3 + s.size * 2;
  const pts = untangle(s.points);
  const out: Point[][] = [[pts[0]]];
  let pen = !dot,
    left = pen ? on : off;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1];
    const b = pts[i];
    let d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (d > left) {
      const k = left / d;
      const c: Point = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
      if (pen) out[out.length - 1].push(c);
      if (dot) out.push([c]);
      else {
        pen = !pen;
        if (pen) out.push([c]);
      }
      d -= left;
      left = pen ? on : off;
      a = c;
    }
    left -= d;
    if (pen) out[out.length - 1].push(b);
  }
  // equal pressure, otherwise every short piece would taper
  return out.map((points) => ({ ...s, dash: undefined, sim: false, points: points.map(([x, y]) => [x, y, 0.5] as Point) }));
}

/** The ink as closed polygons ([x, y, x, y, …]); fill them together, non-zero rule. */
export function strokePolygons(s: Shape): number[][] {
  if (!s.points.length) return [];
  if (s.dash) return dashes(s).flatMap(strokePolygons);
  const line = centerline(s);
  const x = [line.x[0]],
    y = [line.y[0]],
    r = [line.r[0]];
  for (let i = 1; i < line.x.length; i++) {
    const k = x.length - 1;
    if (Math.hypot(line.x[i] - x[k], line.y[i] - y[k]) < 1e-3) continue;
    x.push(line.x[i]);
    y.push(line.y[i]);
    r.push(line.r[i]);
  }
  const n = x.length;
  if (n === 1) {
    const dot: number[] = [];
    arc(dot, x[0], y[0], Math.max(r[0], s.size * 0.5), 1, 0, 0, 1, Math.PI * 2);
    return [dot];
  }

  // direction and left normal of every segment
  const dx: number[] = [],
    dy: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const l = Math.hypot(x[i + 1] - x[i], y[i + 1] - y[i]);
    dx.push((x[i + 1] - x[i]) / l);
    dy.push((y[i + 1] - y[i]) / l);
  }
  // Between two pieces the line is joined by round ends. Needed at sharp turns and
  // wherever the edge would otherwise run backwards (that is what tears holes).
  const cut = new Array<boolean>(n).fill(false);
  cut[0] = cut[n - 1] = true;
  for (let i = 1; i < n - 1; i++) cut[i] = dx[i - 1] * dx[i] + dy[i - 1] * dy[i] < 0.85;
  const normal = (i: number, seg: number): [number, number] => {
    if (cut[i]) return [-dy[seg], dx[seg]];
    const nx = -dy[i - 1] - dy[i],
      ny = dx[i - 1] + dx[i],
      l = Math.hypot(nx, ny);
    return [nx / l, ny / l];
  };
  for (let again = true; again; ) {
    again = false;
    for (let i = 0; i < n - 1; i++) {
      if (cut[i] && cut[i + 1]) continue;
      const a = normal(i, i),
        b = normal(i + 1, i);
      const along = (x[i + 1] - x[i]) * dx[i] + (y[i + 1] - y[i]) * dy[i];
      const drift = (b[0] * r[i + 1] - a[0] * r[i]) * dx[i] + (b[1] * r[i + 1] - a[1] * r[i]) * dy[i];
      if (Math.abs(drift) >= along * 0.98) {
        cut[i] = cut[i + 1] = again = true;
      }
    }
  }

  const flat = s.kind === "highlighter";
  const out: number[][] = [];
  for (let a = 0; a < n - 1; ) {
    let b = a + 1;
    while (!cut[b]) b++;
    const poly: number[] = [];
    for (let i = a; i <= b; i++) {
      const [nx, ny] = normal(i, i === b ? b - 1 : i);
      poly.push(x[i] + nx * r[i], y[i] + ny * r[i]);
    }
    if (!(flat && b === n - 1)) arc(poly, x[b], y[b], r[b], -dy[b - 1], dx[b - 1], dx[b - 1], dy[b - 1]);
    for (let i = b; i >= a; i--) {
      const [nx, ny] = normal(i, i === b ? b - 1 : i);
      poly.push(x[i] - nx * r[i], y[i] - ny * r[i]);
    }
    if (!(flat && a === 0)) arc(poly, x[a], y[a], r[a], dy[a], -dx[a], -dx[a], -dy[a]);
    out.push(poly);
    a = b;
  }
  return out;
}

export function polygonsToPath(polys: number[][]): Path2D {
  const p = new Path2D();
  for (const q of polys) {
    p.moveTo(q[0], q[1]);
    for (let i = 2; i < q.length; i += 2) p.lineTo(q[i], q[i + 1]);
    p.closePath();
  }
  return p;
}

export function polygonsToSvg(polys: number[][]): string {
  const f = (v: number) => String(Math.round(v * 100) / 100);
  return polys
    .map((q) => {
      let d = `M${f(q[0])},${f(q[1])}`;
      for (let i = 2; i < q.length; i += 2) d += `L${f(q[i])},${f(q[i + 1])}`;
      return d + "Z";
    })
    .join("");
}
