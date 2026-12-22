// Set square, ruler and compass lying on a page, in real centimetres. The pencil follows
// their edges; what is drawn ends exactly on a millimetre or a degree.
import type { Point } from "../model/types";

export type GuideKind = "set" | "ruler" | "compass";
export interface Guide {
  kind: GuideKind;
  pageId: string;
  /** middle of the long edge, or where the compass is stuck in; page coordinates */
  x: number;
  y: number;
  /** clockwise, in radians */
  a: number;
  /** opening of the compass */
  r: number;
}

type P = [number, number];
export const CM = 72 / 2.54;
const MM = CM / 10;
const DEG = Math.PI / 180;
/** half the long edge and height of the set square, half the length and width of the ruler */
const HALF = 8 * CM,
  LONG = 8.5 * CM,
  WIDE = 2.6 * CM;

const world = (g: Guide, [u, v]: P): P => {
  const c = Math.cos(g.a),
    s = Math.sin(g.a);
  return [g.x + u * c - v * s, g.y + u * s + v * c];
};
const local = (g: Guide, x: number, y: number): P => {
  const c = Math.cos(g.a),
    s = Math.sin(g.a);
  return [(x - g.x) * c + (y - g.y) * s, -(x - g.x) * s + (y - g.y) * c];
};

/** The outline, clockwise. The first edge is the one with the scale. */
const corners = (kind: GuideKind): P[] =>
  kind === "set"
    ? [[-HALF, 0], [HALF, 0], [0, -HALF]]
    : [[-LONG, 0], [LONG, 0], [LONG, -WIDE], [-LONG, -WIDE]];

/** where a millimetre begins on edge `i`, measured from its first corner */
const zeroOf = (kind: GuideKind, i: number) => (i ? 0 : kind === "set" ? HALF : CM / 2);

const KNOB: Record<"set" | "ruler", P> = { set: [0, -1.25 * CM], ruler: [0, -1.7 * CM] };
/** The round handle for turning (or opening the compass). `px`: one screen pixel in page units. */
const knobOf = (g: Guide, px: number): P => (g.kind === "compass" ? [g.r + 30 * px, 0] : KNOB[g.kind]);

/** What a pointer would take hold of. */
export function partAt(g: Guide, x: number, y: number, px: number, finger: boolean): "knob" | "body" | null {
  const [u, v] = local(g, x, y);
  const near = (finger ? 26 : 17) * px;
  const [ku, kv] = knobOf(g, px);
  if (Math.hypot(u - ku, v - kv) < near) return "knob";
  if (g.kind === "compass") return Math.hypot(u, v) < Math.min(near * 1.15, Math.max(g.r * 0.6, 12 * px)) ? "body" : null;
  const c = corners(g.kind);
  return c.every(([ax, ay], i) => {
    const [bx, by] = c[(i + 1) % c.length];
    return (bx - ax) * (v - ay) - (by - ay) * (u - ax) <= 0;
  })
    ? "body"
    : null;
}

/** The edge a line follows, and how far it has come. */
export type Rail =
  | { kind: "line"; a: P; dir: P; length: number; zero: number; lo: number; hi: number }
  | { kind: "arc"; x: number; y: number; r: number; at: number; lo: number; hi: number };

