import assert from "node:assert/strict";
import { test } from "node:test";
import { inWeek, lanes, nextSlot, nowOrNext, onDate, weekday, weekNumber } from "../src/model/lessons.ts";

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

test("Stundenplan: alle zwei Wochen", () => {
  const kw = (y, m, d) => weekNumber(new Date(y, m - 1, d, 23, 30));
  assert.deepEqual([kw(2026, 1, 1), kw(2026, 12, 22), kw(2026, 12, 31), kw(2027, 1, 3), kw(2027, 1, 4), kw(2024, 12, 30), kw(2023, 1, 1), kw(2026, 3, 29), kw(2026, 3, 30)], [1, 52, 53, 53, 1, 1, 52, 13, 14]);
  const all = [l(2, "08:00", "08:45", "jede"), { ...l(2, "09:00", "09:45", "gerade"), odd: false }, { ...l(2, "09:00", "09:45", "ungerade"), odd: true }];
  assert.deepEqual(onDate(all, new Date(2026, 11, 22)).map((x) => x.id), ["jede", "gerade"]);
  assert.deepEqual(onDate(all, new Date(2026, 11, 29)).map((x) => x.id), ["jede", "ungerade"]);
  assert.equal(nowOrNext(all, new Date(2026, 11, 29, 9, 10)).on.id, "ungerade");
  assert.ok(inWeek(all[0], 1) && inWeek(all[0], 2));
});
