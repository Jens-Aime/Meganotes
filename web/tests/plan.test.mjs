import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// the app leaves out file extensions
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\/.*\/?[a-z]+$/i.test(s) && !/\.\w+$/.test(s) ? s + ".ts" : s, c) });
const { refreshPlan, progress } = await import("../src/model/plan.ts");
const { addDays, daysBetween } = await import("../src/model/study.ts");

const T = "2026-03-20";
const book = (id, pages, cards = false) => ({ id, pages, cards });
const pagesOf = (plan, id) => plan.filter((s) => s.kind === "pages" && s.notebookId === id).flatMap((s) => Array.from({ length: s.to - s.from + 1 }, (_, i) => s.from + i));
const all = (n) => Array.from({ length: n }, (_, i) => i + 1);

test("Lernplan: jede Seite genau einmal, vor der Prüfung, am Ende wird wiederholt", () => {
  for (const days of [1, 2, 3, 5, 9, 14, 60]) {
    for (const books of [[book("a", 1)], [book("a", 40)], [book("a", 13, true), book("b", 7), book("c", 200)]]) {
      const exam = addDays(T, days);
      const plan = refreshPlan([], T, exam, books);
      for (const b of books) assert.deepEqual(pagesOf(plan, b.id).sort((x, y) => x - y), all(b.pages));
      assert.ok(plan.every((s) => s.day >= T && s.day < exam));
      assert.equal(new Set(plan.map((s) => s.id)).size, plan.length, "Namen doppelt");
      for (let d = 0; d < days; d++) assert.ok(plan.some((s) => s.day === addDays(T, d)), `${days}: Tag ${d} ist leer`);
      if (days > 1) assert.ok(plan.some((s) => s.kind === "repeat" && s.day === addDays(exam, -1)));
      if (days >= 5) assert.equal(plan.filter((s) => s.kind === "test").length, 1);
      assert.equal(plan.some((s) => s.kind === "cards"), books.some((b) => b.cards));
      assert.equal(refreshPlan(plan, T, exam, books), plan, "ändert sich ohne Grund");
    }
  }
});

test("Lernplan: Verpasstes wird verteilt, Erledigtes bleibt, Abhaken bringt nichts Neues für heute", () => {
  const exam = addDays(T, 10);
  const books = [book("a", 30, true), book("b", 6)];
  let plan = refreshPlan([], T, exam, books);
  plan = plan.map((s) => (s.day === T ? { ...s, done: true } : s));
  assert.equal(refreshPlan(plan, T, exam, books), plan);
  // three days off
  const later = addDays(T, 4);
  const next = refreshPlan(plan, later, exam, books);
  assert.ok(next.filter((s) => !s.done).every((s) => s.day >= later));
  assert.deepEqual(next.filter((s) => s.done), plan.filter((s) => s.done));
  for (const b of books) assert.deepEqual(pagesOf(next, b.id).sort((x, y) => x - y), all(b.pages));
  assert.equal(refreshPlan(next, later, exam, books), next);
  assert.ok(progress(next) > 0 && progress(next) < 0.3);
  // two more pages were written today: they come from tomorrow on
  const today = next.filter((s) => s.day === later);
  const grown = refreshPlan(next, later, exam, [book("a", 32, true), book("b", 6)]);
  assert.deepEqual(grown.filter((s) => s.day === later), today);
  assert.deepEqual(pagesOf(grown, "a").sort((x, y) => x - y), all(32));
});

test("Lernplan: Zufall, viele Tage hintereinander", () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 300; i++) {
    const days = 1 + rnd(30);
    const exam = addDays(T, days);
    const books = Array.from({ length: 1 + rnd(4) }, (_, k) => book("b" + k, 1 + rnd(50), !rnd(2)));
    let plan = [];
    for (let d = 0; d < days; d++) {
      const day = addDays(T, d);
      if (!rnd(3)) books[rnd(books.length)].pages += rnd(4);
      plan = refreshPlan(plan, day, exam, books);
      assert.equal(new Set(plan.map((s) => s.id)).size, plan.length, "Namen doppelt");
      assert.ok(plan.every((s) => s.done || (s.day >= day && s.day < exam)));
      for (const b of books) assert.deepEqual([...new Set(pagesOf(plan, b.id))].sort((x, y) => x - y), all(b.pages));
      plan = plan.map((s) => (s.day === day && rnd(3) ? { ...s, done: true } : s));
    }
    assert.ok(daysBetween(T, exam) === days);
  }
});
