// End-to-end checks in a real browser. Run against a served build:
//   npx vite preview --port 4173   then   node tests/smoke.cjs [url] [part of a test name]
// Needs the "playwright" package (CI installs it).
const { chromium } = require("playwright");
const { PDFDocument, StandardFonts, degrees } = require("pdf-lib");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const BASE = process.argv[2] || "http://localhost:4173/";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mega-"));
const file = (n) => path.join(tmp, n);
const ok = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

async function fixtures() {
  const make = async (name, fn) => {
    const d = await PDFDocument.create();
    await fn(d, await d.embedFont(StandardFonts.Helvetica));
    fs.writeFileSync(file(name), await d.save());
  };
  await make("gross.pdf", (d, font) => {
    for (let i = 1; i <= 200; i++) d.addPage([842, 595]).drawText(i === 137 ? "Zwischenwertsatz von Bolzano" : `Folie ${i}`, { x: 50, y: 500, size: 24, font });
  });
  await make("gedreht.pdf", (d, font) => {
    for (const r of [0, 90, 180, 270]) {
      const p = d.addPage([595, 842]);
      p.drawText("x", { x: 250, y: 420, size: 30, font });
      p.setRotation(degrees(r));
    }
    const c = d.addPage([700, 900]);
    c.setCropBox(50, 60, 500, 700);
    c.drawText("x", { x: 250, y: 420, size: 30, font });
  });
  for (const k of [1, 2, 10]) await make(`Blatt ${k}.pdf`, (d, font) => d.addPage([595, 842]).drawText(`Blatt ${k}`, { x: 60, y: 700, size: 30, font }));
  fs.writeFileSync(file("kaputt.pdf"), "kein pdf");
}

const pick = async (p, click, files) => {
  const [fc] = await Promise.all([p.waitForEvent("filechooser"), click()]);
  await fc.setFiles([].concat(files).map((f) => file(f)));
};
const importPdfs = (p, files) => pick(p, () => p.locator("button:has-text('PDF')").last().click(), files);
const inEditor = (p) => p.waitForFunction(() => window.__engine?.pages.length > 0);
const newNotebook = async (p, title = "Test", template = "Leer") => {
  await p.click("text=Neues Notizbuch");
  await p.fill("input[placeholder=Titel]", title);
  await p.click(`.tpl >> text=${template}`);
  await p.click("text=Erstellen");
  await inEditor(p);
};
const library = async (p) => {
  await p.click("[aria-label='Zurück zur Bibliothek']");
  await p.waitForSelector(".library");
  await p.waitForTimeout(250);
};
const titles = (p) => p.locator(".nb-title").allTextContents();
const exportAll = async (p, name) => {
  await p.click("[aria-label=Exportieren]");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click(".menu >> text=Ganzes Notizbuch als PDF")]);
  await dl.saveAs(file(name));
};

/** Renders a PDF with pdf.js, independent of the app. Returns PNG-free pixel helpers' results. */
async function onPdf(browser, name, fn, arg) {
  const root = path.join(__dirname, "../node_modules/pdfjs-dist/build/");
  const srv = http
    .createServer((q, r) => {
      const u = decodeURIComponent(q.url.slice(1));
      r.setHeader("content-type", u.endsWith("mjs") ? "text/javascript" : u ? "application/pdf" : "text/html");
      r.end(u ? fs.readFileSync(u === "x.pdf" ? file(name) : root + path.basename(u)) : "<body></body>");
    })
    .listen(0);
  const p = await browser.newPage();
  try {
    await p.goto(`http://localhost:${srv.address().port}/`);
    await p.evaluate(async () => {
      const m = await import("/pdf.min.mjs");
      m.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      window.doc = await m.getDocument({ url: "/x.pdf" }).promise;
      window.draw = async (n, scale) => {
        const pg = await window.doc.getPage(n);
        const viewport = pg.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await pg.render({ canvas, viewport }).promise;
        return canvas;
      };
    });
    return await p.evaluate(fn, arg);
  } finally {
    await p.close();
    srv.close();
  }
}

