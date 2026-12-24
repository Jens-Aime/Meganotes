// The printed words of a PDF page: which ones someone means, and what stands there.
// Coordinates are those of the page.

export interface Word {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** goes on without a gap where the one before ended */
  glued?: boolean;
}
type Dot = [number, number];

const away = (w: Word, [x, y]: Dot) => Math.hypot(Math.max(w.x - x, 0, x - w.x - w.w), 1.6 * Math.max(w.y - y, 0, y - w.y - w.h));

function nearest(words: Word[], at: Dot, limit: number) {
  let best = -1,
    d = limit;
  words.forEach((w, i) => {
    const a = away(w, at);
    if (a < d) [best, d] = [i, a];
  });
  return best;
}

const inside = ([x, y]: Dot, poly: Dot[]) => {
  let is = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i],
      [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) is = !is;
  }
  return is;
};

/**
 * One tap means a word. A line drawn through the text means everything from its start to
 * its end, as if selecting with a mouse. A frame or loop means what lies in it, unless the
 * frame was drawn from one word to another.
 */
export function pickWords(words: Word[], path: Dot[], frame: boolean): Word[] {
  if (path.length < 2) {
    const i = nearest(words, path[0], 5);
    return i < 0 ? [] : withRest(words, i, i);
  }
  const [a, b] = [path[0], frame ? path[2] : path[path.length - 1]];
  const fromTo = (limit: number) => {
    const [i, j] = [nearest(words, a, limit), nearest(words, b, limit)];
    return i < 0 || j < 0 ? [] : withRest(words, Math.min(i, j), Math.max(i, j));
  };
  const within = () => words.filter((w) => inside([w.x + w.w / 2, w.y + w.h / 2], path));
  // (a flat frame along a line has nothing in it, but is clear enough)
  if (frame) return [() => fromTo(3), within, () => fromTo(24)].reduce<Word[]>((got, f) => (got.length ? got : f()), []);
  const length = path.reduce((n, p, i) => (i ? n + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0), 0);
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < length * 0.6 ? within() : fromTo(24);
}

/** Some PDFs break words into pieces. */
function withRest(words: Word[], i: number, j: number) {
  while (i > 0 && words[i].glued) i--;
  while (words[j + 1]?.glued) j++;
  return words.slice(i, j + 1);
}

const sameLine = (a: Word, b: Word) => Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > Math.min(a.h, b.h) * 0.5 && b.x > a.x - 1;

/** A box around each line of them. */
export function lineBoxes(words: Word[]): { x: number; y: number; w: number; h: number }[] {
  const out: { x: number; y: number; w: number; h: number }[] = [];
  words.forEach((w, i) => {
    const l = out[out.length - 1];
    // (the next column at the same height is another line)
    if (!l || !sameLine(words[i - 1], w) || w.x - l.x - l.w > w.h * 3) return void out.push({ x: w.x, y: w.y, w: w.w, h: w.h });
    const [x, y] = [Math.min(l.x, w.x), Math.min(l.y, w.y)];
    Object.assign(l, { w: Math.max(l.x + l.w, w.x + w.w) - x, h: Math.max(l.y + l.h, w.y + w.h) - y, x, y });
  });
  return out;
}

/** What stands there, with lines joined and hyphenated words put together again. */
export function wordsText(words: Word[]): string {
  let out = "";
  words.forEach((w, i) => {
    const last = words[i - 1];
    if (!last || w.glued) out += w.text;
    else if (sameLine(last, w)) out += " " + w.text;
    else if (/\p{Ll}[-\u00ad]$/u.test(out) && /^\p{Ll}/u.test(w.text) && !/^(und|oder|bzw\.?)$/.test(w.text)) out = out.slice(0, -1) + w.text;
    // a clearly bigger step down is a new paragraph
    else out += (w.y - last.y > last.h * 2.1 ? "\n" : " ") + w.text;
  });
  return out;
}
