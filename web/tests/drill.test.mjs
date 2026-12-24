import assert from "node:assert/strict";
import { test } from "node:test";
import { makeTasks, mixTasks, TOPICS } from "../src/model/drill.ts";
import { parseFormula } from "../src/editor/plot.ts";

const dice = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const near = (a, b) => Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
/** as typeset: a fraction holds together, and a space multiplies */
const value = (s, x = 0) =>
  parseFormula(
    s
      .replace(/(\d+)\/(\d+)(?=\s*x)/g, "($1/$2)*")
      .replace(/(-?\d+)\/(\d+)/g, "($1/$2)")
      .replace(/ : /g, " / ")
      .replace(/(\d|\)) (?=[a-z(])/g, "$1*"),
  )(x);
const X = [-1.7, -0.4, 0.3, 1.1, 2.6];

/** Works out every task in its own way and compares. */
const check = {
  basics: ({ q, a }) => near(value(q), value(a)),
  fractions: ({ q, a }) => near(value(q), value(a)),
  percent({ q, a }) {
    const n = (s) => (s.match(/\d+(,\d+)?/g) ?? []).map((x) => +x.replace(",", "."));
    const [u, v] = n(q),
      [w] = n(a);
    if (q.includes("Wie viel")) return near((v * w) / 100, u);
    if (q.includes("Grundwert")) return near((w * u) / 100, v);
    if (q.includes("teurer")) return near(u + (u * v) / 100, w);
    if (q.includes("billiger")) return near(u - (u * v) / 100, w);
    return near((u * v) / 100, w);
  },
  brackets: ({ q, a }) => X.every((x) => near(value(q, x), value(a, x))),
  linear({ q, a }) {
    const [l, r] = q.split(" = ");
    const x = +a.slice(4);
    return near(value(l, x), value(r, x)) && !near(value(l, x + 1), value(r, x + 1));
  },
  quadratic({ q, a }) {
    const f = (x) => value(q.split(" = ")[0], x);
    if (a === '"keine Lösung"') return Array.from({ length: 401 }, (_, i) => f(i / 10 - 20)).every((y) => y * f(0) > 0);
    const xs = [...a.matchAll(/= (-?\d+)/g)].map((m) => +m[1]);
    // a double root: the curve only touches
    return xs.every((x) => near(f(x), 0)) && (xs.length === 2 ? xs[0] < xs[1] : near(f(xs[0] + 1), f(xs[0] - 1)));
  },
  powers({ q, a }) {
    const f = (s) => value(s.replace(/[ay]/g, "x"), 1.3);
    return near(f(q), f(a));
  },
  systems({ q, a }) {
    const [, x, y] = /x = (-?\d+), y = (-?\d+)/.exec(a);
    return q.split("\n").every((l) => {
      const [s, r] = l.split(" = ");
      return near(value(s.replace(/(\d?)y/g, (_, d) => (d ? `${d}*(${y})` : `(${y})`)), +x), +r);
    });
  },
  lines({ q, a }) {
    const p = [...q.matchAll(/\((-?\d+)\|(-?\d+)\)/g)].map((m) => [+m[1], +m[2]]);
    return p.length === 2 && p[0][0] !== p[1][0] && p.every(([x, y]) => near(value(a.slice(4), x), y));
  },
  derivatives({ q, a }) {
    const f = q.slice(7),
      d = a.slice(8),
      h = 1e-5;
    return [0.3, 0.9, 1.6, 2.2].every((x) => Math.abs((value(f, x + h) - value(f, x - h)) / (2 * h) - value(d, x)) < 1e-3 * Math.max(1, Math.abs(value(d, x))));
  },
  integrals({ q, a }) {
    const [, u, v, f] = /^int_\(?(-?\d+)\)?\^(\S+) (.*) dx$/.exec(q);
    const [from, to] = [+u, v === "π" ? Math.PI : +v];
    let s = 0;
    const n = 200;
    for (let i = 0; i <= n; i++) s += value(f, from + ((to - from) * i) / n) * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
    return Math.abs((s * (to - from)) / n / 3 - value(a)) < 1e-4;
  },
};

for (const topic of TOPICS)
  test(`${topic.name}: alle Lösungen stimmen`, () => {
    for (const level of [0, 1, 2]) {
      let seen = 0;
      for (let seed = 1; seed <= 40; seed++)
        for (const t of makeTasks(topic, level, 10, dice(seed * 977 + level))) {
          seen++;
          let ok = false,
            why = "";
          try {
            ok = check[topic.id](t);
          } catch (e) {
            why = e.message;
          }
          assert.ok(ok, `${topic.id} ${level}: ${JSON.stringify(t)} ${why}`);
          assert.ok(!/undefined|NaN|\+ -|- -|\b0x|\b1x|--/.test(t.q + " | " + t.a), "Schreibweise: " + JSON.stringify(t));
        }
      assert.ok(seen > 300, `${topic.name} ${level}: nur ${seen} verschiedene`);
    }
  });

test("Gemischt: alle Themen, richtige Anzahl, selten zweimal dasselbe", () => {
  const three = TOPICS.slice(0, 3);
  for (let n = 0; n < 30; n++) {
    const made = mixTasks(three, 1, 10);
    assert.equal(made.length, 10);
  }
  assert.equal(mixTasks([TOPICS[0]], 0, 6).length, 6);
  // recognisable topics: never the same twice in a row
  let id = 0;
  const fake = ["a", "b", "c"].map((kind) => ({ id: kind, name: kind, sign: kind, make: () => ({ q: `${kind}${id++}`, a: "" }) }));
  for (let n = 0; n < 200; n++) {
    const kinds = mixTasks(fake, 0, 16).map((t) => t.q[0]);
    assert.ok(kinds.every((k, i) => !i || k !== kinds[i - 1]), kinds.join(""));
  }
});
