// Typeset formulas: a forgiving reader for "(a+b)/2", "sqrt(x^2+1)" or simple LaTeX, a layout in
// units of the font size, and the drawing. Nothing here throws: half a formula is shown as it is.

type Cls = "ord" | "bin" | "rel" | "punct" | "fn";
type Node =
  | { k: "sym"; t: string; it?: boolean; cls: Cls }
  | { k: "row"; c: { n: Node; gap: boolean }[] }
  | { k: "frac"; a: Node; b: Node }
  | { k: "root"; x: Node; n?: Node }
  | { k: "script"; base: Node; sub?: Node; sup?: Node }
  | { k: "big"; t: "sum" | "prod" | "int" | "oint" }
  | { k: "fence"; l: string; r: string; x: Node }
  | { k: "matrix"; l: string; r: string; rows: Node[][]; left?: boolean }
  | { k: "over"; t: "vec" | "bar" | "hat"; x: Node }
  | { k: "hole" };

const GREEK: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", pi: "π",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
};
const SIGNS: Record<string, string> = {
  oo: "∞", infty: "∞", unendlich: "∞", RR: "ℝ", NN: "ℕ", ZZ: "ℤ", QQ: "ℚ", CC: "ℂ", in: "∈", notin: "∉", cup: "∪", cap: "∩", subset: "⊂", times: "×", cdot: "·", partial: "∂", nabla: "∇", forall: "∀", exists: "∃", emptyset: "∅",
};
/** only with a backslash: without it they are more likely letters */
const LATEX: Record<string, string> = {
  xi: "ξ", iota: "ι", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", sim: "∼", pm: "±", mp: "∓", to: "→", rightarrow: "→", Rightarrow: "⇒", implies: "⇒", Leftrightarrow: "⇔", iff: "⇔", mapsto: "↦", subseteq: "⊆", setminus: "∖", circ: "∘", perp: "⊥", parallel: "∥", land: "∧", lor: "∨", neg: "¬", ldots: "…", dots: "…", cdots: "⋯", degree: "°", div: "÷", ast: "∗", lbrace: "{", rbrace: "}",
};
const FUNCTIONS = ["arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "sin", "cos", "tan", "cot", "ln", "log", "lg", "exp"];
const WORDS = ["lim", "max", "min", "sup", "inf", "det", "dim", "ggT", "kgV", "mod", "rang", "ker", "Bild", "arg", "Re", "Im", "sgn", "span", "Ans"];
const BUILD = ["sqrt", "wurzel", "root", "frac", "vec", "bar", "overline", "hat", "abs", "sum", "prod", "int", "oint"];
/** found also at the beginning of a longer word: sinx, cosalpha, 2pix */
const PREFIX = [...FUNCTIONS, "sqrt", "wurzel", "sum", "int", "vec", "lim", ...Object.keys(GREEK).filter((g) => g.length > 3), "pi"].sort((a, b) => b.length - a.length);
const known = (w: string) => w in GREEK || w in SIGNS || FUNCTIONS.includes(w) || WORDS.includes(w) || BUILD.includes(w);

const PAIRS: Record<string, string> = {
  "<=>": "⇔", "<->": "↔", "...": "…", "<=": "≤", ">=": "≥", "!=": "≠", "~~": "≈", "+-": "±", "-+": "∓", "->": "→", "=>": "⇒", ":=": "≔", "-": "−", "*": "·", "⋅": "·",
};
const REL = "=<>≤≥≠≈≡≅∼∈∉⊂⊆⊃⊇→⇒⇔↔↦⊥∥≔";
const BIN = "+−·×÷:±∓∪∩∘∧∨∖∗⊕⊗";
const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const SUB = "₀₁₂₃₄₅₆₇₈₉";

interface Tok {
  t: "num" | "id" | "name" | "op" | "text" | "end";
  v: string;
  gap: boolean;
}

function tokens(src: string): Tok[] {
  const s = src.replace(/\\mathbb\s*\{?([RNZQC])\}?/g, (_, c: string) => SIGNS[c + c]).replace(/\\(left|right|displaystyle|quad|[,;!: ])/g, " ");
  const out: Tok[] = [];
  let gap = false;
  const add = (t: Tok["t"], v: string) => (out.push({ t, v, gap }), (gap = false));
  for (let i = 0; i < s.length; ) {
    const rest = s.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\s+/.exec(rest))) gap = true;
    else if ((m = /^\d+([.,]\d+)*/.exec(rest))) add("num", m[0]);
    else if ((m = /^"([^"\n]*)"?/.exec(rest)) || (m = /^\\text\s*\{([^}]*)\}?/.exec(rest))) add("text", m[1]);
    else if ((m = /^\\([A-Za-z]+)/.exec(rest))) {
      const w = m[1];
      if (LATEX[w]) add("op", LATEX[w]);
      else if (known(w)) add("name", w);
      else add("text", w);
    } else if ((m = /^[A-Za-z]+/.exec(rest))) {
      const w = m[0];
      const n = known(w) ? w : PREFIX.find((p) => w.startsWith(p));
      if (n) add("name", n);
      else add("id", w[0]);
      i += (n ?? w[0]).length;
      continue;
    } else if ((m = new RegExp(`^[${SUP}]+`).exec(rest))) add("op", "^"), add("num", [...m[0]].map((c) => SUP.indexOf(c)).join(""));
    else if ((m = new RegExp(`^[${SUB}]+`).exec(rest))) add("op", "_"), add("num", [...m[0]].map((c) => SUB.indexOf(c)).join(""));
    else if ((m = /^√/.exec(rest))) add("name", "sqrt");
    else if ((m = /^\p{L}/u.exec(rest)) && !"ℝℕℤℚℂ".includes(m[0])) add("id", m[0]);
    else {
      const p = [3, 2, 1].map((n) => rest.slice(0, n)).find((x) => x in PAIRS);
      const c = String.fromCodePoint(rest.codePointAt(0)!);
      add("op", p ? PAIRS[p] : c);
      i += (p ?? c).length;
      continue;
    }
    i += m![0].length;
  }
  out.push({ t: "end", v: "", gap });
  return out;
}

