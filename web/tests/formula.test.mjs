import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutFormula } from "../src/ink/formula.ts";

const measure = (s) => ({ w: [...s].length * 0.5, up: 0.7, down: 0.02 });
const box = (s) => layoutFormula(s, measure);
/** the signs in reading order */
const text = (s) => box(s).ops.filter((o) => "s" in o).map((o) => o.s).join(" ");
const at = (s, sign) => box(s).ops.find((o) => o.s === sign);

test("Bruch: was zusammengeschrieben ist, gehört dazu, Klammern fallen weg", () => {
  assert.equal(text("(a+b)/2"), "a + b 2");
  assert.ok(at("(a+b)/2", "a").y < 0 && at("(a+b)/2", "2").y > 0);
  assert.ok(at("3 x/2", "3").y === 0 && at("3x/2", "3").y < 0);
  assert.ok(at("1/2 x", "x").y === 0 && at("1/2x", "x").y > 0);
  assert.equal(text("(a+b)(a-b)/2"), "( a + b ) ( a − b ) 2");
  assert.ok(at("a = b/c", "a").y === 0);
});

test("Hoch und tief", () => {
  assert.ok(at("x^2", "2").y < 0 && at("x^2", "2").size < 1);
  assert.ok(at("x_12", "12").y > 0);
  assert.equal(text("x²"), text("x^2"));
  assert.ok(at("e^-x^2", "2").size < at("e^-x^2", "x").size);
  assert.ok(at("sum_(i=1)^n i", "n").y < -0.9);
});

test("Kurzschreibweise und LaTeX ergeben dasselbe", () => {
  const same = (a, b) => assert.deepEqual(box(a), box(b), `${a} / ${b}`);
  same("a/b", "\\frac{a}{b}");
  same("sqrt(x+1)", "\\sqrt{x+1}");
  same("root(3)(x)", "\\sqrt[3]{x}");
  same("alpha <= 2", "\\alpha \\leq 2");
  same("x in RR", "x \\in \\mathbb{R}");
  same("sinx", "sin x");
});

test("Wörter: Funktionen gerade, Buchstaben schräg", () => {
  assert.equal(at("sin(x)", "sin").it, false);
  assert.equal(at("sin(x)", "x").it, true);
  assert.equal(text("2pix"), "2 π x");
  assert.equal(text("dy"), "d y");
  assert.equal(text('"für alle" x'), "für alle x");
});

test("Vektor, Matrix, Komma, Fälle", () => {
  const y = (s, t) => at(s, t).y;
  assert.ok(y("(1; 2)", "1") < y("(1; 2)", "2"));
  assert.ok(y("(1 2; 3 4)", "1") === y("(1 2; 3 4)", "2") && y("(1 2; 3 4)", "3") > y("(1 2; 3 4)", "2"));
  assert.ok(at("(1, 2; 3, 4)", "2").x > at("(1, 2; 3, 4)", "1").x);
  assert.equal(text("(1,5; 2)"), "1,5 2");
  assert.ok(at("(1 -7; 3 4)", "7").x > at("(1 -7; 3 4)", "1").x);
  assert.equal(text("(a - b; 3)"), "a − b 3");
  assert.equal(text("{x, x>0; -x, x<0"), "x x > 0 − x x < 0");
});

test("Mehrere Zeilen stehen am Gleichheitszeichen untereinander", () => {
  const eq = box("2x+3 = 7\n2x = 4\nx = 2").ops.filter((o) => o.s === "=");
  assert.equal(eq.length, 3);
  assert.ok(eq.every((o) => Math.abs(o.x - eq[0].x) < 0.03), JSON.stringify(eq.map((o) => o.x)));
  assert.ok(eq[0].y < eq[1].y && eq[1].y < eq[2].y);
});

test("Angefangenes und Unsinn bricht nie ab", () => {
  const signs = ["(", ")", "{", "}", "[", "]", "|", "/", "^", "_", ";", ",", "x", "2", " ", "sqrt", "sum", "int", "+", "-", "=", "\\", "\n", '"', "vec", "'", "frac", "root", "&"];
  let r = 7;
  const next = (n) => (r = (r * 48271) % 2147483647) % n;
  for (let i = 0; i < 20000; i++) {
    const s = Array.from({ length: 1 + next(14) }, () => signs[next(signs.length)]).join("");
    const b = box(s);
    assert.ok([b.w, b.up, b.down].every(Number.isFinite) && b.w > 0, JSON.stringify(s));
  }
  for (const s of ["(".repeat(3000), "x^".repeat(2000), "a/".repeat(2000), "sqrt(".repeat(800), "{".repeat(900), "|".repeat(901), "(;".repeat(1500), "[".repeat(3000), "x_".repeat(2000), "|x".repeat(1500), "(1;".repeat(1000), "a/b ".repeat(900), "x'".repeat(1500), "vec ".repeat(900)]) {
    const t = Date.now();
    assert.ok(Number.isFinite(box(s).w));
    assert.ok(Date.now() - t < 1500, s.slice(0, 5) + " dauert " + (Date.now() - t));
  }
});
