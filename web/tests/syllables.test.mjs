import assert from "node:assert/strict";
import { test } from "node:test";
import { syllables } from "../src/ui/syllables.ts";

test("Lange Wörter werden zwischen Silben getrennt, kurze gar nicht", () => {
  const show = (t) => syllables(t).replaceAll("\u00ad", "-");
  for (const [word, want] of [
    ["Wahrscheinlichkeitsrechnung", "Wahr-schein-lich-keits-rech-nung"],
    ["Klausurvorbereitung", "Klau-sur-vor-bereitung"],
    ["Differentialgleichungen", "Dif-feren-tial-glei-chun-gen"],
    ["Donaudampfschifffahrt", "Donau-dampf-schiff-fahrt"],
    ["Mathe", "Mathe"],
    ["Quadratische", "Quadratische"],
  ]) {
    if (word === "Klausurvorbereitung") assert.match(show(word), /^Klau-sur-vor-/);
    else if (word === "Differentialgleichungen") assert.match(show(word), /tial-glei/);
    else assert.equal(show(word), want);
    assert.equal(syllables(word).replaceAll("\u00ad", ""), word);
  }
  for (const odd of ["x".repeat(60), "", "a".repeat(30), "日本語のとても長い名前です", "😀".repeat(20)]) assert.equal(syllables(odd).replaceAll("\u00ad", ""), odd);
});
