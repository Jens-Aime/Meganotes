// Tidies handwriting without changing its character: lines become level and sit on the
// ruled lines, words that slipped move back, line beginnings and distances become even.
// Letters are only moved, never redrawn, so fractions and exponents stay what they are.
import type { Point, Stroke } from "../model/types";

interface Box { x1: number; y1: number; x2: number; y2: number }
type P = [number, number];

const boxOf = (pts: P[]): Box => {
  const b = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  for (const [x, y] of pts) {
    b.x1 = Math.min(b.x1, x);
    b.x2 = Math.max(b.x2, x);
    b.y1 = Math.min(b.y1, y);
    b.y2 = Math.max(b.y2, y);
  }
  return b;
};
const median = (l: number[]) => {
  const s = [...l].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const rotate = ([x, y]: P, a: number): P => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];

/** Where the writing touches the line: the low points of every stroke. */
function feet(pts: P[], h: number): P[] {
  const out: P[] = [];
  let low = pts[0],
    down = false;
  for (const p of pts) {
    if (p[1] >= low[1]) {
      low = p;
      down = true;
    } else if (down && low[1] - p[1] > h * 0.35) {
      out.push(low);
      low = p;
      down = false;
    } else if (!down) low = p;
  }
  if (down || pts.length < 2) out.push(low);
  return out;
}

/** Only the lowest part of a sign counts, not the bar of a 4 that is written on its own. */
function stands(items: Item[], h: number): P[] {
  const all = items.flatMap((i) => feet(i.pts, h).map((p) => ({ p, i })));
  return all.filter(({ p, i }) => !items.some((o) => o !== i && o.box.x1 < i.box.x2 && o.box.x2 > i.box.x1 && o.box.y2 > p[1] + 0.3 && o.box.y1 < i.box.y2)).map(({ p }) => p);
}

/** The slope most pairs agree on (a few letters below the line don't matter). */
function slope(feet: P[], h: number) {
  const s: number[] = [];
  for (let i = 0; i < feet.length; i++) for (let j = i + 1; j < feet.length; j++) if (Math.abs(feet[j][0] - feet[i][0]) > h * 2.5) s.push((feet[j][1] - feet[i][1]) / (feet[j][0] - feet[i][0]));
  return s.length ? median(s) : 0;
}

interface Item { s: Stroke; pts: P[]; box: Box }
interface Row { items: Item[]; box: Box; turn: number; base: number; left: number }

const grown = (items: Item[]): Box => boxOf(items.flatMap((i): P[] => [[i.box.x1, i.box.y1], [i.box.x2, i.box.y2]]));

/** Items next to each other form a word. */
function words(items: Item[], h: number) {
  const out: Item[][] = [];
  let end = -Infinity;
  for (const i of [...items].sort((a, b) => a.box.x1 - b.box.x1)) {
    if (i.box.x1 - end > h * 0.75) out.push([]);
    out[out.length - 1].push(i);
    end = Math.max(end, i.box.x2);
  }
  return out;
}

