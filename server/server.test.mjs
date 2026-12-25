// Attacks and misuse against the running server, with a fake Anthropic behind it.
//   node --test server/server.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const CODE = "richtig-langer-code";
const KEY = "sk-ant-geheim-nur-server";
let upstream, upUrl, seen, reply;
const children = [];

const made = [];
const temp = (name) => (made.push(mkdtempSync(join(tmpdir(), name))), made.at(-1));
const dir = temp("mega-srv-");
writeFileSync(join(dir, "index.html"), "<!doctype html>Meganotes<script type=module src=./assets/index-Ab_1-x.js></script>");
chmodSync(dir, 0o755); // one test runs the server as another user
writeFileSync(join(tmpdir(), "mega-secret.txt"), "geheim");

const start = (env = {}) =>
  new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ["--max-old-space-size=96", "--disable-warning=ExperimentalWarning", new URL("./server.mjs", import.meta.url).pathname], {
      env: { PATH: process.env.PATH, PORT: "0", STATIC_DIR: dir, ANTHROPIC_BASE_URL: upUrl, INSECURE_COOKIE: "1", ANTHROPIC_API_KEY: KEY, APP_CODE: CODE, ...env },
    });
    children.push(c);
    c.log = "";
    c.stderr.on("data", (d) => (c.log += d));
    c.stdout.on("data", (d) => {
      c.log += d;
      const port = /port (\d+)/.exec(c.log)?.[1];
      if (port) resolve({ url: `http://127.0.0.1:${port}`, c });
    });
    c.on("exit", () => reject(new Error(c.log)));
  });
