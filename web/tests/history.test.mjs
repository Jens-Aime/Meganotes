import assert from "node:assert/strict";
import { test } from "node:test";
import { thinOut, worthKeeping } from "../src/model/history.ts";

const MIN = 60_000,
  H = 60 * MIN,
  D = 24 * H;
const now = 1_800_000_000_000;
const ink = (n, from = 0) => ({ strokes: Array.from({ length: n }, (_, i) => ({ id: `s${from + i}` })), items: [], updatedAt: now - 1000 });

test("when a state is kept", () => {
  assert.equal(worthKeeping(ink(0), ink(3), undefined, now), false, "empty");
  assert.equal(worthKeeping(ink(3), ink(4), undefined, now), false, "just begun");
  assert.equal(worthKeeping(ink(20), ink(21), undefined, now), true, "enough to lose");
  assert.equal(worthKeeping({ ...ink(3), updatedAt: now - D }, ink(4), undefined, now), true, "from yesterday");
  assert.equal(worthKeeping(ink(30), ink(31), now - 5 * MIN, now), false, "kept a moment ago");
  assert.equal(worthKeeping(ink(30), ink(31), now - 11 * MIN, now), true, "ten minutes later");
  assert.equal(worthKeeping(ink(30), ink(0), now - MIN, now), true, "cleared");
  assert.equal(worthKeeping(ink(30), ink(28), now - MIN, now), false, "two rubbed out");
  assert.equal(worthKeeping(ink(30), ink(0), now - 1000, now), false, "already kept");
});

test("older states get fewer", () => {
  // a month of hard work: one every ten minutes, eight hours a day
  let kept = [];
  for (let d = 30; d >= 0; d--)
    for (let m = 0; m < 48; m++) {
      const t = now - d * D - (47 - m) * 10 * MIN;
      kept.push(t);
      const gone = new Set(thinOut(kept, t));
      kept = kept.filter((x) => !gone.has(x));
      assert.ok(kept.length <= 10);
      assert.ok(kept.includes(t), "the newest always stays");
    }
  assert.ok(kept.some((t) => now - t > H), "something from earlier today or before");
});