export function railAt(g: Guide, x: number, y: number, reach: number): Rail | null {
  if (g.kind === "compass") {
    if (Math.abs(Math.hypot(x - g.x, y - g.y) - g.r) > reach) return null;
    const at = Math.round(Math.atan2(y - g.y, x - g.x) / DEG) * DEG;
    return { kind: "arc", x: g.x, y: g.y, r: g.r, at, lo: at, hi: at };
  }
  const c = corners(g.kind).map((p) => world(g, p));
  let best: Rail | null = null;
  c.forEach((a, i) => {
    const b = c[(i + 1) % c.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dir: P = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const s = (x - a[0]) * dir[0] + (y - a[1]) * dir[1];
    const away = Math.abs((x - a[0]) * dir[1] - (y - a[1]) * dir[0]);
    if (away > reach || s < -reach || s > length + reach) return;
    reach = away;
    const zero = zeroOf(g.kind, i);
    const at = onMark(s, zero, length);
    best = { kind: "line", a, dir, length, zero, lo: at, hi: at };
  });
  return best;
}

const onMark = (s: number, zero: number, length: number) => {
  const m = zero + Math.round((s - zero) / MM) * MM;
  return m < -0.01 ? m + MM : m > length + 0.01 ? m - MM : m;
};

/** Goes on to (x, y) and gives the line drawn so far. */
export function follow(rail: Rail, x: number, y: number): Point[] {
  if (rail.kind === "line") {
    const { a, dir, length, zero } = rail;
    const s = onMark(Math.max(0, Math.min(length, (x - a[0]) * dir[0] + (y - a[1]) * dir[1])), zero, length);
    rail.lo = Math.min(rail.lo, s);
    rail.hi = Math.max(rail.hi, s);
    const at = (t: number): Point => [a[0] + dir[0] * t, a[1] + dir[1] * t, 0.5];
    return rail.hi - rail.lo < 0.01 ? [at(rail.lo)] : [at(rail.lo), at(rail.hi)];
  }
  let d = Math.atan2(y - rail.y, x - rail.x) - rail.at;
  d = Math.atan2(Math.sin(d), Math.cos(d)); // the short way round
  rail.at += d;
  const at = Math.round(rail.at / DEG) * DEG;
  rail.lo = Math.min(rail.lo, at);
  rail.hi = Math.max(rail.hi, at);
  // nearly round is meant to be round
  if (rail.hi - rail.lo > 352 * DEG) rail.hi = rail.lo + 2 * Math.PI;
  const n = Math.max(1, Math.round((rail.hi - rail.lo) / (2 * DEG)));
  if (rail.hi - rail.lo < DEG / 2) return [[rail.x + rail.r * Math.cos(rail.lo), rail.y + rail.r * Math.sin(rail.lo), 0.5]];
  return Array.from({ length: n + 1 }, (_, i) => {
    const w = rail.lo + ((rail.hi - rail.lo) * i) / n;
    return [rail.x + rail.r * Math.cos(w), rail.y + rail.r * Math.sin(w), 0.5];
  });
}

const cm = (pt: number) => (pt / CM).toFixed(1).replace(".", ",") + " cm";
/** "5,3 cm" or "45°" */
export const measured = (rail: Rail) => (rail.kind === "line" ? cm(rail.hi - rail.lo) : `${Math.round((rail.hi - rail.lo) / DEG)}°`);

/** To the level, upright and 45° it snaps, otherwise to whole degrees. */
export function calmAngle(a: number) {
  const deg = a / DEG;
  const main = Math.round(deg / 45) * 45;
  return (Math.abs(deg - main) < 2.5 ? main : Math.round(deg)) * DEG;
}
export const openTo = (r: number) => Math.max(5, Math.min(200, Math.round(r / MM))) * MM;
/** how steep the long edge is, the way it is written in a drawing */
export const slope = (a: number) => ((Math.round(-a / DEG) % 180) + 180) % 180;

/** The knob's own direction, so that it can be dragged without a jump. */
export const knobAngle = (g: Guide) => (g.kind === "set" ? -Math.PI / 2 : g.kind === "ruler" ? Math.atan2(KNOB.ruler[1], KNOB.ruler[0]) : 0);

// ---------------------------------------------------------------- drawing

const cache = new Map<string, Path2D>();
/** All marks of a scale as one path: this is drawn again with every bit of a stroke. */
function marks(kind: "set" | "ruler") {
  let p = cache.get(kind);
  if (p) return p;
  p = new Path2D();
  const n = kind === "set" ? 70 : 160;
  for (let i = kind === "set" ? -n : 0; i <= n; i++) {
    const u = kind === "set" ? i * MM : -LONG + CM / 2 + i * MM;
    p.moveTo(u, 0);
    p.lineTo(u, -(i % 10 ? (i % 5 ? 2 : 3) : 4.2) * MM);
  }
  if (kind === "set") {
    for (let d = 1; d < 180; d++) {
      const out = 5.3 * CM,
        len = (d % 10 ? (d % 5 ? 1.6 : 2.6) : 3.6) * MM;
      const [c, s] = [Math.cos(d * DEG), -Math.sin(d * DEG)];
      if (-s * out < 7 * MM) continue; // keeps clear of the centimetres
      p.moveTo(c * out, s * out);
      p.lineTo(c * (out - len), s * (out - len));
    }
    // straight up, for right angles
    p.moveTo(0, -1.9 * CM);
    p.lineTo(0, -4 * CM);
  }
  cache.set(kind, p);
  return p;
}

/** `ctx` is in page coordinates; `px`: one screen pixel in page units. */
export function drawGuide(ctx: CanvasRenderingContext2D, g: Guide, px: number, dark: boolean) {
  const ink = dark ? "rgba(214,230,250,0.9)" : "rgba(28,56,96,0.82)";
  ctx.save();
  ctx.translate(g.x, g.y);
  ctx.rotate(g.a);
  ctx.strokeStyle = ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const turned = Math.cos(g.a) < -0.01;
  /** never upside down */
  const write = (text: string, u: number, v: number, size: number, bold = false) => {
    ctx.save();
    ctx.translate(u, v);
    if (turned) ctx.rotate(Math.PI);
    ctx.font = `${bold ? 600 : 500} ${size}px -apple-system, system-ui, sans-serif`;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };
  const knob = knobOf(g, px);

  if (g.kind === "compass") {
    ctx.lineWidth = 1.3 * px;
    ctx.setLineDash([5 * px, 4 * px]);
    ctx.beginPath();
    ctx.arc(0, 0, g.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(knob[0], 0);
    ctx.stroke();
    // the point: a ring, so that the exact place stays visible
    ctx.fillStyle = dark ? "rgba(120,170,235,0.25)" : "rgba(52,120,246,0.16)";
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(16 * px, g.r * 0.6), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(0, 0, 2 * px, 0, Math.PI * 2);
    ctx.fill();
    write(cm(g.r), g.r / 2 + 8 * px, (turned ? 1 : -1) * 11 * px, 13 * px, true);
  } else {
    const c = corners(g.kind);
    ctx.beginPath();
    c.forEach(([u, v], i) => (i ? ctx.lineTo(u, v) : ctx.moveTo(u, v)));
    ctx.closePath();
    ctx.fillStyle = dark ? "rgba(120,170,235,0.16)" : "rgba(116,172,232,0.17)";
    ctx.fill();
    ctx.lineWidth = Math.max(0.8, px);
    ctx.stroke();
    ctx.lineWidth = 0.45;
    ctx.stroke(marks(g.kind));
    ctx.fillStyle = ink;
    if (g.kind === "set") {
      for (let i = -7; i <= 7; i++) write(String(Math.abs(i)), i * CM, -5.9 * MM, 7.5);
      for (let d = 10; d <= 170; d += 10) {
        const [cos, sin] = [Math.cos(d * DEG), -Math.sin(d * DEG)];
        write(String(d), cos * 4.66 * CM, sin * 4.66 * CM, 6.6, d === 90);
        if (d !== 90 && d > 10 && d < 170) {
          ctx.globalAlpha = 0.6;
          write(String(180 - d), cos * 4.12 * CM, sin * 4.12 * CM, 5.6);
          ctx.globalAlpha = 1;
        }
      }
    } else for (let i = 0; i <= 16; i++) write(String(i), -LONG + CM / 2 + i * CM, -6.6 * MM, 8.5);
    // how steep it lies, always level beside the handle
    ctx.save();
    ctx.translate(...knob);
    ctx.rotate(-g.a);
    ctx.textAlign = "left";
    ctx.font = `600 ${14 * px}px -apple-system, system-ui, sans-serif`;
    ctx.fillText(`${slope(g.a)}°`, 18 * px, 0);
    ctx.restore();
  }

  ctx.translate(...knob);
  ctx.scale(px, px);
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#3478f6";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  if (g.kind === "compass") {
    // out and in
    for (const s of [-1, 1]) {
      ctx.moveTo(s * 2, -3.4);
      ctx.lineTo(s * 5.6, 0);
      ctx.lineTo(s * 2, 3.4);
    }
  } else {
    ctx.arc(0, 0, 5.5, -2.4, 2.2);
    ctx.moveTo(-7.6, -5.8);
    ctx.lineTo(-3.4, -4.6);
    ctx.lineTo(-4.8, -0.6);
  }
  ctx.stroke();
  ctx.restore();
}
