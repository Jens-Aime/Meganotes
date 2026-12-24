// Function graphs: reads a formula, samples it and lays out axes, ticks and curves.
// No imports at run time on purpose, so it can be tested on its own. Never uses eval.

export type P2 = [number, number];
type Fn = (x: number) => number;

const FUNCS: Record<string, Fn> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  arcsin: Math.asin,
  asin: Math.asin,
  arccos: Math.acos,
  acos: Math.acos,
  arctan: Math.atan,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  lg: Math.log10,
  sqrt: Math.sqrt,
  wurzel: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  betrag: Math.abs,
  sgn: Math.sign,
  sign: Math.sign,
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };
const NAMES = [...Object.keys(FUNCS), ...Object.keys(CONSTS), "x"].sort((a, b) => b.length - a.length);
const SUP: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-" };

/** For the calculator: angles in degrees if wanted, the last result, and x as a times sign. */
export interface Calc {
  deg: boolean;
  ans: number;
}
const near0 = (v: number) => (Math.abs(v) < 1e-15 ? 0 : v);
function angles({ deg }: Calc): Record<string, Fn> {
  const into = deg ? Math.PI / 180 : 1;
  const sin = (x: number) => (deg && x % 180 === 0 ? 0 : near0(Math.sin(x * into)));
  const cos = (x: number) => (deg && (x - 90) % 180 === 0 ? 0 : near0(Math.cos(x * into)));
  const tan = (x: number) => (cos(x) ? (deg && (x - 45) % 90 === 0 ? Math.sign(Math.tan(x * into)) : sin(x) / cos(x)) : NaN);
  const back = (f: Fn) => (x: number) => f(x) / into;
  return { sin, cos, tan, arcsin: back(Math.asin), asin: back(Math.asin), arccos: back(Math.acos), acos: back(Math.acos), arctan: back(Math.atan), atan: back(Math.atan) };
}
/** 0,3 − 0,2 − 0,1 is 0, not −0,00000000000000003 */
const add = (a: number, b: number) => (Math.abs(a + b) < 1e-15 * Math.max(Math.abs(a), Math.abs(b)) ? 0 : a + b);
const factorial = (n: number) => (Number.isInteger(n) && n >= 0 && n <= 170 ? Array.from({ length: n }, (_, i) => i + 1).reduce((a, b) => a * b, 1) : NaN);

type Tok = { t: "num"; v: number } | { t: "name"; v: string } | { t: "op"; v: string };

function tokens(src: string, calc?: Calc): Tok[] {
  const names = calc ? ["ans", ...NAMES] : NAMES;
  const s = src
    .toLowerCase()
    .replace(/^\s*(?:[a-z]\s*\(\s*x\s*\)|y)\s*=/, "")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g, (m) => `^(${[...m].map((c) => SUP[c]).join("")})`)
    .replace(/\*\*/g, "^")
    .replace(/[·×⋅]/g, "*")
    .replace(/[−–]/g, "-")
    .replace(/[÷:]/g, "/")
    .replace(/π/g, "pi")
    .replace(/√/g, "sqrt")
    .replace(/[[{]/g, "(")
    .replace(/[\]}]/g, ")");
  const out: Tok[] = [];
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^(\d+([.,]\d+)?|[.,]\d+)/.exec(s.slice(i));
    if (num) {
      out.push({ t: "num", v: parseFloat(num[0].replace(",", ".")) });
      i += num[0].length;
      continue;
    }
    if (/[a-z]/.test(c)) {
      const n = names.find((k) => s.startsWith(k, i));
      if (!n) throw new Error(`„${/^[a-z]+/.exec(s.slice(i))![0]}“ kenne ich nicht.${calc ? "" : " Die Variable heißt x."}`);
      out.push(calc && n === "x" ? { t: "op", v: "*" } : { t: "name", v: n });
      i += n.length;
      continue;
    }
    if (!"+-*/^()|!".includes(c)) throw new Error(`Das Zeichen „${c}“ verstehe ich nicht.`);
    out.push({ t: "op", v: c });
    i++;
  }
  return out;
}

