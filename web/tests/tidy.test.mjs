import assert from "node:assert/strict";
import { test } from "node:test";
import { tidy } from "../src/ink/tidy.ts";

let seed = 5;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5; };
let n = 0;
const stroke = (points, more = {}) => ({ id: "s" + n++, kind: "pen", color: "#000", size: 2, points: points.map(([x, y]) => [x, y, 0.5]), ...more });
/** Words of loops that stand on a line, some letters reach below it. */
function row(x0, y, tilt, words = 5, slip = 0) {
  const out = [];
  let x = x0;
  for (let w = 0; w < words; w++) {
    const dy = slip ? rnd() * 2 * slip : 0;
    for (let l = 0; l < 5; l++) {
      const tail = l === 3 && w % 2 ? 6 : 0;
      const pts = [];
      for (let k = 0; k <= 12; k++) pts.push([x + k * 0.55, y - 5 + 5 * Math.cos(((k - 6) / 6) * Math.PI) + (k > 5 && k < 8 ? tail : 0) + rnd() * 0.5 + dy]);
      out.push(stroke(pts.map(([a, b]) => [a, b + Math.tan(tilt) * (a - x0)]), { word: w }));
      x += 7.5;
    }
    x += 9;
  }
  return out;
}
const foot = (s) => Math.max(...s.points.map((p) => p[1]));
const lean = (l) => { const f = l.map((s) => [s.points[6][0], foot(s)]).filter(([, y], i, a) => y < a.map((q) => q[1]).sort((p, q) => p - q)[a.length >> 1] + 3); const mx = f.reduce((a, q) => a + q[0], 0) / f.length, my = f.reduce((a, q) => a + q[1], 0) / f.length; return f.reduce((a, q) => a + (q[0] - mx) * (q[1] - my), 0) / f.reduce((a, q) => a + (q[0] - mx) ** 2, 0); };
const apply = (l, m) => l.map((s) => m.get(s.id) ?? s);
const mid = (l) => l.map((x) => foot(x)).sort((a, b) => a - b)[l.length >> 1];

test("Schiefe Zeilen werden gerade und stehen auf den Linien", () => {
  const rules = Array.from({ length: 30 }, (_, i) => 20 + i * 22);
  for (const tilt of [-0.12, -0.04, 0, 0.05, 0.13]) {
    const rows = [row(60, 103, tilt), row(66, 150, tilt * 0.8), row(57, 190, tilt * 1.1)];
    const m = tidy(rows.flat(), rules);
    const now = rows.map((r) => apply(r, m));
    const base = now.map(mid);
    now.forEach((r, i) => assert.ok(Math.abs(lean(r)) < 0.012, `Zeile ${i} bei ${tilt}: Neigung ${lean(r)}`));
    base.forEach((y) => assert.ok(rules.some((r) => Math.abs(r - y) < 1.8), `${y} steht nicht auf einer Linie (${tilt})`));
    const left = now.map((r) => Math.min(...r[0].points.map((p) => p[0])));
    assert.ok(Math.max(...left) - Math.min(...left) < 0.8, "Zeilenanfänge " + left);
  }
});

test("Steile Zeilen dicht untereinander bleiben ganz", () => {
  // the first sinks, the second climbs towards it: at the end only a gap of one letter
  const wave = (x, y, m) => stroke(Array.from({ length: 41 }, (_, i) => [x + i * 1.5, y + i * 1.5 * m + 6 * Math.cos(i * 0.785)]));
  const rows = [0.09, -0.07].map((m, k) => [0, 1, 2, 3].map((w) => wave(180 + w * 85, 300 + k * 66 + w * 85 * m, m)));
  const m = tidy(rows.flat(), []);
  for (const r of rows) { const f = apply(r, m).map(foot); assert.ok(Math.max(...f) - Math.min(...f) < 1, String(f)); }
});