const sym = (t: string, cls: Cls = "ord", it = false): Node => ({ k: "sym", t, cls, it });
const row = (c: { n: Node; gap: boolean }[]): Node => (c.length === 1 ? c[0].n : c.length ? { k: "row", c } : { k: "hole" });

const operand = (n: Node): boolean => (n.k === "sym" ? n.cls === "ord" || n.cls === "fn" : n.k === "script" ? operand(n.base) : n.k !== "big");
/** brackets that only say what belongs together */
const bare = (n: Node): Node => (n.k === "fence" && n.l === "(" && n.r === ")" ? n.x : n);

class Reader {
  i = 0;
  deep = 0;
  private ts: Tok[];
  constructor(ts: Tok[]) {
    this.ts = ts;
  }
  get now() {
    return this.ts[this.i];
  }
  end() {
    return this.now.t === "end";
  }
  skip() {
    if (!this.end()) this.i++;
  }
  is(v: string, t = this.now) {
    return t.t === "op" && t.v === v;
  }

  /** Is there a closing sign on this level? */
  closes(l: string, r: string) {
    let d = 0;
    for (let j = this.i + 1; this.ts[j].t !== "end"; j++) {
      const { t, v } = this.ts[j];
      if (t !== "op") continue;
      if (v === r && !d) return true;
      if ("([{".includes(v) || v === l) d++;
      else if (")]}".includes(v) && --d < 0) return false;
    }
    return false;
  }

  row(stop: string): Node {
    const out: { n: Node; gap: boolean }[] = [];
    while (!this.end() && !(this.now.t === "op" && stop.includes(this.now.v))) {
      const { gap } = this.now;
      if (!this.is("/")) {
        out.push({ gap, n: this.factor() });
        continue;
      }
      this.skip();
      // everything that is written together belongs to the fraction: 2x/3, f(x)/g(x)
      const top: typeof out = [];
      while (out.length && operand(out.at(-1)!.n) && !(top.length && top[0].gap)) top.unshift(out.pop()!);
      const under: typeof out = [];
      while (!this.end() && !(this.now.t === "op" && (stop + "/").includes(this.now.v)) && !(under.length && this.now.gap)) {
        const at = this.i;
        const n = this.factor();
        const sign = !under.length && n.k === "sym" && "+−±".includes(n.t);
        if (!operand(n) && !sign) {
          this.i = at;
          break;
        }
        under.push({ gap: false, n });
        if (sign) this.now.gap = false;
      }
      out.push({ gap: top[0]?.gap ?? gap, n: { k: "frac", a: bare(row(top)), b: bare(row(under)) } });
    }
    return row(out);
  }

