import assert from "node:assert/strict";
import { test } from "node:test";
import { lineBoxes, pickWords, wordsText } from "../src/pdf/words.ts";

/** two columns with three lines of four words each, read one after the other */
const words = [0, 1].flatMap((c) => [0, 1, 2].flatMap((l) => [0, 1, 2, 3].map((i) => ({ text: `${"ab"[c]}${l}${i}`, x: 40 + c * 260 + i * 50, y: 100 + l * 20, w: 40, h: 12 }))));
const t = (path, frame = false) => pickWords(words, path, frame).map((w) => w.text).join(" ");

test("Tippen: ein Wort oder nichts", () => {
  assert.equal(t([[60, 106]]), "a00");
  assert.equal(t([[60, 300]]), "");
});
test("Ziehen: vom Anfang bis zum Ende, in beide Richtungen, Spalte für Spalte", () => {
  assert.equal(t([[150, 106], [120, 116], [60, 126]]), "a02 a03 a10");
  assert.equal(t([[60, 126], [150, 106]]), "a02 a03 a10");
  assert.equal(t([[200, 146], [320, 106]]), "a23 b00");
  assert.equal(t([[60, 106], [400, 400]]), "");
});
test("Rahmen: was darin liegt", () => {
  assert.equal(t([[35, 95], [140, 95], [140, 135], [35, 135]], true), "a00 a01 a10 a11");
  assert.equal(t([[35, 95], [140, 95], [140, 135], [35, 135], [36, 97]]), "a00 a01 a10 a11");
  assert.equal(t([[160, 106], [70, 106], [70, 126], [160, 126]], true), "a02 a03 a10");
  assert.equal(t([[30, 107], [240, 107], [240, 108], [30, 108]], true), "a00 a01 a02 a03");
  assert.equal(t([[400, 400], [500, 400], [500, 500], [400, 500]], true), "");
});
test("Zeilen und Text", () => {
  assert.equal(lineBoxes(pickWords(words, [[60, 106], [200, 126]], false)).length, 2);
  assert.deepEqual(lineBoxes(words.slice(0, 4)), [{ x: 40, y: 100, w: 190, h: 12 }]);
  const w = (text, x, y, glued) => ({ text, x, y, w: 40, h: 12, ...(glued ? { glued } : {}) });
  assert.equal(wordsText([w("kleine", 0, 0), w("Aende-", 50, 0), w("rungen", 0, 18)]), "kleine Aenderungen");
  assert.equal(wordsText([w("Haus-", 0, 0), w("und", 0, 18), w("Hof", 50, 18)]), "Haus- und Hof");
  assert.equal(wordsText([w("Ste", 0, 0), w("tig", 40, 0, true), w("Neu", 0, 60)]), "Stetig\nNeu");
});
