// Several devices against a real server: do they end up the same, and is nothing lost?
//   npm run build   then   node tests/sync.cjs [part of a test name]
//   BROWSER=webkit uses the engine of Safari
const playwright = require("playwright");
const answer = require("./answer.cjs");
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const CODE = "test-zugangscode-123";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mega-sync-"));
const ok = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a).slice(0, 300)} statt ${JSON.stringify(b).slice(0, 300)}`);

const children = [];
const errors = [];
function server(data) {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [path.join(__dirname, "../../server/server.mjs")], {
      env: { PATH: process.env.PATH, PORT: "0", STATIC_DIR: path.join(__dirname, "../dist"), DATA_DIR: data, APP_CODE: CODE, INSECURE_COOKIE: "1" },
    });
    children.push(c);
    let log = "";
    const read = (d) => {
      log += d;
      const port = /port (\d+)/.exec(log)?.[1];
      if (port) resolve({ url: `http://localhost:${port}/`, c, data });
    };
    c.stdout.on("data", read);
    c.stderr.on("data", read);
    c.on("exit", () => reject(new Error(log)));
  });
}

/** A device: its own browser storage, already signed in. */
async function device(b, s, sync, guest = false) {
  // one sign-in for all: the server only allows a few
  s.cookie ??= fetch(s.url + "api/login", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ code: CODE }) }).then((r) => r.headers.get("set-cookie").split(";")[0].slice(5));
  const view = { viewport: { width: 1100, height: 760 } };
  // WebKit only stores files in a profile on disk, like the installed app
  const ctx = process.env.BROWSER ? await b.browserType().launchPersistentContext(fs.mkdtempSync(path.join(tmp, "profil-")), view) : await b.newContext(view);
  s.contexts.push(ctx);
  if (!guest) await ctx.addCookies([{ name: "mega", value: await s.cookie, url: s.url }]);
  const p = await ctx.newPage();
  // WebKit reports every request that a reload or going offline breaks off
  const broken = /^(Fetch API|EventSource) cannot load \S+\/(api|assets)\/\S+ due to access control checks|^Cache API operation failed: Context is stopped/;
  p.on("pageerror", (e) => broken.test(`${e.name}: ${e.message}`) || broken.test(e.message) || broken.test(e.stack) || errors.push((e.stack || `${e.name}: ${e.message}`).split("\n").slice(0, 6).join(" | ")));
  await answer(p, (_text, typed) => (typed && p.typing) || true);
  if (sync) await p.addInitScript((code) => localStorage.getItem("meganotes.sync.v1") ?? localStorage.setItem("meganotes.sync.v1", JSON.stringify({ code })), sync);
  await visit(p, s.url);
  // with content, so the storage is open: if WebKit doesn't open it, the app starts itself once more
  await p.waitForSelector(".library .empty-art, .library .nb-title, .library .folder-btn");
  return p;
}
/**
 * Opens an address. WebKit sometimes doesn't report a page as loaded for a long time although the app
 * has long been running: what counts is that the app is there. What it was waiting for is written down.
 */
async function visit(p, url) {
  const open = new Set();
  const began = (r) => open.add(r.url());
  const ended = (r) => open.delete(r.url());
  p.on("request", began).on("requestfinished", ended).on("requestfailed", ended);
  const t = Date.now();
  let loaded = false;
  void p.waitForEvent("load", { timeout: 60_000 }).then(() => (loaded = true), () => {});
  const state = () => p.evaluate(() => [document.readyState, performance.getEntriesByType("resource").map((e) => e.name.split("/").at(-1))]).catch((e) => e.message.slice(0, 80));
  try {
    await p.goto(url, { waitUntil: "commit" });
    await p.waitForSelector("#root > *", { state: "attached" });
  } catch (e) {
    throw new Error(`${e.message.split("\n")[0]}\n    offen: ${[...open].join(", ") || "nichts"}\n    Stand: ${JSON.stringify(await state())}`);
  }
  for (let i = 0; i < 20 && !loaded; i++) await new Promise((ok) => setTimeout(ok, 100));
  if (!loaded) console.log(`  (nach ${Date.now() - t} ms noch nicht fertig geladen, offen: ${[...open].join(", ") || "nichts"}, Stand: ${JSON.stringify(await state())})`);
  p.off("request", began).off("requestfinished", ended).off("requestfailed", ended);
}
/** Two devices sharing a sync that already exists. */
async function pair(b, s, n = 2) {
  const first = await device(b, s);
  await settings(first);
  await first.locator("button", { hasText: /^(Abgleich einschalten|Neu anfangen)$/ }).click();
  const code = (await first.locator("output").textContent()).replace(/-/g, "");
  await first.click("text=Fertig");
  const all = [first];
  while (all.length < n) all.push(await device(b, s, code));
  await settle(...all);
  return all;
}
/** Looks for post like when the app is opened, until what was sent has arrived. */
async function arrives(p, selector, state = "visible") {
  for (let i = 0; i < 25; i++) {
    await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    if (await p.waitForSelector(selector, { state, timeout: 1000 }).then(() => true, () => false)) return;
  }
  ok(false, `kommt nicht an: ${selector}`);
}
/** The same for conditions that aren't a selector: asks once a second for a while. */
const keepAsking = (p) =>
  p.evaluate(() => {
    const ask = () => document.dispatchEvent(new Event("visibilitychange"));
    ask();
    const t = setInterval(ask, 1000);
    setTimeout(() => clearInterval(t), 25_000);
  });
const settings = (p) => p.click(".lib-actions [aria-label=Einstellungen]");
const sync = (p) =>
  p.evaluate(async () => {
    const w = window.__sync;
    while (w.get().busy) await new Promise((r) => setTimeout(r, 20));
    await w.now();
    return w.get().problem;
  });
/** Everyone in turn until nothing is left to exchange. */
async function settle(...devices) {
  for (let i = 0; i < 3; i++) for (const p of devices) eq(await sync(p), null, "Abgleich meldet ein Problem");
}
const dump = (p) =>
  p.evaluate(async () => {
    const d = await window.__sync.db();
    const sorted = (l) => l.sort((a, b) => (a.id < b.id ? -1 : 1));
    return {
      notebooks: sorted(await d.getAll("notebooks")).map((n) => ({ id: n.id, title: n.title, pageIds: n.pageIds, folderId: n.folderId ?? null, trashed: !!n.trashedAt })),
      pages: sorted(await d.getAll("pages")).map((x) => ({ id: x.id, strokes: x.strokes.map((s) => s.id + ":" + s.color + ":" + [...s.points].flat().map(Math.fround).join()).sort(), items: (x.items ?? []).map((i) => i.id + (i.text ?? "")).sort() })),
      files: sorted(await d.getAll("files")).map((f) => f.id + ":" + f.data.size),
      cards: sorted(await d.getAll("cards")).map((c) => [c.id, c.front, c.reps, c.hint ?? ""]),
      folders: sorted(await d.getAll("folders")).map((f) => [f.id, f.name, f.parentId ?? null]),
      waiting: await d.count("outbox"),
    };
  });
async function equal(...devices) {
  // an open notebook saves its position a little later; an entry that is really stuck stays
  let all;
  for (let i = 0; i < 10; i++) {
    all = await Promise.all(devices.map(dump));
    if (all.every((x) => !x.waiting)) break;
    for (const p of devices) await sync(p);
    await devices[0].waitForTimeout(100 * i);
  }
  const stuck = await Promise.all(devices.map((p, i) => (all[i].waiting ? p.evaluate(async () => (await window.__sync.db()).getAllKeys("outbox")) : [])));
  eq(all.map((x) => x.waiting), devices.map(() => 0), `es wartet noch etwas (${stuck.flat()})`);
  const [first, ...rest] = all;
  for (const o of rest) for (const k of Object.keys(first)) eq(o[k], first[k], `Geräte sind verschieden (${k})`);
  return first;
}
const create = async (p, title) => {
  await p.click("text=Neues Notizbuch");
  await p.fill("input[placeholder=Titel]", title);
  await p.click("text=Erstellen");
  await p.waitForFunction(() => window.__engine?.pages.length > 0);
};
const openNb = async (p, title) => {
  await p.click(`[aria-label="${title} öffnen"] >> nth=0`);
  await p.waitForFunction(() => window.__engine?.pages.length > 0);
};
const library = async (p) => {
  await p.click("[aria-label='Zurück zur Bibliothek']");
  await p.waitForSelector(".library");
};
/** Really writes with the pen. */
const write = (p, x, y) =>
  p.evaluate(
    ([x, y]) => {
      const el = document.querySelectorAll(".canvas-host canvas")[1];
      const box = el.getBoundingClientRect();
      const send = (t, dx) => el.dispatchEvent(new PointerEvent("pointer" + t, { pointerId: 9, pointerType: "pen", pressure: 0.5, buttons: 1, clientX: box.left + x + dx, clientY: box.top + y + dx / 3, bubbles: true, cancelable: true }));
      send("down", 0);
      for (let i = 1; i < 12; i++) send("move", i * 5);
      send("up", 60);
    },
    [x, y],
  );
const strokes = (p, i = 0) => p.evaluate((i) => window.__engine.pages[i].strokes.length, i);
/**
 * Packets arrive, but with this probability the answer doesn't. In the page itself: WebKit doesn't
 * hand binary bodies to page.route, and not everything goes through it there. Stays after a reload;
 * 0 switches it off again. `cut`: "all" or a method that doesn't even leave the device.
 */