  /** What stands in brackets: rows divided by ";" and columns by "," or a space, or just a row. */
  cells(stop: string): Node[][] {
    const rows: Node[][] = [[]];
    for (;;) {
      const from = this.i;
      const first = this.row(stop + ";,&");
      let list = [first];
      // (1 2; 3 4): a space between two values starts a new column
      if (first.k === "row") {
        const parts: { n: Node; gap: boolean }[][] = [[]];
        first.c.forEach((x, i) => {
          const before = first.c[i - 1];
          const next = first.c[i + 1];
          const sign = x.n.k === "sym" && x.n.t === "−" && next && !next.gap;
          if (before && x.gap && operand(before.n) && (operand(x.n) || sign)) parts.push([]);
          parts.at(-1)!.push(x);
        });
        list = parts.map(row);
      }
      rows.at(-1)!.push(...list);
      if (this.is(",") || this.is("&")) this.skip();
      else if (this.is(";")) this.skip(), rows.push([]);
      else return rows;
      if (this.i === from) return rows;
    }
  }

  /** Does this bracket contain a ";" on its own level? */
  table(r: string) {
    let d = 0;
    for (let j = this.i; this.ts[j].t !== "end"; j++) {
      const { t, v } = this.ts[j];
      if (t !== "op") continue;
      if (!d && v === r) return false;
      if (!d && v === ";") return true;
      if ("([{".includes(v)) d++;
      else if (")]}".includes(v)) d--;
    }
    return false;
  }

  /** (…) or {…} without the brackets, otherwise one sign. */
  arg(): Node {
    if (this.is("{") || this.is("(")) return bare(this.primary());
    if (this.end() || (this.now.t === "op" && ")]},;/^_".includes(this.now.v))) return { k: "hole" };
    if (this.now.t === "op" && "+−±".includes(this.now.v)) {
      const sign = sym(this.now.v);
      this.skip();
      const more = this.now.gap || this.end() || (this.now.t === "op" && !"({∞".includes(this.now.v));
      return more ? sign : row([{ gap: false, n: sign }, { gap: false, n: this.primary() }]);
    }
    return this.primary();
  }

  /** From right to left: e^-x^2 has -x² as its exponent. */
  power(): Node {
    this.skip();
    const x = this.arg();
    if (!this.is("^") || this.deep > 40) return x;
    this.deep++;
    const sup = this.power();
    this.deep--;
    if (x.k !== "row") return { k: "script", base: x, sup };
    const last = x.c.at(-1)!;
    return row([...x.c.slice(0, -1), { ...last, n: { k: "script", base: last.n, sup } }]);
  }

  factor(): Node {
    const alone = this.now.t === "op" && "^_".includes(this.now.v);
    let base: Node = alone ? { k: "hole" } : this.primary();
    let sub: Node | undefined,
      sup: Node | undefined;
    for (;;) {
      if (this.is("^") && !sup) sup = this.power();
      else if (this.is("_") && !sub) this.skip(), (sub = this.arg());
      else if (this.is("'")) {
        let t = "";
        while (this.is("'")) (t += "′"), this.skip();
        base = row([{ gap: false, n: base }, { gap: false, n: sym(t) }]);
      } else if (this.is("^") || this.is("_")) {
        base = { k: "script", base, sub, sup };
        sub = sup = undefined;
      } else break;
    }
    return sub || sup ? { k: "script", base, sub, sup } : base;
  }

  primary(): Node {
    if (this.deep > 40) return this.skip(), sym("…");
    this.deep++;
    try {
      return this.inner();
    } finally {
      this.deep--;
    }
  }