/** `rules`: heights of the lines on the paper. Returns the changed strokes by id. */
export function tidy(strokes: Stroke[], rules: number[]): Map<string, Stroke> {
  const done = new Map<string, Stroke>();
  const all: Item[] = strokes.filter((s) => s.points.length).map((s) => {
    const pts = s.points.map((p): P => [p[0], p[1]]);
    return { s, pts, box: boxOf(pts) };
  });
  const high = (i: Item) => i.box.y2 - i.box.y1;
  const pens = all.filter((i) => i.s.kind === "pen" && !i.s.shape);
  const tall = pens.map(high).filter((x) => x > 2.5);
  if (!tall.length) return done;
  const h = median(tall);
  const writing = pens.filter((i) => high(i) < h * 4.5 && i.box.x2 - i.box.x1 < h * 60);
  if (!writing.length) return done;

  // the common tilt first: at the right one the rows separate most clearly
  const samples = writing.flatMap((i) => i.pts.filter((_, k) => k % Math.max(1, Math.floor(i.pts.length / 24)) === 0));
  const sharp = (a: number) => {
    const bins = new Map<number, number>();
    for (const p of samples) {
      const k = Math.floor(rotate(p, -a)[1] / (h * 0.3));
      bins.set(k, (bins.get(k) ?? 0) + 1);
    }
    let n = 0;
    for (const v of bins.values()) n += v * v;
    return n * (1 - Math.abs(a) * 0.3); // in doubt level
  };
  let tilt = 0,
    best = sharp(0) * 1.03;
  for (let d = -14; d <= 14; d += 0.5) {
    const v = sharp((d * Math.PI) / 180);
    if (v > best) [tilt, best] = [(d * Math.PI) / 180, v];
  }
  const level = (i: Item): Item => {
    const pts = i.pts.map((p) => rotate(p, -tilt));
    return { s: i.s, pts, box: boxOf(pts) };
  };

  // rows: from left to right every letter follows the one before it at about its height,
  // so a row that climbs or sinks on its way stays one; dots and short strokes follow later
  const flat = writing.map(level);
  const [letters, bits] = [flat.filter((i) => high(i) >= h * 0.5), flat.filter((i) => high(i) < h * 0.5)];
  if (!letters.length) return done;
  const mid = (i: Item) => (i.box.y1 + i.box.y2) / 2;
  // a word in one go may climb a lot: where it begins and where it ends
  const side = (i: Item, right: boolean) => {
    if (i.box.x2 - i.box.x1 < h * 2) return mid(i);
    const part = boxOf(i.pts.filter(([x]) => (right ? i.box.x2 - x : x - i.box.x1) < h * 1.4));
    return (part.y1 + part.y2) / 2;
  };
  let rows: Item[][] = [];
  const beside = (a: Item, b: Item) => Math.max(a.box.x1, b.box.x1) - Math.min(a.box.x2, b.box.x2);
  const over = (a: Item, b: Item) => Math.min(a.box.y2, b.box.y2) - Math.max(a.box.y1, b.box.y1);
  const spine = new Map<Item[], Item[]>(); // what tells the height of a row
  const home = new Map<Item, Item[]>();
  for (const i of [...letters].sort((a, b) => a.box.x1 - b.box.x1)) {
    // second strokes, exponents and indices hang on the letter they touch
    let to: Item[] | undefined,
      off = h * 0.5;
    for (const [o, row] of home) {
      const dx = Math.max(0, beside(i, o)),
        dy = Math.max(0, -over(i, o));
      const part = beside(i, o) < 0 && over(i, o) > Math.min(high(i), high(o)) * 0.3;
      const small = high(i) < high(o) * 0.8 && dy < h * 0.35 && mid(i) !== mid(o);
      if ((part || small) && dx + dy * 1.5 < off) [to, off] = [row, dx + dy * 1.5];
    }
    if (!to) {
      off = h * 1.1;
      for (const row of rows) {
        const at = side(i, false),
          last = spine.get(row)!.slice(-3).map((o) => side(o, true));
        const d = Math.min(Math.abs(last[last.length - 1] - at), Math.abs(median(last) - at));
        if (d < off) [to, off] = [row, d];
      }
      if (to) spine.get(to)!.push(i);
    }
    if (to) to.push(i);
    else {
      rows.push((to = [i]));
      spine.set(to, [i]);
    }
    home.set(i, to);
  }
  const join = (parts: Item[][]) => {
    if (parts.length > 1) rows = [...rows.filter((r) => !parts.includes(r)), parts.flat()];
  };
  // two that run side by side at the same height are one
  const levelAt = (row: Item[], x: number) =>
    median([...row].sort((a, b) => Math.abs(a.box.x1 - x) - Math.abs(b.box.x1 - x)).slice(0, 3).map(mid));
  for (const row of [...rows].sort((a, b) => a.length - b.length)) {
    const next = rows.includes(row) && rows.find((r) => r !== row && median(row.map((i) => Math.abs(levelAt(r, i.box.x1) - mid(i)))) < h);
    if (next) join([next, row]);
  }
  // what stands right beside a row at its height is part of it (exponents, big brackets)
  for (const row of [...rows].sort((a, b) => a.length - b.length)) {
    if (!rows.includes(row)) continue;
    const next = rows.find((r) => r !== row && row.filter((i) => r.some((o) => beside(i, o) < h * 1.5 && over(i, o) > Math.min(high(i), high(o)) * 0.4)).length >= row.length * 0.5);
    if (next) join([next, row]);
  }
  // fractions: a bar with something right above and right below it
  for (const bar of bits) {
    if (bar.box.x2 - bar.box.x1 < h * 1.2) continue;
    const at = letters.filter((i) => beside(i, bar) < 0);
    const above = at.filter((i) => Math.abs(bar.box.y1 - i.box.y2) < h * 0.9 && mid(i) < mid(bar)),
      below = at.filter((i) => Math.abs(i.box.y1 - bar.box.y2) < h * 0.9 && mid(i) > mid(bar));
    if (above.length && below.length) join(rows.filter((r) => r.some((i) => above.includes(i) || below.includes(i))));
  }
  for (const r of rows) for (const i of r) home.set(i, r);
  for (const i of bits) {
    let near = letters[0],
      dist = Infinity;
    for (const o of letters) {
      const dy = Math.max(o.box.y1 - mid(i), mid(i) - o.box.y2, 0);
      // between two rows it rather belongs to the one below (dots, accents)
      const d = dy + Math.max(0, beside(i, o)) * 0.35 + (mid(i) > o.box.y2 ? h * 0.15 : 0);
      if (d < dist) [near, dist] = [o, d];
    }
    home.get(near)!.push(i);
  }

  const lines: Row[] = rows.map((items) => {
    const f = stands(items.filter((i) => high(i) >= h * 0.5), h);
    const box = grown(items);
    const m = Math.max(-0.16, Math.min(0.16, slope(f, h)));
    return { items, box, turn: m, base: median(f.map(([x, y]) => y - m * (x - box.x1))), left: box.x1 };
  });
  lines.sort((a, b) => a.base - b.base);

  // where each row should be: turned as a whole around the middle of the writing,
  // each at the height of its own middle, so that everything moves as little as possible
  const whole = grown(flat);
  const pivot: P = [(whole.x1 + whole.x2) / 2, (whole.y1 + whole.y2) / 2],
    still = rotate(pivot, tilt);
  const starts = lines.map((l): P => [still[0] + l.left - pivot[0], still[1] + l.base + (l.turn * (l.box.x2 - l.box.x1)) / 2 - pivot[1]]);
  let to = starts.map(([, y]) => y);
  const gaps = rules.length > 1 ? median(rules.slice(1).map((y, i) => y - rules[i])) : 0;
  const onRule = gaps >= h * 0.8 ? to.map((y) => rules.reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a)) - 0.8) : null;
  if (onRule && onRule.every((y, i) => (!i || y > onRule[i - 1] + 0.1) && Math.abs(y - to[i]) <= gaps)) to = onRule;
  else if (to.length > 2) {
    const steps = to.slice(1).map((y, i) => y - to[i]);
    const m = median(steps);
    if (steps.every((s) => Math.abs(s - m) < m * 0.35)) {
      const even = (to[to.length - 1] - to[0]) / (to.length - 1);
      to = to.map((_, i) => to[0] + even * i);
    }
  }
  const edge = median(starts.map(([x]) => x));

  // an indent that is meant stays
  const beginning = (k: number) => (lines.length > 1 && Math.abs(starts[k][0] - edge) < h * 1.3 ? edge : starts[k][0]);

  lines.forEach((l, k) => {
    const x = beginning(k);
    const f = (p: P, dy: number): P => {
      const q = rotate([p[0] - l.left, p[1] - l.base], -Math.atan(l.turn));
      return [x + q[0], to[k] + q[1] + dy];
    };
    // something stands above something else (a fraction, a sum with limits): keep it as it is
    const stacked = l.items.some((a) => l.items.some((b) => a !== b && high(a) >= h * 0.5 && high(b) >= h * 0.5 && a.box.y2 < b.box.y1 + h * 0.1 && Math.min(a.box.x2, b.box.x2) - Math.max(a.box.x1, b.box.x1) > h * 0.2));
    for (const word of words(l.items, h)) {
      const low = stands(word.filter((i) => high(i) >= h * 0.5), h).map((p) => rotate([p[0] - l.left, p[1] - l.base], -Math.atan(l.turn))[1]);
      const off = low.length ? median(low) : 0;
      // a little too high or low is a slip, more than that is meant (exponents, fractions)
      // (and a single sign says too little about where the line is)
      const dy = !stacked && low.length > 2 && Math.abs(off) < h * 0.33 ? -off : 0;
      for (const i of word) done.set(i.s.id, { ...i.s, points: i.pts.map((p, n) => [...f(p, dy), i.s.points[n][2]] as Point) });
    }
  });

  // markers and drawn lines go along with the row they belong to
  for (const i of all) {
    if (done.has(i.s.id)) continue;
    const c = rotate([(i.box.x1 + i.box.x2) / 2, (i.box.y1 + i.box.y2) / 2], -tilt);
    const k = lines.findIndex((l) => c[1] > l.box.y1 - h * 0.6 && c[1] < l.box.y2 + h * 0.6);
    if (k < 0 || high(i) > h * 3) continue;
    const l = lines[k];
    const from = rotate([l.left, l.base], tilt),
      x = beginning(k),
      a = -(tilt + Math.atan(l.turn));
    done.set(i.s.id, {
      ...i.s,
      points: i.s.points.map(([px, py, pr]) => {
        const q = rotate([px - from[0], py - from[1]], a);
        return [x + q[0], to[k] + q[1], pr] as Point;
      }),
    });
  }
  return done;
}