const tests = {
  async "PDF-Export sieht aus wie die Seite"(p, b) {
    await newNotebook(p);
    const app = await p.evaluate(async () => {
      const e = window.__engine;
      const strokes = Array.from({ length: 24 }, (_, k) => ({
        id: "s" + k,
        kind: "pen",
        pen: ["fountain", "ballpoint", "brush"][k % 3],
        color: "#000000",
        size: 3,
        points: Array.from({ length: 41 }, (_, t) => {
          const a = (t / 40) * Math.PI * (2 + (k % 4));
          return [60 + (k % 8) * 60 + t * 0.6 + 9 * Math.cos(a), 80 + Math.floor(k / 8) * 60 + 12 * Math.sin(a), 0.3 + 0.4 * Math.abs(Math.sin(a))];
        }),
      }));
      e.change(e.pages[0].id, { strokes });
      const { ink } = await new Promise((res) => {
        const t = setInterval(() => {
          const c = e.cache.get(e.pages[0].id);
          if (c && c.version === e.versions.get(e.pages[0].id)) res((clearInterval(t), c));
        }, 50);
      });
      const o = document.createElement("canvas");
      o.width = 1190;
      o.height = 1684;
      o.getContext("2d").drawImage(ink, 0, 0, 1190, 1684);
      return o.toDataURL();
    });
    await exportAll(p, "ink.pdf");
    const diff = await onPdf(
      b,
      "ink.pdf",
      async (app) => {
        const img = new Image();
        img.src = app;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = 1190;
        c.height = 1684;
        c.getContext("2d").drawImage(img, 0, 0);
        const px = (x) => x.getContext("2d").getImageData(0, 0, 1190, 1684).data;
        const A = px(c);
        const B = px(await window.draw(1, 2));
        let ink = 0,
          off = 0;
        for (let i = 0; i < A.length; i += 4) {
          ink += A[i] < 128;
          off += Math.abs(A[i] - B[i]) > 150; // ignore soft edges
        }
        return { ink, off };
      },
      app,
    );
    ok(diff.ink > 5000, "keine Tinte auf der Seite");
    ok(diff.off / diff.ink < 0.02, `Export weicht ab: ${diff.off} von ${diff.ink} Pixeln`);
  },

  async "Export auf gedrehten und zugeschnittenen Seiten"(p, b) {
    await importPdfs(p, "gedreht.pdf");
    await inEditor(p);
    await p.evaluate(() => {
      const e = window.__engine;
      for (const pg of [...e.pages])
        e.change(pg.id, {
          strokes: [{ id: crypto.randomUUID(), kind: "pen", pen: "ballpoint", color: "#ff0000", size: 12, points: Array.from({ length: 30 }, (_, i) => [40 + i * 4, 40, 0.5]) }],
          items: [{ id: crypto.randomUUID(), type: "text", x: 40, y: 100, w: 200, text: "√2 ≤ π", size: 30, color: "#0000ff" }],
        });
    });
    await exportAll(p, "rot.pdf");
    const boxes = await onPdf(b, "rot.pdf", async () => {
      const out = [];
      for (let n = 1; n <= window.doc.numPages; n++) {
        const c = await window.draw(n, 1);
        const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        const box = [1e9, 1e9, -1, -1];
        let blue = 0;
        for (let y = 0; y < c.height; y++)
          for (let x = 0; x < c.width; x++) {
            const i = (y * c.width + x) * 4;
            if (d[i] > 200 && d[i + 1] < 60 && d[i + 2] < 60) box.splice(0, 4, Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y));
            if (d[i] < 90 && d[i + 2] > 200 && x > 40 && x < 240 && y > 100 && y < 150) blue++;
          }
        out.push({ box, blue });
      }
      return out;
    });
    ok(boxes.length === 5, "Seiten fehlen");
    for (const [i, { box, blue }] of boxes.entries()) {
      ok(Math.abs(box[0] - 34) < 4 && Math.abs(box[1] - 34) < 4 && Math.abs(box[2] - 162) < 4 && Math.abs(box[3] - 46) < 4, `Seite ${i + 1}: Strich bei ${box}`);
      ok(blue > 300, `Seite ${i + 1}: Formeltext fehlt (${blue})`);
    }
  },

  async "Striche ohne Lücken, auch wenn Stiftpunkte durcheinander ankommen"(p) {
    await newNotebook(p);
    await p.waitForTimeout(500);
    const res = await p.evaluate(async () => {
      const e = window.__engine;
      const [main, el] = document.querySelectorAll(".canvas-host canvas");
      const box = el.getBoundingClientRect();
      e.zoomBy(3, 300, 200);
      await new Promise((r) => setTimeout(r, 400));
      const ev = (t, q) =>
        el.dispatchEvent(new PointerEvent(t, { pointerId: 3, pointerType: "pen", pressure: 0.4, clientX: box.left + q[0], clientY: box.top + q[1], bubbles: true, cancelable: true }));
      const lines = [];
      let row = 0;
      for (const mode of ["back", "swapped"])
        for (const penKind of ["ballpoint", "fountain", "brush"]) {
          e.tools = { ...e.tools, tool: "pen", penKind, penSize: 1.9, shapeHold: false };
          const pts = Array.from({ length: 25 }, (_, i) => [60 + i * 27, 200 + row * 85 - i * 7 + 40 * Math.sin(i / 11)]);
          const seq = [pts[0]];
          for (let i = 1; i < pts.length; i += 2) {
            if (mode === "swapped") seq.push(pts[i + 1], pts[i]);
            else seq.push([seq.at(-1)[0] - 5, seq.at(-1)[1] + 1.5], pts[i], pts[i + 1]);
          }
          ev("pointerdown", seq[0]);
          seq.slice(1).forEach((q) => ev("pointermove", q));
          ev("pointerup", seq.at(-1));
          lines.push([mode + "/" + penKind, pts]);
          row++;
        }
      await new Promise((r) => setTimeout(r, 700));
      const k = main.width / box.width;
      const d = main.getContext("2d").getImageData(0, 0, main.width, main.height).data;
      return lines.map(([name, pts]) => {
        let miss = 0;
        for (let i = 1; i < pts.length; i++)
          for (let j = 0; j < 30; j++) {
            const at = (c) => Math.round((pts[i - 1][c] + ((pts[i][c] - pts[i - 1][c]) * j) / 30) * k);
            if (d[(at(1) * main.width + at(0)) * 4] > 140) miss++;
          }
        return [name, miss];
      });
    });
    for (const [name, miss] of res) ok(miss === 0, `${name}: ${miss} Lücken`);
  },

  async "Neue Striche erscheinen genauso wie nach dem Neuzeichnen"(p) {
    await newNotebook(p, "Test", "Kariert");
    await p.waitForTimeout(600);
    const diff = await p.evaluate(async () => {
      const [main, el] = document.querySelectorAll(".canvas-host canvas");
      const box = el.getBoundingClientRect();
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const ev = (t, x, y) => el.dispatchEvent(new PointerEvent(t, { pointerId: 3, pointerType: "pen", pressure: 0.5, clientX: box.left + x, clientY: box.top + y, bubbles: true, cancelable: true }));
      const e = window.__engine;
      for (const tool of ["pen", "highlighter", "pen"]) {
        e.tools = { ...e.tools, tool };
        const y = 150 + Math.random() * 100;
        ev("pointerdown", 0, y); // starts left of the page edge on purpose for the marker
        ev("pointerup", 0, y);
        ev("pointerdown", 100, y);
        for (let i = 0; i < 60; i++) ev("pointermove", 100 + i * 8, y + 30 * Math.sin(i / 5));
        ev("pointerup", 580, y);
        await wait(60);
      }
      const shot = () => main.getContext("2d").getImageData(0, 0, main.width, main.height).data;
      await wait(200);
      const a = shot();
      e.cache.clear();
      e.requestRender();
      await wait(700);
      const b = shot();
      let n = 0;
      for (let i = 0; i < a.length; i += 4) n += Math.abs(a[i] - b[i]) + Math.abs(a[i + 2] - b[i + 2]) > 150;
      return { n, strokes: e.pages[0].strokes.length };
    });
    ok(diff.strokes >= 3, "Striche fehlen");
    ok(diff.n < 150, `${diff.n} Pixel unterscheiden sich`);
  },

  async "Voller Speicher wird gemeldet und nichts geht verloren"(p) {
    await newNotebook(p);
    await p.evaluate(() => {
      window.__put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...a) {
        if (this.name === "pages") throw new DOMException("voll", "QuotaExceededError");
        return window.__put.apply(this, a);
      };
      const e = window.__engine;
      e.change(e.pages[0].id, { items: [{ id: "t", type: "text", x: 50, y: 50, w: 200, text: "wichtig", size: 16, color: "#000000" }] });
    });
    await p.waitForSelector(".save-error", { timeout: 3000 });
    await p.evaluate(() => (IDBObjectStore.prototype.put = window.__put));
    await p.waitForSelector(".save-error", { state: "detached", timeout: 8000 });
    await p.reload();
    await inEditor(p);
    ok((await p.evaluate(() => window.__engine.pages[0].items?.[0]?.text)) === "wichtig", "Änderung verloren");
  },

  async "Mehrere PDFs, defekte Datei, Papierkorb"(p) {
    const dialogs = [];
    p.on("dialog", (d) => (dialogs.push(d.message()), d.accept()));
    await importPdfs(p, ["Blatt 10.pdf", "kaputt.pdf", "Blatt 2.pdf", "Blatt 1.pdf"]);
    await p.waitForFunction(() => document.querySelectorAll(".nb-card .nb-title").length >= 3);
    ok(dialogs.length === 1 && dialogs[0].includes("3 von 4") && dialogs[0].includes("kaputt.pdf"), "Meldung: " + dialogs);
    const orphan = await p.evaluate(
      () => new Promise((res) => (indexedDB.open("meganotes").onsuccess = (e) => (e.target.result.transaction("files").objectStore("files").count().onsuccess = (x) => res(x.target.result)))),
    );
    ok(orphan === 3, `${orphan} Dateien statt 3 gespeichert`);
    await p.locator(".nb-card", { hasText: "Blatt 2" }).first().locator("[aria-label=Optionen]").click();
    await p.click(".menu >> text=In den Papierkorb");
    await p.click("text=Papierkorb (1)");
    ok((await titles(p)).join() === "Blatt 2", "nicht im Papierkorb");
    await p.click("[aria-label=Optionen]");
    await p.click(".menu >> text=Wiederherstellen");
    await p.waitForSelector("text=Der Papierkorb ist leer.");
    await p.click(".crumb");
    ok((await titles(p)).filter((t) => t === "Blatt 2").length === 1, "nicht wiederhergestellt");
  },

  async "200 Seiten: nur sichtbare Vorschau, Suche springt zur Seite"(p) {
    await p.evaluate(() => {
      window.__n = 0;
      const o = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = function (...a) {
        window.__n++;
        return o.apply(this, a);
      };
    });
    await importPdfs(p, "gross.pdf");
    await inEditor(p);
    await p.waitForTimeout(2500);
    const n = await p.evaluate(() => window.__n);
    ok(n > 0 && n < 25, `${n} Vorschaubilder berechnet`);
    await library(p);
    await p.fill("input[placeholder=Suchen]", "zwischenwert");
    await p.click(".hit:has-text('Seite 137')");
    await inEditor(p);
    await p.waitForFunction(() => document.querySelector(".page-pill span")?.textContent.replace(/\s/g, "") === "137/200", null, { timeout: 4000 });
  },

  async "PDF einfügen, Seite löschen und zurückholen"(p) {
    await newNotebook(p);
    await p.click("[aria-label=Mehr]");
    await pick(p, () => p.click(".menu >> text=PDF-Seiten einfügen"), "gedreht.pdf");
    await p.waitForFunction(() => window.__engine.pages.length === 6);
    await p.evaluate(() => window.__engine.scrollToPage(2));
    await p.waitForTimeout(300);
    const id = await p.evaluate(() => window.__engine.pages[2].id);
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Seite löschen");
    await p.waitForFunction(() => window.__engine.pages.length === 5);
    await p.click(".toast.action >> text=Rückgängig");
    await p.waitForFunction((x) => window.__engine.pages[2]?.id === x, id);
    await p.waitForTimeout(300);
    await p.reload();
    await p.waitForFunction((x) => window.__engine?.pages[2]?.id === x, id);
  },

  async "Sicherung auf ein leeres Gerät übertragen"(p, b) {
    await importPdfs(p, "gedreht.pdf");
    await inEditor(p);
    await p.evaluate(() => {
      const e = window.__engine;
      e.change(e.pages[1].id, { strokes: [{ id: "s", kind: "pen", pen: "fountain", color: "#000000", size: 2, points: [[10, 10, 0.5], [90, 90, 0.5]] }] });
    });
    await library(p);
    await p.click("[aria-label=Einstellungen]");
    await p.click("text=Sicherung erstellen");
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click("text=Sicherung speichern")]);
    await dl.saveAs(file("b.meganotes"));
    fs.writeFileSync(file("halb.meganotes"), fs.readFileSync(file("b.meganotes")).subarray(0, -50));
    const ctx = await b.newContext();
    const q = await ctx.newPage();
    const msgs = [];
    q.on("dialog", (d) => (msgs.push(d.message()), d.accept()));
    await q.goto(BASE);
    await q.click("[aria-label=Einstellungen]");
    await pick(q, () => q.click("text=Sicherung einspielen"), "halb.meganotes");
    await q.waitForTimeout(400);
    ok(msgs.some((m) => m.includes("keine vollständige")), "abgeschnittene Sicherung angenommen");
    await pick(q, () => q.click("text=Sicherung einspielen"), "b.meganotes");
    await q.click("[aria-label='gedreht öffnen']");
    await inEditor(q);
    ok((await q.evaluate(() => window.__engine.pages[1].strokes.length)) === 1, "Striche fehlen");
    await q.waitForFunction(() => window.__engine.cache.size > 0);
    await ctx.close();
  },

  async "Startet nach dem ersten Besuch ohne Internet"(p, b) {
    await newNotebook(p, "Offline-Heft");
    // (waitForFunction doesn't wait for async conditions, so poll by hand)
    let ready = false;
    for (let i = 0; i < 50 && !ready; i++) {
      ready = await p.evaluate(async () => {
        const keys = (await (await caches.open("meganotes-v2")).keys()).map((r) => r.url);
        return ["pdf.worker", ".css", "index.html"].every((x) => keys.some((u) => u.includes(x))) && keys.some((u) => /index-.*\.js/.test(u));
      });
      if (!ready) await p.waitForTimeout(200);
    }
    ok(ready, "App wurde nicht für offline gespeichert");
    await p.context().setOffline(true);
    await p.goto(BASE);
    await p.waitForSelector("text=Offline-Heft", { timeout: 8000 });
  },
};

(async () => {
  await fixtures();
  const browser = await chromium.launch();
  let failed = 0;
  const queue = Object.entries(tests).filter(([n]) => n.includes(process.argv[3] || ""));
  const worker = async () => {
    for (let t; (t = queue.shift()); ) {
      const [name, fn] = t;
      const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, acceptDownloads: true });
      const p = await ctx.newPage();
      p.setDefaultTimeout(12000);
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      try {
        await p.goto(BASE);
        await p.waitForSelector(".library");
        await fn(p, browser);
        ok(!errors.length, "Fehler in der Seite: " + errors.join("; "));
        console.log("✓", name);
      } catch (e) {
        failed++;
        console.log("✗", name, "\n   ", String(e.message).split("\n").slice(0, 4).join("\n    "));
      }
      await ctx.close();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})();