  private inner(): Node {
    const { t, v } = this.now;
    if (t === "end") return { k: "hole" };
    if (t === "op" && v === "(") {
      const closed = this.closes("(", ")");
      this.skip();
      if (this.table(")")) {
        const rows = this.cells(")");
        if (this.is(")")) this.skip();
        return { k: "matrix", l: "(", r: ")", rows };
      }
      const x = this.row(closed ? ")" : ")]}");
      if (this.is(")")) this.skip();
      return { k: "fence", l: "(", r: ")", x };
    }
    if (t === "op" && v === "{") {
      const closed = this.closes("{", "}");
      this.skip();
      if (closed) {
        const x = this.row("}");
        this.skip();
        return x;
      }
      // never closed: cases
      return { k: "matrix", l: "{", r: "", rows: this.cells(""), left: true };
    }
    if (t === "op" && v === "[" && this.closes("[", "]")) {
      this.skip();
      const x = this.row("]");
      this.skip();
      return { k: "fence", l: "[", r: "]", x };
    }
    if (t === "op" && v === "|" && this.closes("|", "|") && !(this.ts[this.i + 1].t === "op" && this.ts[this.i + 1].v === "|")) {
      this.skip();
      const x = this.row("|");
      this.skip();
      return { k: "fence", l: "|", r: "|", x };
    }
    this.skip();
    if (t === "num") return sym(v);
    if (t === "text") return sym(v);
    if (t === "id") return sym(v, "ord", true);
    if (t === "name") {
      if (v === "sqrt" || v === "wurzel") {
        let n: Node | undefined;
        if (this.is("[") && this.closes("[", "]")) this.skip(), (n = this.row("]")), this.skip();
        return { k: "root", x: this.arg(), n };
      }
      if (v === "root") {
        const n = this.arg();
        return { k: "root", n, x: this.arg() };
      }
      if (v === "frac") {
        const a = this.arg();
        return { k: "frac", a, b: this.arg() };
      }
      if (v === "abs") return { k: "fence", l: "|", r: "|", x: this.arg() };
      if (v === "vec" || v === "hat") return { k: "over", t: v, x: this.arg() };
      if (v === "bar" || v === "overline") return { k: "over", t: "bar", x: this.arg() };
      if (v === "sum" || v === "prod" || v === "int" || v === "oint") return { k: "big", t: v };
      if (GREEK[v]) return sym(GREEK[v], "ord", v[0] !== v[0].toUpperCase());
      if (SIGNS[v]) return this.sign(SIGNS[v]);
      return sym(v, "fn");
    }
    return this.sign(v);
  }

  private sign(v: string): Node {
    return sym(v, REL.includes(v) ? "rel" : BIN.includes(v) ? "bin" : ",;".includes(v) ? "punct" : "ord");
  }
}

function read(line: string): Node {
  const r = new Reader(tokens(line));
  const c: { n: Node; gap: boolean }[] = [];
  while (!r.end()) {
    const n = r.row(")]}");
    if (n.k === "row") c.push(...n.c);
    else if (n.k !== "hole") c.push({ n, gap: false });
    // a closing bracket too many
    if (!r.end()) c.push({ n: sym(r.now.v), gap: false }), r.skip();
  }
  return c.length === 1 ? c[0].n : { k: "row", c };
}

// ------------------------------------------------------------------ layout

/** All measures in font sizes; y points down, 0 is the baseline. */
export type Op = { s: string; x: number; y: number; size: number; it: boolean } | { d: number[][]; width: number; dash?: boolean };
export interface Box {
  w: number;
  up: number;
  down: number;
  ops: Op[];
}
export type Measure = (s: string, italic: boolean) => { w: number; up: number; down: number };

const AXIS = 0.25;
const LINE = 0.05;
const move = (ops: Op[], x: number, y: number): Op[] => ops.map((o) => ("s" in o ? { ...o, x: o.x + x, y: o.y + y } : { ...o, d: o.d.map((p) => p.map((v, i) => v + (i % 2 ? y : x))) }));

const DEEPEST = 80;
let nested = 0;

