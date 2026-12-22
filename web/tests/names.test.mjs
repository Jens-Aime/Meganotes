import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanHandle, newKeyPair, openFor, sealFor, suggestHandle } from "../src/model/names.ts";

test("Benutzername: wie man ihn auch tippt, und nie mit einem Code zu verwechseln", () => {
  for (const [typed, want] of [["Lena", "lena"], [" @Lena ", "lena"], ["Müller", "mueller"], ["Mu\u0308ller", "mueller"], ["José_7", "jose_7"], ["a.b", "a.b"], ["Straße", "strasse"]]) assert.equal(cleanHandle(typed), want, typed);
  for (const bad of ["", "ab", "a b c", "a..b", ".abc", "abc.", "a".repeat(16), "https://x", "лена", "a-b-c", "😀😀😀"]) assert.equal(cleanHandle(bad), null, bad);
  for (const [name, want] of [["Lena <3", "lena_3"], ["Anna Maria", "anna_maria"], ["Jo", ""], ["Maximilian Alexander", "maximilian_alex"], ["Zoë", "zoe"], ["😀", ""]]) assert.equal(suggestHandle(name), want, name);
});

test("Anfrage per Benutzername: nur wer den Schlüssel hat, kann sie lesen", async () => {
  const [lena, mia] = [await newKeyPair(), await newKeyPair()];
  const plain = new TextEncoder().encode('{"kind":"hello"}');
  const a = await sealFor(lena.pub, plain),
    b = await sealFor(lena.pub, plain);
  assert.notDeepEqual(a, b);
  assert.deepEqual(await openFor(lena.priv, a), plain);
  await assert.rejects(openFor(mia.priv, a));
  const broken = a.slice();
  broken[broken.length - 1] ^= 1;
  await assert.rejects(openFor(lena.priv, broken));
  assert.equal(await openFor(lena.priv, new Uint8Array([1, 0, 5])), null);
});
