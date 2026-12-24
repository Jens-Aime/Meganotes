import assert from "node:assert/strict";
import { test } from "node:test";
import { readTarget, relink, targetOf, webAddress } from "../src/model/jump.ts";

test("Webadressen: nur gewöhnliche", () => {
  assert.equal(webAddress("example.com"), "https://example.com/");
  assert.equal(webAddress(" www.uni-bonn.de/mathe?x=1 "), "https://www.uni-bonn.de/mathe?x=1");
  assert.equal(webAddress("http://a.de"), "http://a.de/");
  assert.equal(webAddress("jemand@example.org"), "mailto:jemand@example.org");
  for (const bad of ["", "hallo", "zwei worte.de", "javascript:alert(1)", "JaVaScript:alert(1)", "data:text/html,x", "file:///etc/passwd", "1.5", "f(x)", "//evil.com"]) assert.equal(webAddress(bad), null, bad);
});

test("Ziele lesen", () => {
  assert.deepEqual(readTarget("seite:ab-1"), { page: "ab-1" });
  assert.deepEqual(readTarget("heft:x"), { notebook: "x" });
  for (const bad of [null, 5, {}, "seite:", "seite:../x", "heft:<b>", "javascript:alert(1)", "example.com"]) assert.equal(readTarget(bad), null);
});

test("Adresse im Text wird gefunden, Satzzeichen gehören nicht dazu", () => {
  const t = (text, link) => targetOf({ type: "text", text, ...(link ? { link } : {}) });
  assert.deepEqual(t("Siehe https://a.de/b?c=d, dort."), { url: "https://a.de/b?c=d" });
  assert.deepEqual(t("(www.a.de)"), { url: "https://www.a.de/" });
  assert.equal(t("nur Text z.B. so"), null);
  assert.deepEqual(t("https://a.de", "seite:p"), { page: "p" });
});

test("Kopierte Seiten zeigen aufeinander, nicht auf das alte Heft", () => {
  const p = (link) => ({ items: [{ id: "i", type: "text", text: "x", link }, { id: "b", type: "image" }] });
  const [a, b, c] = relink([p("seite:1"), p("seite:9"), p("https://a.de/")], new Map([["1", "neu"]]));
  assert.equal(a.items[0].link, "seite:neu");
  assert.equal(b.items[0].link, "seite:9");
  assert.equal(c.items[0].link, "https://a.de/");
});