/** The path pieces: 2 numbers = start or line, 4 = quadratic, 6 = cubic curve. A start follows an empty piece. */
function layout(n: Node, s: number, deep: number, measure: Measure): Box {
  // a chain of a thousand fractions, by accident or on purpose
  if (nested >= DEEPEST) return place(sym("…"), s, deep, measure);
  nested++;
  try {
    return place(n, s, deep, measure);
  } finally {
    nested--;
  }
}
function place(n: Node, s: number, deep: number, measure: Measure): Box {
  const lay = (x: Node, k = s, d = deep) => layout(x, k, d, measure);
  const small = Math.max(0.45, s * 0.7);
  switch (n.k) {
    case "sym": {
      const m = measure(n.t, !!n.it);
      return { w: m.w * s, up: Math.max(0.46, m.up) * s, down: Math.max(0, m.down) * s, ops: n.t ? [{ s: n.t, x: 0, y: 0, size: s, it: !!n.it }] : [] };
    }
    case "hole": {
      const [w, h] = [0.52 * s, 0.68 * s];
      const e = 0.05 * s;
      return { w: w + 2 * e, up: h, down: 0, ops: [{ d: [[], [e, 0], [e + w, 0], [e + w, -h], [e, -h], [e, 0]], width: 0.03 * s, dash: true }] };
    }
    case "row": {
      const out: Box = { w: 0, up: 0.46 * s, down: 0, ops: [] };
      const cls = n.c.map(({ n: x }) => kind(x));
      cls.forEach((c, i) => {
        // a sign, not an operation: -x, = -2
        if (c === "bin" && (i === 0 || i === cls.length - 1 || ["bin", "rel", "punct"].includes(cls[i - 1]))) cls[i] = "ord";
      });
      n.c.forEach(({ n: x, gap }, i) => {
        const [a, b] = [cls[i - 1], cls[i]];
        const fence = x.k === "fence" || x.k === "matrix";
        let space = 0;
        if (a) {
          if (a === "rel" || b === "rel") space = 0.28;
          else if (a === "bin" || b === "bin") space = 0.2;
          else if (a === "punct") space = 0.18;
          else if (b === "punct") space = 0;
          else if (a === "big" || (b === "big" && a === "ord")) space = 0.17;
          else if ((a === "fn" && !fence) || (b === "fn" && a === "ord")) space = 0.15;
          else if (gap) space = 0.2;
          else if (n.c[i - 1].n.k === "frac" || x.k === "frac") space = 0.06;
        }
        const l = lay(x);
        out.w += space * s;
        out.ops.push(...move(l.ops, out.w, 0));
        out.w += l.w;
        out.up = Math.max(out.up, l.up);
        out.down = Math.max(out.down, l.down);
      });
      return out;
    }
    case "frac": {
      const k = deep ? Math.max(0.45, s * 0.75) : s;
      const [a, b] = [lay(n.a, k, deep + 1), lay(n.b, k, deep + 1)];
      const w = Math.max(a.w, b.w) + 0.2 * s;
      const y = -AXIS * s;
      const ya = y - 0.15 * s - a.down,
        yb = y + 0.18 * s + b.up;
      const e = 0.04 * s;
      return { w: w + 2 * e, up: a.up - ya, down: b.down + yb, ops: [...move(a.ops, e + (w - a.w) / 2, ya), ...move(b.ops, e + (w - b.w) / 2, yb), { d: [[], [e, y], [e + w, y]], width: LINE * s }] };
    }
    case "root": {
      const x = lay(n.x);
      const up = Math.max(x.up, 0.62 * s) + 0.14 * s,
        down = Math.max(x.down, 0.04 * s) + 0.04 * s;
      const i = n.n && lay(n.n, Math.max(0.42, s * 0.6), deep + 1);
      const h = up + down;
      const at = i ? Math.max(0, i.w - 0.24 * s) : 0;
      const hook = down - Math.min(h * 0.5, 0.62 * s);
      const w = 0.62 * s;
      const top = i ? i.up + i.down - hook + 0.06 * s : 0;
      return {
        w: at + w + x.w + 0.1 * s,
        up: Math.max(up + 0.04 * s, top),
        down,
        ops: [
          ...(i ? move(i.ops, 0, hook - 0.08 * s - i.down) : []),
          { d: [[], [at + 0.05 * s, hook + 0.06 * s], [at + 0.17 * s, hook], [at + 0.34 * s, down], [at + 0.56 * s, -up], [at + w + x.w + 0.06 * s, -up]], width: LINE * s },
          ...move(x.ops, at + w, 0),
        ],
      };
    }
    case "big": {
      const p = (d: number[][], w: number, up: number, down: number): Box => ({ w: w * s, up: up * s, down: down * s, ops: [{ d: d.map((q) => q.map((v) => v * s)), width: 0.065 * s }] });
      if (n.t === "sum") return p([[], [0.86, -0.72], [0.83, -0.92], [0.08, -0.92], [0.5, -0.28], [0.06, 0.38], [0.85, 0.38], [0.89, 0.16]], 0.95, 0.96, 0.42);
      if (n.t === "prod") return p([[], [0.04, -0.92], [0.94, -0.92], [], [0.2, -0.92], [0.2, 0.38], [], [0.78, -0.92], [0.78, 0.38]], 0.98, 0.96, 0.42);
      const s0 = [[], [0.64, -1.0], [0.58, -1.2, 0.42, -1.14, 0.37, -0.8], [0.33, -0.45, 0.33, 0, 0.28, 0.32], [0.23, 0.66, 0.08, 0.7, 0.03, 0.5]];
      return p(n.t === "int" ? s0 : [...s0, [], [0.13, -0.25], [0.13, -0.5, 0.54, -0.5, 0.54, -0.25], [0.54, 0, 0.13, 0, 0.13, -0.25]], 0.62, 1.14, 0.64);
    }
    case "over": {
      const x = lay(n.x, s);
      const w = Math.max(x.w, n.t === "hat" ? 0.3 * s : 0.42 * s);
      const y = -Math.max(x.up, 0.5 * s) - 0.14 * s;
      const e = 0.12 * s;
      const d =
        n.t === "vec"
          ? [[], [0.02 * s, y], [w + 0.04 * s, y], [], [w + 0.04 * s - e, y - e * 0.75], [w + 0.04 * s, y], [w + 0.04 * s - e, y + e * 0.75]]
          : n.t === "bar"
            ? [[], [0.02 * s, y], [w, y]]
            : [[], [w / 2 - e, y + e * 0.5], [w / 2, y - e * 0.5], [w / 2 + e, y + e * 0.5]];
      return { w: w + 0.05 * s, up: -y + 0.12 * s, down: x.down, ops: [...move(x.ops, (w - x.w) / 2, 0), { d, width: LINE * s }] };
    }
    case "script": {
      const base = lay(n.base);
      const [sub, sup] = [n.sub && lay(n.sub, small, deep + 1), n.sup && lay(n.sup, small, deep + 1)];
      const b = n.base;
      // under and above: sums and limits
      if ((b.k === "big" && (b.t === "sum" || b.t === "prod")) || (b.k === "sym" && ["lim", "max", "min", "sup", "inf"].includes(b.t))) {
        const w = Math.max(base.w, sub?.w ?? 0, sup?.w ?? 0);
        const gap = 0.12 * s;
        const [yu, yo] = [sub ? base.down + gap + sub.up : 0, sup ? -base.up - gap - sup.down : 0];
        return {
          w,
          up: sup ? sup.up - yo : base.up,
          down: sub ? yu + sub.down : base.down,
          ops: [...move(base.ops, (w - base.w) / 2, 0), ...(sub ? move(sub.ops, (w - sub.w) / 2, yu) : []), ...(sup ? move(sup.ops, (w - sup.w) / 2, yo) : [])],
        };
      }
      const int = b.k === "big";
      const slant = b.k === "sym" && b.it ? 0.04 * s : 0;
      let yo = sup ? -Math.max(0.36 * s + sup.down, base.up - (int ? 0.3 : 0.32) * s + sup.down * 0.4) : 0;
      let yu = sub ? Math.max(0.16 * s, base.down - (int ? 0.02 : 0.05) * s, sub.up - 0.42 * s) : 0;
      const clash = sub && sup ? yo + sup.down + 0.08 * s - (yu - sub.up) : -1;
      if (clash > 0) (yo -= clash / 2), (yu += clash / 2);
      const xo = base.w + (int ? 0.06 * s : slant + 0.02 * s),
        xu = base.w + (int ? -0.22 * s : 0.02 * s);
      return {
        w: Math.max(xo + (sup?.w ?? 0), xu + (sub?.w ?? 0)) + 0.04 * s,
        up: Math.max(base.up, sup ? sup.up - yo : 0),
        down: Math.max(base.down, sub ? sub.down + yu : 0),
        ops: [...base.ops, ...(sup ? move(sup.ops, xo, yo) : []), ...(sub ? move(sub.ops, xu, yu) : [])],
      };
    }
    case "fence":
      return fenced(n.l, n.r, lay(n.x), s, measure);
    case "matrix": {
      const cells = n.rows.map((r) => r.map((c) => lay(c, s, Math.max(1, deep))));
      const cols = Math.max(...cells.map((r) => r.length));
      const ws = Array.from({ length: cols }, (_, c) => Math.max(0, ...cells.map((r) => r[c]?.w ?? 0)));
      const hs = cells.map((r) => ({ up: Math.max(0.62 * s, ...r.map((c) => c.up)), down: Math.max(0.12 * s, ...r.map((c) => c.down)) }));
      const [gx, gy] = [(n.left ? 0.7 : 0.6) * s, 0.24 * s];
      const h = hs.reduce((a, r) => a + r.up + r.down, 0) + gy * (hs.length - 1);
      const ops: Op[] = [];
      let y = -AXIS * s - h / 2;
      cells.forEach((r, i) => {
        y += hs[i].up;
        let x = 0;
        r.forEach((c, j) => {
          ops.push(...move(c.ops, x + (n.left ? 0 : (ws[j] - c.w) / 2), y));
          x += ws[j] + gx;
        });
        y += hs[i].down + gy;
      });
      return fenced(n.l, n.r, { w: ws.reduce((a, w) => a + w, 0) + gx * (cols - 1), up: AXIS * s + h / 2, down: h / 2 - AXIS * s, ops }, s, measure);
    }
  }
}

