// Messages for devices on which the app is closed.
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHash, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { cleanSubscription, deviceOf, encrypt, newKeys, openPush, serviceUrl } from "./push.mjs";
import { openRooms } from "./room.mjs";

const b64 = (b) => Buffer.from(b).toString("base64url");
function browser(host = "web.push.apple.com") {
  const e = createECDH("prime256v1");
  e.generateKeys();
  const auth = randomBytes(16);
  return {
    sub: { endpoint: `https://${host}/${b64(randomBytes(24))}`, keys: { p256dh: b64(e.getPublicKey()), auth: b64(auth) } },
    read(body) {
      const hk = (s, salt, info, n) => Buffer.from(hkdfSync("sha256", s, salt, info, n));
      const [salt, theirs, rest] = [body.subarray(0, 16), body.subarray(21, 86), body.subarray(86)];
      const s = hk(e.computeSecret(theirs), auth, Buffer.concat([Buffer.from("WebPush: info\0"), e.getPublicKey(), theirs]), 32);
      const d = createDecipheriv("aes-128-gcm", hk(s, salt, "Content-Encoding: aes128gcm\0", 16), hk(s, salt, "Content-Encoding: nonce\0", 12));
      d.setAuthTag(rest.subarray(-16));
      const out = Buffer.concat([d.update(rest.subarray(0, -16)), d.final()]);
      assert.equal(out.at(-1), 2);
      return out.subarray(0, -1).toString();
    },
  };
}

test("Push: verschlüsselt wie im Beispiel aus RFC 8291", () => {
  const out = encrypt(
    "When I grow up, I want to be a watermelon",
    { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
    { salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"), key: Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url") },
  );
  assert.equal(b64(out), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("Push: nur Adressen der Browserhersteller", () => {
  for (const ok of ["https://web.push.apple.com/abc", "https://fcm.googleapis.com/fcm/send/x:y", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://db5p.notify.windows.com/?token=x"]) assert.ok(serviceUrl(ok), ok);
  for (const no of ["http://web.push.apple.com/a", "https://web.push.apple.com:8443/a", "https://web.push.apple.com.example.com/a", "https://evilpush.apple.com/a", "https://localhost/a", "https://127.0.0.1/a", "https://a@fcm.googleapis.com/a", "https://fcm.googleapis.com@example.com/", "https://storage.googleapis.com/x", "file:///etc/passwd", "", null, 5]) assert.equal(serviceUrl(no), null, String(no));
  const { sub } = browser();
  assert.ok(cleanSubscription(sub));
  const bad = [{}, null, { ...sub, keys: {} }, { ...sub, keys: { ...sub.keys, auth: "kurz" } }, { ...sub, keys: { ...sub.keys, p256dh: b64(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)])) } }];
  for (const v of bad) assert.equal(cleanSubscription(v), null);
});

test("Push: Ausweis des Servers", async () => {
  let got;
  const push = openPush(newKeys(), "https://app.example", async (url, o) => ((got = { url, ...o }), new Response(null, { status: 201 })));
  const b = browser();
  assert.equal(await push.send(cleanSubscription(b.sub), { r: "x" }, "thema"), "ok");
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(got.headers.authorization);
  assert.equal(k, push.key);
  const [h, p, s] = t.split(".");
  const point = Buffer.from(k, "base64url");
  const key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) } });
  assert.ok(verify("sha256", Buffer.from(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
  const claims = JSON.parse(Buffer.from(p, "base64url"));
  assert.equal(claims.aud, "https://web.push.apple.com");
  assert.equal(claims.sub, "https://app.example");
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 86400);
  assert.equal(b.read(got.body), '{"r":"x"}');
  assert.equal(got.redirect, "error");
  for (const [status, want] of [[410, "gone"], [404, "gone"], [500, "failed"]]) assert.equal(await openPush(newKeys(), "https://a.example", async () => new Response(null, { status })).send(cleanSubscription(b.sub), {}), want);
});

