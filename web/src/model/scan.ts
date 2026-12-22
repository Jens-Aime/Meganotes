// From a photo of a sheet to a clean page: find the corners, straighten, take away the shadows.
// Pure arithmetic on pixels, so it works offline and nothing leaves the device.

export type Corner = [x: number, y: number]; // 0..1 of the photo
/** top left, top right, bottom right, bottom left */
export type Quad = [Corner, Corner, Corner, Corner];
export const WHOLE: Quad = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
export type Look = "page" | "photo" | "grey";

const area = (q: Quad) => Math.abs(q.reduce((n, [x, y], i) => n + x * q[(i + 1) % 4][1] - q[(i + 1) % 4][0] * y, 0)) / 2;
export function convex(q: Quad) {
  return q.every(([ax, ay], i) => {
    const [bx, by] = q[(i + 1) % 4],
      [cx, cy] = q[(i + 2) % 4];
    return (bx - ax) * (cy - by) - (by - ay) * (cx - bx) > 1e-4;
  });
}

/** Where the sheet lies in a small version of the photo (about 240 pixels), or null if that isn't clear. */
export function findSheet({ width: w, height: h, data }: Pixels): Quad | null {
  // brightness, slightly blurred; paper is brighter and less colourful than most tables
  const grey = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    grey[i] = 0.3 * r + 0.59 * g + 0.11 * b - 0.5 * (Math.max(r, g, b) - Math.min(r, g, b));
  }
  const soft = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let n = 0,
        sum = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) (sum += grey[j * w + i]), n++;
      soft[y * w + x] = Math.max(0, sum / n);
    }
  // the threshold that separates bright and dark best (Otsu)
  const hist = new Array<number>(256).fill(0);
  for (const v of soft) hist[v]++;
  const total = w * h,
    all = hist.reduce((n, c, v) => n + c * v, 0);
  let below = 0,
    sum = 0,
    best = 0,
    cut = 128,
    contrast = 0;
  for (let v = 0; v < 255; v++) {
    below += hist[v];
    sum += v * hist[v];
    if (!below || below === total) continue;
    const gap = (all - sum) / (total - below) - sum / below;
    const score = below * (total - below) * gap * gap;
    if (score > best) [best, cut, contrast] = [score, v, gap];
  }
  if (contrast < 28) return null; // everything about equally bright
  // the biggest bright area
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  let sheet: { size: number; q: number[] } = { size: 0, q: [] };
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || soft[s] <= cut) continue;
    seen[s] = 1;
    stack.push(s);
    let size = 0;
    const q = [s, s, s, s];
    const rank = [Infinity, -Infinity, -Infinity, Infinity];
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w,
        y = (i - x) / w;
      size++;
      if (x + y < rank[0]) (rank[0] = x + y), (q[0] = i);
      if (x - y > rank[1]) (rank[1] = x - y), (q[1] = i);
      if (x + y > rank[2]) (rank[2] = x + y), (q[2] = i);
      if (x - y < rank[3]) (rank[3] = x - y), (q[3] = i);
      if (x > 0 && !seen[i - 1] && soft[i - 1] > cut) (seen[i - 1] = 1), stack.push(i - 1);
      if (x < w - 1 && !seen[i + 1] && soft[i + 1] > cut) (seen[i + 1] = 1), stack.push(i + 1);
      if (y > 0 && !seen[i - w] && soft[i - w] > cut) (seen[i - w] = 1), stack.push(i - w);
      if (y < h - 1 && !seen[i + w] && soft[i + w] > cut) (seen[i + w] = 1), stack.push(i + w);
    }
    if (size > sheet.size) sheet = { size, q };
  }
  if (!sheet.size) return null;
  // pixel centres → a hair inside the sheet, so that no strip of the table stays
  const quad = sheet.q.map((i, k): Corner => {
    const x = (i % w) + 0.5 + [1, -1, -1, 1][k] * 0.6,
      y = Math.floor(i / w) + 0.5 + [1, 1, -1, -1][k] * 0.6;
    return [Math.min(1, Math.max(0, x / w)), Math.min(1, Math.max(0, y / h))];
  }) as Quad;
  const a = area(quad);
  const filled = sheet.size / (w * h) / a; // a sheet with writing on it, not some bright spots
  return a > 0.12 && convex(quad) && filled > 0.62 && filled < 1.25 ? quad : null;
}