function kind(n: Node): string {
  if (n.k === "sym") return n.cls;
  if (n.k === "script") return kind(n.base);
  return n.k === "big" ? "big" : "ord";
}

/** Brackets as tall as what is in them. */
function fenced(l: string, r: string, x: Box, s: number, measure: Measure): Box {
  const half = Math.max(x.up - AXIS * s, x.down + AXIS * s, 0.5 * s) + 0.03 * s;
  const mid = -AXIS * s;
  const low = half < 0.62 * s;
  const side = (c: string, right: boolean): Box => {
    if (!c) return { w: 0, up: 0, down: 0, ops: [] };
    if (low && c !== "|" && c !== "{") {
      const m = measure(c, false);
      return { w: m.w * s, up: 0, down: 0, ops: [{ s: c, x: 0, y: 0, size: s, it: false }] };
    }
    const w = (c === "|" ? 0.26 : c === "(" || c === ")" ? Math.min(0.5, 0.26 + half * 0.05) : c === "{" ? 0.5 : 0.34) * s;
    const [a, b] = right ? [0.08 * s, w - 0.07 * s] : [w - 0.08 * s, 0.07 * s];
    const [t, u] = [mid - half, mid + half];
    const d =
      c === "|"
        ? [[], [w / 2, t], [w / 2, u]]
        : c === "(" || c === ")"
          ? [[], [a, t], [b, t + half * 0.45, b, u - half * 0.45, a, u]]
          : c === "{"
            ? [[], [a, t], [(a + b) / 2, t, (a + b) / 2, t + 0.1 * s, (a + b) / 2, t + 0.25 * s], [(a + b) / 2, mid - 0.2 * s], [(a + b) / 2, mid - 0.05 * s, b, mid, b, mid], [b, mid, (a + b) / 2, mid + 0.05 * s, (a + b) / 2, mid + 0.2 * s], [(a + b) / 2, u - 0.25 * s], [(a + b) / 2, u - 0.1 * s, (a + b) / 2, u, a, u]]
            : [[], [a, t], [b, t], [b, u], [a, u]];
    return { w, up: 0, down: 0, ops: [{ d, width: 0.055 * s }] };
  };
  const [p, q] = [side(l, false), side(r, true)];
  return { w: p.w + x.w + q.w, up: Math.max(x.up, half - mid), down: Math.max(x.down, half + mid), ops: [...p.ops, ...move(x.ops, p.w, 0), ...move(q.ops, p.w + x.w, 0)] };
}

