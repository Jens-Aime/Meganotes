// Exercises with solutions, made up on the spot and without any AI. Written as in formula.ts.

export interface Task {
  q: string;
  a: string;
}
export type Level = 0 | 1 | 2;
type Rnd = () => number;

interface Topic {
  id: string;
  name: string;
  /** shown on the button */
  sign: string;
  make: (level: Level, r: Dice) => Task;
}

class Dice {
  private rnd: Rnd;
  constructor(rnd: Rnd) {
    this.rnd = rnd;
  }
  /** a whole number from a to b */
  n(a: number, b: number) {
    return a + Math.floor(this.rnd() * (b - a + 1));
  }
  /** the same, but not 0 (or something else that is not wanted) */
  not(a: number, b: number, ...no: number[]) {
    for (;;) {
      const x = this.n(a, b);
      if (x !== 0 && !no.includes(x)) return x;
    }
  }
  of<T>(list: T[]): T {
    return list[Math.floor(this.rnd() * list.length)];
  }
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
type Frac = [number, number];
const reduce = ([a, b]: Frac): Frac => {
  const g = gcd(a, b) * Math.sign(b) || 1;
  return [a / g, b / g];
};
const add = ([a, b]: Frac, [c, d]: Frac) => reduce([a * d + c * b, b * d]);
const times = ([a, b]: Frac, [c, d]: Frac) => reduce([a * c, b * d]);
const fr = (f: Frac) => {
  const [a, b] = reduce(f);
  return b === 1 ? `${a}` : `${a < 0 ? "-" : ""}${Math.abs(a)}/${b}`;
};
const de = (x: number) => String(Math.round(x * 100) / 100).replace(".", ",");

/** Sums up signed parts: ["3x^2", "-4x", "1"] → 3x^2 - 4x + 1 */
export function sum(parts: string[]) {
  const l = parts.filter((p) => p && p !== "0");
  return l.length ? l.map((p, i) => (i === 0 ? p : p.startsWith("-") ? ` - ${p.slice(1)}` : ` + ${p}`)).join("") : "0";
}
/** 3, "x^2" → 3x^2; 1, "x" → x; 0 → nothing */
const by = (k: number, what: string) => (k === 0 ? "" : !what ? `${k}` : k === 1 ? what : k === -1 ? `-${what}` : `${k}${what}`);
const pow = (x: string, n: number) => (n === 0 ? "" : n === 1 ? x : `${x}^${n < 0 || n > 9 ? `(${n})` : n}`);
/** highest power first */
const poly = (c: number[], x = "x") => sum(c.map((k, i) => by(k, pow(x, c.length - 1 - i))));
const byF = (f: Frac, what: string) => {
  const [a, b] = reduce(f);
  return b === 1 ? by(a, what) : `${fr([a, b])}${what ? ` ${what}` : ""}`;
};

const basics: Topic["make"] = (level, r) => {
  const kind = r.of(["+", "-", "*", ":"]);
  const top = [100, 1000, 10000][level];
  if (kind === "+") {
    const a = r.n(top / 10, top * 0.7),
      b = r.n(top / 20, top - a);
    return { q: `${a} + ${b}`, a: `${a + b}` };
  }
  if (kind === "-") {
    const a = r.n(top / 4, top),
      b = r.n(top / 20, a - 1);
    return { q: `${a} - ${b}`, a: `${a - b}` };
  }
  const a = [r.n(2, 10), r.n(12, 99), r.n(102, 999)][level],
    b = [r.n(2, 10), r.n(3, 9), r.n(12, 49)][level];
  return kind === "*" ? { q: `${a} * ${b}`, a: `${a * b}` } : { q: `${a * b} : ${b}`, a: `${a}` };
};

const fractions: Topic["make"] = (level, r) => {
  const one = (max: number): Frac => {
    for (;;) {
      const b = r.n(2, max),
        a = r.n(1, level ? b + 3 : b - 1);
      if (gcd(a, b) === 1) return [a, b];
    }
  };
  const max = [8, 10, 12][level];
  let [a, b] = [one(max), one(max)];
  if (level === 0) {
    // one denominator is a multiple of the other
    const d = r.n(2, 6);
    const k = r.n(1, 3);
    a = reduce([r.n(1, d - 1), d]);
    b = reduce([r.n(1, d * k - 1 || 1), d * k + (d * k === 1 ? 1 : 0)]);
    const s = r.of([1, -1]);
    if (s < 0 && a[0] / a[1] < b[0] / b[1]) [a, b] = [b, a];
    return { q: `${fr(a)} ${s > 0 ? "+" : "-"} ${fr(b)}`, a: fr(add(a, [s * b[0], b[1]])) };
  }
  const op = r.of(["+", "-", "*", ":"]);
  const first = op === "+" ? add(a, b) : op === "-" ? add(a, [-b[0], b[1]]) : op === "*" ? times(a, b) : times(a, [b[1], b[0]]);
  if (level === 1) return { q: `${fr(a)} ${op} ${fr(b)}`, a: fr(first) };
  const c = one(max);
  const s = r.of([1, -1]);
  return op === "+" || op === "-"
    ? { q: `(${fr(a)} ${op} ${fr(b)}) * ${fr(c)}`, a: fr(times(first, c)) }
    : { q: `${fr(a)} ${op} ${fr(b)} ${s > 0 ? "+" : "-"} ${fr(c)}`, a: fr(add(first, [s * c[0], c[1]])) };
};

const percent: Topic["make"] = (level, r) => {
  const kind = level === 0 ? 0 : r.n(0, level === 1 ? 2 : 4);
  // prices change by half at most
  const p = level === 0 ? r.of([5, 10, 20, 25, 50, 75]) : r.n(1, kind > 2 ? 10 : 19) * 5;
  const g = r.n(2, level ? 60 : 20) * 20;
  const w = (g * p) / 100;
  if (kind === 0) return { q: `"${p} % von ${g}"`, a: de(w) };
  if (kind === 1) return { q: `"Wie viel Prozent sind ${de(w)} von ${g}?"`, a: `"${p} %"` };
  if (kind === 2) return { q: `"${p} % sind ${de(w)}. Grundwert?"`, a: `${g}` };
  return kind === 3 ? { q: `"${g} € werden um ${p} % teurer."`, a: `"${de(g + w)} €"` } : { q: `"${g} € werden um ${p} % billiger."`, a: `"${de(g - w)} €"` };
};

const brackets: Topic["make"] = (level, r) => {
  const a = level === 2 ? r.n(2, 5) : 1;
  const b = r.not(-9, 9);
  if (level === 0) {
    const k = r.not(-6, 9, 1, -1),
      m = r.n(1, 5);
    return { q: `${k} (${poly([m, b])})`, a: poly([k * m, k * b]) };
  }
  const kind = r.n(0, 2);
  if (kind === 0) return { q: `(${poly([a, b])})^2`, a: poly([a * a, 2 * a * b, b * b]) };
  if (kind === 1) return { q: `(${poly([a, Math.abs(b)])})(${poly([a, -Math.abs(b)])})`, a: poly([a * a, 0, -b * b]) };
  const c = level === 2 ? r.not(-4, 5) : 1,
    d = r.not(-9, 9, b);
  return { q: `(${poly([a, b])})(${poly([c, d])})`, a: poly([a * c, a * d + b * c, b * d]) };
};

const linear: Topic["make"] = (level, r) => {
  const x = level ? r.not(-9, 9) : r.n(1, 10);
  const a = level ? r.not(-9, 9, 1) : r.n(2, 9);
  const b = r.not(-12, 12);
  if (level === 0) return { q: `${poly([a, b])} = ${a * x + b}`, a: `x = ${x}` };
  if (level === 1) {
    const c = r.not(-8, 8, a);
    return { q: `${poly([a, b])} = ${poly([c, a * x + b - c * x])}`, a: `x = ${x}` };
  }
  if (r.n(0, 1)) {
    const c = r.not(-6, 6, a);
    return { q: `${a} (${poly([1, b])}) = ${poly([c, a * (x + b) - c * x])}`, a: `x = ${x}` };
  }
  const n = r.n(2, 6),
    s = r.not(-6, 6);
  return { q: `${sum(["x/" + n, `${b}`])} = ${s + b}`, a: `x = ${s * n}` };
};

const quadratic: Topic["make"] = (level, r) => {
  const show = (u: number, v: number) => (u === v ? `x = ${u}` : `x_1 = ${Math.min(u, v)}, x_2 = ${Math.max(u, v)}`);
  if (level === 0) {
    const a = r.n(1, 12);
    if (r.n(0, 1)) return { q: `x^2 - ${a * a} = 0`, a: show(-a, a) };
    const b = r.not(-9, 9);
    return { q: `${poly([1, b, 0])} = 0`, a: show(0, -b) };
  }
  const [u, v] = [r.not(-8, 8), r.not(-8, 8)];
  if (level === 1) return { q: `${poly([1, -u - v, u * v])} = 0`, a: show(u, v) };
  const k = r.not(-4, 5, 1);
  if (r.n(0, 4) === 0) {
    // the vertex lies above the axis: nothing solves it
    const h = r.n(1, 5);
    return { q: `${poly([Math.abs(k), -2 * Math.abs(k) * u, Math.abs(k) * (u * u + h)])} = 0`, a: `"keine Lösung"` };
  }
  return { q: `${poly([k, -k * (u + v), k * u * v])} = 0`, a: show(u, v) };
};

const powers: Topic["make"] = (level, r) => {
  const x = r.of(["x", "a", "y"]);
  const show = (k: number, n: number) => by(k, pow(x, n)) || `${k}`;
  const [m, n] = [r.n(2, 7), r.n(2, 6)];
  if (level === 0) {
    const kind = r.n(0, 2);
    if (kind === 0) return { q: `${pow(x, m)} * ${pow(x, n)}`, a: show(1, m + n) };
    if (kind === 1) return { q: `(${pow(x, m)})^${n}`, a: show(1, m * n) };
    return { q: `${pow(x, m + n)}/${pow(x, n)}`, a: show(1, m) };
  }
  const [k, l] = [r.n(2, 6), r.n(2, 5)];
  if (level === 1) {
    const kind = r.n(0, 2);
    if (kind === 0) return { q: `${k}${pow(x, m)} * ${l}${pow(x, n)}`, a: show(k * l, m + n) };
    if (kind === 1) return { q: `(${l}${pow(x, m)})^${r.n(0, 1) ? 2 : 3}`, a: "" };
    return { q: `(${k * l}${pow(x, m + n)})/(${l}${pow(x, n)})`, a: show(k, m) };
  }
  const kind = r.n(0, 2);
  if (kind === 0) {
    const [f, s] = [r.n(2, 9), r.of([2, 3, 5, 6, 7])];
    return { q: `sqrt(${f * f * s})`, a: `${f} sqrt(${s})` };
  }
  if (kind === 1) return { q: `${pow(x, -m)} * ${pow(x, n)}`, a: n === m ? "1" : pow(x, n - m) };
  const [f, g, s] = [r.n(2, 9), r.not(2, 9), r.of([2, 3, 5])];
  return { q: `${f} sqrt(${s}) + sqrt(${g * g * s})`, a: `${f + g} sqrt(${s})` };
};
/** (3x^2)^3 needs its own exponent in the answer */
const powersDone: Topic["make"] = (level, r) => {
  const t = powers(level, r);
  if (t.a) return t;
  const m = /^\((\d+)(\w)\^(\d+)\)\^(\d)$/.exec(t.q)!;
  return { q: t.q, a: by((+m[1]) ** +m[4], pow(m[2], +m[3] * +m[4])) };
};

const systems: Topic["make"] = (level, r) => {
  const [x, y] = level ? [r.not(-7, 7), r.not(-7, 7)] : [r.n(1, 8), r.n(1, 8)];
  for (;;) {
    const top = [4, 6, 9][level];
    const [a, b, d] = [r.not(level ? -top : 1, top), r.not(-top, top), r.not(-top, top)];
    const c = level === 0 ? 1 : r.not(-top, top);
    if (a * d === b * c) continue;
    const line = (p: number, q: number) => `${sum([by(p, "x"), by(q, "y")])} = ${p * x + q * y}`;
    return { q: `${line(a, b)}\n${line(c, d)}`, a: `x = ${x}, y = ${y}` };
  }
};

const derivatives: Topic["make"] = (level, r) => {
  const f = (s: string, d: string) => ({ q: `f(x) = ${s}`, a: `f'(x) = ${d}` });
  if (level === 0) {
    const c = [r.n(0, 2) ? 0 : r.not(-4, 4), r.not(-6, 6), r.not(-9, 9), r.n(-9, 9)];
    const l = c[0] ? c : c.slice(1);
    return f(poly(l), poly(l.slice(0, -1).map((k, i) => k * (l.length - 1 - i))));
  }
  const a = r.not(-6, 6),
    b = r.not(-9, 9),
    n = r.n(2, 4);
  if (level === 1) {
    const p = by(a, pow("x", n)),
      dp = by(a * n, pow("x", n - 1));
    const [g, dg] = r.of([
      [`${by(b, " sin(x)")}`, `${by(b, " cos(x)")}`],
      [`${by(b, " cos(x)")}`, `${by(-b, " sin(x)")}`],
      [`${by(b, " e^x")}`, `${by(b, " e^x")}`],
      [`${by(b, " ln(x)")}`, `${fr([b, 1])}/x`],
    ]).map((s) => s.replace(/^(-?) /, "$1"));
    return f(sum([p, g]), sum([dp, dg]));
  }
  const k = r.n(2, 6);
  const kind = r.n(0, 4);
  if (kind === 0) return f(`(${poly([k, b])})^${n + 1}`, `${k * (n + 1)} (${poly([k, b])})^${n}`);
  if (kind === 1) return f(`x^${n} e^x`, `(x^${n} + ${n}${pow("x", n - 1)}) e^x`);
  if (kind === 2) return f(`e^(${by(k, "x")})`, `${k} e^(${by(k, "x")})`);
  if (kind === 3) return f(`x sin(x)`.replace("x", pow("x", n)), `${n}${pow("x", n - 1)} sin(x) + ${pow("x", n)} cos(x)`);
  return f(`${by(Math.abs(a), "x")}/(x + ${k})`, `${Math.abs(a) * k}/(x + ${k})^2`);
};

const integrals: Topic["make"] = (level, r) => {
  const from = level ? r.n(-2, 1) : 0;
  const to = from + r.n(1, 3);
  if (level === 2 && r.n(0, 3) === 0) {
    const k = r.n(1, 5);
    return { q: `int_0^π ${by(k, k === 1 ? "sin(x)" : " sin(x)")} dx`, a: `${2 * k}` };
  }
  const c = level === 0 ? [r.not(-3, 4) * (r.n(0, 1) ? 3 : 0), 2 * r.not(-4, 4), r.n(-5, 5)] : [r.not(-4, 5), r.not(-5, 5), r.n(-6, 6)];
  const l = level === 2 ? [r.n(-2, 2) * 2, ...c] : c;
  while (l[0] === 0) l.shift();
  const at = (x: number) => l.reduce<Frac>((s, k, i) => add(s, [k * x ** (l.length - i), l.length - i]), [0, 1]);
  const [u, v] = [at(to), at(from)];
  const inner = l.length > 1 && l.slice(1).some(Boolean) ? `(${poly(l)})` : poly(l);
  return { q: `int_(${from})^${to} ${inner} dx`, a: fr(add(u, [-v[0], v[1]])) };
};

/** Straight lines through points: slope and equation. */
const lines: Topic["make"] = (level, r) => {
  const m: Frac = level === 2 ? reduce([r.not(-5, 5), r.n(2, 4)]) : [level ? r.not(-5, 5) : r.n(1, 4), 1];
  const b = r.n(-6, 6);
  const at = (x: number) => (m[0] * x) / m[1] + b;
  const x0 = r.n(-3, 1) * m[1],
    x1 = x0 + r.n(1, 3) * m[1];
  return { q: `P(${x0}|${at(x0)}), Q(${x1}|${at(x1)})`, a: `y = ${sum([byF(m, "x"), `${b}`])}` };
};

export const TOPICS: Topic[] = [
  { id: "basics", name: "Grundrechnen", sign: "+ - * :", make: basics },
  { id: "fractions", name: "Brüche", sign: "3/4 + 1/2", make: fractions },
  { id: "percent", name: "Prozent", sign: "%", make: percent },
  { id: "brackets", name: "Klammern auflösen", sign: "(a+b)^2", make: brackets },
  { id: "linear", name: "Lineare Gleichungen", sign: "2x+1 = 7", make: linear },
  { id: "systems", name: "Gleichungssysteme", sign: "x+y = 5\nx-y = 1", make: systems },
  { id: "lines", name: "Geraden", sign: "y = m x+b", make: lines },
  { id: "powers", name: "Potenzen und Wurzeln", sign: "x^3, sqrt x", make: powersDone },
  { id: "quadratic", name: "Quadratische Gleichungen", sign: "x^2+p x+q", make: quadratic },
  { id: "derivatives", name: "Ableitungen", sign: "f'(x)", make: derivatives },
  { id: "integrals", name: "Integrale", sign: "int_a^b f(x) dx", make: integrals },
];

export function makeTasks(topic: Topic, level: Level, count: number, rnd: Rnd = Math.random): Task[] {
  const dice = new Dice(rnd);
  const out = new Map<string, Task>();
  // small topics may run out of different ones
  for (let i = 0; i < count * 40 && out.size < count; i++) {
    const t = topic.make(level, dice);
    out.set(t.q, out.get(t.q) ?? t);
  }
  return [...out.values()];
}

/** Tasks of several topics, never two of the same kind in a row while there are others left. */
export function mixTasks(topics: Topic[], level: Level, count: number, rnd: Rnd = Math.random): Task[] {
  const each = topics.map((t, i) => makeTasks(t, level, Math.floor(count / topics.length) + (i < count % topics.length ? 1 : 0), rnd));
  const out: Task[] = [];
  let last = -1;
  while (each.some((l) => l.length)) {
    const left = each.map((l, i) => ({ i, n: l.length })).filter((x) => x.n);
    // the kind that would end up alone at the end has to come now, otherwise chance decides
    const free = left.filter((x) => x.i !== last);
    const rest = left.reduce((n, x) => n + x.n, 0);
    const must = free.filter((x) => 2 * x.n > rest);
    const pool = must.length ? must : free.length ? free : left;
    const { i } = pool[Math.floor(rnd() * pool.length)];
    out.push(each[i].shift()!);
    last = i;
  }
  return out;
}