/** Turns "2x^2 - 3 sin(x)" into a function. Throws an error with a readable text. */
export function parseFormula(src: string, calc?: Calc): Fn {
  const funcs = calc ? { ...FUNCS, ...angles(calc) } : FUNCS;
  if (src.length > 300) throw new Error("Die Formel ist zu lang.");
  const ts = tokens(src, calc);
  if (!ts.length) throw new Error("Gib eine Formel ein, zum Beispiel x^2 - 3.");
  let i = 0;
  let bars = 0;
  const op = (v: string) => ts[i]?.t === "op" && ts[i].v === v;
  const take = (v: string) => op(v) && (i++, true);

  const sum = (): Fn => {
    let a = product();
    for (;;) {
      if (take("+")) {
        const l = a, r = product();
        a = (x) => add(l(x), r(x));
      } else if (take("-")) {
        const l = a, r = product();
        a = (x) => add(l(x), -r(x));
      } else return a;
    }
  };
  /** the next token starts a factor, so "2x", "3(x+1)" and "x sin(x)" multiply */
  const starts = () => {
    const t = ts[i];
    return !!t && (t.t !== "op" || t.v === "(" || (t.v === "|" && !bars));
  };
  const product = (): Fn => {
    let a = unary();
    for (;;) {
      if (take("*")) {
        const l = a, r = unary();
        a = (x) => l(x) * r(x);
      } else if (take("/")) {
        const l = a, r = unary();
        a = (x) => l(x) / r(x);
      } else if (starts()) {
        const l = a, r = power();
        a = (x) => l(x) * r(x);
      } else return a;
    }
  };
  const unary = (): Fn => {
    if (take("-")) {
      const a = unary();
      return (x) => -a(x);
    }
    if (take("+")) return unary();
    return power();
  };
  const power = (): Fn => {
    let a = atom();
    while (take("!")) {
      const n = a;
      a = (x) => factorial(n(x));
    }
    if (!take("^")) return a;
    const b = unary(); // right to left, and 2^-x works
    return (x) => pow(a(x), b(x));
  };
  const inner = (end: string): Fn => {
    const f = sum();
    if (!take(end)) throw new Error(end === ")" ? "Da fehlt eine schließende Klammer." : "Da fehlt ein Betragsstrich.");
    return f;
  };
  const atom = (): Fn => {
    const t = ts[i++];
    if (!t) throw new Error("Die Formel hört mittendrin auf.");
    if (t.t === "num") return () => t.v;
    if (t.t === "op") {
      if (t.v === "(") {
        const outer = bars;
        bars = 0;
        const f = inner(")");
        bars = outer;
        return f;
      }
      if (t.v === "|") {
        bars++;
        const f = inner("|");
        bars--;
        return (x) => Math.abs(f(x));
      }
      throw new Error(`Vor „${t.v}“ fehlt etwas.`);
    }
    if (t.v === "x") return (x) => x;
    if (t.v === "ans") return () => calc!.ans;
    if (t.v in CONSTS) return () => CONSTS[t.v];
    const f = funcs[t.v];
    // sin^2(x) means sin(x)^2
    const e = take("^") ? atom() : null;
    let a: Fn;
    if (op("(") || op("|")) a = atom();
    else {
      // "sin 2x" takes the number and the x, but not what comes after
      a = power();
      while (ts[i] && ts[i].t === "name" && !(ts[i].v as string in FUNCS)) {
        const l = a, r = power();
        a = (x) => l(x) * r(x);
      }
    }
    return e ? (x) => pow(f(a(x)), e(x)) : (x) => f(a(x));
  };
  const f = sum();
  if (i < ts.length) throw new Error(op(")") ? "Da ist eine Klammer zu viel." : "Die Formel verstehe ich nicht ganz.");
  return f;
}