/**
 * Width : height of the sheet itself. Seen at an angle it looks shorter than it is; how much follows
 * from the corners and the focal length (Zhang and He, "Whiteboard scanning and image enhancement").
 */
export function trueRatio(q: Quad, w: number, h: number) {
  type V = [number, number, number];
  const [tl, tr, br, bl] = q.map(([x, y]): V => [(x - 0.5) * w, (y - 0.5) * h, 1]);
  const det = (a: V, b: V, c: V) => (a[1] * b[2] - a[2] * b[1]) * c[0] + (a[2] * b[0] - a[0] * b[2]) * c[1] + (a[0] * b[1] - a[1] * b[0]) * c[2];
  const k = det(tl, br, bl) / det(tr, br, bl),
    l = det(tl, br, tr) / det(bl, br, tr);
  const n = tr.map((v, i) => k * v - tl[i]),
    m = bl.map((v, i) => l * v - tl[i]);
  const long = Math.max(w, h);
  // the corners tell the focal length only if both directions run together; else that of a usual camera
  const told = Math.sqrt(-(n[0] * m[0] + n[1] * m[1]) / (n[2] * m[2]));
  const f = told > 0.5 * long && told < 2.5 * long ? told : 0.8 * long;
  const r = Math.hypot(n[0] / f, n[1] / f, n[2]) / Math.hypot(m[0] / f, m[1] / f, m[2]);
  return Number.isFinite(r) && r > 0.05 && r < 20 ? r : null;
}

/** Size of the straightened page in pixels, at most `max` on the long side. */
export function sheetSize(q: Quad, w: number, h: number, max: number) {
  const len = (a: Corner, b: Corner) => Math.hypot((a[0] - b[0]) * w, (a[1] - b[1]) * h);
  let W = Math.max(len(q[0], q[1]), len(q[3], q[2]), 8),
    H = Math.max(len(q[0], q[3]), len(q[1], q[2]), 8);
  const ratio = trueRatio(q, w, h);
  if (ratio) ratio > W / H ? (W = H * ratio) : (H = W / ratio);
  // nearly A4 is A4
  const a4 = Math.SQRT2;
  const r = Math.max(W, H) / Math.min(W, H);
  if (q.some(([x, y]) => x > 0.001 && x < 0.999 && y > 0.001 && y < 0.999) && Math.abs(r / a4 - 1) < 0.1) H > W ? (H = W * a4) : (W = H * a4);
  const s = Math.min(1, max / Math.max(W, H));
  return { width: Math.max(1, Math.round(W * s)), height: Math.max(1, Math.round(H * s)) };
}

/** Matrix that takes the unit square to the corners. */
export function perspective(q: Quad) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const sx = x0 - x1 + x2 - x3,
    sy = y0 - y1 + y2 - y3;
  const dx1 = x1 - x2,
    dx2 = x3 - x2,
    dy1 = y1 - y2,
    dy2 = y3 - y2;
  const det = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (sx * dy2 - dx2 * sy) / det,
    k = (dx1 * sy - sx * dy1) / det;
  return [x1 - x0 + g * x1, x3 - x0 + k * x3, x0, y1 - y0 + g * y1, y3 - y0 + k * y3, y0, g, k] as const;
}

/** The part of the photo between the corners as a right-angled picture. */
export function straighten(src: Pixels, q: Quad, width: number, height: number): Pixels {
  const [a, b, c, d, e, f, g, k] = perspective(q);
  const out = new Uint8ClampedArray(width * height * 4);
  const { data, width: w, height: h } = src;
  for (let y = 0, o = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++, o += 4) {
      const u = (x + 0.5) / width;
      const z = 1 / (g * u + k * v + 1);
      const px = Math.min(w - 1, Math.max(0, (a * u + b * v + c) * z * w - 0.5)),
        py = Math.min(h - 1, Math.max(0, (d * u + e * v + f) * z * h - 0.5));
      const ix = px | 0,
        iy = py | 0,
        fx = px - ix,
        fy = py - iy;
      const i = (iy * w + ix) * 4,
        r = ix < w - 1 ? 4 : 0,
        n = iy < h - 1 ? w * 4 : 0;
      for (let ch = 0; ch < 4; ch++) {
        const top = data[i + ch] * (1 - fx) + data[i + r + ch] * fx,
          low = data[i + n + ch] * (1 - fx) + data[i + n + r + ch] * fx;
        out[o + ch] = top * (1 - fy) + low * fy;
      }
    }
  }
  return { width, height, data: out };
}

