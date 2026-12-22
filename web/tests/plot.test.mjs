// node --test tests/plot.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { calculate, layoutPlot, parseFormula, readNumber } from "../src/editor/plot.ts";

const at = (s, x) => parseFormula(s)(x);
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m}: ${a} statt ${b}`);

test("Formeln, wie man sie schreibt", () => {
  for (const [s, x, want] of [
    ["x^2-3", 3, 6], ["f(x) = 2x² + 1", 2, 9], ["y=-x^2", 3, -9], ["2^-x", 1, 0.5], ["2^3^2", 0, 512], ["(-x)^2", 3, 9],
    ["3(x+1)(x-1)", 2, 9], ["x sin(x)", 1, Math.sin(1)], ["sin 2x", 1, Math.sin(2)], ["sin^2(x)+cos²(x)", 0.7, 1], ["e^x", 1, Math.E], ["2e^(-x)", 0, 2],
    ["1/2x", 4, 2], ["0,5x", 3, 1.5], ["|x-3|", 1, 2], ["|x|+|x-1|", -1, 3], ["2|x|", -2, 4], ["√x", 9, 3], ["wurzel(x)", 16, 4], ["ln(e^x)", 2, 2], ["log(100)", 0, 2],
    ["x^(1/3)", -8, -2], ["π·x", 1, Math.PI], ["6:x", 2, 3], ["-2^2", 0, -4], ["|2·|x-1|-3|", 1, 3], ["cos(pi)", 0, -1], ["xe^x", 1, Math.E], ["arctan(x)", 1, Math.PI / 4],
  ]) near(at(s, x), want, s);
  near(readNumber("-pi/2"), -Math.PI / 2, "Zahl");
});

test("Fehler werden erklärt", () => {
  for (const s of ["", "x+", "(x+1", "x+1)", "a*x", "x$2", "*x", "|x", "sin", "alert(1)", "constructor", "x".repeat(301)]) assert.throws(() => parseFormula(s), (e) => e.message.length > 8 && !/undefined|token/i.test(e.message), s);
  assert.throws(() => readNumber("x"));
  assert.throws(() => layoutPlot([Math.sin], 2, 1));
});

const pieces = (s, a, b, y) => layoutPlot([parseFormula(s)], a, b, y).curves[0];
test("Polstellen und Definitionslücken werden nicht verbunden", () => {
  assert.equal(pieces("1/x", -5, 5).length, 2);
  assert.equal(pieces("tan(x)", -4.5, 4.5, [-5, 5]).length, 3);
  assert.equal(pieces("1/x^2", -5, 5).length, 2);
  assert.equal(pieces("sqrt(x)", -5, 5).length, 1);
  assert.equal(pieces("sgn(x)", -5, 5).length, 2);
  assert.equal(pieces("1/(x^2-1)", -4, 4).length, 3);
  assert.equal(pieces("sin(x)", -6, 6).length, 1);
  assert.equal(pieces("100x", -5, 5).length, 1);
  assert.equal(pieces("ln(x)", -5, 5).length, 1);
  assert.equal(pieces("sqrt(-1-x^2)", -5, 5).length, 0);
  const root = pieces("sqrt(x)", -5, 5)[0][0]; // starts exactly on the axis
  assert.ok(Math.abs(root[0] - layoutPlot([Math.sin], -5, 5).axes[2][0][0]) < 0.01);
});

test("Alles liegt im Bild, auch bei seltsamen Bereichen", () => {
  for (const [s, a, b] of [["x^2", -5, 5], ["x^3", -5, 5], ["e^x", -5, 5], ["x^2+100", -5, 5], ["1000x^3", -100, 100], ["sin(x)", 0, 6.28], ["x", 0, 0.01], ["1/x", 3, 8], ["5", -5, 5], ["0", -5, 5], ["x^2", 100, 120], ["tan(x)", -10, 10], ["e^(x^2)", -20, 20]]) {
    const p = layoutPlot([parseFormula(s)], a, b);
    assert.ok(p.w > 60 && p.w < 480 && p.h > 20 && p.h < 480, `${s}: ${p.w} × ${p.h}`);
    assert.ok(p.curves[0].length > 0, s + ": keine Kurve");
    assert.ok(p.ticks.length < 120 && p.labels.length > 1, `${s}: ${p.ticks.length} Striche, ${p.labels.length} Zahlen`);
    for (const c of p.curves.flat(2)) assert.ok(c[0] >= -0.01 && c[0] <= p.w + 0.01 && c[1] >= -0.01 && c[1] <= p.h + 0.01, `${s}: ${c} liegt außerhalb`);
  }
});

test("Taschenrechner", () => {
  const deg = { deg: true, ans: 7 }, rad = { deg: false, ans: 0 };
  for (const [s, want, mode = deg] of [
    ["2+3·4", "14"], ["2x3", "6"], ["1/3", "0,333333333333"], ["0,1+0,2", "0,3"], ["0,3-0,2-0,1", "0"], ["sin(30)", "0,5"], ["cos(90)", "0"], ["cos(60)", "0,5"], ["tan(45)", "1"], ["tan(135)", "−1"], ["sin(180)", "0"], ["sin(-360)", "0"],
    ["arcsin(1)", "90"], ["sin(π)", "0", rad], ["sin(π/2)", "1", rad], ["5!", "120"], ["2·3!", "12"], ["2^3!", "64"], ["ans·2", "14"], ["2ans", "14"], ["√(2)²", "2"], ["10^20", "1·10^20"], ["1/10^9", "1·10^(−9)"], ["−5+2", "−3"], ["e^(ln(5))", "5"], ["12!", "479001600"], ["|−3|", "3"],
  ]) assert.equal(calculate(s, mode).text, want, s);
  for (const s of ["1/0", "√(−1)", "tan(90)", "3,5!", "200!", "ln(0)", "2+", "y", ""]) assert.throws(() => calculate(s, deg), (e) => e.message.length > 5, s);
  // a result can be calculated on with
  assert.equal(calculate(calculate("1/10^9", deg).text + "·10^9", deg).text, "1");
  assert.throws(() => parseFormula("ans"));
});