/** The result the way it is written by hand: "0,333333333333", "1,5·10^20". Throws a readable error if there is none. */
export function calculate(src: string, calc: Calc): { value: number; text: string } {
  const value = parseFormula(src, calc)(NaN);
  if (!Number.isFinite(value)) throw new Error("Das geht nicht.");
  const v = Number(value.toPrecision(12));
  const [m, e] = (Math.abs(v) >= 1e12 || (v && Math.abs(v) < 1e-6) ? v.toExponential() : String(v)).split("e");
  return { value, text: (m + (e ? `·10^${+e < 0 ? `(${+e})` : +e}` : "")).replace(".", ",").replace(/-/g, "−") };
}

/** Odd roots of negative numbers exist: x^(1/3) is drawn on both sides. */
function pow(a: number, b: number) {
  if (a < 0 && !Number.isInteger(b)) {
    const n = Math.round(1 / b);
    if (Math.abs(n) % 2 === 1 && Math.abs(n) < 50 && Math.abs(1 / b - n) < 1e-9) return -Math.pow(-a, b);
  }
  return Math.pow(a, b);
}

export interface Plot {
  axes: P2[][];
  ticks: P2[][];
  labels: { x: number; y: number; text: string; align: "x" | "y" }[];
  /** one list of pieces per formula */
  curves: P2[][][];
  w: number;
  h: number;
}

const G = 14.17; // 5 mm, so the units meet the squares of squared paper
const nice = (v: number) => {
  const e = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].find((m) => m * e >= v * 0.999)! * e;
};
const show = (v: number) => String(+v.toPrecision(6)).replace(".", ",").replace("-", "−");

/** y range: as much as fits at the same scale as x, otherwise stretched to show the whole curve */
function autoY(fs: Fn[], x0: number, x1: number): P2 {
  const ys: number[] = [];
  for (const f of fs) for (let i = 0; i <= 400; i++) ys.push(f(x0 + ((x1 - x0) * i) / 400));
  const v = ys.filter((y) => Number.isFinite(y)).sort((a, b) => a - b);
  if (!v.length) return [-1, 1];
  const q = (p: number) => v[Math.round((v.length - 1) * p)];
  let lo = q(0.03), hi = q(0.97);
  if (v[v.length - 1] - v[0] < 3 * (hi - lo) + 1e-9) [lo, hi] = [v[0], v[v.length - 1]];
  lo = Math.min(0, lo);
  hi = Math.max(0, hi);
  const span = x1 - x0;
  if (hi - lo > span) {
    const from = lo === 0 ? 0 : hi === 0 ? -span : -span / 2;
    if (v.filter((y) => y >= from && y <= from + span).length > v.length / 2) return [from, from + span];
  }
  if (hi - lo < span * 0.1) return [Math.min(lo, -span * 0.1), Math.max(hi, span * 0.1)];
  return [lo, hi];
}

