import assert from "node:assert/strict";
import { test } from "node:test";
import { average, labelOf, outlook, overall, SCALES, subjects } from "../src/model/grades.ts";

let n = 0;
const g = (title, value, weight = 1, more = {}) => ({ id: String(++n), title, value, weight, scale: "schule", folderId: null, name: "", day: "2026-01-01", createdAt: n, ...more });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} statt ${b}`);

test("Noten: Stufen", () => {
  assert.deepEqual(SCALES.schule.steps.map((s) => s.label).join(" "), "1+ 1 1− 2+ 2 2− 3+ 3 3− 4+ 4 4− 5+ 5 5− 6+ 6");
  assert.deepEqual([SCALES.punkte.steps.length, SCALES.punkte.steps[0].label], [16, "15"]);
  assert.deepEqual(SCALES.uni.steps.map((s) => s.label).join(" "), "1,0 1,3 1,7 2,0 2,3 2,7 3,0 3,3 3,7 4,0 5,0");
  assert.equal(labelOf({ scale: "schule", value: 2.3 }), "2−");
  assert.equal(labelOf({ scale: "schule", value: 2.5 }), "2,50");
});

test("Noten: Schnitt mit Gewichten, je Fach und insgesamt", () => {
  assert.equal(average([]), null);
  near(average([g("a", 1, 2), g("a", 4)]), 2);
  const all = [g("Mathe", 1, 2), g("mathe ", 4), g("Deutsch", 3)];
  assert.deepEqual(subjects(all).map((s) => [s.title, s.grades.length]), [["Deutsch", 1], ["mathe ", 2]]);
  near(overall(all).average, 2.5); // (3 + 2) / 2, not by number of marks
  // the name of a folder may change, the marks stay together
  assert.equal(subjects([g("Mathe", 1, 1, { folderId: "f" }), g("Analysis", 2, 1, { folderId: "f" })]).length, 1);
  // credits
  near(overall([g("A", 1, 9, { scale: "uni" }), g("B", 3, 3, { scale: "uni" })]).average, 1.5);
  // after changing from school to university only the new marks count
  assert.equal(overall([...all, g("A", 1.7, 9, { scale: "uni", day: "2026-10-01" })]).scale, "uni");
  assert.equal(overall([]), null);
});

test("Noten: was die nächste Note ausmacht", () => {
  const [s] = subjects([g("Mathe", 3), g("Mathe", 3)]);
  assert.deepEqual(outlook(s, 1).map((x) => [x.label, x.average.toFixed(2)]), [["1", "2.33"], ["2", "2.67"], ["3", "3.00"], ["4", "3.33"], ["5", "3.67"], ["6", "4.00"]]);
  near(outlook(s, 2)[0].average, 2);
});