test("Zufällige Rechnungen: jede Zeile bleibt eine, Reihenfolge und Abstände bleiben", () => {
  const bad = [];
  const check = (fine, what) => fine || bad.push(what);
  for (let k = 0; k < 1000; k++) {
    const all = rnd() * 0.24;
    const gap = 22 + (rnd() + 0.5) * 16;
    const rows = Array.from({ length: 5 }, (_, i) => {
      const t = all + rnd() * 0.06; // rows do not run into each other
      const r = row(50 + rnd() * 10, 100 + i * gap, t, 3 + Math.floor((rnd() + 0.5) * 5), 0.8);
      // an exponent behind the second letter
      const at = r[1].points[12];
      r.push(stroke([[at[0] + 1, at[1] - 5], [at[0] + 4, at[1] - 7], [at[0] + 4, at[1]]]));
      return r;
    });
    const m = tidy(rows.flat(), k % 2 ? Array.from({ length: 30 }, (_, i) => 20 + i * 22) : []);
    let before = 0;
    rows.forEach((r, i) => {
      const now = apply(r, m);
      const [a, b] = [r, now].map((q) => q[1].points[12][1] - q.at(-1).points[0][1]);
      check(Math.abs(a - b) < 3, `${k}/${i}: Hochzahl ${a} → ${b}`);
      check(Math.abs(lean(now.slice(0, -1))) < 0.03, `${k}/${i}: Neigung ${lean(now.slice(0, -1))}`);
      const y = mid(now.slice(0, -1));
      check(y > before + 12, `${k}/${i}: Zeilen aufeinander`);
      before = y;
    });
  }
  assert.equal(bad.length, 0, `${bad.length} falsch: ${bad.slice(0, 5).join(" · ")}`);
});

test("Verrutschte Wörter rücken nach, Buchstaben verändern sich nicht", () => {
  const r = row(50, 100, 0.03, 6, 2);
  const now = apply(r, tidy(r, []));
  const per = [0, 1, 2, 3, 4, 5].map((w) => mid(now.filter((s) => s.word === w)));
  assert.ok(Math.max(...per) - Math.min(...per) < 1.2, "Wörter: " + per);
  const size = (s, i) => Math.hypot(s.points[i][0] - s.points[0][0], s.points[i][1] - s.points[0][1]);
  r.forEach((s, i) => assert.ok(Math.abs(size(s, 6) - size(now[i], 6)) < 1e-6));
  assert.deepEqual(Object.keys(now[0]).sort(), Object.keys(r[0]).sort());
});

test("Hochzahl, Bruch und Einrückung bleiben", () => {
  const line = row(50, 100, 0, 4);
  const power = stroke([[212, 84], [214, 82], [216, 84], [212, 89], [217, 89]]);
  const below = row(110, 130, 0, 2);
  const m = tidy([...line, power, ...below], []);
  const dy = (s) => m.get(s.id).points[0][1] - s.points[0][1];
  assert.ok(Math.abs(dy(power) - dy(line.at(-1))) < 2.5, `Hochzahl ${dy(power)}, Zeile ${dy(line.at(-1))}`);
  assert.ok(Math.abs(m.get(below[0].id).points[0][0] - below[0].points[0][0]) < 0.5, "Einrückung weg");
  const top = row(50, 200, 0, 1), under = row(50, 218, 0, 1), bar = stroke([[48, 204], [90, 204.5]]);
  const f = tidy([...top, bar, ...under], []);
  const y = (s) => foot(f.get(s.id) ?? s);
  for (const s of [...top, bar, ...under]) assert.ok(Math.abs(f.get(s.id).points[0][1] - s.points[0][1] - (f.get(bar.id).points[0][1] - bar.points[0][1])) < 1.2, "Bruch verschoben");
  assert.ok(y(top[0]) < y(bar) && y(bar) < Math.min(...f.get(under[0].id).points.map((p) => p[1])) + 1, "Bruch zerrissen");
});

test("Textmarker und Unterstreichung gehen mit", () => {
  const r = row(60, 200, 0.1, 5);
  const m = 0.1;
  const mark = { ...stroke([[60, 195], [240, 195 + 180 * m]]), kind: "highlighter" };
  const under = stroke([[60, 203], [240, 203 + 180 * m]], { shape: true });
  const now = tidy([...r, mark, under], []);
  const base = mid(apply(r, now));
  for (const [s, off] of [[mark, -5], [under, 3]]) for (const p of now.get(s.id).points) assert.ok(Math.abs(p[1] - base - off) < 1.6, `${p[1] - base} statt ${off}`);
});

test("Nichts, ein Punkt, eine Zeichnung: kein Fehler", () => {
  assert.equal(tidy([], []).size, 0);
  assert.equal(tidy([stroke([[1, 1]])], []).size, 0);
  const big = stroke([[0, 0], [300, 400], [20, 500]]);
  for (const s of tidy([big, stroke([[5, 5], [5, 15]])], [10, 30]).values()) assert.ok(s.points.flat().every(Number.isFinite));
});
