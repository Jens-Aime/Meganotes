import assert from "node:assert/strict";
import test from "node:test";
import { bridgeCount, bridgeFor } from "../src/learn/bridges.ts";
import { digits, pegs, pegsFor } from "../src/learn/numbers.ts";
import { alike, findSigns, SIGNS, sound } from "../src/learn/symbols.ts";

test("Merkhaken: jedes Wort steht für seine Zahl", () => {
  const all = pegs();
  assert.equal(all.length, 110);
  for (const p of all.filter((x) => x.n.length === 2)) assert.equal(digits(p.word), p.n, p.word);
  assert.equal(new Set(all.map((p) => p.s)).size, 110, "ein Bild kommt doppelt vor: " + all.map((p) => p.s).filter((s, i, l) => l.indexOf(s) !== i));
  assert.deepEqual(pegsFor("1789").map((p) => p.word), ["Tag", "Wabe"]);
  assert.deepEqual(pegsFor("3,14159").map((p) => p.n), ["31", "41", "59"]);
  assert.deepEqual(pegsFor("112").map((p) => p.n), ["11", "2"]);
  assert.deepEqual(pegsFor("abc"), []);
});

test("Symbole: Namen, Suche und Klang", () => {
  const all = SIGNS.flatMap((g) => g.signs);
  assert.ok(all.length > 350, `${all.length}`);
  assert.deepEqual(all.map((x) => x.s).filter((s, i, l) => l.indexOf(s) !== i), []);
  assert.ok(all.every((x) => x.s && x.name && !/[a-z]/i.test(x.s)));
  assert.equal(findSigns("Schlüssel")[0].name, "Schlüssel");
  assert.equal(findSigns("schluessel")[0].name, "Schlüssel");
  assert.equal(findSigns("telefon")[0].name, "Handy");
  assert.deepEqual(findSigns(""), []);
  assert.equal(sound("Wal"), sound("Wall"));
  assert.equal(sound("Fisch")[0], sound("Physik")[0]);
  assert.ok(alike("Hamstring").some((x) => x.name === "Hamster"));
  assert.ok(alike("Tibia").length > 0);
  assert.equal(alike("the cat").length <= 6, true);
  assert.deepEqual(alike(""), []);
});

test("Vergleiche: mit Gleich und Anders, auch in Wortformen", () => {
  assert.ok(bridgeCount >= 55);
  assert.equal(bridgeFor("Gleichungen").name, "Waage");
  assert.equal(bridgeFor("Lineare Gleichung").name, "Waage");
  assert.equal(bridgeFor("Photosynthese").name, "Küche");
  assert.equal(bridgeFor("Pflanzenzelle").name, "Fabrik");
  assert.equal(bridgeFor("Mitochondrien").name, "Kraftwerk");
  assert.equal(bridgeFor("Negative Zahlen").name, "Aufzug in den Keller");
  assert.equal(bridgeFor("Zellkern").name, "Chefbüro");
  assert.equal(bridgeFor("Hund"), null);
  assert.equal(bridgeFor(""), null);
  for (const t of ["Gleichung", "Atom", "Inflation"]) assert.ok(bridgeFor(t).same && bridgeFor(t).other);
});

const { topicsOf, topicStates, withCheck } = await import("../src/model/topics.ts");
test("Themen-Ampel: das Dringendste zuerst, einmal am Tag", () => {
  assert.deepEqual(topicsOf("- Ableitung\n2. Integral\n\nintegral\n"), ["Ableitung", "Integral"]);
  assert.deepEqual(topicsOf("Ableitung, Integral, Vektoren"), ["Ableitung", "Integral", "Vektoren"]);
  assert.deepEqual(topicsOf("Kurven, Flächen\nVektoren"), ["Kurven, Flächen", "Vektoren"]);
  const day = 86_400_000, now = Date.UTC(2026, 5, 20, 12);
  const at = (topic, c, n) => ({ topic, c, at: now - n * day });
  const order = (checks) => topicStates(["a", "b", "c", "d"], checks, now).map((t) => t.topic).join("");
  assert.equal(order([]), "abcd");
  // red since yesterday is due, green since yesterday isn't, never tried comes before that
  assert.equal(order([at("a", 2, 1), at("b", 0, 2), at("c", 1, 1)]), "bdca");
  // green three times in a row holds for four weeks
  assert.equal(topicStates(["a"], [at("a", 2, 60), at("a", 2, 40), at("a", 2, 20)], now)[0].need < 1, true);
  assert.equal(topicStates(["a"], [at("a", 0, 40), at("a", 2, 20)], now)[0].need > 1, true);
  const one = withCheck(withCheck([at("a", 0, 1)], "a", 0, now), "A", 2, now + 1000);
  assert.deepEqual(one.map((c) => c.c), [0, 2]);
});