/** Axes with ticks and numbers plus the curves, in page points, starting at (0, 0). */
export function layoutPlot(fs: Fn[], x0: number, x1: number, y?: P2): Plot {
  if (!(x1 > x0) || !Number.isFinite(x0) || !Number.isFinite(x1)) throw new Error("Beim Bereich muss „bis“ größer sein als „von“.");
  if (y && !(y[1] > y[0])) throw new Error("Beim y-Bereich muss „bis“ größer sein als „von“.");
  let [y0, y1] = y ?? autoY(fs, x0, x1);
  const MAX = 26 * G;
  // one unit = a whole number of squares when that fits, or a round part of them
  const unitFor = (span: number) => {
    const u = Math.floor(MAX / G / span);
    return u >= 1 ? Math.min(u, Math.max(4, Math.ceil(16 / span))) * G : G / nice(span / (MAX / G));
  };
  const sx = unitFor(x1 - x0);
  const same = (y1 - y0) * sx <= MAX && (y1 - y0) * sx >= 4 * G;
  const sy = same ? sx : unitFor(y1 - y0);
  const step = (s: number) => (s >= G * 0.999 ? 1 : nice((1.6 * G) / s));
  const fine = (s: number, span: number) => (span <= 2 ? nice((1.6 * G) / s) : step(s));
  const dx = fine(sx, x1 - x0), dy = fine(sy, y1 - y0);
  if (!y) {
    y0 = Math.floor(y0 / dy + 1e-9) * dy;
    y1 = Math.ceil(y1 / dy - 1e-9) * dy;
  }
  const X = (x: number) => (x - x0) * sx;
  const Y = (v: number) => (y1 - v) * sy;
  const w = X(x1), h = Y(y0);
  // the axes run through 0, or along the edge when 0 is not in view
  const ax = Math.max(0, Math.min(w, X(0))), ay = Math.max(0, Math.min(h, Y(0)));
  const over = 0.8 * G;
  const arrow = (a: P2, b: P2): P2[][] => {
    const t = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const s = (d: number): P2 => [b[0] - 7 * Math.cos(t + d), b[1] - 7 * Math.sin(t + d)];
    return [[a, b], [s(0.45), b, s(-0.45)]];
  };
  const plot: Plot = { axes: [...arrow([-4, ay], [w + over, ay]), ...arrow([ax, h + 4], [ax, -over])], ticks: [], labels: [], curves: [], w, h };
  const every = (s: number, d: number) => Math.max(1, Math.ceil((1.5 * G) / (s * d)));
  const mark = (from: number, to: number, d: number, s: number, put: (v: number, named: boolean) => void) => {
    const n = every(s, d);
    for (let k = Math.ceil(from / d - 1e-9); k <= to / d + 1e-9; k++) if (k !== 0) put(k * d, k % n === 0);
  };
  mark(x0, x1, dx, sx, (v, named) => {
    plot.ticks.push([[X(v), ay - 3], [X(v), ay + 3]]);
    if (named) plot.labels.push({ x: X(v), y: ay + 4, text: show(v), align: "x" });
  });
  mark(y0, y1, dy, sy, (v, named) => {
    plot.ticks.push([[ax - 3, Y(v)], [ax + 3, Y(v)]]);
    if (named) plot.labels.push({ x: ax - 5, y: Y(v), text: show(v), align: "y" });
  });

  // ---- curves: cut at the edge of the picture and at poles, never joined across them
  const inside = (v: number) => Number.isFinite(v) && v >= y0 - 1e-9 && v <= y1 + 1e-9;
  for (const f of fs) {
    const pieces: P2[][] = [];
    let cur: P2[] = [];
    const end = () => {
      if (cur.length > 1) pieces.push(cur);
      cur = [];
    };
    /** walks from a point inside towards one outside, up to the last point that is still inside */
    const edge = (a: number, b: number) => {
      for (let k = 0; k < 40; k++) {
        const m = (a + b) / 2;
        if (inside(f(m))) a = m;
        else b = m;
      }
      return a;
    };
    /** a jump stays a jump however close one looks */
    const jumps = (a: number, b: number) => {
      const gap = Math.abs(f(b) - f(a));
      if (gap < (y1 - y0) * 0.02) return false;
      for (let k = 0; k < 30; k++) {
        const m = (a + b) / 2, v = f(m);
        if (!Number.isFinite(v)) return true;
        if (Math.abs(v - f(a)) > Math.abs(f(b) - v)) b = m;
        else a = m;
      }
      return Math.abs(f(b) - f(a)) > gap * 0.4;
    };
    const n = Math.max(200, Math.min(1200, Math.round(w / 1.2)));
    let px = x0, pin = false;
    for (let i = 0; i <= n; i++) {
      const x = i === n ? x1 : x0 + ((x1 - x0) * i) / n;
      const v = f(x), now = inside(v);
      if (now && i > 0 && !pin) {
        const e = edge(x, px);
        cur.push([X(e), Y(f(e))]);
      }
      if (!now && pin) {
        const e = edge(px, x);
        cur.push([X(e), Y(f(e))]);
        end();
      }
      if (now && pin && jumps(px, x)) end();
      if (now) cur.push([X(x), Y(v)]);
      px = x;
      pin = now;
    }
    end();
    plot.curves.push(pieces);
  }
  return plot;
}

/** Reads "2", "-1,5", "pi/2" as a number. */
export function readNumber(s: string): number {
  const v = parseFormula(s)(NaN);
  if (!Number.isFinite(v)) throw new Error("Beim Bereich gehören nur Zahlen hinein.");
  return v;
}