/** The whole formula. Several lines stand below each other, equal sign below equal sign. */
export function layoutFormula(src: string, measure: Measure): Box {
  const lines = src.slice(0, 4000).split("\n").filter((l) => l.trim());
  const boxes = (lines.length ? lines : [""]).slice(0, 60).map((l) => {
    const n = read(l);
    const at = n.k === "row" ? n.c.findIndex((x) => kind(x.n) === "rel") : -1;
    // what comes before the sign, measured as it stands in the line
    const before = at > 0 && n.k === "row" ? layout({ k: "row", c: n.c.slice(0, at + 1) }, 1, 0, measure).w : at === 0 ? layout((n as { c: { n: Node }[] }).c[0].n, 1, 0, measure).w : null;
    return { b: layout(n.k === "row" && !n.c.length ? { k: "hole" } : n, 1, 0, measure), before };
  });
  const align = boxes.length > 1 && boxes.filter((b) => b.before !== null).length > 1 ? Math.max(...boxes.map((b) => b.before ?? 0)) : 0;
  const out: Box = { w: 0.3, up: 0, down: 0, ops: [] };
  let y = 0;
  boxes.forEach(({ b, before }, i) => {
    const up = Math.max(b.up, 0.72),
      down = Math.max(b.down, 0.24);
    if (i) y += up + 0.24;
    else out.up = up;
    const x = align && before !== null ? align - before : 0;
    out.ops.push(...move(b.ops, x, y));
    out.w = Math.max(out.w, x + b.w);
    out.down = y + down;
    y += down;
  });
  return out;
}