const dir = mkdtempSync(join(tmpdir(), "mega-push-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("Push: wer nicht da ist, erfährt es einmal; wer da ist oder selbst schreibt, nicht", async () => {
  const sent = [];
  let answer = 201;
  const post = async (url, o) => (sent.push({ url: url.href, body: o.body }), new Response(null, { status: answer }));
  const rooms = await openRooms(dir, { post });
  const send = (res, status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  const readBytes = async (req) => {
    const all = [];
    for await (const c of req) all.push(c);
    return Buffer.concat(all);
  };
  const server = createServer((req, res) =>
    rooms.handle(req, res, new URL(req.url, "http://x"), send, { known: req.headers["x-guest"] !== "1", readBytes, network: "n", mayAdd: () => true, visited: () => {} }).catch(() => res.destroy()),
  );
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${server.address().port}/api/room/`;
  const id = "1".repeat(32);
  const go = (method, path, body, headers = {}) => fetch(url + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const ring = async (member, kind = "wrote") => {
    sent.length = 0;
    const r = await go("POST", `${id}/ring`, { member, kind });
    await new Promise((ok) => setTimeout(ok, 60));
    return r.status;
  };
  assert.equal((await go("GET", `${id}/push`)).status, 404);
  await go("POST", id, null, { "x-kill": createHash("sha256").update("ende").digest("hex") });
  assert.match((await (await go("GET", `${id}/push`)).json()).key, /^B[\w-]{86}$/);
  const [jens, peter, lea] = [browser(), browser("fcm.googleapis.com"), browser()];
  const put = (member, b, headers) => go("PUT", `${id}/push`, { member, ...b.sub }, headers).then((r) => r.status);
  assert.equal(await put("jens-0001", jens, { "x-guest": "1" }), 401);
  assert.equal(await put("jens-0001", { sub: { ...jens.sub, endpoint: "https://localhost/x" } }), 400);
  assert.equal(await put("kurz", jens), 400);
  for (const [m, b] of [["jens-0001", jens], ["peter-001", peter], ["lea-00001", lea], ["lea-00001", lea]]) assert.equal(await put(m, b), 200);
  // Lea has the app open
  const ctl = new AbortController();
  await fetch(`${url}live?client=lea-client&rooms=${id}&push=${deviceOf(lea.sub.endpoint)}`, { signal: ctl.signal });
  assert.equal(await ring("jens-0001"), 200);
  assert.deepEqual(sent.map((x) => x.url), [peter.sub.endpoint]);
  assert.deepEqual(JSON.parse(peter.read(sent[0].body)), { r: id, m: "jens-0001", k: "wrote" });
  assert.equal(await ring("jens-0001"), 200);
  assert.equal(sent.length, 0, "zweimal kurz hintereinander");
  ctl.abort();
  await new Promise((ok) => setTimeout(ok, 60));
  // Lea's device doesn't want any more: it is forgotten
  answer = 410;
  await ring("peter-001");
  assert.deepEqual(sent.map((x) => x.url).sort(), [jens.sub.endpoint, lea.sub.endpoint].sort());
  answer = 201;
  assert.equal(await ring("peter-001", "quatsch"), 400);
  assert.equal(await put("lea-00001", lea), 200);
  assert.equal((await go("DELETE", `${id}/push`, { endpoint: lea.sub.endpoint })).status, 200);
  await ring("neu-00001", "joined");
  assert.deepEqual(sent.map((x) => x.url), [], "zu früh, abbestellt oder vergessen");
  await go("DELETE", id, null, { "x-kill": "ende" });
  assert.equal(await ring("jens-0001"), 404);
  server.close();
  rooms.hangUp();
  rooms.close();
  // the key stays the same: otherwise every device would have to subscribe again
  const again = await openRooms(dir);
  assert.equal(again.pushKey, rooms.pushKey);
  again.hangUp();
  again.close();
});
