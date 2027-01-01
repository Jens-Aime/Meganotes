import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, byDay, byFolder, dateText, dayOf, daysBetween, duration, level, parseDay, streak } from "../src/model/study.ts";

const T = "2026-03-30"; // the clocks change on the 29th
const MIN = 60_000;
const at = (back) => parseDay(addDays(T, -back)).getTime();
const days = (...backs) => byDay(backs.map((b) => ({ id: String(b), kind: "focus", at: at(b), ms: 20 * MIN })));

test("Tage rechnen, auch über die Zeitumstellung und Jahre", () => {
  assert.equal(addDays("2026-03-28", 2), T);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(daysBetween("2026-03-28", T), 2);
  assert.equal(daysBetween(T, "2026-03-28"), -2);
  for (let i = 0; i < 800; i++) assert.equal(daysBetween(T, addDays(T, i)), i);
});

test("Nach Mitternacht zählt noch zum Abend davor", () => {
  assert.equal(dayOf(new Date(2026, 5, 2, 1, 30).getTime()), "2026-06-01");
  assert.equal(dayOf(new Date(2026, 5, 2, 4, 1).getTime()), "2026-06-02");
});

test("Serie: heute darf noch fehlen, ein freier Tag pro Woche ist in Ordnung", () => {
  assert.equal(streak(days(), T), 0);
  assert.equal(streak(days(0), T), 1);
  assert.equal(streak(days(1, 2), T), 2);
  assert.equal(streak(days(0, 1, 2), T), 3);
  assert.equal(streak(days(0, 1, 3, 4), T), 4, "ein freier Tag");
  assert.equal(streak(days(0, 3, 4), T), 1, "zwei freie Tage");
  assert.equal(streak(days(0, 2, 4, 5), T), 2, "zwei in einer Woche");
  assert.equal(streak(days(0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 14), T), 13, "jede Woche einer");
  assert.equal(streak(byDay([{ id: "a", kind: "focus", at: at(0), ms: 2 * MIN }]), T), 0, "zwei Minuten sind kein Lerntag");
  assert.equal(streak(byDay([{ id: "a", kind: "cards", at: at(0), ms: 0, n: 12 }]), T), 1, "Karten zählen");
});

test("Level steigen und werden nie übersprungen", () => {
  const s = (min) => level([{ id: "a", kind: "focus", at: 0, ms: min * MIN }]);
  assert.deepEqual([s(0).level, s(99).level, s(100).level, s(299).level, s(300).level], [1, 1, 2, 2, 3]);
  for (let m = 0; m < 9000; m += 7) assert.ok(s(m).points >= s(m).from && s(m).points < s(m).to && s(m).name);
});

test("Zeit je Fach und lesbare Dauer", () => {
  const p = (folderId, m) => ({ folderId, notebookId: null, ms: m * MIN });
  assert.deepEqual(byFolder([{ id: "a", kind: "focus", at: 0, ms: 0, parts: [p("a", 5), p("b", 20)] }, { id: "b", kind: "focus", at: 0, ms: 0, parts: [p("a", 30)] }]), [["a", 35 * MIN], ["b", 20 * MIN]]);
  assert.deepEqual([duration(0), duration(59.6 * MIN), duration(75 * MIN), duration(120 * MIN)], ["0 Min.", "1 Std.", "1 Std. 15 Min.", "2 Std."]);
});

test("Datum: das Jahr nur, wenn man es sonst verwechseln könnte", () => {
  const now = new Date(2027, 0, 1, 12).getTime();
  assert.equal(dateText(new Date(2026, 11, 31, 12).getTime(), now), "31. Dez.");
  assert.equal(dateText(new Date(2026, 1, 20, 12).getTime(), now), "20. Feb.");
  assert.match(dateText(new Date(2025, 11, 31, 12).getTime(), now), /2025$/);
});