/** White paper and dark writing, whatever the light was like. Changes the picture in place. */
export function clean(p: Pixels, look: Look): Pixels {
  if (look === "photo") return p;
  const { width: w, height: h, data } = p;
  // how bright the bare paper is in every part of the page, for each colour
  const cell = Math.max(8, Math.round(Math.max(w, h) / 40));
  const nx = Math.ceil(w / cell),
    ny = Math.ceil(h / cell);
  let light = new Float32Array(nx * ny * 3);
  const step = Math.max(1, Math.floor(cell / 12));
  const values: number[] = [];
  for (let c = 0; c < 3; c++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        values.length = 0;
        for (let y = j * cell; y < Math.min(h, (j + 1) * cell); y += step) for (let x = i * cell; x < Math.min(w, (i + 1) * cell); x += step) values.push(data[(y * w + x) * 4 + c]);
        values.sort((m, n) => m - n);
        light[(j * nx + i) * 3 + c] = values[Math.floor(values.length * 0.85)];
      }
  // a picture or a black box on the sheet is no shadow: not darker than half of the brightest paper
  for (let c = 0; c < 3; c++) {
    const sorted = Array.from({ length: nx * ny }, (_, i) => light[i * 3 + c]).sort((m, n) => m - n);
    const least = Math.max(20, sorted[Math.floor(sorted.length * 0.9)] * 0.5);
    for (let i = 0; i < nx * ny; i++) if (light[i * 3 + c] < least) light[i * 3 + c] = least;
  }
  for (let round = 0; round < 2; round++) {
    const next = new Float32Array(light.length);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        for (let c = 0; c < 3; c++) {
          let n = 0,
            sum = 0;
          for (let y = Math.max(0, j - 1); y <= Math.min(ny - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(nx - 1, i + 1); x++) (sum += light[(y * nx + x) * 3 + c]), n++;
          next[(j * nx + i) * 3 + c] = sum / n;
        }
    light = next;
  }
  const BLACK = 0.22,
    WHITE = 0.93;
  for (let y = 0; y < h; y++) {
    const gy = Math.min(ny - 1, Math.max(0, (y + 0.5) / cell - 0.5)),
      j = Math.min(gy | 0, Math.max(0, ny - 2)),
      fy = ny > 1 ? gy - j : 0,
      below = ny > 1 ? nx * 3 : 0;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(nx - 1, Math.max(0, (x + 0.5) / cell - 0.5)),
        i = Math.min(gx | 0, Math.max(0, nx - 2)),
        fx = nx > 1 ? gx - i : 0,
        right = nx > 1 ? 3 : 0;
      const o = (y * w + x) * 4,
        l = (j * nx + i) * 3;
      for (let c = 0; c < 3; c++) {
        const bg = (light[l + c] * (1 - fx) + light[l + right + c] * fx) * (1 - fy) + (light[l + below + c] * (1 - fx) + light[l + below + right + c] * fx) * fy;
        data[o + c] = (255 * (data[o + c] / bg - BLACK)) / (WHITE - BLACK);
      }
      if (look === "grey") data[o] = data[o + 1] = data[o + 2] = 0.3 * data[o] + 0.59 * data[o + 1] + 0.11 * data[o + 2];
    }
  }
  return p;
}

/** A quarter turn clockwise: the corners of the same sheet in the turned photo. */
export const turnQuad = (q: Quad): Quad => {
  const t = q.map(([x, y]): Corner => [1 - y, x]);
  return [t[3], t[0], t[1], t[2]];
};
