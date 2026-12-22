import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarName, calendarPages, drawCalendar, holidays, weekOf } from "../src/ink/calendar.ts";

const day = (s) => new Date(s + "T00:00:00Z");
/** a pen that writes down what it is told */
const pen = (w = 595, h = 842) => ({ w, h, texts: [], text(t, x, y) { this.texts.push([t, x, y]); assert.ok(x >= 0 && x < w && y > 0 && y < h, `neben der Seite: ${t} ${x} ${y}`); }, hl(y) { assert.ok(y <= h); }, vl(x) { assert.ok(x <= w); }, box(x, y, bw, bh) { assert.ok(x + bw <= w && y + bh <= h); }, list() {} });

test("Kalenderwochen nach ISO", () => {
  for (const [d, w] of [["2026-12-22", 52], ["2026-12-31", 53], ["2027-01-03", 53], ["2027-01-04", 1], ["2024-12-30", 1], ["2021-01-01", 53], ["2023-01-01", 52], ["2026-01-01", 1]]) assert.equal(weekOf(day(d)), w, d);
});

test("Ostern und was daran hängt", () => {
  const monday = (y) => [...holidays(y)].find((x) => x[1] === "Ostermontag")[0];
  assert.deepEqual([2019, 2024, 2025, 2026, 2027, 2038, 2049].map(monday), ["2019-04-22", "2024-04-01", "2025-04-21", "2026-04-06", "2027-03-29", "2038-04-26", "2049-04-19"]);
  assert.equal(holidays(2027).get("2027-05-06"), "Himmelfahrt");
  assert.equal(holidays(2027).get("2027-05-17"), "Pfingstmontag");
});

test("jede Woche einmal, jeder Tipp führt zu einer Seite, die es gibt", () => {
  for (const start of ["2026-01", "2026-08", "2027-01", "2028-01"]) {
    const pages = calendarPages(start).map((p) => p.template);
    assert.equal(new Set(pages).size, pages.length);
    assert.equal(pages.filter((p) => p.startsWith("cal-m")).length, 12);
    for (const [w, h] of [[595, 842], [842, 595], [420, 595], [720, 720]])
      for (const t of pages) {
        const p = pen(w, h);
        const taps = drawCalendar(t, p);
        assert.ok(p.texts.length, "leer: " + t);
        for (const x of taps) {
          assert.ok(x.x >= 0 && x.y >= 0 && x.x + x.w <= w + 0.01 && x.y + x.h <= h + 0.01);
          // only the weeks at the very ends may belong mostly to a month outside
          if (!pages.some((q) => q.startsWith(x.to))) assert.ok(t.startsWith("cal-w") && (t === pages.find((q) => q.startsWith("cal-w")) || t === pages.at(-1)), `${t} → ${x.to}`);
        }
      }
  }
});

test("Namen und Unsinn", () => {
  assert.equal(calendarName("2027-01"), "2027");
  assert.equal(calendarName("2026-08"), "Schuljahr 2026/27");
  for (const t of ["cal-", "cal-m-2027-13", "cal-w-2027-02-31", "cal-w-2027-01-05", "cal-y-20270-1", "cal-m-2027-01-01"]) assert.deepEqual(drawCalendar(t, pen()), []);
});
