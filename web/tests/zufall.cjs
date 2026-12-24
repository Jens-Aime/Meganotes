// Random taps and strokes with a friend around; prints every error once with the last steps before it.
//   npm run build   then, in web/:   BOOK=1 node tests/zufall.cjs <number> <seconds>   (BOOK=1 starts inside a notebook)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs");
const seed0 = +process.argv[2] || 1,
  SECONDS = +process.argv[3] || 45;
let seed = seed0 * 7919 + 13;
const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
(async () => {
  const PORT = 4300 + seed0,
    U = `http://localhost:${PORT}/`,
    dir = fs.mkdtempSync(require("os").tmpdir() + "/monkey-");
  const srv = spawn("node", ["../server/server.mjs"], {
    env: { ...process.env, STATIC_DIR: "dist", PORT: String(PORT), INSECURE_COOKIE: "1", DATA_DIR: dir, APP_CODE: "affen-code-lang-genug" },
    stdio: "ignore",
  });
  process.on("exit", () => (srv.kill(), fs.rmSync(dir, { recursive: true, force: true })));
  await new Promise((r) => setTimeout(r, 1500));
  const ck = (await fetch(U + "api/login", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: '{"code":"affen-code-lang-genug"}' })).headers
    .get("set-cookie")
    .split(";")[0]
    .slice(5);
  const b = await chromium.launch();
  const c = await b.newContext({
    viewport: [
      { width: 1180, height: 820 },
      { width: 820, height: 1180 },
      { width: 390, height: 800 },
    ][seed0 % 3],
    acceptDownloads: true,
  });
  await c.addCookies([{ name: "mega", value: ck, url: U }]);
  const p = await c.newPage();
  p.setDefaultTimeout(1500);
  // a friend who shows a notebook, has a room and takes part in the garden
  const fc = await b.newContext();
  await fc.addCookies([{ name: "mega", value: ck, url: U }]);
  const f = await fc.newPage();
  f.setDefaultTimeout(8000);
  const setup = async (q, name, handle) => {
    await q.goto(U);
    await q.click("text=/^Freunde$/ >> nth=0");
    await q.click(".social >> text=Mein Code");
    await q.fill("[aria-label='Dein Name']", name);
    await q.click(".dialog button:has-text('Weiter')");
    await q.fill("[aria-label=Benutzername]", handle);
    await q.click("text=Sichern");
    await q.waitForSelector(".handle");
    await q.click(".dialog >> text=Fertig");
  };
  p.setDefaultTimeout(8000);
  await setup(f, "Freundin", "freundin");
  await setup(p, "Affe", "affe");
  await p.click(".social [aria-label='Freund hinzufügen']");
  await p.fill("[aria-label='Benutzername, Link oder Code']", "freundin");
  await p.click(".dialog button:has-text('Weiter')");
  await p.click("text=Anfragen");
  await p.click(".dialog >> text=Fertig");
  const post = (q) => q.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await post(f);
  await f.click(".post >> text=Annehmen");
  await f.waitForTimeout(500);
  await post(p);
  await p.waitForSelector(".social [aria-label=Freundin]");
  await f.click("text=/^Dokumente$/");
  await f.click("text=Neues Notizbuch");
  await f.fill("input[placeholder=Titel]", "Bio");
  await f.click("text=Erstellen");
  await f.waitForFunction(() => window.__engine?.pages.length);
  await f.click("[aria-label=Mehr]");
  await f.click(".menu >> text=Lernmethoden");
  await f.click(".method-ways >> text=Merkbilder");
  for (const [i, t] of ["Zelle", "Kern", "Gen"].entries()) {
    await f.fill(`[aria-label="Merken ${i + 1}"]`, t);
    await f.fill(`[aria-label="Bedeutung ${i + 1}"]`, "Bedeutung " + i);
  }
  await f.click(".dialog >> text=Fertig");
  await f.waitForTimeout(1200);
  await f.click("[aria-label=Exportieren]");
  await f.click(".menu >> text=Heft senden");
  await f.click("text=Allen Freunden zeigen");
  await f.waitForSelector(".send-way:disabled:has-text('Allen') svg");
  await f.waitForTimeout(1200);
  await f.click(".dialog >> text=Fertig");
  await f.click("[aria-label='Zurück zur Bibliothek']");
  await f.click("text=/^Freunde$/ >> nth=0");
  await f.click(".shared-garden >> text=Mitmachen");
  await f.click("text=Lernraum einrichten");
  await f.fill(".question input", "Keller");
  await f.keyboard.press("Enter");
  await f.click("[aria-label=Einladen]");
  await f.click("[aria-label='Affe einladen']");
  await f.waitForTimeout(400);
  await f.click(".space >> text=Start");
  await post(p);
  p.setDefaultTimeout(1500);
  let mode = 0;
  const log = [],
    seen = new Set();
  let n = 0;
  const bad = (what) => {
    const k = what.slice(0, 160);
    if (seen.has(k)) return;
    seen.add(k);
    console.log(`#${seed0} ${what.slice(0, 700)}\n   nach: ${log.slice(-7).join(" › ")}`);
  };
  p.on("pageerror", (e) => bad("FEHLER " + (e.stack || e.message)));
  p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && bad("KONSOLE " + m.text()));
  p.on("dialog", (d) => (log.push("dialog:" + d.message().slice(0, 30)), rnd(2) ? d.accept("x") : d.dismiss()).valueOf?.());
  p.on("filechooser", () => {});
  await p.goto(U);
  if (process.env.BOOK) {
    await p.click("text=/^Dokumente$/");
    await p.click("text=Neues Notizbuch");
    await p.fill("input[placeholder=Titel]", "Affe " + seed0);
    await p.click("text=Erstellen");
    await p.waitForFunction(() => window.__engine?.pages.length);
  }
  const end = Date.now() + SECONDS * 1000;
  while (Date.now() < end) {
    n++;
    try {
      // keep coming back to what is new
      if (n % 25 === 0 && (await p.locator(".library").count())) {
        await p
          .locator(`.views button >> nth=${mode++ % 3}`)
          .click({ timeout: 300 })
          .catch(() => {});
        log.push("bereich");
      }
      const r = rnd(10),
        size = p.viewportSize();
      const canvas = await p.evaluate(() => !!window.__engine && !!document.querySelector("canvas") && !document.querySelector(".library"));
      if (process.env.ZOOM && canvas && !rnd(3) && !(await p.locator(".zoomwin").count()))
        await p.evaluate(async () => {
          document.querySelector(".nav [aria-label=Mehr]")?.click();
          await new Promise((r) => setTimeout(r, 60));
          [...document.querySelectorAll(".menu button")].find((b) => b.textContent.includes("Zoomfenster"))?.click();
        });
      if (r < 3 && canvas) {
        const pts = Array.from({ length: 3 + rnd(12) }, () => [150 + rnd(size.width - 200), 180 + rnd(size.height - 260)]);
        await p.evaluate(
          ([pts, type]) => {
            const at = (e, [x, y]) => {
              const t = document.elementFromPoint(x, y);
              t?.dispatchEvent(
                new PointerEvent(e, { bubbles: true, cancelable: true, pointerId: 5, pointerType: type, clientX: x, clientY: y, pressure: 0.5, buttons: e === "pointerup" ? 0 : 1, isPrimary: true }),
              );
            };
            at("pointerdown", pts[0]);
            for (const q of pts) at("pointermove", q);
            at("pointerup", pts.at(-1));
          },
          [pts, ["pen", "pen", "touch", "mouse"][rnd(4)]],
        );
        log.push("strich");
      } else if (r === 3) {
        const k = ["Escape", "Control+z", "Control+Shift+z", "Control+a", "Delete", "Control+c", "Control+v", "Enter", "Control+d"][rnd(9)];
        await p.keyboard.press(k);
        log.push(k);
      } else if (r === 4) {
        const i = p.locator("input:visible, textarea:visible");
        const m = await i.count();
        if (m) {
          const t = ["Mathe", "", "12", "x²; y\na; b", "2027-01-20"][rnd(5)];
          await i.nth(rnd(m)).fill(t, { timeout: 300 });
          log.push("text:" + t.slice(0, 5));
        }
      } else {
        const top = p.locator(".menu-layer button:visible, .menu button:visible");
        const inMenu = await top.count();
        const l = inMenu && rnd(5) ? top : p.locator("button:visible, [role=button]:visible, a:visible, label:visible");
        const m = await l.count();
        if (!m) continue;
        const el = l.nth(rnd(m));
        const name = (await el.getAttribute("aria-label").catch(() => "")) || (await el.textContent().catch(() => "")) || "?";
        if (/Zurück zur Bibliothek/.test(name) && rnd(6)) continue;
        if (/Abmelden|Claude öffnen/.test(name)) continue;
        await el.click({ timeout: 400 });
        log.push(name.trim().slice(0, 24));
      }
      if (!(await p.locator("#root > *").count())) {
        bad("LEERE SEITE");
        await p.reload();
      }
      if (rnd(60) === 0) {
        await p.reload();
        log.push("neu geladen");
      }
      if (p.url().startsWith(U) === false) {
        bad("WEG " + p.url());
        await p.goto(U);
      }
    } catch (e) {
      if (/crashed|closed/.test(e.message)) {
        bad("ABSTURZ " + e.message);
        break;
      }
    }
  }
  const state = await p
    .evaluate(async () => {
      const d = await window.__sync.db();
      const nb = await d.getAll("notebooks"),
        pg = new Set(await d.getAllKeys("pages"));
      return { hefte: nb.length, seiten: pg.size, fehlen: nb.flatMap((x) => x.pageIds.filter((i) => !pg.has(i))).length, fremd: [...pg].filter((i) => !nb.some((x) => x.pageIds.includes(i))).length };
    })
    .catch((e) => e.message);
  console.log(`#${seed0} ${n} Schritte, ${seen.size} Fehler, ${JSON.stringify(state)}`);
  await b.close();
})();
