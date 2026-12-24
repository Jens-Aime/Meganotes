import assert from "node:assert/strict";
import { test } from "node:test";
import { askable, check, choices, listText, pairable, parseList, shuffle, unique } from "../src/model/quiz.ts";

test("Getippte Antworten: großzügig bei Schreibweise, streng bei Zahlen", () => {
  for (const [typed, wanted, result] of [
    ["der hund", "der Hund", "right"],
    [" Straße ", "strasse", "right"],
    ["laufen", "laufen, rennen", "right"],
    ["rennen", "laufen, rennen", "right"],
    ["go", "go (went, gone)", "right"],
    ["Photosyntese", "Photosynthese", "close"],
    ["Photosynthsee", "Photosynthese", "close"],
    ["Atmung", "Photosynthese", "wrong"],
    ["cat", "car", "wrong"],
    ["x = 12", "x=12", "right"],
    ["x=13", "x=12", "wrong"],
    ["1849", "1848", "wrong"],
    ["", "x", "wrong"],
    ["a - b", "a-b", "right"],
  ])
    assert.equal(check(typed, wanted), result, `${typed} / ${wanted}`);
});

const card = (i, x = {}) => ({ id: String(i), front: "f" + i, back: "b" + i, ...x });

test("Auswahl: die richtige Antwort genau einmal, keine doppelten", () => {
  const all = [...Array.from({ length: 10 }, (_, i) => card(i)), card("x", { back: "B1" }), card("y", { front: "f1", back: "auch richtig" }), card("z", { back: "" })];
  for (let i = 0; i < 200; i++) {
    const c = choices(all[1], all);
    assert.equal(c.length, 4);
    assert.equal(new Set(c.map((x) => x.toLowerCase())).size, 4);
    assert.ok(c.includes("b1") && !c.includes("auch richtig"));
  }
  assert.equal(choices(card(1), [card(1), card(2)]).length, 2);
  assert.equal(unique([card(1), card(2, { back: "b1" })], "back").length, 1);
  assert.deepEqual(shuffle([1, 2, 3, 4]).sort(), [1, 2, 3, 4]);
  assert.ok(askable(card(1, { front: "", image: {} })) && !pairable(card(1, { image: {} })) && !askable(card(1, { cover: [] })) && !askable(card(1, { back: "x".repeat(200) })));
});

test("Listen aus anderen Apps", () => {
  const two = [
    { front: "dog", back: "Hund" },
    { front: "cat", back: "Katze" },
  ];
  for (const t of ["dog\tHund\ncat\tKatze", "dog;Hund\r\ncat;Katze\n\n", "dog - Hund\ncat – Katze", "dog = Hund\ncat=Katze", "#separator:tab\n#html:true\n<b>dog</b>\tHund\tTier\ncat\tKatze", '"dog","Hund"\n"cat","Katze"', "dog: Hund\ncat: Katze"])
    assert.deepEqual(parseList(t), two, t);
  assert.deepEqual(parseList("nur ein Satz"), []);
  assert.deepEqual(parseList("a\tb; c\nd\te"), [{ front: "a", back: "b; c" }, { front: "d", back: "e" }]);
  assert.deepEqual(parseList(listText(two.map((c, i) => card(i, c)))), two);
});