// ------------------------------------------------------------------ drawing

const FONT = '"STIX Two Text", "STIX Two Math", "Cambria Math", "Times New Roman", Times, "Liberation Serif", serif';
const font = (size: number, it: boolean) => `${it ? "italic " : ""}${size}px ${FONT}`;
let probe: CanvasRenderingContext2D | null = null;
const widths = new Map<string, ReturnType<Measure>>();
const measured: Measure = (s, it) => {
  const key = (it ? "i" : "n") + s;
  let m = widths.get(key);
  if (!m) {
    probe ??= document.createElement("canvas").getContext("2d")!;
    probe.font = font(100, it);
    const t = probe.measureText(s);
    m = { w: t.width / 100, up: t.actualBoundingBoxAscent / 100, down: t.actualBoundingBoxDescent / 100 };
    if (widths.size > 3000) widths.clear();
    widths.set(key, m);
  }
  return m;
};

const done = new Map<string, Box>();
export function formulaBox(src: string): Box {
  let b = done.get(src);
  if (!b) {
    if (done.size > 400) done.clear();
    done.set(src, (b = layoutFormula(src, measured)));
  }
  return b;
}

/** The baseline of the first line starts at x, y. */
export function drawFormula(ctx: CanvasRenderingContext2D, b: Box, x: number, y: number, size: number, color: string) {
  ctx.save();
  ctx.fillStyle = ctx.strokeStyle = color;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.lineCap = "round";
  ctx.lineJoin = "miter";
  for (const o of b.ops) {
    if ("s" in o) {
      ctx.font = font(o.size * size, o.it);
      ctx.fillText(o.s, x + o.x * size, y + o.y * size);
      continue;
    }
    ctx.lineWidth = o.width * size;
    ctx.setLineDash(o.dash ? [size * 0.09, size * 0.09] : []);
    ctx.beginPath();
    o.d.forEach((p, i) => {
      const q = p.map((v, j) => v * size + (j % 2 ? y : x)) as [number, number, number, number, number, number];
      if (p.length === 6) ctx.bezierCurveTo(...q);
      else if (p.length === 2) (o.d[i - 1].length ? ctx.lineTo : ctx.moveTo).call(ctx, q[0], q[1]);
    });
    ctx.stroke();
  }
  ctx.restore();
}
