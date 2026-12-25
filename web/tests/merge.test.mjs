import assert from "node:assert/strict";
import { test } from "node:test";
import { agreed, common, merge } from "../src/sync/merge.ts";

test("verlorene Bestätigung: Eigenes kommt nicht als Fremdes zurück", () => {
  const st = (id, x = 0) => ({ id, points: [[x, 0, 1]] });
  const page = (...strokes) => ({ id: "p", width: 1, template: "grid", strokes, items: [], marks: [], updatedAt: 1 });
  const ids = (base, sent, local, theirs) => merge("pages", agreed(base, sent, theirs), local, theirs).strokes.map((s) => s.id).sort().join("");
  const [a, b, c] = ["a", "b", "c"].map((i) => st(i));
  // b was sent and arrived, then deleted here
  assert.equal(ids(page(a), page(a, b), page(a), page(a, b)), "a");
  // … and somebody else has built on it
  assert.equal(ids(page(a), page(a, b), page(a), page(a, b, c)), "ac");
  // … even if the page was new
  assert.equal(ids(null, page(a, b), page(a), page(a, b)), "a");
  // the deletion of b was sent and arrived, then b was brought back here
  assert.equal(ids(page(a, b), page(a), page(a, b), page(a)), "ab");
  // it never arrived: the others only know a, and c is theirs
  assert.equal(ids(page(a), page(a, b), page(a, b), page(a, c)), "abc");
  assert.equal(ids(page(a), page(a, b), page(a, b), page(b, c)), "bc");
  // moved, sent, then deleted
  assert.equal(ids(page(a, b), page(a, st("b", 5)), page(a), page(a, st("b", 5))), "a");
  // nothing was on its way: the same as before
  assert.equal(ids(page(a), undefined, page(a), page(a, b)), "ab");
  const book = (...pageIds) => ({ id: "n", title: "t", pageIds, updatedAt: 1 });
  const order = (base, sent, local, theirs) => merge("notebooks", agreed(base, sent, theirs), local, theirs).pageIds.join("");
  assert.equal(order(book("a"), book("a", "b"), book("a"), book("a", "b")), "a");
  assert.equal(order(book("a"), book("a", "b"), book("a"), book("a", "b", "c")), "ac");
  assert.equal(order(book("a", "b"), book("b", "a"), book("b", "a"), book("b", "a", "c")), "bac");
  assert.equal(order(book("a", "b"), book("a"), book("a", "b"), book("a", "c")).split("").sort().join(""), "abc");
});

test("verlorene Bestätigung: Kennungen sagen, ob das Paket angekommen war", () => {
  const page = (...l) => ({ id: "p", strokes: l.map((id) => ({ id, points: [[0, 0, 1]] })), items: [], marks: [], updatedAt: 1 });
  const ids = (base, before, tries, tags, local, theirs) => merge("pages", common(base, before, tries, tags, theirs), local, theirs).strokes.map((s) => s.id).sort().join("");
  const sent = [{ tag: "2", base: page("a", "b") }];
  // b arrived and was deleted by somebody else since
  assert.equal(ids(page("a"), ["1"], sent, ["1", "2", "3"], page("a", "b"), page("a")), "a");
  // b never arrived: it is still new
  assert.equal(ids(page("a"), ["1"], sent, ["1", "3"], page("a", "b"), page("a")), "ab");
  // sent twice, only the first one arrived; b was deleted here in between
  const twice = [...sent, { tag: "4", base: page("a") }];
  assert.equal(ids(page("a"), ["1"], twice, ["1", "2"], page("a"), page("a", "b")), "a");
  // made by an older version of the app
  assert.equal(ids(page("a"), ["1"], sent, undefined, page("a"), page("a", "b")), "a");
});

test("von einem Freund zurückgenommen: das zweite eigene Gerät bringt es nicht wieder", () => {
  const week = (at) => ({ id: "week:x", kind: "week", from: "x", week: "2026-12-21", ms: 60_000, days: 1, at });
  const post = (at) => ({ id: "post:x:1", kind: "post", from: "x", title: "Bio", at });
  const gone = (id, at) => ({ id, kind: "gone", from: "x", at });
  for (const [a, b, want] of [
    [week(1), gone("week:x", 2), "gone"],
    [week(3), gone("week:x", 2), "week"], // takes part again
    [post(3), gone("post:x:1", 2), "gone"], // the time is the one of the friend's clock
  ])
    for (const [local, remote] of [[a, b], [b, a]]) assert.equal(merge("people", null, local, remote).kind, want);
});
