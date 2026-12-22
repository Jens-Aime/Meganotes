import assert from "node:assert/strict";
import { test } from "node:test";
import { lanes, nextSlot, nowOrNext, weekday } from "../src/model/lessons.ts";

const l = (day, from, to, id = `${day}${from}`) => ({ id, day, from, to, title: id });

test("Stundenplan: der nächste freie Platz", () => {
  assert.deepEqual(nextSlot([], 1), { from: "08:00", to: "08:45" });
  assert.deepEqual(nextSlot([l(1, "07:50", "08:35")], 1), { from: "08:35", to: "09:20" });
  const mo = [l(1, "07:50", "08:35"), l(1, "08:40", "09:25"), l(1, "09:45", "10:30")];
  assert.deepEqual(nextSlot(mo, 2), { from: "07:50", to: "08:35" });
  assert.deepEqual(nextSlot([...mo, l(2, "07:50", "08:35")], 2), { from: "08:40", to: "09:25" });
  assert.deepEqual(nextSlot([...mo, l(2, "07:50", "09:25")], 2), { from: "09:45", to: "10:30" });
  const late = nextSlot([l(3, "22:00", "23:50")], 3);
  assert.ok(late.from < late.to);
});

test("Stundenplan: gleichzeitige Stunden stehen nebeneinander", () => {
  const m = lanes([l(1, "08:00", "09:30", "a"), l(1, "08:00", "08:45", "b"), l(1, "08:45", "09:30", "c"), l(1, "10:00", "11:00", "d")]);
  assert.deepEqual(["a", "b", "c", "d"].map((x) => [m.get(x).lane, m.get(x).of]), [[1, 2], [0, 2], [0, 2], [0, 1]]);
});

test("Stundenplan: was jetzt ist und was kommt", () => {
  const all = [l(2, "08:00", "08:45", "a"), l(2, "08:45", "09:30", "b"), l(3, "08:00", "09:00", "c")];
  const at = (h, m, d = 22) => new Date(2026, 11, d, h, m); // the 22nd is a Tuesday
  assert.equal(weekday(at(8, 0)), 2);
  assert.equal(weekday(at(8, 0, 27)), 7);
  const ids = (d) => ((x) => [x.on?.id, x.next?.id])(nowOrNext(all, d));
  assert.deepEqual([ids(at(7, 0)), ids(at(8, 44)), ids(at(8, 45)), ids(at(9, 30)), ids(at(8, 10, 23))], [[undefined, "a"], ["a", "b"], ["b", undefined], [undefined, undefined], ["c", undefined]]);
});