async function lose(p, share, cut = "") {
  const wrap = () => {
    if (window.__lost !== undefined) return;
    window.__lost = 0;
    const real = window.fetch;
    window.fetch = async (url, o) => {
      const cut = sessionStorage.getItem("cut");
      if (cut && /api\/(room|sync)\//.test(String(url)) && (cut === "all" || o?.method === cut)) throw new TypeError("Load failed");
      const r = await real(url, o);
      if (o?.method !== "PUT" || !/api\/(room|sync)\//.test(String(url)) || Math.random() >= Number(sessionStorage.getItem("lose") ?? 0)) return r;
      window.__lost++;
      throw new TypeError("Load failed");
    };
  };
  if (!p.lossy) await p.addInitScript(wrap);
  p.lossy = true;
  await p.evaluate(([x, y]) => (sessionStorage.setItem("lose", x), sessionStorage.setItem("cut", y)), [String(share), cut]);
  await p.evaluate(wrap);
}
const lost = (p) => p.evaluate(() => window.__lost);
/** p.waitForFunction doesn't wait for async conditions (a promise counts as true), so ask by hand. */
async function until(p, condition, what, ms = 20_000) {
  for (const end = Date.now() + ms; !(await p.evaluate(condition)); await p.waitForTimeout(100)) if (Date.now() > end) ok(false, `${what} (${ms / 1000} s gewartet)`);
}
/** Until everything on screen is in the database; a busy computer takes longer. */
const saved = async (p) => {
  await p.waitForTimeout(1100);
  await until(
    p,
    async () => {
      const d = await window.__sync?.db();
      const ids = (q) => q.strokes.map((s) => s.id).sort().join();
      for (const q of (d && window.__engine?.pages) ?? []) {
        const x = await d.get("pages", q.id);
        if (x && ids(x) !== ids(q)) return false;
      }
      return true;
    },
    "nicht gespeichert",
  );
};
const count = (p, n, i = 0) => p.waitForFunction(([i, n]) => window.__engine.pages[i].strokes.length === n, [i, n], { timeout: 15000 }).catch(async () => ok(false, `${await strokes(p, i)} statt ${n} Striche`));
/** Opens the notebook on screen for others and returns the link. */
async function together(p, name) {
  await p.click("[aria-label=Exportieren]");
  await p.click(".menu >> text=Gemeinsam schreiben");
  await p.fill("[aria-label='Dein Name']", name);
  await p.click(".dialog button:has-text('Weiter')");
  await p.click("text=Los geht’s");
  await p.waitForSelector("[aria-label='QR-Code zum Mitmachen']");
  const code = await p.evaluate(() => window.__rooms.views().values().next().value.code);
  await p.click(".dialog >> text=Fertig");
  return `${p.url().split("#")[0]}#projekt=${code}`;
}
async function roomSettle(...devices) {
  for (let i = 0; i < 2; i++)
    for (const p of devices)
      await p.evaluate(async () => {
        for (const id of window.__rooms.views().keys()) {
          while (window.__rooms.get(id).running) await new Promise((r) => setTimeout(r, 20));
          await window.__rooms.sync(id);
          const { problem } = window.__rooms.views().get(id) ?? {};
          if (problem) throw new Error("Gemeinsames Heft meldet: " + problem);
        }
      });
}
/** Sends the open notebook over the dialog and returns the link. */
async function sendLink(p) {
  await p.click("[aria-label=Exportieren]");
  await p.click(".menu >> text=Heft senden");
  await p.click(".send-way:has-text('Link')");
  const code = await p.locator(".link-code").textContent();
  ok(/^([0-9A-Z]{4}-){3}[0-9A-Z]{4}$/.test(code), "Code: " + code);
  await p.click(".dialog >> text=Fertig");
  return `${new URL("/", p.url()).href}#heft=${code}`;
}
async function receive(p, link, button) {
  await p.click(".library button:has-text('mpfangen')");
  await p.fill("[aria-label='Benutzername, Link oder Code']", link);
  await p.click(".dialog button:has-text('Weiter')");
  await p.click(`.dialog button:has-text('${button}')`);
  await p.waitForFunction(() => window.__engine?.pages.length > 0);
}
/** A film of a QR code for the pretended camera. */
function film(name, text) {
  const qrcode = require("qrcode-generator");
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount(),
    [w, h, k] = [640, 480, 8];
  const luma = Buffer.alloc(w * h, 210);
  const [x0, y0] = [(w - n * k) >> 1, (h - n * k) >> 1];
  for (let y = 0; y < n * k; y++) for (let x = 0; x < n * k; x++) if (q.isDark((y / k) | 0, (x / k) | 0)) luma[(y + y0) * w + x + x0] = 30;
  const frame = Buffer.concat([Buffer.from("FRAME\n"), luma, Buffer.alloc((w * h) / 2, 128)]);
  const f = path.join(tmp, name);
  fs.writeFileSync(f, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420jpeg\n`), frame, frame, frame]));
  return f;
}
/** All strokes of a notebook, page by page. */
const ink = (p) => p.evaluate(() => window.__engine.pages.map((x) => x.strokes.map((s) => s.id).sort()));
const eraseFirst = (p, i = 0) =>
  p.evaluate((i) => {
    const e = window.__engine;
    const pg = e.pages[i];
    e.pageUpdated({ ...pg, strokes: pg.strokes.slice(1), updatedAt: Date.now() });
    e.cb.onPageChanged(e.pages[i]);
    return pg.strokes[0].id;
  }, i);
const offline = (p, on) => p.context().setOffline(on);

const tests = {
  async "Einrichten über die Oberfläche, Inhalt kommt verschlüsselt an"(b, own) {
    const s = Object.assign(await server(fs.mkdtempSync(path.join(tmp, "erster-"))), { contexts: own.contexts });
    const a = await device(b, s);
    await a.context().clearCookies();
    await a.reload();
    await create(a, "Geheimes Heft");
    await write(a, 300, 300);
    await saved(a);
    await library(a);
    await settings(a);
    await a.fill("[aria-label=Zugangscode]", CODE);
    await a.click("button:has-text('Freischalten')");
    await a.click("button:has-text('Abgleich einschalten')");
    const code = await a.locator("output").textContent();
    ok(/^([0-9A-Z]{5}-){4}[0-9A-Z]{5}$/.test(code), "Geräte-Code: " + code);
    await a.waitForSelector("text=Alles abgeglichen");
    const c = await device(b, s);
    await settings(c);
    await c.fill("[aria-label=Geräte-Code]", "00000-00000-00000-00000-00000");
    await c.click("button:has-text('Verbinden')");
    await c.waitForSelector("text=gibt es keinen Abgleich");
    await c.fill("[aria-label=Geräte-Code]", code.toLowerCase().replace(/-/g, " "));
    await c.click("button:has-text('Verbinden')");
    await c.waitForSelector("text=Alles abgeglichen");
    await c.click("text=Fertig");
    await openNb(c, "Geheimes Heft");
    eq(await strokes(c), 1, "Schrift fehlt");
    await settle(a, c);
    await equal(a, c);
    // nothing readable on the server's disk
    const disk = fs.readdirSync(s.data, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name)).toString("latin1")).join();
    for (const word of ["Geheimes", "fountain", "notebooks", "pageIds", code.replace(/-/g, "")]) ok(!disk.includes(word), "lesbar auf dem Server: " + word);
  },

  async "Eigene Vorlage: auf dem zweiten Gerät da, beim Senden dabei"(b, s) {
    const [a, c] = await pair(b, s);
    const guest = await device(b, s, null, true);
    const { PDFDocument } = require("pdf-lib");
    const doc = await PDFDocument.create();
    doc.addPage([400, 500]).drawRectangle({ x: 100, y: 200, width: 200, height: 100 });
    await a.click("text=Neues Notizbuch");
    await a.fill("[placeholder=Titel]", "Protokoll");
    await a.click(".tpl-groups >> text=Eigene");
    await a.setInputFiles("[aria-label='Vorlage aus Datei']", { name: "Bogen.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) });
    await a.click(".tpl:has-text('Bogen')");
    await a.click("text=Erstellen");
    await a.waitForFunction(() => window.__engine?.pages.length === 1);
    await write(a, 300, 200);
    await saved(a);
    await settle(a, c);
    const drawn = (p) => p.evaluate(async () => {
      const e = window.__engine;
      const pdf = e.pages[0].pdf;
      const f = await (await window.__sync.db()).get("files", pdf.fileId);
      return [pdf.repeat, e.spare.pdf?.fileId === pdf.fileId, e.spare.width, f?.data.size > 200];
    });
    await openNb(c, "Protokoll");
    eq(await drawn(c), [true, true, 400, true], "zweites Gerät");
    await library(c);
    // the template itself, too; deleting it there leaves the notebook alone
    await c.click(".nb-new");
    await c.click(".menu >> text=Notizbuch");
    await c.click(".tpl-groups >> text=Eigene");
    await c.waitForSelector(".tpl:has-text('Bogen')");
    await c.click("text=Bearbeiten");
    await c.click(".tpl:has-text('Bogen')");
    await c.waitForSelector(".tpl:has-text('Bogen')", { state: "detached" });
    await c.click("text=Abbrechen");
    await settle(a, c);
    eq(await a.evaluate(async () => (await (await window.__sync.db()).getAll("elements")).length), 0, "Vorlage noch da");
    eq(await drawn(a), [true, true, 400, true], "Heft hat sein Papier verloren");
    await receive(guest, (await sendLink(a)).split("=")[1], "Öffnen");
    eq(await drawn(guest), [true, true, 400, true], "gesendetes Heft");
  },

  async "Einladung geöffnet, bevor das Heft beim Server ist: sie wartet darauf"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Referat");
    await write(a, 200, 200);
    await saved(a);
    // the room is there at once, the notebook only follows (held in the page: WebKit's service worker passes by p.route)
    await a.evaluate(() => {
      const real = window.fetch;
      const held = new Promise((ok) => (window.__go = ok));
      window.fetch = async (url, init) => {
        if (init?.method === "PUT" && /\/api\/room\//.test(String(url))) await held;
        return real(url, init);
      };
    });
    await c.addInitScript(() => {
      const real = window.fetch;
      window.__missing = 0;
      window.fetch = async (url, init) => {
        const r = await real(url, init);
        if (r.status === 404 && /\/api\/room\//.test(String(url))) window.__missing++;
        return r;
      };
    });
    const link = await together(a, "Jens");
    await c.goto("about:blank");
    await visit(c, link);
    // asked twice in vain: it goes on waiting
    await c.waitForFunction(() => window.__missing > 1 || document.querySelector(".dialog [role=alert]"));
    eq(await c.locator(".dialog [role=alert]").count(), 0, "Einladung gilt als beendet");
    await a.evaluate(() => window.__go());
    await c.fill("[aria-label='Dein Name']", "Peter");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 1);
  },

  async "Zoomfenster im gemeinsamen Heft: Striche gehen hin und her"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Referat");
    await write(a, 200, 200);
    await saved(a);
    const link = await together(a, "Jens");
    await c.goto("about:blank");
    await visit(c, link);
    await c.fill("[aria-label='Dein Name']", "Peter");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 1);
    await c.click("[aria-label='Mehr']");
    await c.click("text=Zoomfenster");
    await c.waitForFunction(() => window.__zoom?.pages[0]?.strokes.length === 1);
    await c.evaluate(() => {
      const el = document.querySelectorAll(".zoomwin canvas")[1];
      const r = el.getBoundingClientRect();
      const f = (t, x) => el.dispatchEvent(new PointerEvent("pointer" + t, { pointerId: 5, pointerType: "pen", pressure: t === "up" ? 0 : 0.5, buttons: t === "up" ? 0 : 1, clientX: r.x + x, clientY: r.y + 60, bubbles: true, cancelable: true }));
      f("down", 60);
      for (let x = 65; x < 160; x += 5) f("move", x);
      f("up", 160);
    });
    await count(a, 2);
    await write(a, 200, 300);
    await c.waitForFunction(() => window.__zoom.pages[0].strokes.length === 3 && window.__engine.pages[0].strokes.length === 3);
    // someone writes while this one rubs out: undoing brings back only what was rubbed out
    await c.click("[aria-label=Radierer]");
    await c.evaluate(() => {
      window.__zoom.tools = { ...window.__zoom.tools, eraserMode: "stroke" };
      const el = document.querySelectorAll(".zoomwin canvas")[1];
      const r = el.getBoundingClientRect();
      window.__rub = (t, x) => el.dispatchEvent(new PointerEvent("pointer" + t, { pointerId: 6, pointerType: "pen", pressure: t === "up" ? 0 : 0.5, buttons: t === "up" ? 0 : 1, clientX: r.x + x, clientY: r.y + 60, bubbles: true, cancelable: true }));
      window.__rub("down", 60);
      for (let x = 65; x < 160; x += 5) window.__rub("move", x);
    });
    await write(a, 200, 400);
    await a.waitForTimeout(1200);
    await c.evaluate(() => window.__rub("up", 160));
    await count(a, 3);
    await count(c, 3);
    const look = (p) => p.evaluate(() => JSON.stringify(window.__engine.pages[0].strokes.map((x) => x.id.slice(0, 4))));
    const had = await look(c);
    await c.click("[aria-label=Rückgängig]");
    const got = await look(c);
    await count(a, 4).catch(async (e) => ok(false, `${e.message}: ${had} → ${got}, jetzt ${await look(c)} und ${await look(a)}`));
    await roomSettle(a, c);
  },

  async "Gelöscht hat jemand anderes: die Seite lässt sich zurückholen"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Referat");
    await write(a, 200, 200);
    await a.click("[aria-label='Mehr']");
    await a.click("text=Seite danach einfügen");
    await a.waitForFunction(() => window.__engine.pages.length === 2);
    await saved(a);
    const link = await together(a, "Jens");
    await c.goto("about:blank");
    await visit(c, link);
    await c.fill("[aria-label='Dein Name']", "Peter");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages.length === 2 && window.__engine.pages[0].strokes.length === 1);
    await roomSettle(a, c);
    await c.click("[aria-label='Mehr']");
    await c.click(".menu >> text=Seite löschen");
    await a.waitForFunction(() => window.__engine.pages.length === 1 && !window.__engine.pages[0].strokes.length);
    if (!(await a.isVisible(".page-sidebar >> text=Übersicht"))) await a.click("[aria-label=Seitenübersicht]");
    await a.click(".page-sidebar >> text=Übersicht");
    await a.click("[aria-label='Gelöschte Seite 1']");
    await a.click("text=Wiederherstellen");
    for (const p of [a, c]) await p.waitForFunction(() => window.__engine.pages.length === 2 && window.__engine.pages[0].strokes.length === 1);
    await roomSettle(a, c);
  },

  async "Geleert hat jemand anderes: der frühere Stand kommt für alle zurück"(b, s) {
    const [a, c] = await pair(b, s);
    await create(a, "Physik");
    for (let i = 0; i < 6; i++) await write(a, 200, 200 + i * 40);
    await saved(a);
    await settle(a, c);
    await openNb(c, "Physik");
    await count(c, 6);
    await c.click("[aria-label='Mehr']");
    await c.click(".menu >> text=Seite leeren");
    await saved(c);
    await settle(c, a);
    await count(a, 0);
    // something new in the meantime must not get in the way
    await write(c, 200, 600);
    await saved(c);
    await settle(c, a);
    await count(a, 1);
    await a.click("[aria-label='Mehr']");
    await a.click(".menu >> text=Frühere Stände");
    await a.click(".dialog >> text=Zurückholen");
    await count(a, 6);
    await saved(a);
    await settle(a, c);
    await count(c, 6);
    await equal(a, c);
  },

  async "Beide schreiben offline auf dieselbe Seite, beide Hefte offen"(b, s) {
    const [a, c] = await pair(b, s);
    await create(a, "Analysis");
    await write(a, 300, 200);
    await saved(a);
    await settle(a, c);
    await openNb(c, "Analysis");
    eq(await strokes(c), 1, "erster Strich");
    await Promise.all([offline(a, true), offline(c, true)]);
    await write(a, 300, 300);
    await write(a, 300, 340);
    await write(c, 300, 400);
    await Promise.all([saved(a), saved(c)]);
    eq(await sync(a), "offline", "offline nicht erkannt");
    await Promise.all([offline(a, false), offline(c, false)]);
    await settle(a, c);
    eq([await strokes(a), await strokes(c)], [4, 4], "Striche nach dem Zusammenführen");
    await equal(a, c);
    // written while changes arrive, before anything is saved
    await write(a, 300, 440);
    await saved(a);
    await sync(a);
    const arriving = sync(c);
    for (let i = 0; i < 6; i++) await write(c, 500, 200 + i * 30);
    await arriving;
    await saved(c);
    await settle(c, a);
    eq([await strokes(a), await strokes(c)], [11, 11], "Striche beim Schreiben während des Abgleichs");
    // undo must not take away what the other device wrote
    await write(c, 700, 300);
    await saved(c);
    await settle(c, a);
    await a.keyboard.press("Control+z");
    await saved(a);
    await settle(a, c);
    ok((await strokes(c)) >= 11, "Rückgängig löscht Fremdes");
    // moving on one device, colouring on the other
    await equal(a, c);
  },

  async "Beide schreiben offline auf der wartenden nächsten Seite weiter"(b, s) {
    const [a, c] = await pair(b, s);
    await create(a, "Fluss");
    await write(a, 300, 300);
    await saved(a);
    await settle(a, c);
    await openNb(c, "Fluss");
    await Promise.all([offline(a, true), offline(c, true)]);
    for (const p of [a, c]) {
      await p.evaluate(() => window.__engine.scrollToPage(1));
      await p.waitForTimeout(100);
      await write(p, 300, 300);
      await saved(p);
    }
    await Promise.all([offline(a, false), offline(c, false)]);
    await settle(a, c);
    // neither page is lost, and both notebooks show the same
    const d = await equal(a, c);
    eq([d.notebooks[0].pageIds.length, d.pages.map((x) => x.strokes.length)], [3, [1, 1, 1]], "Seiten");
    for (const p of [a, c]) {
      eq(await p.evaluate(() => window.__engine.pages.map((x) => x.id)), d.notebooks[0].pageIds, "offenes Heft");
      ok(await p.evaluate(() => window.__engine.spare), "keine nächste Seite mehr");
    }
  },

  async "Seiten: hinzufügen, verschieben, löschen gleichzeitig"(b, s) {
    const [a, c] = await pair(b, s);
    await create(a, "Seiten");
    for (let i = 0; i < 3; i++) await a.click(".sidebar-add");
    await a.waitForFunction(() => window.__engine.pages.length === 4);
    await saved(a);
    await settle(a, c);
    await openNb(c, "Seiten");
    const [p1, p2, p3, p4] = await a.evaluate(() => window.__engine.pages.map((p) => p.id));
    await Promise.all([offline(a, true), offline(c, true)]);
    const menu = async (p, i, item) => {
      await p.click(`[aria-label="Seite ${i + 1}"]`);
      await p.click(`[aria-label="Optionen für Seite ${i + 1}"]`);
      await p.click(`.menu >> text="${item}"`);
    };
    await menu(a, 1, "Löschen");
    await menu(c, 3, "Nach oben");
    await c.click(".sidebar-add");
    await c.waitForFunction(() => window.__engine.pages.length === 5);
    await Promise.all([saved(a), saved(c)]);
    await Promise.all([offline(a, false), offline(c, false)]);
    await settle(a, c);
    const ids = await a.evaluate(() => window.__engine.pages.map((p) => p.id));
    eq(await c.evaluate(() => window.__engine.pages.map((p) => p.id)), ids, "Reihenfolge in der offenen App");
    eq(ids.slice(0, 3), [p1, p4, p3], "Reihenfolge");
    eq([ids.length, ids.includes(p2)], [4, false], "Anzahl");
    await equal(a, c);
  },

  async "Gelöscht und gleichzeitig bearbeitet: die Seite bleibt"(b, s) {
    const [a, c] = await pair(b, s);
    await create(a, "Rettung");
    await a.click(".sidebar-add");
    await a.waitForFunction(() => window.__engine.pages.length === 2);
    await saved(a);
    await library(a); // the database is changed directly below, not through the open notebook
    await settle(a, c);
    for (const first of [a, c]) {
      const second = first === a ? c : a;
      const id = await first.evaluate(async () => {
        const d = await window.__sync.db();
        const n = (await d.getAll("notebooks"))[0];
        const id = n.pageIds.at(-1);
        await d.delete("pages", id);
        await d.put("notebooks", { ...n, pageIds: n.pageIds.filter((x) => x !== id), updatedAt: Date.now() });
        return id;
      });
      await second.evaluate(async (id) => {
        const d = await window.__sync.db();
        const p = await d.get("pages", id);
        await d.put("pages", { ...p, updatedAt: Date.now(), strokes: [...p.strokes, { id: "wichtig" + Math.random(), kind: "pen", color: "#111111", size: 2, points: new Float32Array([1, 2, 0.5, 9, 9, 0.5]) }] });
      }, id);
      await settle(a, c);
      const d = await equal(a, c);
      ok(d.notebooks[0].pageIds.includes(id) && d.pages.some((p) => p.id === id && p.strokes.some((x) => x.startsWith("wichtig"))), "bearbeitete Seite verloren");
    }
  },

  async "Große Datei in Stücken, Abbruch, gemeinsames PDF, endgültig löschen"(b, s) {
    const [a, c] = await pair(b, s);
    const make = (p) =>
      p.evaluate(async () => {
        const d = await window.__sync.db();
        const bytes = new Uint8Array(11e6);
        for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, Math.min(bytes.length, i + 65536)));
        await d.put("files", { id: "pdf1", name: "Skript.pdf", type: "application/pdf", data: new Blob([bytes], { type: "application/pdf" }) });
        const page = (id, notebookId) => ({ id, notebookId, width: 500, height: 700, template: "blank", paper: "#ffffff", strokes: [], updatedAt: 1, pdf: { fileId: "pdf1", pageIndex: 0 } });
        await d.put("pages", page("q1", "n1"));
        await d.put("notebooks", { id: "n1", title: "Skript", cover: "#2f4b7c", pageIds: ["q1"], createdAt: 1, updatedAt: 1 });
      });
    const digest = (p) =>
      p.evaluate(async () => {
        const f = await (await window.__sync.db()).get("files", "pdf1");
        return f ? f.data.type + [...new Uint8Array(await crypto.subtle.digest("SHA-256", await f.data.arrayBuffer()))].join() : null;
      });
    // the connection breaks after the first piece
    // (inside the page: WebKit does not show Playwright requests of pages with a service worker)
    await a.evaluate(() => {
      const real = window.fetch;
      window.net = { sent: 0, broken: true };
      window.fetch = (url, init) => {
        if (init?.method !== "PUT") return real(url, init);
        if (window.net.broken && window.net.sent === 1) return Promise.reject(new TypeError("Load failed"));
        window.net.sent++;
        return real(url, init);
      };
    });
    const sent = () => a.evaluate(() => window.net.sent);
    await make(a);
    const result = await sync(a);
    eq([result, await sent()], ["offline", 1], "Abbruch: Ergebnis und Pakete davor");
    ok((await dump(a)).waiting > 0, "nach dem Abbruch vergessen");
    await a.evaluate(() => (window.net.broken = false));
    await settle(a, c);
    // three pieces, the file itself, the page and the notebook, each only once
    eq(await sent(), 6, "Pakete insgesamt");
    eq(await digest(c), await digest(a), "Datei verändert");
    // c copies the page into another notebook while a deletes the original for good
    await c.evaluate(async () => {
      const d = await window.__sync.db();
      await d.put("pages", { ...(await d.get("pages", "q1")), id: "q2", notebookId: "n2" });
      await d.put("notebooks", { id: "n2", title: "Kopie", cover: "#2f4b7c", pageIds: ["q2"], createdAt: 2, updatedAt: 2 });
    });
    await a.evaluate(async () => window.__sync.deleteNotebook(await (await window.__sync.db()).get("notebooks", "n1")));
    await settle(a, c);
    let d = await equal(a, c);
    eq([d.notebooks.map((n) => n.id), d.files.length], [["n2"], 1], "gemeinsames PDF");
    ok((await digest(a)) && (await digest(a)) === (await digest(c)), "PDF der Kopie fehlt");
    await c.evaluate(async () => window.__sync.deleteNotebook(await (await window.__sync.db()).get("notebooks", "n2")));
    await settle(c, a);
    d = await equal(a, c);
    eq([d.notebooks.length, d.pages.length, d.files.length], [0, 0, 0], "Reste");
  },

  async "Server gelöscht, zurückgesetzt, Abgleich beendet"(b, own) {
    const s = Object.assign(await server(fs.mkdtempSync(path.join(tmp, "eigen-"))), { contexts: own.contexts });
    const [a, c] = await pair(b, s);
    await create(a, "Bleibt");
    await write(a, 300, 300);
    await saved(a);
    await settle(a, c);
    // the server comes back with yesterday's data
    const copy = path.join(tmp, "gestern" + Math.random());
    s.c.removeAllListeners("exit");
    const stop = new Promise((r) => s.c.once("exit", r));
    s.c.kill();
    await stop;
    fs.cpSync(s.data, copy, { recursive: true });
    const port = new URL(s.url).port;
    const restart = async (data) => {
      const c = spawn(process.execPath, [path.join(__dirname, "../../server/server.mjs")], { env: { PATH: process.env.PATH, PORT: port, STATIC_DIR: path.join(__dirname, "../dist"), DATA_DIR: data, APP_CODE: CODE, INSECURE_COOKIE: "1" } });
      children.push(c);
      await new Promise((r) => c.stdout.once("data", r));
      return c;
    };
    let srv = await restart(s.data);
    await write(a, 300, 360);
    await saved(a);
    await settle(a, c);
    const over = new Promise((r) => srv.once("exit", r));
    srv.kill();
    await over;
    srv = await restart(copy);
    await settle(a, c);
    eq((await equal(a, c)).pages[0].strokes.length, 2, "nach dem Zurücksetzen");
    // one device ends it for all
    await library(a);
    await settings(a);
    await a.click("text=Abgleich beenden");
    await a.click("text=Überall, Serverdaten löschen");
    await a.waitForSelector("text=Abgleich einschalten");
    eq(fs.readdirSync(path.join(copy, "packets")).length, 0, "Reste auf dem Server");
    eq(await sync(c), "gone", "Löschen nicht erkannt");
    eq((await dump(c)).pages[0].strokes.length, 2, "Heft auf dem Gerät weg");
    await settings(c);
    await c.click("button:has-text('Neu hochladen')");
    await c.waitForSelector("text=Alles abgeglichen");
    ok(fs.readdirSync(path.join(copy, "packets")).length > 0, "nicht wieder hochgeladen");
  },

  async "Seite gelöscht, während ein anderes Gerät darauf schreibt: die Schrift bleibt im Heft"(b, s) {
    const [a, c] = await pair(b, s);
    await a.evaluate(async () => {
      const d = await window.__sync.db();
      for (const id of ["p1", "p2"]) await d.put("pages", { id, notebookId: "n", width: 500, height: 700, template: "blank", paper: "#ffffff", strokes: [], updatedAt: 1 });
      await d.put("notebooks", { id: "n", title: "Mathe", cover: "#2f4b7c", pageIds: ["p1", "p2"], createdAt: 1, updatedAt: 1 });
    });
    await settle(a, c);
    await a.evaluate(async () => {
      const d = await window.__sync.db();
      await d.put("notebooks", { ...(await d.get("notebooks", "n")), pageIds: ["p1"], updatedAt: 2 });
      await d.delete("pages", "p2");
    });
    await c.evaluate(async () => {
      const d = await window.__sync.db();
      await d.put("pages", { ...(await d.get("pages", "p2")), updatedAt: 2, strokes: [{ id: "s", kind: "pen", color: "#111111", size: 2, points: new Float32Array([1, 2, 0.5, 30, 40, 0.5]) }] });
    });
    // the first device gets through with one of its two changes, then the connection is slow
    await a.evaluate(() => {
      const real = window.fetch;
      const wait = new Promise((r) => (window.__go = r));
      window.__sent = 0;
      window.fetch = async (...x) => {
        if (x[1]?.method === "PUT" && ++window.__sent > 1) await wait;
        return real(...x);
      };
    });
    const slow = sync(a);
    await a.waitForFunction(() => window.__sent > 1);
    eq(await sync(c), null, "Abgleich dazwischen");
    await a.evaluate(() => window.__go());
    await slow;
    await settle(a, c);
    const d = await equal(a, c);
    eq(d.notebooks[0].pageIds, ["p1", "p2"], "Seite steht nicht im Heft");
    eq(d.pages[1].strokes.length, 1, "Schrift");
  },

  async "Zufall: drei Geräte ändern alles durcheinander und enden gleich"(b, s) {
    const devices = await pair(b, s, 3);
    let seed = Number(process.env.SEED ?? 7);
    const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor((seed / 2147483648) * n));
    const act = (p, r, tag) =>
      p.evaluate(
        async ([r, tag]) => {
          const d = await window.__sync.db();
          const pick = (l, k) => l[k % l.length];
          const nbs = await d.getAll("notebooks"),
            pages = await d.getAll("pages");
          const page = (nb) => ({ id: "p" + tag, notebookId: nb, width: 500, height: 700, template: "blank", paper: "#ffffff", strokes: [], updatedAt: Date.now() });
          const now = Date.now();
          if (!nbs.length || r[0] === 0) {
            await d.put("pages", page("n" + tag));
            await d.put("notebooks", { id: "n" + tag, title: tag, cover: "#2f4b7c", pageIds: ["p" + tag], createdAt: now, updatedAt: now });
          } else if (r[0] === 1) {
            const n = pick(nbs, r[1]);
            await d.put("pages", page(n.id));
            await d.put("notebooks", { ...n, pageIds: n.pageIds.toSpliced(r[2] % (n.pageIds.length + 1), 0, "p" + tag), updatedAt: now });
          } else if (r[0] === 2) {
            const n = pick(nbs, r[1]);
            await d.put("notebooks", { ...n, title: "T" + tag, updatedAt: now });
          } else if (r[0] === 3) {
            const n = pick(nbs, r[1]);
            if (n.pageIds.length > 1) {
              const id = pick(n.pageIds, r[2]);
              await d.put("notebooks", { ...n, pageIds: n.pageIds.filter((x) => x !== id), updatedAt: now });
              await d.delete("pages", id);
            }
          } else if (r[0] === 4) {
            const n = pick(nbs, r[1]);
            await d.put("notebooks", { ...n, pageIds: [...n.pageIds].reverse(), updatedAt: now });
          } else if (r[0] === 5) await d.put("cards", { id: "c" + (r[1] % 4), notebookId: nbs[0].id, front: tag, back: "", createdAt: 1, due: now, interval: 1, ease: 2.5, reps: r[2] % 5 });
          else if (r[0] === 6) await d.put("folders", { id: "f" + (r[1] % 3), name: tag, createdAt: 1, parentId: r[2] % 2 ? "f" + (r[2] % 3) : null });
          else if (r[0] === 7 && r[1] % 4 === 0) await window.__sync.deleteNotebook(pick(nbs, r[2]));
          else if (pages.length) {
            const p = pick(pages, r[1]);
            const st = p.strokes.slice();
            if (r[2] % 3 === 0 && st.length) st.splice(r[3] % st.length, 1);
            else if (r[2] % 3 === 1 && st.length) st[r[3] % st.length] = { ...st[r[3] % st.length], color: "#" + String(100000 + r[3]) };
            else st.push({ id: "s" + tag, kind: "pen", color: "#111111", size: 2, points: new Float32Array([r[1], r[2], 0.5, r[3], 1.1, 0.7]) });
            await d.put("pages", { ...p, strokes: st, updatedAt: now });
          }
        },
        [r, tag],
      );
    for (let round = 0; round < 12; round++) {
      await Promise.all(
        devices.map(async (p, k) => {
          const plan = Array.from({ length: 6 }, () => [rnd(12), rnd(1000), rnd(1000), rnd(1000)]);
          const wait = rnd(3);
          for (const [i, r] of plan.entries()) await act(p, r, `${"abc"[k]}${round}_${i}`);
          if (wait) await sync(p); // sometimes a device misses a round
        }),
      );
    }
    await settle(...devices);
    const d = await equal(...devices);
    const there = new Set(d.pages.map((p) => p.id));
    for (const n of d.notebooks) for (const id of n.pageIds) ok(there.has(id), `Heft ${n.id} nennt die fehlende Seite ${id}`);
    const listed = new Set(d.notebooks.flatMap((n) => n.pageIds));
    for (const p of d.pages) ok(listed.has(p.id), `Seite ${p.id} gehört zu keinem Heft`);
    ok(d.pages.length > 5, "zu wenig passiert");
  },

  async "Senden: ein Übungsblatt geht reihum und kommt vollständig zurück"(b, s) {
    // only the first one has an access code
    const [a, c, d] = await Promise.all([device(b, s), device(b, s, null, true), device(b, s, null, true)]);
    await create(a, "Übung 3");
    await write(a, 300, 200);
    await write(a, 300, 240);
    await a.evaluate(() => {
      const e = window.__engine;
      e.pageUpdated({ ...e.pages[0], marks: [{ id: "m", kind: "hint", text: "nur für mich", x: 0, y: 0, w: 1, h: 1 }] });
      e.cb.onPageChanged(e.pages[0]);
    });
    await saved(a);
    const first = await sendLink(a);
    // opened as a link, in a browser that has never seen Meganotes
    await c.goto("about:blank");
    await visit(c, first);
    await c.click(".dialog button:has-text('Öffnen')");
    await c.waitForFunction(() => window.__engine?.pages.length > 0);
    ok(!c.url().includes("heft="), "Schlüssel bleibt in der Adresse");
    eq(await ink(c), await ink(a), "Striche kommen nicht an");
    const got = await c.evaluate(() => JSON.stringify(window.__engine.pages[0]));
    ok(!got.includes("nur für mich") && !/"t":/.test(got), "Persönliches mitgeschickt");
    // the third one starts from the same version at the same time
    await receive(d, first.split("=")[1].toLowerCase().replace(/-/g, " "), "Öffnen");
    // the second one corrects something, goes on and passes it back without a code
    const wrong = await eraseFirst(c);
    await write(c, 300, 300);
    await c.click("[aria-label='Seite hinzufügen']");
    await c.waitForFunction(() => window.__engine.pages.length === 2);
    await write(c, 300, 340);
    await saved(c);
    const second = await sendLink(c);
    // meanwhile the first one has written on, too; the notebook stays open
    await write(a, 300, 400);
    await saved(a);
    await library(a);
    await receive(a, second, "zusammenführen");
    const now = await ink(a);
    ok(!now.flat().includes(wrong), "Wegradiertes ist wieder da");
    eq(now.map((x) => x.length), [3, 1], "nach dem Zusammenführen");
    eq(await a.evaluate(() => [window.__engine.pages[0].marks.length, window.__engine.pages[0].strokes.filter((x) => x.t).length]), [1, 2], "eigene Notizen und Zeiten");
    // the third one knows nothing of the second
    await write(d, 500, 500);
    await saved(d);
    const third = await sendLink(d);
    await library(a);
    await receive(a, third, "zusammenführen");
    eq((await ink(a)).map((x) => x.length), [4, 1], "dritte Person");
    ok(!(await ink(a)).flat().includes(wrong), "Wegradiertes kommt über Umwege zurück");
    // the same link once more changes nothing
    const before = await ink(a);
    await library(a);
    await receive(a, second, "zusammenführen");
    eq(await ink(a), before, "zweimal derselbe Link");
    // … and everybody gets the final version
    await saved(a);
    const last = await sendLink(a);
    for (const p of [c, d]) {
      await library(p);
      await receive(p, last, "zusammenführen");
      eq((await ink(p)).map((x) => x.sort()), await ink(a), "Endfassung");
      await p.waitForTimeout(50);
      await library(p);
      await p.waitForSelector(".nb-title:has-text('Übung 3')");
      eq(await p.locator(".nb-title:has-text('Übung 3')").count(), 1, "Heft doppelt");
    }
    await receive(d, last, "Als eigenes Heft");
    await write(d, 600, 600);
    await saved(d);
    await library(d);
    const books = (await dump(d)).notebooks;
    eq([books.length, new Set(books.flatMap((n) => n.pageIds)).size], [2, 4], "eigene Kopie teilt sich Seiten");
  },

  async "Gemeinsam: einladen, zusammen schreiben, sehen wer da ist"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Referat");
    await write(a, 200, 200);
    await a.evaluate(() => window.__engine.pages.length);
    await saved(a);
    const link = await together(a, "Jens");
    await c.goto("about:blank");
    await visit(c, link);
    await c.waitForSelector(".heft-head:has-text('Referat')");
    await c.fill("[aria-label='Dein Name']", "Peter");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 1);
    await a.waitForSelector(".room-news:has-text('Peter')");
    await a.waitForSelector("[aria-label*='Peter ist da']");
    await c.waitForSelector("[aria-label*='Jens ist da']");
    // appears at once, long before anything is saved
    const t = Date.now();
    await write(c, 200, 300);
    await count(a, 2);
    if (!process.env.BROWSER) ok(Date.now() - t < 1500, `Strich erst nach ${Date.now() - t} ms da`);
    await a.waitForSelector("[aria-label*='Peter schreibt gerade']");
    // both at the same time
    await Promise.all([write(a, 200, 400), write(c, 200, 500)]);
    await Promise.all([count(a, 4), count(c, 4)]);
    // undoing takes back the own stroke, never the others'
    await a.click("[aria-label=Rückgängig]");
    await Promise.all([count(a, 3), count(c, 3)]);
    const ys = (p) => p.evaluate(() => window.__engine.pages[0].strokes.map((x) => Math.round(x.points[0][1])).sort((x, y) => x - y));
    // A packet from before may still bring it back for about a second; the next one takes it away
    // for good. That one can only be sent once undoing has been saved.
    await saved(a);
    await roomSettle(a, c, a);
    eq([(await ys(a)).length, await ys(c)], [3, await ys(a)], "verschiedene Striche");
    await a.click("[aria-label=Wiederholen]");
    await Promise.all([count(a, 4), count(c, 4)]);
    // written and taken back before it was saved: no ghost stays
    await write(c, 200, 600);
    await c.click("[aria-label=Rückgängig]");
    await c.waitForTimeout(1500);
    await roomSettle(a, c);
    eq([await strokes(a), await strokes(c)], [4, 4], "zurückgenommener Strich ist noch da");
    // the news that it was taken back is faster than the stroke, or gets lost for good
    const [first, ghost] = await a.evaluate(async () => {
      const page = window.__engine.pages[0];
      const raw = (id) => ({ ...page.strokes[0], id, points: [...page.strokes[0].points].map((q) => [...q]) });
      const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
      await r.unink(page.id, new Set(["zuerst-weg"]));
      await r.ink(page.id, raw("zuerst-weg"));
      const first = window.__engine.pages[0].strokes.length;
      await r.ink(page.id, raw("nie-bestaetigt"));
      return [first, window.__engine.pages[0].strokes.length];
    });
    eq([first, ghost], [4, 5], "Rücknahme vor dem Strich");
    await a.reload();
    await a.waitForFunction(() => window.__engine?.pages.length);
    await count(a, 5);
    await a.waitForFunction(() => window.__rooms.views().size);
    await a.evaluate(async () => {
      const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
      await r.ready;
      for (const x of r.pending.values()) x.at -= 61_000;
      r.beat();
    });
    await count(a, 4);
    await roomSettle(a, c);
    eq([await strokes(a), await strokes(c)], [4, 4], "unbestätigter Strich ist noch da");
    // real strokes stay, no matter in whose packet they travelled
    await Promise.all([a, c].map((p) =>
      p.evaluate(async () => {
        const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
        for (const x of r.pending.values()) x.at -= 61_000;
        await r.expire();
      }),
    ));
    await roomSettle(a, c);
    eq([await strokes(a), await strokes(c)], [4, 4], "echte Striche entfernt");
    // new page, title and cards
    await c.click("[aria-label=Mehr]");
    await c.click(".menu >> text=Seite danach einfügen");
    await a.waitForFunction(() => window.__engine.pages.length === 2);
    await a.click(".title-btn");
    await a.fill(".title-input", "Referat Bio");
    await a.keyboard.press("Enter");
    await c.waitForSelector(".title-btn:has-text('Referat Bio')");
    // cards bring the picture that helps to remember; changing and removing it arrives too
    await a.click("[aria-label=Mehr]");
    await a.click(".menu >> text=Lernmethoden");
    await a.click(".method-ways >> text=Merkbilder");
    await a.fill("[aria-label='Merken 1']", "Gleichung");
    await a.fill("[aria-label='Bedeutung 1']", "Zwei gleiche Terme");
    await a.click(".dialog >> text=Fertig");
    await c.waitForFunction(() => window.__engine.pages.length === 3 && window.__engine.pages.some((x) => x.template === "links" && x.items.some((i) => i.type === "image")));
    const hint = (p) => p.evaluate(async () => (await (await window.__sync.db()).getAll("cards")).map((x) => `${x.front}|${x.hint ?? "-"}`).join());
    const given = async (p, want) => {
      for (let i = 0; i < 60 && !want(await hint(p)); i++) await p.waitForTimeout(100);
      ok(want(await hint(p)), "Merkhilfe: " + (await hint(p)));
    };
    await given(c, (h) => h.startsWith("Gleichung|⚖️\nWaage"));
    const edit = async (p, fn) => {
      await p.click("[aria-label=Mehr]");
      await p.click(".menu >> text=Karteikarten");
      await p.click(".card-list >> text=Gleichung");
      await fn();
      await p.click("text=Sichern");
      await p.click(".dialog >> text=Fertig");
    };
    await edit(c, () => c.fill(".hint-edit input", "Beide Seiten"));
    await given(a, (h) => h === "Gleichung|⚖️\nBeide Seiten");
    await edit(a, async () => {
      await a.click("[aria-label=Merkbild]");
      await a.click(".dialog >> text=Entfernen");
      await a.fill(".hint-edit input", "");
    });
    await given(c, (h) => h === "Gleichung|-");
    // in the library: who is there and what is new
    await library(a);
    await a.waitForSelector(".room-badge.live .avatar");
    await library(c);
    await a.waitForSelector(".room-badge:not(.live)");
    await openNb(c, "Referat Bio");
    await a.waitForSelector(".room-badge.live");
    await write(c, 500, 500);
    await saved(c);
    await a.waitForSelector(".room-badge > i");
    // no longer taking part: everyone keeps their copy
    await c.click("[aria-label^='Jens'], .room-btn");
    await c.click(".room-pop >> text=Einladen");
    await c.click("text=Nicht mehr mitmachen");
    await c.waitForFunction(() => !document.querySelector(".room-btn"));
    await write(c, 500, 600);
    await saved(c);
    await openNb(a, "Referat Bio");
    await roomSettle(a);
    const sum = (p) => p.evaluate(() => window.__engine.pages.reduce((n, x) => n + x.strokes.length, 0));
    eq([await sum(a), await sum(c)], [5, 6], "nach dem Aussteigen");
  },

  async "Gemeinsam: Strich kommt live und im Paket im selben Augenblick, er bleibt"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Zugleich");
    await write(a, 200, 200);
    await saved(a);
    const link = await together(a, "Jens");
    await c.goto("about:blank");
    await visit(c, link);
    await c.fill("[aria-label='Dein Name']", "Peter");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 1);
    await a.waitForSelector("[aria-label*='Peter ist da']");
    await c.waitForSelector("[aria-label*='Jens ist da']");
    await roomSettle(a, c);
    // the live message is held back until the packet with the same stroke is being taken in
    await a.evaluate(() => {
      const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
      let held = null;
      const { ink, withPending } = Object.getPrototypeOf(r);
      r.ink = async (...x) => void (held = x);
      r.withPending = function (id, p) {
        if (held && p.strokes.some((x) => x.id === held[1].id)) {
          const x = held;
          held = null;
          window.__met = true;
          void ink.apply(r, x);
        }
        return withPending.call(r, id, p);
      };
    });
    await write(c, 200, 300);
    await count(a, 2);
    ok(await a.evaluate(() => window.__met), "nicht zugleich");
    await saved(a);
    const late = () =>
      a.evaluate(async () => {
        const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
        await r.ready;
        for (const x of r.pending.values()) x.at -= 61_000;
        await r.expire();
      });
    eq(await a.evaluate(() => window.__rooms.get([...window.__rooms.views().keys()][0]).pending.size), 0, "gilt noch als unbestätigt");
    await late();
    await roomSettle(a, c);
    eq([await strokes(a), await strokes(c)], [2, 2], "echter Strich entfernt");
    await a.reload();
    await a.waitForFunction(() => window.__engine?.pages.length && window.__rooms.views().size);
    await count(a, 2);
    await late();
    await write(a, 200, 400);
    await saved(a);
    await roomSettle(a, c);
    eq([await strokes(a), await strokes(c)], [3, 3], "echter Strich nach dem Neustart entfernt");
    // a formula stays a formula on the way
    await c.evaluate(() => { const e = window.__engine; e.upsertItem(e.pages[0].id, { id: "formel123456", type: "text", x: 60, y: 60, w: 60, text: "a/b", size: 18, color: "#1d1d1f", math: true }); });
    await a.waitForFunction(() => window.__engine.pages[0].items?.[0]?.math === true && window.__engine.pages[0].items[0].text === "a/b");
  },

  async "Gemeinsam: der Abgleich läuft weiter, wenn er gerade beim Zurücknehmen fällig war"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Weiter");
    await write(a, 200, 200);
    await saved(a);
    const link = await together(a, "Jens");
    await c.goto("about:blank");
    await visit(c, link);
    await c.fill("[aria-label='Dein Name']", "Peter");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 1);
    await roomSettle(a, c);
    // taking a stroke away takes a little longer, and the timer runs out meanwhile
    await a.evaluate(async () => {
      const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
      const { live } = Object.getPrototypeOf(r);
      const id = window.__engine.pages[0].id;
      r.live = async function (...x) {
        await new Promise((ok) => setTimeout(ok, 300));
        return live.apply(this, x);
      };
      r.pending.set("weg", { page: id, stroke: { ...window.__engine.pages[0].strokes[0], id: "weg" }, at: Date.now() });
      r.soon(100);
      await r.drop(id, new Set(["weg"]));
      delete r.live;
    });
    await write(c, 200, 300);
    await write(a, 200, 400);
    await saved(a);
    await saved(c);
    await a.waitForFunction(() => {
      const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
      return [...r.states.values()].find((x) => x.kind === "page" && x.id === window.__engine.pages[0].id).base.strokes.length === 3 && !r.pending.size;
    }, null, { timeout: 9000 });
    await roomSettle(a, c);
    eq([await strokes(a), await strokes(c)], [3, 3], "Striche fehlen");
  },

  async "Gemeinsam: die eigene Live-Nachricht kommt nach dem Neuladen an, der Strich bleibt"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Echo");
    await write(a, 200, 200);
    await saved(a);
    const link = await together(a, "Jens");
    await c.goto("about:blank");
    await visit(c, link);
    await c.fill("[aria-label='Dein Name']", "Peter");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 1);
    await a.waitForSelector("[aria-label*='Peter ist da']");
    await roomSettle(a, c);
    // the live message is slow and no packet gets out before the reload
    let put = true;
    await a.route("**/api/room/**", async (r) => (r.request().method() === "PUT" && put ? r.abort() : r.continue()));
    await a.evaluate(() => {
      window.__rooms.get([...window.__rooms.views().keys()][0]).hello = () => {};
      const real = window.fetch;
      window.fetch = (u, o) => {
        if (o?.method !== "POST" || !String(u).endsWith("/live")) return real(u, o);
        window.__live ??= btoa(String.fromCharCode(...new Uint8Array(o.body)));
        return Promise.resolve(new Response("{}"));
      };
    });
    await write(a, 200, 300);
    await saved(a);
    const live = await a.evaluate(() => window.__live);
    ok(live, "keine Live-Nachricht");
    await a.reload();
    await a.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 2 && window.__rooms.views().size);
    await a.waitForSelector("[aria-label*='Peter ist da']");
    // it is heard here before the packet is sent
    await a.evaluate(async (data) => window.__rooms.get([...window.__rooms.views().keys()][0]).hear(data), live);
    put = false;
    await roomSettle(a, c);
    await count(c, 2);
    await a.evaluate(async () => {
      const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
      for (const x of r.pending.values()) x.at -= 61_000;
      await r.expire();
    });
    await roomSettle(a, c);
    eq([await strokes(a), await strokes(c)], [2, 2], "eigener Strich verloren");
    // the own message comes back in the very moment in which the packet is being made
    await lose(a, 0, "PUT");
    await write(a, 300, 400);
    await saved(a);
    await a.evaluate(async () => {
      const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
      while (r.running) await new Promise((ok) => setTimeout(ok, 20));
      sessionStorage.setItem("cut", ""); // connected again, but nothing has been sent yet
      const q = window.__engine.pages[0];
      const put = r.put.bind(r),
        live = r.live.bind(r);
      let heard;
      r.live = async (...x) => (await new Promise((ok) => setTimeout(ok, 700)), live(...x)); // as if the pencil were down
      r.put = (kind, ...rest) => {
        if (kind === "page") heard ??= r.ink(q.id, q.strokes.at(-1));
        return put(kind, ...rest);
      };
      await r.sync();
      if (!heard) throw new Error("kein Paket");
      await heard;
    });
    await roomSettle(a, c);
    await c.evaluate(async () => {
      const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
      for (const x of r.pending.values()) x.at -= 61_000; // what was only seen live goes away
      await r.expire();
    });
    await count(c, 3);
  },

  async "Gemeinsam: Mitteilung, wenn die App zu ist"(b, s) {
    if (process.env.BROWSER) return; // only Chromium lets a test deliver messages
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Vortrag");
    await saved(a);
    const link = await together(a, "Jens");
    await c.addInitScript(() => {
      // a browser without a window never shows any
      Object.defineProperty(Notification, "permission", { get: () => "granted" });
      Notification.requestPermission = async () => "granted";
      const sub = { endpoint: "https://web.push.apple.com/geraet", options: {}, toJSON: () => ({ endpoint: "https://web.push.apple.com/geraet", keys: { p256dh: "x", auth: "y" } }), unsubscribe: async () => true };
      let have = null;
      PushManager.prototype.getSubscription = async () => have;
      PushManager.prototype.subscribe = async (o) => ((window.__key = o.applicationServerKey.length), (have = sub));
    });
    const calls = [];
    const lines = [];
    c.on("request", (r) => r.url().includes("/live?") && lines.push(r.url()));
    // the push service of the browser is not asked for real
    await c.route(/\/api\/room\/[0-9a-f]{32}\/push$/, (r) => (calls.push([r.request().method(), r.request().postDataJSON()]), r.request().method() === "GET" ? r.fallback() : r.fulfill({ json: { ok: true } })));
    await c.goto("about:blank");
    await visit(c, link);
    await c.fill("[aria-label='Dein Name']", "Peter");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages.length > 0);
    await c.click(".room-btn");
    const bell = c.locator(".bell");
    eq(await bell.getAttribute("aria-pressed"), "false", "Glocke am Anfang");
    await bell.click();
    await c.waitForSelector(".bell.active:not([disabled])");
    eq(await c.evaluate(() => window.__key), 65, "Schlüssel des Servers");
    eq(calls.map(([m]) => m), ["GET", "PUT"], "Anfragen");
    ok(calls[1][1].endpoint && calls[1][1].member, "Anmeldung unvollständig");
    await until(c, async () => JSON.stringify((await (await caches.match("./push-note"))?.json()) ?? {}).includes("Jens"), "keine Notiz für Mitteilungen");
    // the device says it is there, so it is not disturbed
    await c.waitForTimeout(300);
    ok(/&push=[0-9a-f]{32}$/.test(lines.at(-1)), "Leitung ohne Gerät: " + lines.at(-1));
    // writing there rings here
    const rung = a.waitForRequest((r) => r.url().endsWith("/ring"));
    await write(a, 200, 300);
    const { member, kind } = (await rung).postDataJSON();
    eq(kind, "wrote", "Anlass");
    const room = (await rung).url().split("/").at(-2);
    // all in one go, because the browser may stop the worker at any time; without a window it can show nothing itself
    const event = (type, more) =>
      c.context().serviceWorkers()[0].evaluate(async ([type, more]) => {
        const shown = [];
        self.registration.showNotification = async (title, o) => void shown.push({ title, body: o.body, data: o.data });
        self.navigator.setAppBadge = async () => {};
        await new Promise((done, no) => self.dispatchEvent(Object.assign(new Event(type), { waitUntil: (p) => p.then(done, no) }, type === "push" ? { data: { json: () => more } } : { notification: { ...more, close() {} } })));
        return shown;
      }, [type, more]);
    const [wrote] = await event("push", { r: room, m: member, k: "wrote" });
    eq([wrote.title, wrote.body], ["Vortrag", "Jens arbeitet gerade daran"], "Mitteilung");
    eq((await event("push", { r: room, m: "unbekannt", k: "joined" }))[0].body, "Jemand macht jetzt mit", "Mitteilung");
    eq((await event("push", { r: "?" }))[0].title, "Meganotes", "Mitteilung ohne Heft");
    // tapping it opens the notebook
    if (process.env.SHOT) await c.screenshot({ path: process.env.SHOT });
    await c.keyboard.press("Escape");
    await c.click("[aria-label='Zurück zur Bibliothek']");
    await c.waitForSelector(".library");
    await event("notificationclick", wrote);
    await c.waitForFunction(() => window.__engine?.pages.length > 0);
    // off again
    await c.click(".room-btn");
    await c.click(".bell");
    await c.waitForSelector(".bell:not(.active):not([disabled])");
    eq(calls.at(-1), ["DELETE", { endpoint: "https://web.push.apple.com/geraet" }], "Abbestellen");
  },

  async "Gemeinsam: offline weiterschreiben, eigene Geräte, beenden"(b, s) {
    const [[a, a2], c, d] = await Promise.all([pair(b, s), device(b, s, null, true), device(b, s, null, true)]);
    await create(a, "Projekt");
    await write(a, 200, 200);
    await saved(a);
    const link = await together(a, "Jens");
    for (const [p, name] of [[c, "Mia"], [d, "Paul"]]) {
      await p.goto("about:blank");
      await visit(p, link);
      await p.fill("[aria-label='Dein Name']", name);
      await p.click(".dialog button:has-text('Weiter')");
      await p.click("text=Mitmachen");
      await p.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 1);
    }
    // the second device of the same person takes part by itself
    await settle(a, a2);
    await a2.waitForFunction(() => window.__rooms.views().size === 1);
    await openNb(a2, "Projekt");
    await write(a2, 200, 300);
    await Promise.all([a, c, d].map((p) => count(p, 2)));
    // two are offline and go on
    await Promise.all([c, d].map((p) => p.context().setOffline(true)));
    await write(c, 200, 400);
    await write(d, 200, 500);
    await d.click("[aria-label=Mehr]");
    await d.click(".menu >> text=Seite danach einfügen");
    await write(a, 200, 600);
    await Promise.all([saved(a), saved(c), saved(d)]);
    await Promise.all([c, d].map((p) => p.context().setOffline(false)));
    await roomSettle(c, d, a, a2);
    await Promise.all([a, a2, c, d].map((p) => count(p, 5)));
    await settle(a, a2);
    await roomSettle(a, a2, c, d);
    const same = async (p) => {
      const x = await dump(p);
      return { pages: x.pages.map((y) => ({ ...y, marks: 0 })), order: x.notebooks[0].pageIds, title: x.notebooks[0].title };
    };
    const want = await same(a);
    eq(want.order.length, 2, "Seiten");
    for (const p of [a2, c, d]) eq(await same(p), want, "Geräte sind verschieden");
    // ended by whoever started it
    await a.click(".room-btn");
    await a.click(".room-pop >> text=Einladen");
    await a.click("text=Beenden");
    await a.waitForFunction(() => !document.querySelector(".room-btn"));
    await c.waitForFunction(() => window.__rooms.views().values().next().value.problem === "ended");
    await write(c, 400, 400);
    await saved(c);
    eq([await strokes(c), await strokes(a)], [6, 5], "nach dem Ende");
    await c.goto("about:blank");
    await visit(c, link);
    await c.waitForSelector(".dialog [role=alert]:has-text('gibt es nicht mehr')");
  },

  async "Seite kommt an, während das Menü des Hefts offen ist: sie bleibt"(b, s) {
    const a = await device(b, s);
    const c = await device(b, s, null, true);
    await create(a, "Alt");
    await saved(a);
    const link = await together(a, "Lena");
    await c.goto("about:blank");
    await visit(c, link);
    await c.fill("[aria-label='Dein Name']", "Mia");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages.length);
    const pages = (p) => p.evaluate(async () => (await (await window.__sync.db()).getAll("notebooks"))[0].pageIds.length);
    const before = await pages(a);
    await library(a);
    // the menu is open while a page arrives
    await a.click("[aria-label=Optionen]");
    await a.waitForSelector(".menu >> text=Als Favorit markieren");
    await c.click("[aria-label='Seite hinzufügen']");
    await saved(c);
    await roomSettle(a, c);
    eq(await pages(a), before + 1, "die neue Seite kommt nicht an");
    await a.click(".menu >> text=Als Favorit markieren");
    await until(a, async () => (await (await window.__sync.db()).getAll("notebooks"))[0].favorite, "kein Favorit");
    await roomSettle(a, c);
    eq([await pages(a), await pages(c)], [before + 1, before + 1], "die neue Seite ist weg");
  },

  async "Ohne Pause geschrieben: trotzdem wird gespeichert"(b, s) {
    const p = await device(b, s, null, true);
    await create(p, "Ohne Pause");
    await saved(p);
    let kept = 0;
    for (let i = 0; i < 16 && !kept; i++) {
      await write(p, 200 + i * 20, 200);
      await p.waitForTimeout(300);
      kept = await p.evaluate(async () => (await (await window.__sync.db()).getAll("pages")).reduce((n, x) => n + x.strokes.length, 0));
    }
    ok(kept > 0, "nach 5 Sekunden Schreiben ist noch nichts gespeichert");
  },

  async "Gemeinsam: Antwort des Servers verloren, danach gelöscht, bleibt gelöscht"(b, s) {
    for (const restart of [false, true]) {
      const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
      await create(a, "Funkloch");
      await write(a, 200, 200);
      await saved(a);
      const link = await together(a, "Anna");
      await c.goto("about:blank");
      await visit(c, link);
      await c.fill("[aria-label='Dein Name']", "Cem");
      await c.click(".dialog button:has-text('Weiter')");
      await c.click("text=Mitmachen");
      await c.waitForFunction(() => window.__engine?.pages.length);
      await count(c, 1);
      await roomSettle(a, c);
      // the packet gets there, the answer doesn't
      await lose(a, 1);
      await write(a, 300, 300);
      await saved(a);
      const id = await a.evaluate(() => window.__engine.pages[0].strokes[1].id);
      await a.evaluate(async () => window.__rooms.sync([...window.__rooms.views().keys()][0]));
      await until(a, () => window.__lost > 0, "nichts verloren gegangen");
      await lose(a, 0, "all"); // no contact until it is deleted
      if (restart) {
        await a.reload();
        await a.waitForFunction(() => window.__engine?.pages.length && window.__rooms.views().size);
      }
      await a.evaluate((id) => {
        const e = window.__engine;
        for (const r of window.__rooms.views().keys()) window.__rooms.get(r).shown.clear(); // (a minute later)
        e.selectIds(e.pages[0].id, new Set([id]));
        e.deleteSelection();
      }, id);
      await saved(a);
      await lose(a, 0);
      await roomSettle(a, c, a, c);
      for (const [p, who] of [[a, "Anna"], [c, "Cem"]]) {
        const l = await p.evaluate(() => window.__engine.pages[0].strokes.map((x) => x.id));
        ok(l.length === 1 && !l.includes(id), `${who}${restart ? " nach Neustart" : ""}: gelöschter Strich ist wieder da (${l.length})`);
      }
    }
  },

  async "Eigene Geräte: Antwort des Servers verloren, danach gelöscht, bleibt gelöscht"(b, s) {
    const [a, c] = await pair(b, s);
    await create(a, "Funkloch");
    await write(a, 200, 200);
    await saved(a);
    await settle(a, c);
    await lose(a, 1);
    await write(a, 300, 300);
    await saved(a);
    await sync(a).catch(() => {});
    await until(a, () => window.__lost > 0, "nichts verloren gegangen");
    await lose(a, 0, "all");
    await a.reload();
    await a.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 2);
    const id = await a.evaluate(() => {
      const e = window.__engine;
      const id = e.pages[0].strokes[1].id;
      e.selectIds(e.pages[0].id, new Set([id]));
      e.deleteSelection();
      return id;
    });
    await saved(a);
    await lose(a, 0);
    await settle(a, c, a, c);
    for (const [p, who] of [[a, "erstes"], [c, "zweites"]]) {
      const l = await p.evaluate(async () => (await (await window.__sync.db()).getAll("pages")).flatMap((q) => q.strokes.map((x) => x.id)));
      ok(l.length === 1 && !l.includes(id), `${who} Gerät: gelöschter Strich ist wieder da (${l.length})`);
    }
  },

  async "Gemeinsam: Antwort des Servers verloren, jemand anderes löscht, bleibt gelöscht"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Funkloch");
    await write(a, 200, 200);
    await saved(a);
    const link = await together(a, "Anna");
    await c.goto("about:blank");
    await visit(c, link);
    await c.fill("[aria-label='Dein Name']", "Cem");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages.length);
    await count(c, 1);
    await roomSettle(a, c);
    await lose(a, 1);
    await write(a, 300, 300);
    await saved(a);
    await a.evaluate(async () => window.__rooms.sync([...window.__rooms.views().keys()][0]));
    await until(a, () => window.__lost > 0, "nichts verloren gegangen");
    await lose(a, 0, "all"); // from now on no contact at all
    await count(c, 2);
    await roomSettle(c);
    const id = await c.evaluate(() => {
      const e = window.__engine;
      const id = e.pages[0].strokes[1].id;
      e.selectIds(e.pages[0].id, new Set([id]));
      e.deleteSelection();
      return id;
    });
    await saved(c);
    await roomSettle(c);
    // what was written without contact is still new, and the deleted one is gone
    await write(a, 400, 200);
    await saved(a);
    await lose(a, 0);
    await roomSettle(a, c, a, c);
    for (const [p, who] of [[a, "Anna"], [c, "Cem"]]) {
      const l = await p.evaluate(() => window.__engine.pages[0].strokes.map((x) => x.id));
      ok(l.length === 2 && !l.includes(id), `${who}: ${l.length} Striche, der gelöschte ${l.includes(id) ? "ist wieder da" : "bleibt weg"}`);
    }
  },

  async "Gemeinsam: Paket lässt sich kurz nicht lesen, nichts wird überschrieben"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Lesefehler");
    await write(a, 200, 200);
    await saved(a);
    const link = await together(a, "Anna");
    await c.goto("about:blank");
    await visit(c, link);
    await c.fill("[aria-label='Dein Name']", "Cem");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages.length);
    await count(c, 1);
    await roomSettle(a, c);
    // the device can't unpack for a moment (as WebKit does when it runs out of something)
    await c.evaluate(() => {
      const real = window.DecompressionStream;
      window.__broken = 0;
      window.DecompressionStream = class {
        constructor(...x) {
          window.__broken++;
          if (window.__broken <= 2) throw new DOMException("The I/O read operation failed.", "NotReadableError");
          return new real(...x);
        }
      };
    });
    await a.evaluate(() => (window.__rooms.get([...window.__rooms.views().keys()][0]).say = async () => {})); // only the packet
    await write(a, 300, 300);
    await saved(a);
    await roomSettle(a);
    await c.waitForFunction(() => window.__broken > 0);
    await write(c, 400, 200);
    await saved(c);
    await c.waitForTimeout(500);
    for (let i = 0; i < 4; i++) await c.evaluate(async () => window.__rooms.sync([...window.__rooms.views().keys()][0]));
    await roomSettle(a, c, a, c);
    await count(a, 3);
    await count(c, 3);
  },

  async "Gemeinsam: live Gesehenes gelöscht, während der andere offline ist, bleibt gelöscht"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Unterwegs");
    await write(a, 200, 200);
    await saved(a);
    const link = await together(a, "Anna");
    await c.goto("about:blank");
    await visit(c, link);
    await c.fill("[aria-label='Dein Name']", "Cem");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages.length);
    await count(c, 1);
    await a.waitForSelector("[aria-label*='Cem ist da']");
    await roomSettle(a, c);
    // two strokes are seen live, but no packet comes
    await lose(a, 0, "PUT");
    await write(a, 300, 300);
    await write(a, 400, 200);
    await count(c, 3);
    const [gone, back] = await a.evaluate(() => window.__engine.pages[0].strokes.slice(1).map((x) => x.id));
    await c.evaluate((ids) => {
      const e = window.__engine;
      e.selectIds(e.pages[0].id, new Set(ids));
      e.deleteSelection();
    }, [gone]);
    await saved(c);
    const minute = () =>
      c.evaluate(async () => {
        const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
        for (const v of r.pending.values()) v.at -= 61_000;
        await r.expire();
      });
    await minute();
    await count(c, 1); // the other one is only gone until it is confirmed
    await c.reload();
    await c.waitForFunction(() => window.__engine?.pages.length && window.__rooms.views().size);
    await minute();
    await lose(a, 0);
    await saved(a);
    await roomSettle(a, c, a, c);
    for (const [p, who] of [[a, "Anna"], [c, "Cem"]]) {
      const l = await p.evaluate(() => window.__engine.pages[0].strokes.map((x) => x.id));
      ok(l.length === 2 && l.includes(back) && !l.includes(gone), `${who}: ${l.length} Striche, der gelöschte ${l.includes(gone) ? "ist wieder da" : "bleibt weg"}`);
    }
  },

  async "Einladung übersteht ein Neuladen"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s, null, true)]);
    await create(a, "Referat");
    await write(a, 200, 200);
    await saved(a);
    const link = await together(a, "Jens");
    await c.goto("about:blank");
    await visit(c, link);
    await c.waitForSelector(".heft-head:has-text('Referat')");
    ok(!(await c.evaluate(() => location.href)).includes("projekt="), "Link steht noch in der Adresse");
    await c.reload();
    await c.waitForSelector(".heft-head:has-text('Referat')");
    // closed on purpose: then it stays closed
    await c.click(".dialog >> text=/^(Abbrechen|Fertig|Schließen)$/");
    await c.waitForSelector(".dialog", { state: "detached" });
    await c.reload();
    await c.waitForSelector(".library");
    await c.waitForTimeout(800);
    ok((await c.locator(".dialog").count()) === 0, "Einladung kommt nach dem Schließen wieder");
  },

  async "Gemeinsam: Zufall, drei Leute im selben Heft, nichts verschwindet, nichts bleibt stehen"(b, s) {
    const all = await Promise.all([1, 2, 3].map(() => device(b, s, null, true)));
    await all[0].context().addCookies([{ name: "mega", value: s.cookie, url: s.url }]);
    await create(all[0], "Chaos");
    await saved(all[0]);
    const link = await together(all[0], "P0");
    for (const i of [1, 2]) {
      const p = all[i];
      await p.goto("about:blank");
      await visit(p, link);
      await p.fill("[aria-label='Dein Name']", "P" + i);
      await p.click(".dialog button:has-text('Weiter')");
      await p.click("text=Mitmachen");
      await p.waitForFunction(() => window.__engine?.pages.length);
    }
    const seed = Number(process.env.SEED ?? Date.now() % 100000);
    let x = seed + 1;
    const rnd = (n) => (x = (x * 48271) % 2147483647) % n;
    const written = new Set(),
      removed = new Set(),
      restored = new Set();
    const off = new Set();
    /** what an action added and took away, read in the same moment */
    const act = async (p, what, arg = 0) => {
      const [plus, minus] = await p.evaluate(
        ([what, arg]) => {
          const e = window.__engine;
          const ids = () => e.pages.flatMap((p) => p.strokes.map((s) => s.id));
          const before = ids();
          if (what === "undo") e.undo();
          else if (what === "redo") e.redo();
          else if (what === "erase" && before.length) {
            e.selectIds(e.pages[0].id, new Set([before[arg % before.length]]));
            e.deleteSelection();
          }
          const after = ids();
          return [after.filter((i) => !before.includes(i)), before.filter((i) => !after.includes(i))];
        },
        [what, arg],
      );
      for (const i of plus) restored.add(i), written.add(i);
      for (const i of minus) removed.add(i);
    };
    const mine = (p) => p.evaluate(() => window.__engine.pages.flatMap((q) => q.strokes.map((t) => t.id)));
    // now and then a packet arrives, but the answer doesn't
    for (const p of all) await lose(p, 0.3);
    for (let i = 0; i < 70; i++) {
      const p = all[rnd(3)];
      const r = rnd(20);
      if (r < 10) {
        const before = new Set(await mine(p));
        await write(p, 100 + rnd(500), 100 + rnd(500));
        for (const id of await mine(p)) if (!before.has(id)) written.add(id);
      } else if (r < 13) await act(p, "undo");
      else if (r < 14) await act(p, "redo");
      else if (r < 16) await act(p, "erase", rnd(100));
      else if (r < 18) {
        const on = off.has(p);
        await p.context().setOffline(!on);
        if (on) off.delete(p);
        else off.add(p);
      } else if (r === 18 && !off.has(p)) {
        await saved(p);
        await p.reload();
        await p.waitForFunction(() => window.__engine?.pages.length && window.__rooms.views().size);
      } else await p.waitForTimeout(rnd(700));
    }
    for (const p of off) await p.context().setOffline(false);
    for (const p of all) await lose(p, 0);
    // what arrives is put together with what isn't saved yet, so there may be something to send again
    for (let i = 0; i < 3; i++) {
      await Promise.all(all.map(saved));
      await roomSettle(...all);
    }
    // as if some time had passed: what was shown live and never arrived in a packet goes away
    for (const p of all)
      await p.evaluate(async () => {
        const r = window.__rooms.get([...window.__rooms.views().keys()][0]);
        for (const v of r.pending.values()) v.at -= 61_000;
        await r.expire();
      });
    for (let i = 0; i < 2; i++) {
      await Promise.all(all.map(saved));
      await roomSettle(...all);
    }
    const ids = (await Promise.all(all.map(mine))).map((l) => l.sort());
    // brought back by one and deleted by another: either is fine, but the same for everyone
    const must = [...written].filter((i) => !removed.has(i));
    const never = [...removed].filter((i) => !restored.has(i));
    const say = (l) => `${l.length} Striche, fehlt ${must.filter((i) => !l.includes(i)).length}, zu viel ${never.filter((i) => l.includes(i)).length}`;
    ok(
      ids.every((l) => l.join() === ids[0].join() && must.every((i) => l.includes(i)) && !never.some((i) => l.includes(i))),
      `Startwert ${seed}: ${ids.map(say).join(" | ")}`,
    );
    ok(written.size > 15, "zu wenig geschrieben");
  },

  async "Lerngruppe: Prüfung kommt bei allen an, jeder teilt nur seinen Teil"(b, s) {
    const [[a, a2], c] = await Promise.all([pair(b, s), device(b, s, null, true)]);
    const exams = (p) => p.evaluate(async () => (await window.__sync.db()).getAll("exams"));
    const day = (n) => a.evaluate((n) => { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }, n);
    await create(a, "Mitschrift");
    await library(a);
    await a.click("text=Lernen");
    await a.click("[aria-label='Neue Prüfung']");
    await a.fill("[aria-label='Name der Prüfung']", "Bio-Test");
    await a.click(".exam-scope label:has-text('Mitschrift')");
    await a.click(".dialog >> text=Sichern");
    // the timetable goes to the own devices, not to the group
    await a.click(".dialog >> text=Fertig");
    await a.click("text=Stundenplan anlegen");
    await a.click("[aria-label='Neue Stunde am Montag']");
    await a.fill("[aria-label='Name der Stunde']", "Bio");
    await a.click(".dialog >> text=Sichern");
    await a.waitForSelector(".plan-lesson");
    await a.click(".dialog >> text=Fertig");
    await a.click(".exam-head");
    // changed their mind: nothing is left behind
    await a.click("text=Zusammen lernen");
    await a.fill("[aria-label='Dein Name']", "Jens");
    await a.click(".dialog button:has-text('Weiter')");
    await a.waitForSelector("text=Los geht’s");
    await a.click(".dialog >> text=Abbrechen");
    await a.waitForSelector("text=Zusammen lernen");
    eq(await a.evaluate(async () => (await window.__sync.db()).count("notebooks")), 1, "leeres Heft bleibt liegen");
    await a.click("text=Zusammen lernen");
    await a.click("text=Los geht’s");
    await a.waitForSelector("[aria-label='QR-Code zum Mitmachen']");
    const link = `${s.url}#projekt=${await a.evaluate(() => window.__rooms.views().values().next().value.code)}`;
    await a.click(".dialog >> text=Fertig");
    await a.fill(".exam-topics textarea", "Zellteilung");
    await a.locator(".exam-topics textarea").blur();
    await c.goto("about:blank");
    await visit(c, link);
    await c.fill("[aria-label='Dein Name']", "Mia");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Mitmachen");
    await c.waitForFunction(() => window.__engine?.pages.length);
    await roomSettle(a, c);
    await library(c);
    await c.click("text=Lernen");
    await c.click(".exam-head:has-text('Bio-Test')");
    await c.waitForSelector(".exam-group li:has-text('Jens'):has-text('Zellteilung')");
    await c.fill(".exam-topics textarea", "Mitose, sagt Frau B.");
    await c.locator(".exam-topics textarea").blur();
    await a.waitForSelector(".exam-group li:has-text('Mia'):has-text('Mitose')");
    // how far someone is
    await a.click(".plan [role=checkbox] >> nth=0");
    await c.waitForFunction(() => +document.querySelector("[aria-label='Fortschritt von Jens']").getAttribute("aria-valuenow") > 0);
    // a new date reaches everyone, notes and plan stay private
    await c.click(".dialog >> text=Ändern");
    const later = await day(20);
    await c.fill("[aria-label=Datum]", later);
    await c.click(".dialog >> text=Sichern");
    await roomSettle(c, a);
    await settle(a, a2);
    const [xa, xa2, xc] = [await exams(a), await exams(a2), await exams(c)];
    // marks are nobody else's business
    await a.evaluate(async () => (await window.__sync.db()).put("grades", { id: "g1", title: "Bio", folderId: null, scale: "schule", value: 2, weight: 1, name: "", day: "2026-01-01", createdAt: 1 }));
    await settle(a, a2);
    await roomSettle(a, c);
    eq([await a2.evaluate(async () => (await window.__sync.db()).count("grades")), await c.evaluate(async () => (await window.__sync.db()).count("grades"))], [1, 0], "Noten");
    const lessons = (p) => p.evaluate(async () => (await window.__sync.db()).getAll("lessons").then((l) => l.map((x) => `${x.day} ${x.from} ${x.title}`)));
    eq([await lessons(a2), await lessons(c)], [["1 08:00 Bio"], []], "Stundenplan");
    eq([xa, xa2, xc].map((x) => x.map((e) => [e.title, e.day])), [[["Bio-Test", later]], [["Bio-Test", later]], [["Bio-Test", later]]], "Prüfungen");
    eq([xa[0].topics, xc[0].topics], ["Zellteilung", "Mitose, sagt Frau B."], "Notizen vermischt");
    ok(xa[0].notebookIds.length === 2 && xc[0].notebookIds.length === 1 && !(await c.evaluate(async () => (await window.__sync.db()).count("notebooks").then((n) => n > 1))), "fremdes Heft übertragen");
    // deleted here: gone here, and the others see it
    await c.click(".dialog >> text=Ändern");
    await c.click(".dialog >> text=Löschen");
    await roomSettle(c, a, c);
    eq([(await exams(a)).length, (await exams(c)).length], [1, 0], "nach dem Löschen");
    await a.waitForFunction(() => !/Mitose/.test(document.querySelector(".exam-group").textContent));
  },

  async "Freunde: einmal scannen, dann genügt ein Tipp auf den Namen"(b, s) {
    const [a, x] = await Promise.all([device(b, s), device(b, s, null, true)]);
    const myCode = async (p, name) => {
      await p.click(".library button:has-text('mpfangen')");
      await p.click("text=Mein Code");
      await p.fill("[aria-label='Dein Name']", name);
      await p.click(".dialog button:has-text('Weiter')");
      await p.waitForSelector("[aria-label='Mein QR-Code']");
      return p.evaluate(() => {
        const { me } = JSON.parse(localStorage.getItem("meganotes.friends.v1"));
        return `${location.origin}/#freund=${me.address}&name=${encodeURIComponent(me.name)}`;
      });
    };
    const invitation = await myCode(a, "Lena <3");
    // the second one has no access code and scans with the camera
    let c, own;
    if (process.env.BROWSER) c = await device(b, s, null, true);
    else {
      own = await playwright.chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${film("lena.y4m", invitation)}`] });
      c = await device(own, s, null, true);
    }
    await c.click(".library button:has-text('mpfangen')");
    if (process.env.BROWSER) {
      await c.fill("[aria-label='Benutzername, Link oder Code']", invitation);
      await c.click(".dialog button:has-text('Weiter')");
    }
    else {
      // the camera stays off until somebody wants to scan
      await c.waitForTimeout(400);
      eq(await c.locator(".scanner").count(), 0, "Kamera geht von selbst an");
      await c.click("text=QR-Code scannen");
    }
    await c.waitForSelector(".meet b:has-text('Lena <3')");
    await c.fill("[aria-label='Dein Name']", "Mirjam");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Als Freund hinzufügen");
    await c.click(".dialog >> text=Fertig");
    // appears next to the code that has just been scanned
    await a.click(".my-code .post:has-text('Mirjam') >> text=Annehmen");
    await a.waitForSelector(".friend-list:has-text('Mirjam')");
    await a.click(".dialog >> text=Fertig");
    // from now on: one tap
    await create(a, "Biologie");
    await write(a, 300, 200);
    await saved(a);
    await a.click("[aria-label=Exportieren]");
    await a.click(".menu >> text=Heft senden");
    await a.click("[aria-label='An Mirjam senden']");
    await a.waitForSelector(".send-friends i");
    await a.click(".dialog >> text=Fertig");
    const post = (p) => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await arrives(c, ".post:has-text('Biologie') >> text=Ansehen");
    await c.click(".post:has-text('Biologie') >> text=Ansehen");
    await c.click(".dialog button:has-text('Öffnen')");
    await c.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 1);
    await write(c, 300, 300);
    await saved(c);
    await c.click("[aria-label=Exportieren]");
    await c.click(".menu >> text=Heft senden");
    await c.click("[aria-label='An Lena <3 senden']");
    await c.waitForSelector(".send-friends i");
    await c.click(".dialog >> text=Fertig");
    await library(c);
    await c.waitForTimeout(300);
    eq(await c.locator(".post").count(), 0, "erledigte Post liegt noch da");
    await library(a);
    await arrives(a, ".post:has-text('Mirjam') >> text=Ansehen");
    await a.click(".post:has-text('Mirjam') >> text=Ansehen");
    await a.click(".dialog button:has-text('zusammenführen')");
    await a.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 2);
    await library(a);
    // a stranger who got hold of the address can ask, but not send
    await x.goto("about:blank");
    await visit(x, invitation);
    await x.fill("[aria-label='Dein Name']", "Fremd");
    await x.click(".dialog button:has-text('Weiter')");
    await x.click("text=Als Freund hinzufügen");
    await x.click(".dialog >> text=Fertig");
    await create(x, "Spam");
    await x.click("[aria-label=Exportieren]");
    await x.click(".menu >> text=Heft senden");
    await x.click("[aria-label='An Lena <3 senden']");
    await x.waitForSelector(".send-friends i");
    await arrives(a, ".post:has-text('Fremd')");
    eq(await a.locator(".post").allTextContents().then((l) => l.map((t) => t.includes("Spam"))), [false], "Fremde können Hefte schicken");
    await a.click(".post >> [aria-label=Ablehnen]");
    eq(await a.locator(".post").count(), 0, "abgelehnt");
    // removed: nothing arrives any more
    await a.click(".library button:has-text('mpfangen')");
    await a.click("text=Mein Code");
    await a.click("[aria-label='Mirjam entfernen']");
    await a.click(".dialog >> text=Fertig");
    await openNb(c, "Biologie");
    await c.click("[aria-label=Exportieren]");
    await c.click(".menu >> text=Heft senden");
    await c.click("[aria-label='An Lena <3 senden']");
    await c.waitForSelector(".send-friends i");
    await post(a);
    await a.waitForTimeout(700);
    eq(await a.locator(".post").count(), 0, "Entfernte können noch senden");
    // nothing readable on the server
    // (no short words: three letters turn up by chance in a megabyte of encrypted data)
    const disk = fs.readdirSync(s.data).filter((f) => /^(boxes|shares)/.test(f) && fs.statSync(path.join(s.data, f)).isFile()).map((f) => fs.readFileSync(path.join(s.data, f)).toString("latin1")).join();
    for (const word of ["Lena", "Mirjam", "Biologie", "hello"]) ok(!disk.includes(word), "lesbar auf dem Server: " + word);
    await own?.close();
  },

  async "Benutzername: tippen, anfragen, annehmen; auf allen eigenen Geräten"(b, s) {
    // nobody has let c and x in yet
    const [[a, a2], c, x] = await Promise.all([pair(b, s), device(b, s, null, true), device(b, s, null, true)]);
    const mine = async (p, name, handle) => {
      await p.click(".library button:has-text('mpfangen')");
      await p.click("text=Mein Code");
      await p.fill("[aria-label='Dein Name']", name);
      await p.click(".dialog button:has-text('Weiter')");
      await p.fill("[aria-label=Benutzername]", handle);
      await p.click("text=Sichern");
    };
    await mine(a, "Lena", "@Léna.M");
    await a.waitForSelector(".handle:has-text('@lena.m')");
    await mine(c, "Mirjam", "lena.m");
    await c.waitForSelector("[role=alert]:has-text('vergeben')");
    await c.fill("[aria-label=Benutzername]", "mia");
    await c.click("text=Sichern");
    await c.waitForSelector(".handle:has-text('@mia')");
    await c.click(".dialog >> text=Fertig");
    const ask = async (p, text) => {
      await p.click(".library button:has-text('mpfangen')");
      await p.fill("[aria-label='Benutzername, Link oder Code']", text);
      await p.click(".dialog button:has-text('Weiter')");
    };
    await ask(c, "niemand");
    await c.waitForSelector("[role=alert]:has-text('Diesen Namen gibt es nicht')");
    await c.click(".dialog >> text=Abbrechen");
    await ask(c, "Lena.M");
    await c.click("text=Anfragen");
    await c.click(".dialog >> text=Fertig");
    // a second one, who is turned down
    await ask(x, "lena.m");
    await x.fill("[aria-label='Dein Name']", "Fremd");
    await x.click(".dialog button:has-text('Weiter')");
    await x.click("text=Anfragen");
    await x.click(".dialog >> text=Fertig");
    const maySend = (p) => p.evaluate(async () => (await (await fetch("./api/status")).json()).maySend);
    eq([await maySend(c), await maySend(x)], [false, false], "eine Anfrage allein lässt schon herein");
    const people = (p) => p.evaluate(() => { const f = JSON.parse(localStorage.getItem("meganotes.friends.v1")); return { me: `${f.me.name}/${f.me.handle ?? ""}`, address: f.me.address, friends: f.friends.map((y) => `${y.name}/${y.handle ?? ""}`) }; });
    // the other own device is the same person and can answer
    await settle(a, a2);
    const [p1, p2] = [await people(a), await people(a2)];
    eq([p2.me, p2.address], ["Lena/lena.m", p1.address], "zweites Gerät ist jemand anderes");
    const post = (p) => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await a.click(".dialog >> text=Fertig");
    await arrives(a2, ".post:has-text('@mia')");
    await a2.click(".post:has-text('Fremd') >> [aria-label=Ablehnen]");
    await a2.click(".post:has-text('Mirjam') >> text=Annehmen");
    await a2.waitForSelector(".post", { state: "detached" });
    await settle(a2, a);
    eq((await people(a)).friends, ["Mirjam/mia"], "Freunde auf dem ersten Gerät");
    await keepAsking(c);
    await until(c, () => JSON.parse(localStorage.getItem("meganotes.friends.v1")).friends.length === 1, "Antwort kommt nicht an");
    eq((await people(c)).friends, ["Lena/lena.m"], "Freunde nach der Antwort");
    await until(c, async () => (await (await fetch("./api/status")).json()).maySend, "angenommen, darf aber nichts senden");
    await post(x);
    await x.waitForTimeout(500);
    eq([(await people(x)).friends, await maySend(x)], [[], false], "abgelehnt und doch dabei");
    // from now on one tap, in both directions and from every device
    await create(c, "Chemie");
    await write(c, 300, 200);
    await saved(c);
    await c.click("[aria-label=Exportieren]");
    await c.click(".menu >> text=Heft senden");
    await c.click("[aria-label='An Lena senden']");
    await c.waitForSelector(".send-friends i");
    await arrives(a, ".post:has-text('Chemie')");
    // a new user name on one device is the new one everywhere, and the old one is nobody's
    await a2.click(".library button:has-text('mpfangen')");
    await a2.click("text=Mein Code");
    await a2.click("[aria-label='Benutzernamen ändern']");
    await a2.fill("[aria-label=Benutzername]", "lena2");
    await a2.click("text=Sichern");
    await a2.waitForSelector(".handle:has-text('@lena2')");
    await settle(a2, a);
    eq((await people(a)).me, "Lena/lena2", "neuer Name auf dem ersten Gerät");
    const taken = await x.evaluate(async () => (await fetch("./api/name/lena.m")).status);
    eq(taken, 404, "alter Name führt noch hin");
    // not even the server can read who asks whom
    const disk = fs.readdirSync(s.data).filter((f) => /^boxes/.test(f)).map((f) => fs.readFileSync(path.join(s.data, f)).toString("latin1")).join();
    for (const word of ["Lena", "Mirjam", "Fremd", "hello", p1.address]) ok(!disk.includes(word), "lesbar auf dem Server: " + word);
  },

  async "Lernraum: einladen, sehen wer lernt, mitmachen, Zeichen geben, schließen"(b, s) {
    const [[a, a2], c] = await Promise.all([pair(b, s), device(b, s, null, true)]);
    const post = (p) => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    const mine = async (p, name) => {
      await p.click(".library button:has-text('mpfangen')");
      await p.click("text=Mein Code");
      await p.fill("[aria-label='Dein Name']", name);
      await p.click(".dialog button:has-text('Weiter')");
      await p.fill("[aria-label=Benutzername]", `${name}_raum`);
      await p.click("text=Sichern");
      await p.waitForSelector(".handle");
      await p.click(".dialog >> text=Fertig");
    };
    await Promise.all([mine(a, "Lena"), mine(c, "Mirjam")]);
    await c.click(".library button:has-text('mpfangen')");
    await c.fill("[aria-label='Benutzername, Link oder Code']", "lena_raum");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Anfragen");
    await c.click(".dialog >> text=Fertig");
    await arrives(a, ".post >> text=Annehmen");
    await a.click(".post >> text=Annehmen");
    await a.waitForSelector(".post", { state: "detached" });
    await keepAsking(c);
    await until(c, () => JSON.parse(localStorage.getItem("meganotes.friends.v1")).friends.length === 1, "nicht befreundet");
    // a room, and a friend in it
    await a.click("text=/^Freunde$/ >> nth=0");
    a.typing = "Abi-Keller";
    await a.click("text=Lernraum einrichten");
    await a.waitForSelector(".dialog h2:has-text('Abi-Keller')");
    await a.waitForSelector(".space .seat.me.here");
    await a.fill("[aria-label='Was lernst du?']", "Stochastik");
    await a.keyboard.press("Enter");
    await a.click("[aria-label=Einladen]");
    await a.click("[aria-label='Mirjam einladen']");
    await a.waitForSelector(".send-friends i");
    await a.click(".space .rhythm:has-text('Pomodoro')");
    await a.click(".space >> text=Start");
    await a.waitForSelector(".space .seat.me.work");
    await arrives(c, ".post:has-text('Abi-Keller') >> text=Reingehen");
    await c.click(".post:has-text('Abi-Keller') >> text=Reingehen");
    await c.waitForSelector(".space .seat[aria-label='Lena lernt']:has-text('Stochastik')");
    await a.waitForSelector(".space .seat[aria-label='Mirjam ist da']");
    // both have their break at the same time, but nobody gets time for nothing
    await a.evaluate(() => {
      const t = JSON.parse(localStorage.getItem("meganotes.timer.v1"));
      t.timer.from -= 10 * 60_000;
      localStorage.setItem("meganotes.timer.v1", JSON.stringify(t));
    });
    await a.reload();
    await a.waitForSelector(".space-row.inside");
    await c.waitForFunction(() => /^1[45]:/.test(document.querySelector(".space .seat.work .seat-clock")?.textContent ?? ""));
    await c.click(".space .seat[aria-label='Lena lernt'] button");
    await c.click("text=Mitmachen");
    await c.waitForSelector(".space .seat.me.work");
    const left = (p, who) => p.locator(`.space .seat[aria-label='${who} lernt'] .seat-clock`).textContent().then((t) => t.split(":").reduce((n, x) => n * 60 + +x, 0));
    await a.click(".space-row");
    await a.waitForSelector(".space .seat[aria-label='Mirjam lernt']");
    ok(Math.abs((await left(c, "Du")) - (await left(a, "Du"))) < 4, "Uhren laufen auseinander");
    const head = await c.evaluate(() => JSON.parse(localStorage.getItem("meganotes.timer.v1")).timer.head);
    ok(head > 9.9 * 60_000 && head < 10.5 * 60_000, "vorher Gelerntes zählt mit: " + head);
    // puts the iPad away while the clock is running: still there until the round is over
    const hide = (p, on) => p.evaluate((on) => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (on ? "hidden" : "visible") }); document.dispatchEvent(new Event("visibilitychange")); }, on);
    await hide(c, true);
    await a.waitForFunction(() => window.__spaces()[0].seats.some((x) => x.name === "Mirjam" && x.until > Date.now() + 5 * 60_000));
    await hide(c, false);
    await a.waitForFunction(() => window.__spaces()[0].seats.some((x) => x.name === "Mirjam" && x.until <= Date.now()));
    await c.waitForSelector(".space .seat[aria-label='Lena lernt']");
    // a sign: on the desk, or as a message while writing
    await c.click(".space .seat[aria-label='Lena lernt'] button");
    await c.click(".signs-row button:has-text('🔥')");
    await a.waitForSelector(".space .seat.me .sign:has-text('🔥')");
    await a.click(".dialog >> text=Fertig");
    await a.click("text=/^Dokumente$/");
    await create(a, "Mathe");
    await c.waitForTimeout(500);
    await c.click(".space .seat[aria-label='Lena lernt'] button");
    await c.click(".signs-row button:has-text('👏')");
    await a.waitForSelector(".toast.cheer:has-text('Mirjam'):has-text('👏')");
    // the other own device knows the room, too, and is the same person
    await settle(a, a2);
    await a2.click("text=/^Freunde$/ >> nth=0");
    await a2.click(".space-row:has-text('Abi-Keller')");
    await a2.waitForSelector(".space .seat[aria-label='Mirjam lernt']");
    await c.waitForTimeout(400);
    eq(await c.locator(".space .seats .seat").count(), 3, "Lena sitzt doppelt da");
    await a2.click(".space >> text=Rausgehen");
    // gone means gone
    await c.click(".space >> text=Rausgehen");
    await library(a);
    await a.waitForFunction(() => document.querySelectorAll(".space-row .faces .avatar").length <= 1);
    // nothing readable on the server, and a stranger with the number of the room sees nothing
    const disk = fs.readdirSync(path.join(s.data, "rooms")).filter((f) => fs.statSync(path.join(s.data, "rooms", f)).isFile()).map((f) => fs.readFileSync(path.join(s.data, "rooms", f)).toString("latin1")).join();
    for (const word of ["Abi-Keller", "Lena", "Mirjam", "Stochastik"]) ok(!disk.includes(word), "lesbar auf dem Server: " + word);
    // closed by whoever made it: gone for everybody
    await a.click("text=/^Freunde$/ >> nth=0");
    await a.click(".space-row");
    await a.click("text=Lernraum schließen");
    await a.waitForSelector(".space-first");
    await c.click(".space-row");
    await c.waitForSelector(".space [role=alert]");
    await c.click("text=Lernraum verlassen");
    await c.waitForSelector(".space-first");
  },

  async "Dazukommen: sehen wer lernt, anfragen, hereinlassen, ablehnen, unsichtbar sein"(b, s) {
    const [a, c, d] = await Promise.all([device(b, s), device(b, s), device(b, s)]);
    const mine = async (p, name, handle) => {
      await p.click(".library button:has-text('mpfangen')");
      await p.click("text=Mein Code");
      await p.fill("[aria-label='Dein Name']", name);
      await p.click(".dialog button:has-text('Weiter')");
      await p.fill("[aria-label=Benutzername]", handle);
      await p.click("text=Sichern");
      await p.waitForSelector(".handle");
      await p.click(".dialog >> text=Fertig");
    };
    await Promise.all([mine(a, "Idalia", "ida_dazu"), mine(c, "Tom", "tom_dazu"), mine(d, "Ole", "ole_dazu")]);
    const befriend = async (p) => {
      await p.click(".library button:has-text('mpfangen')");
      await p.fill("[aria-label='Benutzername, Link oder Code']", "ida_dazu");
      await p.click(".dialog button:has-text('Weiter')");
      await p.click("text=Anfragen");
      await p.click(".dialog >> text=Fertig");
      await arrives(a, ".post >> text=Annehmen");
      await a.click(".post >> text=Annehmen");
      await a.waitForSelector(".post", { state: "detached" });
      await keepAsking(p);
      await until(p, () => JSON.parse(localStorage.getItem("meganotes.friends.v1")).friends.length === 1, "nicht befreundet");
    };
    await befriend(c);
    await befriend(d);
    for (const p of [a, c, d]) await p.click("text=/^Freunde$/ >> nth=0");
    eq(await c.locator(".live-friends").count(), 0, "lernt schon, bevor jemand im Lernraum ist");
    a.typing = "Geheimkeller";
    await a.click("text=Lernraum einrichten");
    await a.waitForSelector(".space .seat.me.here");
    await a.fill("[aria-label='Was lernst du?']", "Vektoren");
    await a.keyboard.press("Enter");
    // both friends see it, but not which room it is
    await arrives(c, ".live-friends li:has-text('Idalia'):has-text('Vektoren')");
    await arrives(d, ".live-friends li:has-text('Idalia')");
    ok(!(await c.locator("body").textContent()).includes("Geheimkeller"), "der Name des Raums ist zu sehen");
    // asked while Idalia stands in the room: the question is there, too, and a no stays silent
    await d.click(".live-friends button");
    await d.waitForSelector(".live-friends button:disabled:has-text('Gefragt')");
    await arrives(a, ".space .post:has-text('Ole')");
    eq(await a.locator(".toast.knock").isVisible(), false, "Frage steht doppelt da");
    await a.click("[aria-label='Ole nicht hereinlassen']");
    await a.waitForSelector(".space .post", { state: "detached" });
    // … and while she is writing
    await a.click(".dialog >> text=Fertig");
    await a.click("text=/^Dokumente$/");
    await create(a, "Mathe");
    await c.click(".live-friends button");
    await arrives(a, ".toast.knock:has-text('Tom')");
    await a.click(".toast.knock button:text-is('Ja')");
    await a.waitForSelector(".toast.knock", { state: "detached" });
    await arrives(c, ".post:has-text('Geheimkeller') >> text=Reingehen");
    await c.click(".post:has-text('Geheimkeller') >> text=Reingehen");
    await c.waitForSelector(".space .seat[aria-label^='Idalia']");
    // whoever knows the room doesn't have to ask again
    await c.click(".space >> text=Rausgehen");
    await c.click(".live-friends >> text=Reingehen");
    await c.waitForSelector(".space .seat[aria-label^='Idalia']");
    await c.click(".space >> text=Rausgehen");
    eq(await d.locator(".post").count(), 0, "abgelehnt und doch eingeladen");
    // not seen any more, and seen again; the shown week and the name stay as they are
    await library(a);
    await a.click("text=/^Freunde$/ >> nth=0");
    await a.click(".space-row");
    await a.click(".space .space-seen input");
    await arrives(c, ".live-friends", "detached");
    await arrives(d, ".live-friends", "detached");
    await a.click(".space .space-seen input");
    await arrives(d, ".live-friends li:has-text('Idalia')");
    // gone means gone, also if the app was closed instead
    await a.evaluate(() => sessionStorage.clear());
    await a.reload();
    await arrives(d, ".live-friends", "detached");
    const disk = fs.readdirSync(s.data).filter((f) => /^boxes/.test(f)).map((f) => fs.readFileSync(path.join(s.data, f)).toString("latin1")).join();
    for (const word of ["Vektoren", "Geheimkeller", "Idalia"]) ok(!disk.includes(word), "lesbar auf dem Server: " + word);
  },

  async "Sprechen: Freund lernt allein, wird gefragt, beide hören sich, stumm, auflegen"(b, s) {
    const [a, c] = await Promise.all([device(b, s), device(b, s)]);
    const mine = async (p, name, handle) => {
      await p.click(".library button:has-text('mpfangen')");
      await p.click("text=Mein Code");
      await p.fill("[aria-label='Dein Name']", name);
      await p.click(".dialog button:has-text('Weiter')");
      await p.fill("[aria-label=Benutzername]", handle);
      await p.click("text=Sichern");
      await p.waitForSelector(".handle");
      await p.click(".dialog >> text=Fertig");
    };
    await Promise.all([mine(a, "Udo", "udo_ton"), mine(c, "Eva", "eva_ton")]);
    await c.click(".library button:has-text('mpfangen')");
    await c.fill("[aria-label='Benutzername, Link oder Code']", "udo_ton");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Anfragen");
    await c.click(".dialog >> text=Fertig");
    await arrives(a, ".post >> text=Annehmen");
    await a.click(".post >> text=Annehmen");
    await keepAsking(c);
    await until(c, () => JSON.parse(localStorage.getItem("meganotes.friends.v1")).friends.length === 1, "nicht befreundet");
    await c.click("text=/^Freunde$/ >> nth=0");
    // Udo learns alone with the clock: Eva sees him at the desk, the lamp is on and the time runs
    await a.click("text=/^Lernen$/ >> nth=0");
    await a.click(".learn-hub .rhythm:has-text('Pomodoro')");
    await a.click(".learn-hub >> text=Start");
    await arrives(c, ".live-friends .seat.work[aria-label='Udo lernt'] .shade.on");
    ok(/^2[45]:/.test(await c.locator(".live-friends .seat-clock").textContent()), "Uhr des Freundes stimmt nicht");
    // she asks, he agrees, and there is a room for the two
    await c.click(".live-friends button");
    await arrives(a, ".toast.knock:has-text('Eva')");
    await a.click(".toast.knock button:text-is('Ja')");
    await arrives(c, ".post:has-text('Udo & Eva') >> text=Reingehen");
    await c.click(".post:has-text('Udo & Eva') >> text=Reingehen");
    await c.waitForSelector(".space .seat[aria-label='Udo lernt']");
    await a.click("text=/^Freunde$/ >> nth=0");
    await a.click(".space-row:has-text('Udo & Eva')");
    await a.waitForSelector(".space .seat[aria-label='Eva ist da']");
    // talking: only who wants to, and the other one sees it
    await a.click(".talk >> text=Sprechen");
    await c.waitForSelector(".space .seat[aria-label='Udo lernt'] .talks");
    eq(await c.evaluate(() => window.__heard()), 0, "Mikrofon an, ohne gefragt zu haben");
    await c.click(".talk >> text=Mitreden");
    await Promise.all([a, c].map((p) => p.waitForFunction(async () => (await window.__heard()) > 2000)));
    // goes on while writing
    await c.click(".dialog >> text=Fertig");
    await c.waitForSelector(".voice-pill:has-text('Udo')");
    await c.click(".voice-pill [aria-label='Mikrofon ausschalten']");
    await c.waitForSelector(".voice-pill [aria-label='Mikrofon einschalten']");
    // another window in front doesn't end it
    await c.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
    await c.waitForTimeout(1500);
    eq(await a.locator(".space .seat[aria-label='Eva ist da'] .talks").count(), 1, "im Hintergrund aufgelegt");
    await c.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange")); });
    await c.click(".voice-pill >> text=Auflegen");
    await c.waitForSelector(".voice-pill", { state: "detached" });
    await a.waitForFunction(() => !document.querySelector(".space .seat[aria-label='Eva ist da'] .talks"));
    // going out hangs up
    await a.click(".space >> text=Rausgehen");
    await a.waitForTimeout(300);
    eq(await a.locator(".voice-pill").count(), 0, "draußen und noch zu hören");
  },

  async "Lernraum ohne Zugangscode: eröffnen, Freund einladen, zusammen lernen"(b, s) {
    const [a, c] = await Promise.all([device(b, s, null, true), device(b, s, null, true)]);
    const mine = async (p, name, handle) => {
      await p.click(".library button:has-text('mpfangen')");
      await p.click("text=Mein Code");
      await p.fill("[aria-label='Dein Name']", name);
      await p.click(".dialog button:has-text('Weiter')");
      await p.fill("[aria-label=Benutzername]", handle);
      await p.click("text=Sichern");
      await p.waitForSelector(".handle");
      await p.click(".dialog >> text=Fertig");
    };
    // the name is asked for on the way, a code is not
    await a.click("text=/^Freunde$/ >> nth=0");
    a.typing = "Ohne Code";
    await a.click("text=Lernraum einrichten");
    await a.fill("[aria-label='Dein Name']", "Pia");
    await a.click(".dialog button:has-text('Weiter')");
    await a.waitForSelector(".dialog h2:has-text('Ohne Code')");
    await a.waitForSelector(".space .seat.me.here");
    eq(await a.locator("[aria-label=Zugangscode]").count(), 0, "fragt nach dem Zugangscode");
    await a.click(".dialog >> text=Fertig");
    await a.click("text=/^Dokumente$/");
    await a.click(".library button:has-text('mpfangen')");
    await a.click("text=Mein Code");
    await a.fill("[aria-label=Benutzername]", "pia_frei");
    await a.click("text=Sichern");
    await a.waitForSelector(".handle");
    await a.click(".dialog >> text=Fertig");
    await mine(c, "Jan", "jan_frei");
    await c.click(".library button:has-text('mpfangen')");
    await c.fill("[aria-label='Benutzername, Link oder Code']", "pia_frei");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Anfragen");
    await c.click(".dialog >> text=Fertig");
    await arrives(a, ".post >> text=Annehmen");
    await a.click(".post >> text=Annehmen");
    await keepAsking(c);
    await until(c, () => JSON.parse(localStorage.getItem("meganotes.friends.v1")).friends.length === 1, "nicht befreundet");
    // sees her learning, asks, and both sit there
    await c.click("text=/^Freunde$/ >> nth=0");
    await arrives(c, ".live-friends li:has-text('Pia')");
    await c.click(".live-friends button");
    await arrives(a, ".toast.knock:has-text('Jan')");
    await a.click(".toast.knock button:text-is('Ja')");
    await arrives(c, ".post:has-text('Ohne Code') >> text=Reingehen");
    await c.click(".post:has-text('Ohne Code') >> text=Reingehen");
    await c.waitForSelector(".space .seat[aria-label^='Pia']");
    await a.click("text=/^Freunde$/ >> nth=0");
    await a.click(".space-row");
    await a.waitForSelector(".space .seat[aria-label^='Jan']");
    const maySend = (p) => p.evaluate(async () => (await (await fetch("./api/status")).json()).maySend);
    eq([await maySend(a), await maySend(c)], [false, false], "der Lernraum schaltet alles andere frei");
    await a.click("text=Lernraum schließen");
    await c.waitForSelector(".space [role=alert]");
  },

  async "Empfehlung: Link mit Lernset, Follower kommt herein, Zahlen stimmen, Impressum"(b, s0) {
    // a server of its own: it can only have one owner
    const s = Object.assign(await server(fs.mkdtempSync(path.join(tmp, "empfehlung-"))), { contexts: s0.contexts });
    const a = await device(b, s);
    await create(a, "Prüfungsset");
    await write(a, 200, 200);
    await saved(a);
    await library(a);
    await settings(a);
    await a.click("text=Empfehlungen");
    await a.click("text=Neuer Link");
    await a.fill("#p-name", "Mia lernt");
    await a.selectOption("#p-book", { label: "Prüfungsset" });
    await a.click(".dialog >> text=Sichern");
    await a.click(".partners button");
    const link = await a.locator(".partner-link").textContent();
    ok(link.endsWith("#von=mia-lernt"), "Link: " + link);
    await a.click("[aria-label='Mia lernt'] >> text=Abbrechen");
    await a.click("[aria-label=Empfehlungen] >> text=Fertig");
    // a follower: greeted, and one tap away from the set
    const c = await device(b, s, null, true);
    await c.goto("about:blank");
    await visit(c, s.url + "#von=mia-lernt");
    await c.waitForSelector(".recommended:has-text('Mia lernt')");
    ok(!c.url().includes("von="), "Link bleibt in der Adresse");
    await until(c, async () => (await (await fetch("./api/status")).json()).maySend, "darf nichts teilen");
    await c.click(".welcome >> text=Prüfungsset");
    await c.click(".dialog button:has-text('Öffnen')");
    await c.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 1);
    await library(c);
    // looking isn't beginning; a notebook of one's own is
    const numbers = async () => {
      await settings(a);
      await a.click("text=Empfehlungen");
      await a.waitForSelector(".numbers");
      const n = await a.locator(".numbers b").allTextContents();
      await a.click("[aria-label=Empfehlungen] >> text=Fertig");
      await a.click(".dialog >> text=Fertig");
      return n.join();
    };
    await a.click(".dialog >> text=Fertig");
    eq(await numbers(), "1,0,0", "nach dem Ansehen");
    await c.click(".lib-quick >> text=Notizbuch");
    await c.fill("input[placeholder=Titel]", "Mein Heft");
    await c.click("text=Erstellen");
    await c.waitForFunction(() => window.__engine?.pages.length > 0);
    // comes back once more, and again after more than a week
    await visit(c, s.url + "#von=mia-lernt");
    await c.waitForTimeout(400);
    eq(await numbers(), "1,1,0", "nach dem Anfangen");
    await c.evaluate(() => { const f = JSON.parse(localStorage.getItem("meganotes.from.v1")); f.began -= 8 * 86_400_000; localStorage.setItem("meganotes.from.v1", JSON.stringify(f)); });
    await c.reload();
    await c.waitForSelector("#root > *");
    await c.waitForTimeout(400);
    eq(await numbers(), "1,1,1", "nach einer Woche");
    // a second device with the access code isn't the owner
    const x = await device(b, s);
    await settings(x);
    await x.click("text=Empfehlungen");
    await x.waitForSelector("[role=alert]:has-text('anderen Gerät')");
    // imprint: gaps aren't published
    await settings(a);
    await a.click("text=Impressum und Datenschutz");
    await a.fill("#o-name", "Erika Muster");
    await a.fill("#o-street", "Postfach 12");
    await a.fill("#o-town", "12345 Musterstadt");
    await a.fill("#o-mail", "post@example.org");
    await a.click("text=Veröffentlichen");
    await a.waitForTimeout(300);
    ok(await a.locator("#o-name").count(), "mit Postfach veröffentlicht");
    await a.fill("#o-street", "Musterweg 1");
    await a.click("text=Texte ansehen");
    const texts = [await a.inputValue("#a-imprint"), await a.inputValue("#a-privacy")];
    ok(!/undefined|\[|\$\{|Telefon/.test(texts.join()) && texts.every((t) => t.includes("Erika Muster") && t.includes("Musterweg 1")), texts.join("\n").slice(0, 400));
    await a.click("text=Veröffentlichen");
    await a.waitForSelector("#a-imprint", { state: "detached" });
    // the details are there again, to be changed
    await a.click("text=Impressum und Datenschutz");
    await a.waitForFunction(() => document.querySelector("#o-street")?.value === "Musterweg 1");
    await a.click(".dialog:has(#o-street) >> text=Abbrechen");
    const d = await device(b, s, null, true);
    await d.click(".legal >> text=Impressum");
    await d.waitForSelector(".legal-text:has-text('Musterweg 1')");
  },

  async "Lernpakt: versprechen, Tage sehen, anstupsen, beenden"(b, s) {
    const [a, c, x] = await Promise.all([device(b, s), device(b, s), device(b, s)]);
    const mine = async (p, name) => {
      await p.click("text=/^Freunde$/ >> nth=0");
      await p.click(".social >> text=Mein Code");
      await p.fill("[aria-label='Dein Name']", name);
      await p.click(".dialog button:has-text('Weiter')");
      await p.fill("[aria-label=Benutzername]", `${name}_pakt`);
      await p.click("text=Sichern");
      await p.waitForSelector(".handle");
      await p.click(".dialog >> text=Fertig");
    };
    await Promise.all([mine(a, "Lena"), mine(c, "Mia"), mine(x, "Tom")]);
    for (const p of [c, x]) {
      await p.click(".social [aria-label='Freund hinzufügen']");
      await p.fill("[aria-label='Benutzername, Link oder Code']", "lena_pakt");
      await p.click(".dialog button:has-text('Weiter')");
      await p.click("text=Anfragen");
      await p.click(".dialog >> text=Fertig");
      await arrives(a, ".post >> text=Annehmen");
      await a.click(".post >> text=Annehmen");
      await a.waitForSelector(".post", { state: "detached" });
      await arrives(p, ".social [aria-label=Lena]");
    }
    const day = await a.evaluate(() => (new Date(Date.now() - 4 * 3_600_000).getDay() + 6) % 7);
    const names = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
    const learn = (p, min) => p.evaluate(async (ms) => (await window.__sync.db()).put("sessions", { id: "p" + ms, kind: "focus", at: Date.now(), ms }), min * 60_000);
    // 30 minutes a day with Mia, today included; Tom hears nothing of it
    await a.click("text=Lernpakt schließen");
    if (day > 4) await a.click(`.pact-week [aria-label=${names[day]}]`);
    ok(await a.isDisabled("text=Versprochen"), "Pakt ohne Partner");
    await a.click("[aria-label=Lernpakt] >> [role=dialog] >> [aria-label=Mia]").catch(() => a.click("[role=dialog] [aria-label=Mia]"));
    await a.click("text=Versprochen");
    await a.waitForSelector(".pact li:has-text('Du')");
    await arrives(c, ".pact li:has-text('Lena'):has-text('30 Min.')");
    await c.waitForSelector(`.pact li:has-text('Lena') [aria-label='${names[day]}: heute dran']`);
    // Mia pokes her, Lena begins with one tap
    await c.click("[aria-label='Lena anstupsen']");
    await arrives(a, ".toast.nudged:has-text('Mia')");
    await a.click(".toast.nudged >> text=25 Min. starten");
    await a.waitForSelector(".clock-btn.on");
    // kept: Mia sees it
    await learn(a, 35);
    await a.reload();
    await a.waitForSelector(`.pact li:has-text('Du') [aria-label='${names[day]}: geschafft']`);
    await keepAsking(a);
    await arrives(c, `.pact li:has-text('Lena') [aria-label='${names[day]}: geschafft']`);
    eq(await c.locator("[aria-label='Lena anstupsen']").count(), 0, "anstupsen, obwohl geschafft");
    // Mia joins in; the other way round it works, too
    await c.click("text=Auch mitmachen");
    await c.click("text=Versprochen");
    await arrives(a, ".pact li:has-text('Mia')");
    await arrives(x, ".social [aria-label=Lena]");
    eq(await x.locator(".pact li").count(), 0, "Tom sieht fremde Pakte");
    // over: gone on the other side
    await a.click(".pact >> text=Ändern");
    await a.click("text=Lernpakt beenden");
    await a.waitForSelector(".pact li:has-text('Du')", { state: "detached" });
    await arrives(c, ".pact li:has-text('Lena')", "detached");
  },

  async "Feed: Heft zeigen, durchblättern, Herz, übernehmen, wieder wegnehmen"(b, s) {
    const [[a, a2], c, x] = await Promise.all([pair(b, s), device(b, s, null, true), device(b, s, null, true)]);
    const post = (p) => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    const mine = async (p, name) => {
      await p.click("text=/^Freunde$/ >> nth=0");
      await p.click(".social >> text=Mein Code");
      await p.fill("[aria-label='Dein Name']", name);
      await p.click(".dialog button:has-text('Weiter')");
      await p.fill("[aria-label=Benutzername]", `${name}_feed`);
      await p.click("text=Sichern");
      await p.waitForSelector(".handle");
      await p.click(".dialog >> text=Fertig");
    };
    await Promise.all([mine(a, "Lena"), mine(c, "Mia"), mine(x, "Tom")]);
    await c.click(".social [aria-label='Freund hinzufügen']");
    await c.fill("[aria-label='Benutzername, Link oder Code']", "lena_feed");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Anfragen");
    await c.click(".dialog >> text=Fertig");
    await arrives(a, ".post >> text=Annehmen");
    await a.click(".post >> text=Annehmen");
    await a.waitForSelector(".social [aria-label=Mia]");
    await arrives(c, ".social [aria-label=Lena]");
    // an empty notebook has nothing to show
    await a.click("text=/^Dokumente$/");
    await create(a, "Leer");
    await library(a);
    await a.click("text=/^Freunde$/ >> nth=0");
    await a.click("text=Heft zeigen");
    await a.click(".pick-books >> text=Leer");
    await a.waitForSelector("[role=alert]:has-text('noch nichts')");
    await a.click(".dialog >> text=Abbrechen");
    await a.click("text=/^Dokumente$/");
    await a.click(".lib-quick >> text=Notizbuch");
    await a.fill("input[placeholder=Titel]", "Ableitungen");
    await a.click("text=Erstellen");
    await a.waitForFunction(() => window.__engine?.pages.length > 0);
    await write(a, 200, 200);
    await a.click("[aria-label=Mehr]");
    await a.click(".menu >> text=Seite danach einfügen");
    await a.waitForFunction(() => window.__engine.pages.length === 2);
    await a.waitForTimeout(400);
    await write(a, 200, 250);
    await a.waitForFunction(() => window.__engine.pages[1].strokes.length === 1);
    await saved(a);
    await a.click("[aria-label=Mehr]");
    await a.click(".menu >> text=Karteikarten");
    await a.click("text=Neue Karte");
    await a.fill("[placeholder='Frage oder Begriff']", "Was ist f?");
    await a.fill("[placeholder=Antwort]", "Eine Funktion");
    await a.click("text=Sichern");
    await a.waitForSelector(".card-list >> text=Was ist f?");
    await a.click(".dialog >> text=Fertig");
    await a.click("[aria-label=Exportieren]");
    await a.click(".menu >> text=Heft senden");
    // whoever is looking at the page of the friends sees it at once and needs no dot
    await c.click("text=/^Dokumente$/");
    await a.click("text=Allen Freunden zeigen");
    await a.waitForSelector(".send-way:has-text('Allen Freunden zeigen'):disabled >> svg");
    await a.click(".dialog >> text=Fertig");
    // there it is, page by page; a dot says there is something new
    await arrives(c, ".views .dot");
    await c.click("text=/^Freunde$/ >> nth=0");
    await c.waitForSelector(".feed li:has-text('Ableitungen'):has-text('Lena')");
    await c.waitForFunction(() => { const l = [...document.querySelectorAll(".feed-pages img")]; return l.length === 2 && l.every((i) => i.complete && i.naturalWidth > 500); });
    // liked first, then rather: this page I don't understand
    await c.click(".say >> text=Gefällt mir");
    await c.waitForSelector(".say .on:has-text('Gefällt mir')");
    await c.evaluate(() => { const b = document.querySelector(".feed-pages"); b.scrollLeft = b.clientWidth; });
    await c.waitForFunction(() => document.querySelectorAll(".feed-dots i")[1].className === "on");
    await c.click(".say >> text=Verstehe ich nicht");
    await c.waitForSelector(".say .on:has-text('S. 2')");
    await library(a);
    await a.click("text=/^Freunde$/ >> nth=0");
    await arrives(a, ".said .stuck:has-text('Mia · Seite 2')");
    eq(await a.locator(".said li").count(), 1, "alte Reaktion bleibt stehen");
    // the cards of the notebook come as a small quiz
    await c.click(".feed-foot >> text=1 Karte");
    await c.waitForSelector(".reel:has-text('Was ist f?')");
    await c.keyboard.press(" ");
    await c.click(".reel >> text=Gewusst");
    await c.waitForSelector(".reel.end:has-text('/ 1')");
    // it is dark there in the light design, too
    const light = await c.locator(".reel.end .today-face > *").evaluateAll((l) => l.map((e) => Math.min(...getComputedStyle(e).color.match(/\d+/g).slice(0, 3).map(Number))));
    ok(light.length === 2 && light.every((x) => x > 150), "Ergebnis ist dunkel auf dunkel: " + light);
    await c.click(".reels >> text=Fertig");
    // the other own device shows the same
    await settle(a, a2);
    await a2.click("text=/^Freunde$/ >> nth=0");
    await a2.waitForSelector(".feed li:has-text('Ableitungen'):has-text('Du')");
    // take it along and write in it
    await c.click(".feed >> text=Übernehmen");
    await c.click(".dialog button:has-text('Öffnen')");
    await c.waitForFunction(() => window.__engine?.pages.length === 2 && window.__engine.pages[0].strokes.length === 1);
    eq(await c.evaluate(async () => (await (await window.__sync.db()).getAll("cards")).map((x) => x.front + x.back).join()), "Was ist f?Eine Funktion", "Karten nicht mit übernommen");
    await library(c);
    await c.click("text=/^Freunde$/ >> nth=0");
    // shown once more: the new one takes the place of the old one
    await a.click("text=Heft zeigen");
    await a.click(".pick-books >> text=Ableitungen");
    await a.waitForSelector(".dialog", { state: "detached" });
    await keepAsking(c);
    await c.waitForFunction(() => document.querySelectorAll(".feed > li").length === 1 && !document.querySelector(".say .on"));
    // the garden: only who takes part sees and is seen
    const learn = (p, min) => p.evaluate(async (ms) => (await window.__sync.db()).put("sessions", { id: "s" + ms, kind: "focus", at: Date.now(), ms }), min * 60_000);
    await learn(a, 90);
    await learn(c, 30);
    await a.click(".shared-garden >> text=Mitmachen");
    await a.waitForSelector(".shared-garden li:has-text('1 Std. 30 Min.')");
    eq(await a.locator(".shared-garden li").count(), 1, "Mia macht noch gar nicht mit");
    await c.click(".shared-garden >> text=Mitmachen");
    await arrives(c, ".shared-garden li:has-text('Lena'):has-text('1 Std. 30 Min.')");
    await c.waitForSelector(".shared-garden header:has-text('2 Std.')");
    await arrives(a, ".shared-garden li:has-text('Mia'):has-text('30 Min.')");
    await c.click(".shared-garden >> text=Nicht mehr mitmachen");
    await c.waitForSelector(".shared-garden >> text=Mitmachen");
    await c.waitForTimeout(400);
    await keepAsking(a);
    await a.waitForFunction(() => document.querySelectorAll(".shared-garden li").length === 1);
    // somebody who isn't a friend sees nothing, whatever they send is thrown away
    await post(x);
    eq(await x.locator(".feed > li").count(), 0, "Fremde sehen das Heft");
    // taken back from the other device: gone for everybody, but not what was taken along
    await settle(a, a2);
    await a2.click("[aria-label='Ableitungen nicht mehr zeigen']");
    await a2.waitForSelector(".feed-none");
    await arrives(c, ".feed-none");
    await c.click("text=/^Dokumente$/");
    await c.waitForSelector("[aria-label='Ableitungen öffnen']");
    const disk = fs.readdirSync(s.data).filter((f) => /^(boxes|shares)/.test(f) && fs.statSync(path.join(s.data, f)).isFile()).map((f) => fs.readFileSync(path.join(s.data, f)).toString("latin1")).join();
    ok(!disk.includes("Ableitungen"), "lesbar auf dem Server");
  },

  async "Zwei eigene Geräte leeren den Briefkasten: was ein Freund zurücknimmt, bleibt weg"(b, s) {
    const [[a, a2], c] = await Promise.all([pair(b, s), device(b, s, null, true)]);
    const mine = async (p, name) => {
      await p.click("text=/^Freunde$/ >> nth=0");
      await p.click(".social >> text=Mein Code");
      await p.fill("[aria-label='Dein Name']", name);
      await p.click(".dialog button:has-text('Weiter')");
      await p.fill("[aria-label=Benutzername]", `${name}_kasten`);
      await p.click("text=Sichern");
      await p.waitForSelector(".handle");
      await p.click(".dialog >> text=Fertig");
    };
    await Promise.all([mine(a, "Lena"), mine(c, "Mia")]);
    await c.click(".social [aria-label='Freund hinzufügen']");
    await c.fill("[aria-label='Benutzername, Link oder Code']", "lena_kasten");
    await c.click(".dialog button:has-text('Weiter')");
    await c.click("text=Anfragen");
    await c.click(".dialog >> text=Fertig");
    await arrives(a, ".post >> text=Annehmen");
    await a.click(".post >> text=Annehmen");
    await a.waitForSelector(".social [aria-label=Mia]");
    await arrives(c, ".social [aria-label=Lena]");
    await settle(a, a2);
    await a2.click("text=/^Freunde$/ >> nth=0");
    await a.click(".shared-garden >> text=Mitmachen");
    await a.waitForSelector(".shared-garden >> text=Nicht mehr mitmachen");
    await settle(a, a2);
    await a2.waitForSelector(".shared-garden >> text=Nicht mehr mitmachen");
    // only one of the two gets to the letterbox, and what it finds doesn't reach the other yet
    const shut = (p, ...what) =>
      p.evaluate((what) => {
        const real = (window.__real ??= window.fetch);
        window.fetch = (url, init) => (what.some((w) => String(url).includes(w)) ? Promise.reject(new TypeError("Load failed")) : real(url, init));
      }, what);
    await shut(a2, "/api/box/");
    await shut(a, "/api/sync/");
    await c.evaluate(async () => (await window.__sync.db()).put("sessions", { id: "s1", kind: "focus", at: Date.now(), ms: 30 * 60_000 }));
    await c.click(".shared-garden >> text=Mitmachen");
    await arrives(a, ".shared-garden li:has-text('Mia'):has-text('30 Min.')");
    // the other one hears first that it is over, without ever having seen it
    await shut(a, "/api/box/", "/api/sync/");
    const gone = a2.evaluate(
      () =>
        new Promise((ok) => {
          const real = window.__real;
          window.fetch = async (url, init) => {
            const r = await real(url, init);
            if (init?.method === "DELETE" && String(url).includes("/api/box/")) ok(true);
            return r;
          };
        }),
    );
    await c.click(".shared-garden >> text=Nicht mehr mitmachen");
    await c.waitForSelector(".shared-garden >> text=Mitmachen");
    await keepAsking(a2);
    await gone;
    await shut(a);
    await a.evaluate(() => window.dispatchEvent(new Event("online")));
    await settle(a2, a);
    await settle(a, a2);
    for (const p of [a, a2]) eq(await p.locator(".shared-garden li").count(), 1, "Mias Garten bleibt stehen");
  },

  async "Freunde: zwei Geräte, die vorher jedes für sich Freunde hatten, werden eine Person"(b, s) {
    const [a, a2, c, d] = await Promise.all([device(b, s), device(b, s), device(b, s), device(b, s)]);
    const names = { a: "Lena", a2: "Lena iPhone", c: "Mia", d: "Tom" };
    const old = async (p, name) => {
      await p.click(".library button:has-text('mpfangen')");
      await p.click("text=Mein Code");
      await p.fill("[aria-label='Dein Name']", name);
      await p.click(".dialog button:has-text('Weiter')");
      await p.waitForSelector("[aria-label='Mein QR-Code']");
      await p.click(".dialog >> text=Fertig");
    };
    await Promise.all(Object.entries({ a, a2, c, d }).map(([k, p]) => old(p, names[k])));
    // as version 0.48 left it: everything only in the settings of this browser
    const link = {};
    for (const [k, p] of Object.entries({ a, a2, c, d })) {
      link[k] = await p.evaluate(() => { const { me } = JSON.parse(localStorage.getItem("meganotes.friends.v1")); return { address: me.address, name: me.name }; });
    }
    const befriend = async (p, friends) => {
      await p.evaluate(async (friends) => {
        const { me } = JSON.parse(localStorage.getItem("meganotes.friends.v1"));
        await (await window.__sync.db()).clear("people");
        localStorage.setItem("meganotes.friends.v1", JSON.stringify({ me: { address: me.address, secret: me.secret, name: me.name }, friends }));
      }, friends);
      await p.reload();
      await until(p, async () => (await (await window.__sync.db()).count("people")) > 2, "nicht übernommen");
    };
    await befriend(a, [link.c]);
    await befriend(a2, [link.d]);
    await befriend(c, [link.a]);
    await befriend(d, [link.a2]);
    // now both devices are kept in step
    await settings(a);
    await a.locator("button", { hasText: /^(Abgleich einschalten|Neu anfangen)$/ }).click();
    const code = (await a.locator("output").textContent()).replace(/-/g, "");
    await a.click("text=Fertig");
    await a2.evaluate((code) => localStorage.setItem("meganotes.sync.v1", JSON.stringify({ code })), code);
    await a2.reload();
    await a2.waitForSelector(".library");
    await settle(a, a2, a);
    const friends = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("meganotes.friends.v1")).friends.map((x) => x.name).join());
    eq([await friends(a), await friends(a2)], ["Mia,Tom", "Mia,Tom"], "Freunde nicht zusammengeführt");
    const post = (p) => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    const send = async (p, title, to) => {
      await create(p, title);
      await write(p, 300, 200);
      await saved(p);
      await p.click("[aria-label=Exportieren]");
      await p.click(".menu >> text=Heft senden");
      await p.click(`[aria-label='An ${to} senden']`);
      await p.waitForSelector(".send-friends i");
      await p.click(".dialog >> text=Fertig");
      await library(p);
    };
    // Tom only knows the address of the second device; whatever the first one sends arrives all the same
    await send(a, "Von eins", "Tom");
    await arrives(d, ".post:has-text('Von eins')");
    await send(d, "Zurück", "Lena iPhone");
    await arrives(a, ".post:has-text('Zurück')");
    await send(a2, "Von zwei", "Mia");
    await arrives(c, ".post:has-text('Von zwei')");
  },

  async "Senden: Link kommt in das offene Heft, wird mit abgeglichen, lässt sich löschen"(b, s) {
    const [a, a2] = await pair(b, s);
    const c = await device(b, s, null, true);
    await create(a, "Mitschrift");
    await write(a, 300, 200);
    await saved(a);
    const link = await sendLink(a);
    await c.goto("about:blank");
    await visit(c, link);
    await c.click(".dialog button:has-text('Öffnen')");
    await c.waitForFunction(() => window.__engine?.pages.length > 0);
    await write(c, 300, 300);
    await saved(c);
    const back = await sendLink(c);
    // tapped while the notebook is open
    await write(a, 300, 400);
    await a.evaluate((h) => (location.hash = h), "#" + back.split("#")[1]);
    await a.click(".dialog button:has-text('zusammenführen')");
    await a.waitForFunction(() => window.__engine?.pages[0]?.strokes.length === 3);
    await settle(a, a2);
    await equal(a, a2);
    // taken back: nobody else gets it
    await a.click("[aria-label=Exportieren]");
    await a.click(".menu >> text=Heft senden");
    await a.click(".old-links [aria-label*='löschen']");
    await a.waitForFunction(() => !document.querySelector(".old-links"));
    await a.click(".dialog >> text=Abbrechen");
    const d = await device(b, s, null, true);
    for (const [text, want] of [[link, "abgelaufen oder wurde gelöscht"], ["0000-0000-0000-0000", "abgelaufen oder wurde gelöscht"], ["hallo", "Diesen Namen gibt es nicht"], ["https://example.org/hallo", "kein Link zu einem Heft"]]) {
      await d.click(".library button:has-text('mpfangen')");
      await d.fill("[aria-label='Benutzername, Link oder Code']", text);
      await d.click(".dialog button:has-text('Weiter')");
      await d.waitForSelector(`.dialog [role=alert]:has-text('${want}')`);
      await d.click(".dialog >> text=Abbrechen");
    }
    // without a code and without ever having received something: asks for the code, then goes on
    await create(d, "Neu");
    await d.click("[aria-label=Exportieren]");
    await d.click(".menu >> text=Heft senden");
    await d.click(".send-way:has-text('Link')");
    await d.fill("[aria-label=Zugangscode]", CODE);
    await d.click("button:has-text('Freischalten')");
    await d.waitForSelector(".link-code");
  },
};

(async () => {
  const only = process.argv[2];
  const b = await playwright[process.env.BROWSER ?? "chromium"].launch(process.env.BROWSER ? {} : { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const s = await server(path.join(tmp, "daten"));
  s.cookie = await fetch(s.url + "api/login", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ code: CODE }) }).then((r) => r.headers.get("set-cookie").split(";")[0].slice(5));
  let failed = 0;
  // The devices of different tests know nothing of each other, so they can share a server.
  // In WebKit every device is a browser of its own: too many at once and nothing loads in time.
  const queue = Object.entries(tests).filter(([name]) => (!only || name.includes(only)) && !(process.env.BROWSER && /^Sprechen/.test(name))); // no microphone there
  const work = async () => {
    for (let next; (next = queue.shift()); ) {
      const [name, fn] = next;
      const t = Date.now();
      const own = Object.assign(Object.create(s), { contexts: [] });
      try {
        let limit;
        await Promise.race([fn(b, own), new Promise((_, no) => (limit = setTimeout(() => no(new Error("hängt")), 240_000)))]).finally(() => clearTimeout(limit));
        console.log(`✓ ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
      } catch (e) {
        failed++;
        console.log(`✗ ${name}\n    ${e.message.split("\n").slice(0, 4).join("\n    ")}\n    Zeile ${[...(e.stack ?? "").matchAll(/sync\.cjs:(\d+)/g)].map((m) => m[1]).join(" < ") || "unbekannt"}\n    Last ${os.loadavg()[0].toFixed(1)} auf ${os.cpus().length} Kernen, frei ${Math.round(os.freemem() / 1e6)} von ${Math.round(os.totalmem() / 1e6)} MB`);
        // what was on the screens
        for (const c of own.contexts)
          for (const p of c.pages()) {
            const seen = await Promise.race([
              p.evaluate(async () => [document.body.innerText.replace(/\s+/g, " ").slice(0, 160), document.querySelector(".dialog")?.innerText.replace(/\s+/g, " ").slice(0, 160) ?? "kein Fenster", await Promise.race([indexedDB.databases().then((l) => l.map((d) => d.name + d.version).join()), new Promise((ok) => setTimeout(() => ok("Speicher antwortet nicht"), 1500))])]),
              new Promise((ok) => setTimeout(() => ok("Seite antwortet nicht"), 4000)),
            ]).catch((e) => e.message.split("\n")[0]);
            console.log("    Bild:", JSON.stringify(seen));
          }
      }
      await Promise.all(own.contexts.map((c) => c.close().catch(() => {})));
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.AT_ONCE ?? (process.env.BROWSER ? 3 : 14)) }, work));
  if (errors.length) failed++, console.log("✗ Fehler in der App:\n    " + [...new Set(errors)].join("\n    "));
  await b.close();
  children.forEach((c) => (c.removeAllListeners("exit"), c.kill()));
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})();
