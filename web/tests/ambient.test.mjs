import assert from "node:assert/strict";
import { test } from "node:test";
import { AMBIENTS, SECONDS, samples } from "../src/model/ambient.ts";

const RATE = 24000;
for (const { id } of AMBIENTS)
  test(`Hintergrundklang ${id}: ohne Naht, ohne Knacken, nicht stumm`, () => {
    const x = samples(id, RATE);
    assert.equal(x.length, SECONDS[id] * RATE);
    let top = 0, sum = 0, mean = 0, step = 0;
    for (let i = 0; i < x.length; i++) {
      assert.ok(Number.isFinite(x[i]));
      top = Math.max(top, Math.abs(x[i]));
      sum += x[i] ** 2;
      mean += x[i];
      if (i) step = Math.max(step, Math.abs(x[i] - x[i - 1]));
    }
    assert.ok(top <= 0.901 && top > 0.89);
    assert.ok(Math.sqrt(sum / x.length) > 0.03, "zu leise: " + Math.sqrt(sum / x.length));
    assert.ok(Math.abs(mean / x.length) < 0.02, "versetzt");
    // from the last value to the first is no bigger a jump than anywhere else
    assert.ok(Math.abs(x[0] - x.at(-1)) <= step);
    const loud = (a, b) => Math.sqrt(x.subarray(a, b).reduce((s, v) => s + v * v, 0) / (b - a));
    const [end, begin] = [loud(x.length - RATE / 2, x.length), loud(0, RATE / 2)];
    assert.ok(end / begin < 2 && begin / end < 2, `Lautstärke springt: ${end} → ${begin}`);
  });