const same = { "sec-fetch-site": "same-origin", "content-type": "application/json" };
const post = (s, path, body, headers = {}) =>
  fetch(s.url + path, { method: "POST", headers: { ...same, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const login = async (s, code = CODE) => (await post(s, "/api/login", { code })).headers.get("set-cookie")?.split(";")[0];
const ask = { model: "claude-haiku-5-5", max_tokens: 100, messages: [{ role: "user", content: "hi" }] };

before(async () => {
  upstream = createServer(async (req, res) => {
    let b = "";
    for await (const c of req) b += c;
    seen = { headers: req.headers, url: req.url, body: JSON.parse(b) };
    reply(res);
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  upUrl = `http://127.0.0.1:${upstream.address().port}`;
  reply = (res) => res.writeHead(200, { "content-type": "application/json" }).end('{"usage":{"input_tokens":10,"output_tokens":5}}');
});
after(() => {
  children.forEach((c) => (c.removeAllListeners("exit"), c.kill()));
  upstream.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

test("ohne Anmeldung keine KI, falscher Code wird abgelehnt und gebremst", async () => {
  const s = await start();
  assert.equal((await post(s, "/api/ai/v1/messages", ask)).status, 401);
  assert.equal((await post(s, "/api/login", { code: ["x"] })).status, 401);
  const codes = [];
  for (let i = 0; i < 9; i++) codes.push((await post(s, "/api/login", { code: "falsch" + i })).status);
  assert.equal(codes[0], 401);
  assert.equal(codes.at(-1), 429);
  // the limit holds even for the right code, otherwise guessing would show
  assert.equal((await post(s, "/api/login", { code: CODE })).status, 429);
});

test("gefälschte, veränderte und abgelaufene Cookies gelten nicht", async () => {
  const s = await start();
  const good = await login(s);
  const status = async (cookie) => (await (await fetch(s.url + "/api/status", { headers: { cookie } })).json()).signedIn;
  assert.equal(await status(good), true);
  const [id, exp, mac] = good.slice(5).split(".");
  for (const bad of [`mega=${id}.${+exp + 1e9}.${mac}`, `mega=x.${exp}.${mac}`, `mega=${id}.${exp}.`, `mega=${id}.${exp}`, "mega=..", "mega="]) assert.equal(await status(bad), false, bad);
  const other = await start({ APP_CODE: "ein-anderer-code-hier" });
  assert.equal((await (await fetch(other.url + "/api/status", { headers: { cookie: good } })).json()).signedIn, false);
});

test("Cookie ist geschützt, fremde Seiten kommen nicht durch", async () => {
  const s = await start({ INSECURE_COOKIE: "" });
  const c = (await post(s, "/api/login", { code: CODE })).headers.get("set-cookie");
  for (const part of ["__Host-", "HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) assert.ok(c.includes(part), part);
  const cookie = c.split(";")[0];
  for (const h of [{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }]) assert.equal((await post(s, "/api/ai/v1/messages", ask, { cookie, ...h })).status, 403);
  const raw = await fetch(s.url + "/api/ai/v1/messages", { method: "POST", headers: { cookie, origin: "https://boese.example" }, body: "{}" });
  assert.equal(raw.status, 403);
});

test("nur erlaubte Anfragen erreichen Claude, der Schlüssel bleibt auf dem Server", async () => {
  const s = await start();
  const cookie = await login(s);
  const go = (b, h) => post(s, "/api/ai/v1/messages?beta=true", b, { cookie, ...h });
  for (const bad of [
    { ...ask, model: "claude-fable-5-2" },
    { ...ask, model: "constructor" },
    { ...ask, tools: [{ type: "web_search_20260318", name: "web_search" }] },
    { ...ask, messages: [] },
    [],
    null,
  ])
    assert.equal((await go(bad)).status, 400);
  assert.equal((await go("{kaputt")).status, 400);
  const r = await go(
    { ...ask, max_tokens: 1e9, metadata: { user_id: "x" }, fallbacks: [{ model: "claude-fable-5-2" }], mcp_servers: [{}] },
    { "x-api-key": "fremd", "anthropic-version": "2026-10-21", "anthropic-beta": "server-side-fallback-2026-07-01" },
  );
  assert.equal(r.status, 200);
  assert.equal(seen.headers["x-api-key"], KEY);
  assert.equal(seen.headers["anthropic-version"], "2026-10-21");
  assert.equal(seen.headers.cookie, undefined);
  assert.deepEqual(Object.keys(seen.body).sort(), ["max_tokens", "messages", "model"]);
  assert.equal(seen.body.max_tokens, 16000);
  assert.ok(!(JSON.stringify([...r.headers]) + (await r.text())).includes(KEY));
  // a rejected server key must not show details
  const old = reply;
  reply = (res) => res.writeHead(401).end(`{"error":"invalid key ${KEY}"}`);
  const e = await go(ask);
  assert.equal(e.status, 502);
  assert.ok(!(await e.text()).includes("sk-ant"));
  reply = old;
});

test("Antworten kommen Stück für Stück und zählen auch bei Abbruch zum Budget", async () => {
  const s = await start({ AI_DAILY_LIMIT_USD: "0.5" });
  const cookie = await login(s);
  const old = reply;
  reply = (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write('data: {"usage":{"input_to');
    setTimeout(() => res.write('kens":6000000,"output_tokens":1}}\n\n'), 50);
  };
  const ctl = new AbortController();
  const r = await fetch(s.url + "/api/ai/v1/messages", { method: "POST", headers: { ...same, cookie }, body: JSON.stringify(ask), signal: ctl.signal });
  const reader = r.body.getReader();
  await reader.read();
  await reader.read();
  ctl.abort();
  await new Promise((x) => setTimeout(x, 200));
  reply = old;
  const next = await post(s, "/api/ai/v1/messages", ask, { cookie });
  assert.equal(next.status, 429);
  assert.match(await next.text(), /Tagesbudget/);
});

test("zu große Anfragen werden abgewiesen, mit und ohne Längenangabe", async () => {
  const s = await start();
  const cookie = await login(s);
  assert.equal((await post(s, "/api/login", { code: "x".repeat(5000) })).status, 413);
  const chunked = await new Promise((resolve) => {
    const req = request(s.url + "/api/ai/v1/messages", { method: "POST", headers: { ...same, cookie } }, (r) => resolve(r.statusCode));
    req.on("error", () => resolve(413));
    const piece = Buffer.alloc(1024 * 1024, 32);
    for (let i = 0; i < 14; i++) req.write(piece);
    req.end();
  });
  assert.equal(chunked, 413);
  const st = await fetch(s.url + "/api/status");
  assert.equal(st.status, 200);
  assert.equal((await st.json()).app, "index-Ab_1-x.js"); // running apps notice a new build by this
});

test("keine Dateien außerhalb der App, Schutz-Header überall", async () => {
  const s = await start();
  for (const path of ["/../mega-secret.txt", "/..%2fmega-secret.txt", "/%2e%2e/mega-secret.txt", "//etc/passwd", "/server.mjs", "/%", "/__proto__"]) {
    const status = await new Promise((resolve) => request({ host: "127.0.0.1", port: new URL(s.url).port, path }, (r) => (r.resume(), resolve(r.statusCode))).end());
    assert.equal(status, 404, path);
  }
  for (const path of ["/", "/api/status", "/gibt-es-nicht"]) {
    const h = (await fetch(s.url + path)).headers;
    assert.match(h.get("content-security-policy"), /default-src 'none'.*frame-ancestors 'none'/);
    assert.equal(h.get("x-content-type-options"), "nosniff");
  }
  assert.equal((await fetch(s.url + "/", { method: "DELETE" })).status, 405);
});

test("ohne Einrichtung oder mit zu kurzem Code bleibt die KI aus", async () => {
  for (const env of [{ APP_CODE: "" }, { APP_CODE: "kurz" }]) {
    const s = await start(env);
    assert.deepEqual(await (await fetch(s.url + "/api/status")).json(), { ai: false, sync: false, disk: false, signedIn: false, share: false, maySend: false, app: "index-Ab_1-x.js", ...(env.APP_CODE && { codeShort: true }) });
    assert.equal((await post(s, "/api/login", { code: env.APP_CODE ?? "" })).status, 503);
    assert.equal((await post(s, "/api/ai/v1/messages", ask)).status, 401);
  }
});

test("vier große Seitenbilder gleichzeitig passen in den kleinen Server", async () => {
  const s = await start();
  const cookie = await login(s);
  const keep = reply;
  reply = (res) => setTimeout(() => keep(res), 400);
  const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(8e6) } };
  const big = { ...ask, messages: [{ role: "user", content: [image, { type: "text", text: "hi" }] }] };
  for (let round = 0; round < 3; round++) {
    const all = await Promise.all(Array.from({ length: 4 }, () => post(s, "/api/ai/v1/messages", big, { cookie })));
    assert.deepEqual(all.map((r) => r.status), [200, 200, 200, 200]);
    await Promise.all(all.map((r) => r.text()));
  }
  reply = keep;
  const peak = +/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${s.c.pid}/status`, "utf8"))[1] / 1024;
  console.log(`# Spitze ${Math.round(peak)} MB`);
  assert.ok(peak < 200, `zu viel Speicher: ${Math.round(peak)} MB`); // the machine has 256
});

const V = "0123456789abcdef0123456789abcdef";
const R = (n) => "r" + String(n).padStart(32, "0");
const syncServer = async (env = {}) => {
  const data = temp("mega-data-");
  const s = await start({ DATA_DIR: data, ANTHROPIC_API_KEY: "", ...env });
  const cookie = await login(s);
  const go = (method, path, { base, body, ...h } = {}) => fetch(`${s.url}/api/sync/${path}`, { method, headers: { "sec-fetch-site": "same-origin", cookie, ...(base === undefined ? {} : { "x-base": String(base) }), ...h }, body });
  return { s, data, cookie, go };
};

test("Abgleich: speichern, Konflikte melden, löschen, Neustart überstehen", async () => {
  const { s, data, go } = await syncServer();
  assert.deepEqual(await (await fetch(s.url + "/api/status")).json(), { ai: false, sync: true, disk: true, signedIn: false, share: true, maySend: false, app: "index-Ab_1-x.js" });
  assert.equal((await go("GET", V)).status, 404);
  assert.equal((await go("PUT", `${V}/${R(1)}`, { base: 0, body: "x" })).status, 404);
  assert.equal((await go("POST", V)).status, 200);
  assert.deepEqual(await (await go("PUT", `${V}/${R(1)}`, { base: 0, body: "eins" })).json(), { rev: 1 });
  assert.deepEqual(await (await go("PUT", `${V}/${R(2)}`, { base: 0, body: "zwei" })).json(), { rev: 2 });
  // a device that doesn't know about the change must not overwrite it
  const late = await go("PUT", `${V}/${R(1)}`, { base: 0, body: "alt" });
  assert.equal(late.status, 409);
  assert.equal((await late.json()).rev, 1);
  assert.equal(await (await go("GET", `${V}/${R(1)}`)).text(), "eins");
  assert.deepEqual(await (await go("PUT", `${V}/${R(1)}`, { base: 1, body: "neu!!" })).json(), { rev: 3 });
  // two devices at the same moment: exactly one wins
  const both = await Promise.all(["a", "b", "c"].map((body) => go("PUT", `${V}/${R(2)}`, { base: 2, body })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal((await go("PUT", `${V}/${R(2)}`, { base: 4, "x-deleted": "1" })).status, 200);
  assert.equal((await go("GET", `${V}/${R(2)}`)).status, 404);
  const want = { rev: 5, items: [{ n: R(1), r: 3, s: 5, d: 0 }, { n: R(2), r: 5, s: 0, d: 1 }] };
  assert.deepEqual(await (await go("GET", V)).json(), want);
  assert.equal((await (await go("GET", V + "?since=3")).json()).items.length, 1);
  assert.equal(readdirSync(join(data, "packets")).length, 1, "alte Fassungen bleiben liegen");
  writeFileSync(join(data, "packets", "rest"), "abgebrochen");
  const s2 = await start({ DATA_DIR: data });
  const cookie = await login(s2);
  assert.deepEqual(await (await fetch(`${s2.url}/api/sync/${V}`, { headers: { cookie } })).json(), want);
  assert.equal(readdirSync(join(data, "packets")).length, 1);
  assert.equal((await go("DELETE", V)).status, 200);
  assert.equal((await go("GET", V)).status, 404);
  assert.equal(readdirSync(join(data, "packets")).length, 0);
});

test("Abgleich: nur angemeldet, nur aus der App, nichts außerhalb des Speichers", async () => {
  const { s, go } = await syncServer();
  await go("POST", V);
  for (const [m, p] of [["GET", V], ["POST", V], ["DELETE", V], ["GET", `${V}/${R(1)}`], ["PUT", `${V}/${R(1)}`]]) {
    assert.equal((await fetch(`${s.url}/api/sync/${p}`, { method: m, headers: { "sec-fetch-site": "same-origin", "x-base": "0" } })).status, 401, m);
    if (m !== "GET") assert.equal((await go(m, p, { base: 0, "sec-fetch-site": "cross-site" })).status, 403, m);
  }
  for (const p of ["..%2f..%2findex.db", V.toUpperCase(), V + "/../x", `${V}/x${"0".repeat(32)}`, `${V}/r..%2f${"0".repeat(28)}`, "", V + "/"]) assert.equal((await go("GET", p)).status, 404, p);
  for (const base of ["", "-1", "abc", "1e3"]) assert.equal((await go("PUT", `${V}/${R(1)}`, { base, body: "x" })).status, 400, base);
  assert.equal((await go("GET", V + "?since=1;DROP")).status, 400);
  assert.equal((await go("PUT", `${V}/${R(1)}`, { base: 0, body: Buffer.alloc(9.5 * 1024 * 1024) }).catch(() => ({ status: 413 }))).status, 413);
  assert.equal((await (await go("GET", V)).json()).rev, 0);
  // no more than 20 of them
  const codes = [];
  for (let i = 0; i < 21; i++) codes.push((await go("POST", String(i).padStart(32, "a"))).status);
  assert.equal(codes.at(-1), 507);
});

test("eine Absage kommt erst, wenn alles gesendet ist (Safari sieht sie sonst nie)", async () => {
  const { s, go } = await syncServer();
  await go("POST", V);
  for (const [path, method, status, size] of [
    [`/api/sync/${V}/${R(1)}`, "PUT", 401, 4e6],
    ["/api/ai/v1/messages", "POST", 401, 4e6],
    ["/api/login", "POST", 413, 4e6],
  ]) {
    let sent = false;
    const got = await new Promise((resolve, reject) => {
      const req = request(s.url + path, { method, headers: { ...same, "x-base": "0", "content-length": size } }, (res) => resolve([res.statusCode, sent]));
      req.on("error", reject);
      req.write(Buffer.alloc(size - 1));
      setTimeout(() => ((sent = true), req.end("x")), 300);
    });
    assert.deepEqual(got, [status, true], path);
  }
});

test("Abgleich: voller Speicher und fehlendes Verzeichnis", async () => {
  const { go } = await syncServer({ KEEP_FREE_MB: "1e9" });
  await go("POST", V);
  assert.equal((await go("PUT", `${V}/${R(1)}`, { base: 0, body: "x" })).status, 507);
  const s = await start({ DATA_DIR: "/dev/null/x" });
  assert.equal((await (await fetch(s.url + "/api/status")).json()).sync, false);
  assert.equal((await fetch(s.url + "/")).status, 200);
});

test("Abgleich: viele große Pakete gleichzeitig bleiben sparsam im Speicher", async () => {
  const { s, go } = await syncServer();
  await go("POST", V);
  const body = Buffer.alloc(8 * 1024 * 1024, 7);
  for (let k = 0; k < 3; k++) {
    const put = await Promise.all(Array.from({ length: 6 }, (_, i) => go("PUT", `${V}/${R(k * 10 + i)}`, { base: 0, body })));
    assert.ok(put.every((r) => r.status === 200));
    const got = await Promise.all(Array.from({ length: 6 }, (_, i) => go("GET", `${V}/${R(k * 10 + i)}`).then((r) => r.arrayBuffer())));
    assert.ok(got.every((b) => Buffer.from(b).equals(body)));
  }
  const peak = +/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${s.c.pid}/status`, "utf8"))[1] / 1024;
  console.log(`# Abgleich Spitze ${Math.round(peak)} MB`);
  assert.ok(peak < 170, `zu viel Speicher: ${Math.round(peak)} MB`);
});

const HASH = (s) => createHash("sha256").update(s).digest("hex");
const shareServer = async (env = {}) => {
  const { s, data, cookie } = await syncServer(env);
  const go = (method, id, { cookie: c = cookie, body, ...h } = {}) => fetch(`${s.url}/api/share/${id}`, { method, headers: { "sec-fetch-site": "same-origin", cookie: c, ...h }, body });
  return { s, data, cookie, go };
};
const ID = (n) => String(n).padStart(32, "0");

test("Senden: weitergeben ohne Zugangscode, zurückziehen, Neustart überstehen", async () => {
  const { s, data, go } = await shareServer();
  assert.equal((await go("PUT", ID(1), { body: "heft", "x-kill": HASH("geheim") })).status, 200);
  assert.equal((await go("PUT", ID(1), { body: "anderes", "x-kill": HASH("x") })).status, 409, "überschrieben");
  // someone without a code can't send …
  assert.equal((await go("PUT", ID(2), { cookie: "", body: "x", "x-kill": HASH("a") })).status, 401);
  const got = await go("GET", ID(1), { cookie: "" });
  assert.equal(await got.text(), "heft");
  const set = got.headers.get("set-cookie");
  assert.match(set, /^mega-pass=.*HttpOnly; SameSite=Strict/);
  const pass = set.split(";")[0];
  // … but may pass on what they got
  assert.equal((await go("PUT", ID(2), { cookie: pass, body: "weiter", "x-kill": HASH("b") })).status, 200);
  assert.equal((await go("GET", ID(1), { cookie: pass })).headers.get("set-cookie"), null);
  // and nothing else
  const asSession = "mega=" + pass.slice("mega-pass=".length);
  for (const cookie of [pass, asSession, asSession.replace("=", "=pass|"), asSession.replace("=", "=pass%7C")]) {
    assert.equal((await post(s, "/api/ai/v1/messages", ask, { cookie })).status, 401);
    assert.equal((await fetch(`${s.url}/api/sync/${V}`, { headers: { cookie } })).status, 401);
  }
  const st = await (await fetch(s.url + "/api/status", { headers: { cookie: pass } })).json();
  assert.deepEqual([st.signedIn, st.share, st.maySend], [false, true, true]);
  assert.equal((await go("PUT", ID(3), { cookie: pass.slice(0, -2) + "xx", body: "x", "x-kill": HASH("a") })).status, 401);
  // only the sender can take it back
  assert.equal((await go("DELETE", ID(1), { "x-kill": HASH("geheim") })).status, 403);
  writeFileSync(join(data, "shares", "rest"), "abgebrochen");
  const s2 = await start({ DATA_DIR: data });
  assert.equal(readdirSync(join(data, "shares")).length, 2);
  assert.equal(await (await fetch(`${s2.url}/api/share/${ID(2)}`)).text(), "weiter");
  assert.equal((await go("DELETE", ID(1), { cookie: "", "x-kill": "geheim" })).status, 200);
  assert.equal((await go("GET", ID(1))).status, 404);
  assert.equal(readdirSync(join(data, "shares")).length, 1);
});

test("Gemeinsame Hefte: anlegen, schreiben, zuhören, beenden", async () => {
  const { s, data, cookie } = await syncServer({ ROOM_MB: "1" });
  const same = { "sec-fetch-site": "same-origin" };
  const go = (method, path, { cookie: c = "", body, ...h } = {}) => fetch(`${s.url}/api/room/${path}`, { method, headers: { ...same, cookie: c, ...h }, body });
  const R = "r" + ID(5);
  assert.equal((await go("POST", ID(1), { "x-kill": HASH("ende") })).status, 401);
  assert.equal((await go("GET", ID(1) + "?since=0")).status, 404);
  for (let i = 0; i < 2; i++) assert.equal((await go("POST", ID(1), { cookie, "x-kill": HASH("ende") })).status, 200);
  assert.equal((await go("POST", ID(1), { cookie, "x-kill": HASH("x") })).status, 409);
  assert.equal((await go("PUT", `${ID(1)}/${R}`, { "x-base": "0", body: "x" })).status, 401);
  assert.equal((await fetch(`${s.url}/api/sync/${ID(1)}?since=0`, { headers: { cookie } })).status, 404, "Räume und Abgleich sind getrennt");
  // whoever knows the room may join in
  const guest = (await go("GET", ID(1) + "?since=0")).headers.get("set-cookie").split(";")[0];
  const listen = async (client) => {
    const ctl = new AbortController();
    const r = await fetch(`${s.url}/api/room/live?client=${client}&rooms=${ID(1)},${ID(9)}`, { signal: ctl.signal });
    const got = { text: "", ended: false, stop: () => ctl.abort(), status: r.status };
    void (async () => {
      try {
        for await (const c of r.body) got.text += Buffer.from(c).toString();
      } catch {}
      got.ended = true;
    })();
    return got;
  };
  const wait = () => new Promise((ok) => setTimeout(ok, 80));
  assert.equal((await listen("kurz")).status, 400);
  const [a, b] = [await listen("aaaaaaaa"), await listen("bbbbbbbb")];
  assert.equal((await go("PUT", `${ID(1)}/${R}`, { cookie: guest, "x-base": "0", "x-client": "bbbbbbbb", body: "seite" })).status, 200);
  assert.equal((await go("POST", ID(1) + "/live", { cookie: guest, "x-client": "bbbbbbbb", "x-keep": "1", body: "hallo" })).status, 200);
  assert.equal((await go("POST", ID(1) + "/live", { "x-client": "bbbbbbbb", body: "hallo" })).status, 401);
  assert.equal((await go("POST", ID(1) + "/live", { cookie: guest, "x-client": "bbbbbbbb", body: "x".repeat(70_000) })).status, 413);
  assert.equal((await go("POST", ID(1) + "/live", { cookie: guest, "x-client": "bbbbbbbb", body: "x", "sec-fetch-site": "cross-site" })).status, 403);
  await wait();
  const hello = `event: say\ndata: ${ID(1)} ${Buffer.from("hallo").toString("base64")}\n\n`;
  assert.ok(a.text.includes(`event: rev\ndata: ${ID(1)} 1\n\n`) && a.text.includes(`event: end\ndata: ${ID(9)} \n\n`) && a.text.includes(hello), a.text);
  assert.ok(!/event: (rev|say)/.test(b.text), "eigenes Echo");
  const late = await listen("cccccccc");
  await wait();
  assert.ok(late.text.includes(hello), "wer später kommt, sieht niemanden");
  a.stop();
  // room for one megabyte only
  assert.equal((await go("PUT", `${ID(1)}/r${ID(6)}`, { cookie: guest, "x-base": "0", body: Buffer.alloc(900_000) })).status, 200);
  assert.equal((await go("PUT", `${ID(1)}/r${ID(7)}`, { cookie: guest, "x-base": "0", body: Buffer.alloc(200_000) })).status, 507);
  assert.equal((await go("DELETE", ID(1), { cookie, "x-kill": "falsch" })).status, 403);
  // still there after a restart
  const s2 = await start({ DATA_DIR: data });
  assert.equal((await (await fetch(`${s2.url}/api/room/${ID(1)}/${R}`)).text()), "seite");
  assert.equal((await go("DELETE", ID(1), { cookie: guest, "x-kill": "ende" })).status, 200);
  await wait();
  assert.ok(late.text.includes(`event: end\ndata: ${ID(1)} `), "niemand erfährt vom Ende");
  late.stop(), b.stop();
  assert.equal((await go("GET", ID(1) + "?since=0")).status, 404);
});

test("Freunde: Zettel einwerfen darf, wer den Briefkasten kennt, lesen nur der Besitzer", async () => {
  const { s, data, cookie } = await syncServer();
  const go = (method, id, { cookie: c = "", body, ...h } = {}) => fetch(`${s.url}/api/box/${id}`, { method, headers: { "sec-fetch-site": "same-origin", cookie: c, ...h }, body });
  const read = { "x-read": "lesen" };
  assert.equal((await go("PUT", ID(1), { cookie, "x-read": "kurz" })).status, 400);
  for (let i = 0; i < 2; i++) assert.equal((await go("PUT", ID(1), { cookie, "x-read": HASH("lesen") })).status, 200);
  assert.equal((await go("PUT", ID(1), { cookie, "x-read": HASH("fremd") })).status, 409, "übernommen");
  // knocking on a door that isn't there opens nothing
  const none = await go("GET", ID(9));
  assert.deepEqual([none.status, none.headers.get("set-cookie")], [404, null]);
  const pass = (await go("GET", ID(1))).headers.get("set-cookie").split(";")[0];
  assert.equal((await go("POST", ID(1), { cookie: pass, body: "eins" })).status, 200);
  assert.equal((await go("POST", ID(1), { cookie: pass, body: "zwei" })).status, 200);
  assert.equal((await go("POST", ID(1), { cookie: pass, body: "x".repeat(5000) })).status, 413);
  assert.equal((await go("POST", ID(1), { cookie: pass, body: "x", "sec-fetch-site": "cross-site" })).status, 403);
  for (const k of ["falsch", HASH("lesen")]) for (const [m, p] of [["GET", ID(1)], ["DELETE", ID(1) + "/1"], ["DELETE", ID(1)]]) assert.equal((await go(m, p, { cookie, "x-read": k })).status, 403, m + k);
  const list = async (srv = s) => (await (await fetch(`${srv.url}/api/box/${ID(1)}`, { headers: read })).json()).notes;
  assert.deepEqual((await list()).map((x) => Buffer.from(x.body, "base64").toString()), ["eins", "zwei"]);
  // only notes of the own box
  await go("PUT", ID(2), { cookie, "x-read": HASH("b") });
  assert.equal((await go("DELETE", ID(2) + "/1", { "x-read": "b" })).status, 200);
  assert.equal((await list()).length, 2);
  assert.equal((await go("DELETE", ID(1) + "/1", read)).status, 200);
  const s2 = await start({ DATA_DIR: data });
  assert.equal((await list(s2)).length, 1);
  // news that only count once take the place of the earlier ones
  for (const body of ["Woche 1", "Woche 2"]) assert.equal((await go("POST", ID(1), { cookie: pass, body, "x-slot": ID(4) })).status, 200);
  assert.equal((await go("POST", ID(1), { cookie: pass, body: "x", "x-slot": "kurz" })).status, 400);
  // how long ago it came, so nobody has to trust the clock of another device
  await new Promise((r) => setTimeout(r, 30));
  const ages = (await list()).map((x) => x.age);
  assert.ok(ages.every((x) => Number.isInteger(x) && x >= 25 && x < 60_000) && ages[0] >= ages[1], String(ages));
  const news = await list();
  assert.deepEqual(news.map((x) => Buffer.from(x.body, "base64").toString()), ["zwei", "Woche 2"]);
  assert.equal((await go("DELETE", `${ID(1)}/${news[1].n}`, read)).status, 200);
  const codes = [];
  for (let i = 0; i < 100; i++) codes.push((await go("POST", ID(1), { cookie: pass, body: "voll" })).status);
  assert.deepEqual([codes[98], codes[99]], [200, 507]);
  assert.equal((await go("DELETE", ID(1), read)).status, 200);
  assert.equal((await go("POST", ID(1), { cookie: pass, body: "x" })).status, 404);
});

test("Freunde: Neuigkeiten, die nur ersetzen, verbrauchen nicht das Kontingent für Zettel", async () => {
  const { s, cookie } = await syncServer();
  const go = (method, id, h, body) => fetch(`${s.url}/api/box/${id}`, { method, headers: { "sec-fetch-site": "same-origin", cookie, ...h }, body });
  assert.equal((await go("PUT", ID(1), { "x-read": HASH("lesen") })).status, 200);
  for (let i = 0; i < 650; i++) assert.equal((await go("POST", ID(1), { "x-slot": ID(4) }, "da")).status, 200, `Nummer ${i}`);
  assert.equal((await go("POST", ID(1), {}, "Heft")).status, 200, "für Hefte ist nichts mehr übrig");
  // new numbers take up room and count like every note
  let refused = 0;
  for (let i = 0; i < 650 && !refused; i++) {
    const slot = i.toString(16).padStart(32, "a");
    const r = await go("POST", ID(1), { "x-slot": slot }, "x");
    if (r.status === 429) refused = i;
    else if (r.status === 507) await go("DELETE", ID(1), { "x-read": "lesen" }), await go("PUT", ID(1), { "x-read": HASH("lesen") });
  }
  assert.ok(refused > 500, "neue Nummern umgehen die Grenze");
});

test("Benutzername: gehört nur einem, verrät keinen Briefkasten und lässt niemanden herein", async () => {
  const { s, data, cookie } = await syncServer();
  const at = (srv, path, method, { cookie: c = "", body, ...h } = {}) => fetch(`${srv.url}/api/${path}`, { method, headers: { "sec-fetch-site": "same-origin", cookie: c, ...h }, body });
  const box = (method, id, o) => at(s, `box/${id}`, method, o);
  const name = (method, n, o) => at(s, `name/${n}`, method, o);
  const KEY = (n) => Buffer.concat([Buffer.from([4]), Buffer.alloc(64, n)]);
  const own = (n, secret) => ({ "x-box": ID(n), "x-read": secret, body: KEY(n) });
  assert.equal((await box("PUT", ID(1), { cookie, "x-read": HASH("a") })).status, 200);
  // two people without an access code
  for (const n of [2, 3]) assert.equal((await box("PUT", ID(n), { "x-read": HASH("s" + n) })).status, 200);
  assert.equal((await name("PUT", "lena", own(1, "a"))).status, 200);
  assert.equal((await name("PUT", "lena", own(1, "a"))).status, 200, "noch einmal derselbe");
  assert.equal((await name("PUT", "lena", own(2, "s2"))).status, 409);
  assert.equal((await name("PUT", "mia", own(2, "falsch"))).status, 403);
  assert.equal((await name("PUT", "mia", own(7, "s7"))).status, 403, "ohne Briefkasten");
  assert.equal((await name("PUT", "mia", { ...own(2, "s2"), "sec-fetch-site": "cross-site" })).status, 403);
  for (const n of ["ab", "a..b", ".abc", "abc.", "a".repeat(16)]) assert.equal((await name("PUT", n, own(2, "s2"))).status, 400, n);
  for (const n of ["Mia", "m%C3%BCller", "a-b", ""]) assert.equal((await name("PUT", n, own(2, "s2"))).status, 404, n);
  for (const n of ["admin", "meganotes", "support1"]) assert.equal((await name("PUT", n, own(2, "s2"))).status, 409, n);
  assert.equal((await name("PUT", "mia", { ...own(2, "s2"), body: "kurz" })).status, 400);
  assert.equal((await name("PUT", "mia", own(2, "s2"))).status, 200);
  // whoever knows a name gets the public key, not the box, and no permission to send notebooks
  const r = await name("GET", "lena");
  assert.deepEqual([r.status, r.headers.get("set-cookie"), await r.json()], [200, null, { key: KEY(1).toString("base64") }]);
  assert.equal((await name("GET", "niemand")).status, 404);
  assert.equal((await name("POST", "lena", { body: "hallo", "sec-fetch-site": "cross-site" })).status, 403);
  const asked = await name("POST", "lena", { body: "hallo" });
  assert.deepEqual([asked.status, asked.headers.get("set-cookie")], [200, null]);
  assert.equal((await name("POST", "niemand", { body: "hallo" })).status, 404);
  const read = async (n, secret, c = "") => (await box("GET", ID(n), { cookie: c, "x-read": secret })).json();
  const got = await read(1, "a", cookie);
  assert.deepEqual([got.name, got.notes.map((x) => Buffer.from(x.body, "base64").toString())], ["lena", ["hallo"]]);
  // guests know their own box: that must not open anything either
  for (const id of [ID(2), ID(3)]) assert.equal((await box("GET", id)).headers.get("set-cookie"), null, "Gast lässt sich selbst herein");
  // Lena says yes and gives away her box; now the guest is in, and so is who the guest knows
  assert.equal((await box("POST", ID(2), { cookie, body: "ja" })).status, 200);
  const pass = (await box("GET", ID(1))).headers.get("set-cookie").split(";")[0];
  assert.equal((await read(2, "s2", pass)).name, "mia");
  assert.ok((await box("GET", ID(2))).headers.get("set-cookie"));
  assert.equal((await box("GET", ID(3))).headers.get("set-cookie"), null);
  // a full box of requests still takes notes from friends
  const codes = [];
  for (let i = 0; i < 20; i++) codes.push((await name("POST", "lena", { cookie, body: "x" })).status);
  assert.deepEqual([codes[18], codes[19]], [200, 507]);
  assert.equal((await box("POST", ID(1), { cookie: pass, body: "Heft" })).status, 200);
  // a new name; nobody else gets the old one, but its owner can take it back
  assert.equal((await name("PUT", "lena_2", own(1, "a"))).status, 200);
  assert.equal((await name("GET", "lena")).status, 404);
  assert.equal((await name("PUT", "lena", own(2, "s2"))).status, 409, "alter Name sofort frei");
  const s2 = await start({ DATA_DIR: data });
  assert.equal((await at(s2, "name/lena_2", "GET")).status, 200);
  assert.equal((await at(s2, "name/lena", "PUT", own(1, "a"))).status, 200);
  assert.equal((await at(s2, "name/lena_2", "GET")).status, 404);
  assert.equal((await at(s2, `box/${ID(1)}`, "DELETE", { "x-read": "a" })).status, 200);
  assert.equal((await at(s2, "name/lena", "GET")).status, 404);
  assert.equal((await at(s2, "name/lena", "PUT", own(2, "s2"))).status, 409);
  // trying out names is slowed down
  const tries = [];
  for (let i = 0; i < 95; i++) tries.push((await at(s2, "name/x" + i, "GET")).status);
  assert.equal(tries.at(-1), 429);
});

test("Empfehlungen: nur der Betreiber verwaltet, Besucher dürfen herein, gezählt werden nur Zahlen", async () => {
  const { s, data, cookie } = await syncServer();
  const go = (method, path, { cookie: c = "", body, ...h } = {}, srv = s) => fetch(`${srv.url}/api/${path}`, { method, headers: { "sec-fetch-site": "same-origin", cookie: c, ...h }, body: body && JSON.stringify(body) });
  const mine = { cookie, "x-owner": "a".repeat(30) };
  const mia = { name: "Mia lernt", title: "Mein Prüfungsset", heft: "0123456789ABCDEF" };
  assert.equal((await go("PUT", "partner/mia", { body: mia })).status, 401);
  assert.equal((await go("PUT", "partner/mia", { cookie, body: mia })).status, 400, "ohne Schlüssel");
  assert.equal((await go("PUT", "partner/mia", { ...mine, body: mia })).status, 200);
  assert.equal((await go("PUT", "partner/mia", { ...mine, body: mia, "sec-fetch-site": "cross-site" })).status, 403);
  // somebody else who knows the access code
  const other = { cookie, "x-owner": "b".repeat(30) };
  for (const [m, p, body] of [["GET", "partners"], ["PUT", "partner/mia", mia], ["DELETE", "partner/mia"], ["PUT", "about", { imprint: "x" }]]) assert.equal((await go(m, p, { ...other, body })).status, 403, m + p);
  for (const body of [{ name: "" }, { name: "x", heft: "kurz" }]) assert.equal((await go("PUT", "partner/tom", { ...mine, body })).status, 400);
  for (const p of ["partner/M", "partner/..%2f", "partner/mia/andere", "partner/"]) assert.equal((await go("GET", p)).status, 404, p);
  // a visitor is let in, a wrong name lets nobody in
  const r = await go("GET", "partner/mia");
  assert.deepEqual(await r.json(), mia);
  const pass = r.headers.get("set-cookie").split(";")[0];
  assert.equal((await (await go("GET", "status", { cookie: pass })).json()).maySend, true);
  assert.equal((await go("GET", "partner/niemand")).headers.get("set-cookie"), null);
  // … but isn't signed in
  assert.equal((await go("GET", "partners", { cookie: pass, "x-owner": "a".repeat(30) })).status, 401);
  for (const k of ["visit", "visit", "start", "stay"]) assert.equal((await go("POST", `partner/mia/${k}`)).status, 200);
  await go("POST", "partner/niemand/visit");
  const [p] = (await (await go("GET", "partners", mine)).json()).partners;
  assert.deepEqual([p.id, p.sums, p.days.length], ["mia", { visit: 2, start: 1, stay: 1 }, 3]);
  // a flood from one network counts for little
  await Promise.all(Array.from({ length: 80 }, () => go("POST", "partner/mia/visit")));
  assert.equal((await (await go("GET", "partners", mine)).json()).partners[0].sums.visit, 40);
  // nothing about the visitors is stored
  const { DatabaseSync } = await import("node:sqlite");
  const d = new DatabaseSync(join(data, "partners.db"), { readOnly: true });
  assert.deepEqual(Object.keys(d.prepare("SELECT * FROM counts").get()).sort(), ["day", "kind", "n", "partner"]);
  d.close();
  assert.equal((await go("PUT", "partner/mia", { ...mine, body: { ...mia, off: true } })).status, 200);
  assert.equal((await go("GET", "partner/mia")).status, 404);
  // the texts are public and stay over a restart; control characters don't
  assert.equal((await go("PUT", "about", { ...mine, body: { imprint: "Zeile 1\nZeile 2\u0007", privacy: "P" } })).status, 200);
  const s2 = await start({ DATA_DIR: data });
  assert.deepEqual(await (await go("GET", "about", {}, s2)).json(), { imprint: "Zeile 1\nZeile 2", privacy: "P" });
  assert.equal((await go("DELETE", "partner/mia", mine, s2)).status, 200);
  assert.equal((await (await go("GET", "partners", mine, s2)).json()).partners.length, 0);
});

test("Senden: ein Lernset bleibt lange, aber nicht von Gästen", async () => {
  const { s, cookie } = await syncServer();
  const put = (n, c, keep) => fetch(`${s.url}/api/share/${ID(n)}`, { method: "PUT", headers: { "sec-fetch-site": "same-origin", cookie: c, "x-kill": HASH("a"), ...(keep ? { "x-keep": "1" } : {}) }, body: "x" }).then((r) => r.json());
  const days = (x) => Math.round((x.until - Date.now()) / 86_400_000);
  assert.deepEqual([days(await put(1, cookie, false)), days(await put(2, cookie, true))], [30, 1000]);
  const guest = (await fetch(`${s.url}/api/share/${ID(1)}`)).headers.get("set-cookie").split(";")[0];
  assert.equal(days(await put(3, guest, true)), 30);
});

test("Das Abbild enthält alle Dateien des Servers", () => {
  const docker = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");
  for (const f of readdirSync(new URL(".", import.meta.url)).filter((x) => x.endsWith(".mjs") && !x.endsWith(".test.mjs"))) assert.ok(docker.includes(`server/${f}`), f + " fehlt im Dockerfile");
});

test("Freunde: ein Verzeichnis von früher bekommt die neuen Spalten", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { data, cookie } = await syncServer();
  const { rmSync } = await import("node:fs");
  const dir = join(data, "alt");
  mkdirSync(dir);
  const d = new DatabaseSync(join(dir, "boxes.db"));
  d.exec(`CREATE TABLE boxes (id TEXT PRIMARY KEY, read TEXT NOT NULL, day INTEGER NOT NULL) STRICT;
    CREATE TABLE notes (n INTEGER PRIMARY KEY AUTOINCREMENT, box TEXT NOT NULL, body BLOB NOT NULL, at INTEGER NOT NULL) STRICT;
    INSERT INTO boxes VALUES ('${ID(1)}', '${HASH("a")}', ${Math.floor(Date.now() / 86400000)});
    INSERT INTO notes (box, body, at) VALUES ('${ID(1)}', x'61', ${Date.now()});`);
  d.close();
  const s = await start({ DATA_DIR: dir });
  const r = await fetch(`${s.url}/api/box/${ID(1)}`, { headers: { "x-read": "a", cookie } });
  assert.deepEqual([r.status, (await r.json()).notes.length], [200, 1]);
  assert.ok((await fetch(`${s.url}/api/box/${ID(1)}`)).headers.get("set-cookie"), "alter Briefkasten zählt als Gast");
  rmSync(dir, { recursive: true, force: true });
});

test("Senden: fremde Seiten, falsche Namen, zu große und abgelaufene Hefte", async () => {
  const { s, data, go } = await shareServer();
  const kill = { "x-kill": HASH("a") };
  for (const m of ["PUT", "DELETE"]) assert.equal((await go(m, ID(1), { ...kill, "sec-fetch-site": "cross-site", ...(m === "PUT" ? { body: "x" } : {}) })).status, 403);
  for (const p of ["..%2fshares.db", "A".repeat(32), "abc", ID(1) + "/x", ""]) assert.equal((await go("GET", p)).status, 404, p);
  assert.equal((await go("PUT", ID(1), { body: "x" })).status, 400);
  assert.equal((await go("PUT", ID(1), { body: "", ...kill })).status, 400);
  assert.equal((await go("POST", ID(1), { body: "x", ...kill })).status, 405);
  assert.equal((await go("PUT", ID(1), { body: Buffer.alloc(61 * 1024 * 1024), ...kill }).catch(() => ({ status: 413 }))).status, 413);
  assert.equal(readdirSync(join(data, "shares")).length, 0);
  assert.equal((await go("PUT", ID(1), { body: "alt", ...kill })).status, 200);
  const { DatabaseSync } = await import("node:sqlite");
  const d = new DatabaseSync(join(data, "shares.db"));
  d.exec(`UPDATE shares SET until = ${Date.now() - 1}`);
  d.close();
  assert.equal((await go("GET", ID(1))).status, 404);
  assert.equal((await go("PUT", ID(2), { body: "neu", ...kill })).status, 200);
  assert.equal(readdirSync(join(data, "shares")).length, 1, "Abgelaufenes bleibt liegen");
  const closed = await start({ DATA_DIR: data, APP_CODE: "kurz" });
  assert.equal((await fetch(`${closed.url}/api/share/${ID(2)}`)).status, 503);
  const full = await shareServer({ KEEP_FREE_MB: "1e9" });
  assert.equal((await full.go("PUT", ID(1), { body: "x", ...kill })).status, 507);
});

test("Senden: Gäste füllen den Speicher nicht, große Hefte bleiben sparsam", async () => {
  const { s, go } = await shareServer({ SHARE_GUEST_MB: "120" });
  const kill = { "x-kill": HASH("a") };
  const body = Buffer.alloc(50 * 1024 * 1024, 7);
  assert.equal((await go("PUT", ID(1), { body, ...kill })).status, 200);
  const got = await go("GET", ID(1), { cookie: "" });
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(body));
  const pass = got.headers.get("set-cookie").split(";")[0];
  const codes = [];
  for (let i = 0; i < 3; i++) codes.push((await go("PUT", ID(10 + i), { cookie: pass, body, ...kill })).status);
  assert.deepEqual(codes, [200, 200, 507]);
  assert.equal((await go("PUT", ID(99), { body, ...kill })).status, 200, "kein Platz mehr für den Besitzer");
  const peak = +/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${s.c.pid}/status`, "utf8"))[1] / 1024;
  console.log(`# Senden Spitze ${Math.round(peak)} MB`);
  assert.ok(peak < 170, `zu viel Speicher: ${Math.round(peak)} MB`);
});

test("Lernraum ohne Zugangscode: klein, begrenzt, und lässt nirgends sonst herein", async () => {
  const { s, data, cookie } = await syncServer();
  const go = (method, path, { body, ...headers } = {}) => fetch(`${s.url}/api/room/${path}`, { method, body, headers: { "sec-fetch-site": "same-origin", ...headers } });
  const small = { "x-kill": HASH("ende"), "x-small": "1" };
  const put = (id, name, body, h = {}) => go("PUT", `${ID(id)}/r${ID(name)}`, { "x-base": "0", body, ...h }).then((r) => r.status);
  assert.equal((await go("POST", ID(1), { "x-kill": HASH("ende") })).status, 401, "ein gemeinsames Heft braucht den Code");
  assert.equal((await go("POST", ID(1), small)).status, 200);
  assert.equal(await put(1, 1, "Name"), 200);
  // everybody in it can give signs, but only small ones
  const say = (body) => go("POST", ID(1) + "/live", { "x-client": "aaaaaaaa", body }).then((r) => r.status);
  assert.deepEqual([await say("da"), await say("x".repeat(9000))], [200, 413]);
  // no way in to anything else, neither for whoever made it nor for guests
  const seen = await go("GET", ID(1) + "?since=0");
  assert.deepEqual([seen.status, seen.headers.get("set-cookie")], [200, null], "der Raum verschafft Zutritt");
  assert.equal((await go("PUT", ID(1) + "/push", { body: "{}" })).status, 401);
  // no space for a notebook, not even in many pieces or with entries that are empty
  assert.equal(await put(1, 2, Buffer.alloc(17 * 1024)), 507);
  const many = [];
  for (let i = 0; i < 10; i++) many.push(await put(1, 10 + i, i % 2 ? "x" : undefined, i % 2 ? {} : { "x-deleted": "1" }));
  assert.deepEqual([many[0], many.at(-2), many.at(-1)], [200, 507, 507]);
  // whoever has the code gets a real one, with the same request
  assert.equal((await go("POST", ID(2), { ...small, cookie })).status, 200);
  assert.equal(await put(2, 1, Buffer.alloc(100_000), { cookie }), 200);
  assert.equal(await put(2, 2, "x"), 401);
  // one network can't take all of them; those with the code still can
  const codes = [];
  for (let i = 0; i < 41; i++) codes.push((await go("POST", ID(100 + i), small)).status);
  assert.deepEqual([codes[38], codes[39], codes[40]], [200, 429, 429]);
  assert.equal((await go("POST", ID(200), { ...small, cookie })).status, 200);
  // guests leave lines for the others
  const lines = [];
  // the answers are kept: a line whose answer is thrown away is closed by Node sooner or later
  for (let i = 0; i < 251; i++) lines.push(await go("GET", `live?client=client-${1000 + i}&rooms=${ID(1)}`, { "fly-client-ip": `10.0.${i % 5}.1` }));
  assert.deepEqual([lines[249].status, lines[250].status], [200, 429]);
  assert.equal((await go("GET", `live?client=client-9999&rooms=${ID(1)}`, { cookie, "fly-client-ip": "10.0.9.1" })).status, 200);
  // unused ones go sooner than those of people with the code
  const gone = new Promise((r) => s.c.once("exit", r));
  s.c.kill("SIGTERM");
  await gone;
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(data, "rooms", "rooms.db"));
  db.prepare("UPDATE rooms SET day = day - 100").run();
  db.close();
  const s2 = await start({ DATA_DIR: data });
  const status = (id) => fetch(`${s2.url}/api/room/${ID(id)}?since=0`).then((r) => r.status);
  assert.deepEqual([await status(1), await status(2)], [404, 200]);
});

test("Gemeinsame Hefte: niemand kann den Server für alle anderen verstopfen", async () => {
  const { s, data, cookie } = await syncServer({ ROOMS_ALL_MB: "2" });
  const go = (method, path, { body, ...headers } = {}) => fetch(`${s.url}/api/room/${path}`, { method, body, headers: { cookie, "sec-fetch-site": "same-origin", ...headers } });
  const kill = { "x-kill": HASH("a") };
  // one network, many addresses
  const codes = [];
  for (let i = 0; i < 125; i++) codes.push((await go("POST", ID(100 + i), { ...kill, "fly-client-ip": `2a02:810:1:2:${i.toString(16)}::1` })).status);
  assert.deepEqual([codes.filter((c) => c === 200).length, codes.at(-1)], [120, 429]);
  assert.equal((await go("POST", ID(1), { ...kill, "fly-client-ip": "2a02:810:1:3::1" })).status, 200, "andere sind mit betroffen");
  assert.equal((await go("POST", ID(100), { ...kill, "fly-client-ip": "2a02:810:1:2::9" })).status, 200, "bestehende bleiben erreichbar");
  // all rooms together
  const MB = Buffer.alloc(900 * 1024);
  const put = (room, name, base = 0, body = MB) => go("PUT", `${ID(room)}/c${ID(name)}`, { body, "x-base": String(base) }).then((r) => r.status);
  assert.deepEqual([await put(100, 1), await put(101, 1), await put(102, 1)], [200, 200, 507]);
  assert.equal(await put(100, 1, 1, Buffer.from("klein")), 200, "ersetzen macht Platz");
  assert.equal(await put(102, 1), 200);
  assert.equal(await put(103, 1), 507);
  assert.equal((await go("DELETE", ID(102), { "x-kill": "a" })).status, 200);
  assert.equal(await put(103, 1), 200, "Löschen gibt den Platz nicht frei");
  // the live line: nobody holds one for nothing
  const none = await go("GET", `live?client=niemand-da&rooms=${ID(999)}`);
  assert.match(await none.text(), /event: end/);
  const lines = [];
  for (let i = 0; i < 121; i++) lines.push(await go("GET", `live?client=client-${1000 + i}&rooms=${ID(100 + (i % 3 === 2 ? 3 : i % 3))}`, { "fly-client-ip": "10.0.0.1" }));
  assert.deepEqual([lines[119].status, lines[120].status], [200, 429]);
  assert.equal((await go("GET", `live?client=client-9999&rooms=${ID(100)}`, { "fly-client-ip": "10.0.0.2" })).status, 200);
  // goes down at once although lines are open, and tidies up when it comes back
  const gone = new Promise((r) => s.c.once("exit", r));
  const before = Date.now();
  s.c.kill("SIGTERM");
  await gone;
  assert.ok(Date.now() - before < 3000, "hängt beim Beenden");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(data, "rooms", "rooms.db"));
  db.exec("UPDATE rooms SET day = day - 5");
  db.close();
  await start({ DATA_DIR: data, APP_CODE: "ein-guter-code-1" });
  const left = new DatabaseSync(join(data, "rooms", "rooms.db"));
  assert.deepEqual(left.prepare("SELECT id FROM rooms ORDER BY id").all().map((r) => r.id), [ID(100), ID(101), ID(103)].sort());
  left.close();
});

test("gibt als root gestartet alle Rechte ab", { skip: process.getuid?.() !== 0 }, async () => {
  const data = temp("mega-root-");
  const s = await start({ DATA_DIR: data, RUN_AS: "1000" });
  const status = readFileSync(`/proc/${s.c.pid}/status`, "utf8");
  assert.match(status, /Uid:\s+1000\s+1000\s+1000\s+1000/);
  assert.match(status, /Gid:\s+1000\s+1000\s+1000\s+1000/);
  assert.match(status, /CapEff:\s+0+\n/);
  assert.equal((await (await fetch(s.url + "/api/status")).json()).sync, true);
});

test("what guests hold says nothing about the access code", async () => {
  const { s, data, go } = await shareServer();
  await go("PUT", ID(7), { body: "heft", "x-kill": HASH("a") });
  const pass = (await go("GET", ID(7), { cookie: "" })).headers.get("set-cookie").split(";")[0];
  const [id, exp, mac] = pass.slice(pass.indexOf("=") + 1).split(".");
  const guess = createHash("sha256").update(`meganotes-session|${CODE}`).digest();
  assert.notEqual(createHmac("sha256", guess).update(`pass|${id}.${exp}`).digest("base64url"), mac);
  const key = statSync(join(data, "session.key"));
  assert.equal(key.size, 32);
  assert.equal(key.mode & 0o077, 0);
  // signed in once, signed in after a restart and from before there was the secret; not with another code
  const cookie = await login(s);
  const old = `x.${Date.now() + 1e6}`;
  const before = `mega=${old}.${createHmac("sha256", guess).update(old).digest("base64url")}`;
  const again = await start({ DATA_DIR: data });
  const other = await start({ DATA_DIR: data, APP_CODE: "ein ganz anderer Code" });
  const signedIn = async (at, cookie) => (await (await fetch(at.url + "/api/status", { headers: { cookie } })).json()).signedIn;
  assert.deepEqual([await signedIn(again, cookie), await signedIn(again, before), await signedIn(other, cookie), await signedIn(other, before)], [true, true, false, false]);
});
