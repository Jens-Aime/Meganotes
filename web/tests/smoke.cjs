// End-to-end checks in a real browser. Run against a served build:
//   STATIC_DIR=dist PORT=4173 node ../server/server.mjs   then   node tests/smoke.cjs [url] [part of a test name]
// Needs the "playwright" package (CI installs it).
//   BROWSER=webkit uses the engine of Safari
const playwright = require("playwright");
const answer = require("./answer.cjs");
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
const eq = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} statt ${JSON.stringify(b)}`);
const newNotebook = async (p, title = "Test", template = "Leer", group = "Schreiben") => {
  await p.click("text=Neues Notizbuch");
  await p.fill("input[placeholder=Titel]", title);
  await p.click(`.tpl-groups >> text=${group}`);
  await p.click(`.tpl >> text="${template}"`);
  await p.click("text=Erstellen");
  await inEditor(p);
};
const stroke = async (p, pts) => {
  await p.mouse.move(...pts[0]);
  await p.mouse.down();
  for (const q of pts.slice(1)) await p.mouse.move(...q, { steps: 3 });
  await p.mouse.up();
};
const methods = async (p, name) => {
  await p.click("[aria-label=Mehr]");
  await p.click(".menu >> text=Lernmethoden");
  await p.click(`.method-ways >> text=${name}`);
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

/** Pointer input. steps: ["down"|"move"|"up", pointerId, x, y] relative to the canvas */
const input = (p, type, steps, size = 20) =>
  p.evaluate(
    ({ type, steps, size }) => {
      const el = document.querySelectorAll(".canvas-host canvas")[1];
      const box = el.getBoundingClientRect();
      for (const [t, id, x, y] of steps)
        el.dispatchEvent(
          new PointerEvent("pointer" + t, { pointerId: id, pointerType: type, pressure: t === "up" ? 0 : 0.5, buttons: t === "up" ? 0 : 1, width: size, height: size, clientX: box.left + x, clientY: box.top + y, bubbles: true, cancelable: true }),
        );
    },
    { type, steps, size },
  );
const drag = (p, pts, type = "pen", id = 3) => input(p, type, [["down", id, ...pts[0]], ...pts.slice(1).map((q) => ["move", id, ...q]), ["up", id, ...pts.at(-1)]]);
const line = (x1, y1, x2, y2, n = 20) => Array.from({ length: n + 1 }, (_, i) => [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n]);
const page0 = (p) => p.evaluate(() => JSON.parse(JSON.stringify({ s: window.__engine.pages[0].strokes, i: window.__engine.pages[0].items ?? [] })));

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

/** a sheet of paper lying on a table, photographed at an angle, half in the shade */
async function sheetPhoto(browser, name) {
  const p = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  await p.setContent(`<body style="margin:0;background:#6b4a30;perspective:1500px;height:1200px;display:grid;place-items:center">
    <div style="width:595px;height:842px;background:#efece4;transform:rotateX(24deg) rotateZ(-7deg);padding:60px;box-sizing:border-box;font:22px/1.7 Georgia;color:#223">
      <h1 style="font-size:34px">Übungsblatt 7</h1>${"<p>Bestimme die Ableitung von f(x) = x² · sin(x) und skizziere den Graphen.</p>".repeat(5)}<p style="color:#c22">Abgabe am Freitag</p></div>
    <div style="position:fixed;inset:0;background:linear-gradient(115deg,transparent 30%,rgba(0,0,0,.5))"></div>`);
  fs.writeFileSync(file(name), await p.screenshot({ type: "jpeg", quality: 90 }));
  await p.close();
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
    await newNotebook(p, "Test", "Kariert mit Rand", "Kariert");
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

  async "Handballen verschiebt nichts, Finger-Tipps machen rückgängig"(p) {
    await newNotebook(p);
    await p.waitForTimeout(300);
    const off = () => p.evaluate(() => [window.__engine.offX, window.__engine.offY, window.__engine.zoom].join());
    const before = await off();
    await input(p, "touch", [["down", 50, 600, 600]]); // palm rests first
    await input(p, "pen", [["down", 3, 200, 200], ["move", 3, 260, 210]]);
    await input(p, "touch", [["move", 50, 600, 520], ["down", 51, 700, 640], ["move", 51, 650, 500]]);
    await input(p, "pen", [["move", 3, 330, 220], ["up", 3, 330, 220]]);
    await input(p, "touch", [["up", 50, 600, 520], ["up", 51, 650, 500]]);
    ok((await off()) === before, "Seite hat sich beim Schreiben bewegt");
    ok((await page0(p)).s.length === 1, "Strich fehlt");
    const taps = (n) => input(p, "touch", [...Array.from({ length: n }, (_, i) => ["down", 60 + i, 300 + i * 90, 400]), ...Array.from({ length: n }, (_, i) => ["up", 60 + i, 300 + i * 90, 400])]);
    await taps(2);
    ok((await page0(p)).s.length === 1, "Tipp direkt nach dem Schreiben (Handballen) darf nichts löschen");
    await p.waitForTimeout(500);
    await taps(2);
    ok((await page0(p)).s.length === 0, "2 Finger: nicht rückgängig gemacht");
    await p.waitForTimeout(100);
    await taps(3);
    ok((await page0(p)).s.length === 1, "3 Finger: nicht wiederholt");
  },

  async "Scrollen und Zoomen: ruhig, erst bei deutlicher Bewegung, rastet ein"(p) {
    await newNotebook(p);
    await p.waitForTimeout(300);
    const view = () => p.evaluate(() => ({ x: window.__engine.offX, y: window.__engine.offY, z: window.__engine.zoom }));
    const still = async (msg, was) => eq(await view(), was, msg);
    const hint = () => p.locator(".zoom-hint").evaluate((h) => [h.textContent, h.classList.contains("rest")]);
    const fit = await view();
    // one finger: trembling does nothing, a clear movement follows without a jump, and stays straight
    await input(p, "touch", [["down", 1, 400, 500], ["move", 1, 405, 492], ["move", 1, 396, 508]]);
    await still("Zittern scrollt", fit);
    await input(p, "touch", [["move", 1, 402, 480]]);
    await still("beim Loslaufen springt die Seite", fit);
    await input(p, "touch", [["move", 1, 410, 400]]);
    let v = await view();
    ok(Math.abs(v.y - (fit.y - 80)) < 0.01 && v.x === fit.x, `Scrollweg ${fit.y - v.y}`);
    await p.waitForTimeout(150); // resting before lifting: no gliding on
    await input(p, "touch", [["up", 1, 410, 400]]);
    v = await view();
    await p.waitForTimeout(150);
    await still("Seite gleitet nach ruhigem Loslassen weiter", v);
    // two fingers
    const pinch = async (from, to, lift = true) => {
      const at = (d) => [["move", 1, 500 - d / 2, 400], ["move", 2, 500 + d / 2, 400]];
      await input(p, "touch", [["down", 1, 500 - from / 2, 400], ["down", 2, 500 + from / 2, 400]]);
      const step = (to - from) / 40;
      await input(p, "touch", Array.from({ length: 40 }, (_, i) => at(from + step * (i + 1))).flat());
      if (lift) await input(p, "touch", [["up", 1, 500 - to / 2, 400], ["up", 2, 500 + to / 2, 400]]);
    };
    await pinch(200, 216);
    await still("kleine Fingerbewegung zoomt", v);
    await p.waitForTimeout(400);
    await pinch(200, 440, false);
    v = await view();
    ok(v.z > fit.z * 1.8, "deutliches Zoomen geht nicht");
    eq(await hint(), ["200 %", true], "rastet nicht bei 200 % ein");
    ok(Math.abs(v.z / fit.z - 2) < 1e-9, "Einrasten ungenau");
    await input(p, "touch", [["up", 1, 280, 400], ["up", 2, 720, 400]]);
    await p.waitForTimeout(400);
    // a little too small goes back to 100 % by itself
    await pinch(440, 200);
    // it only shows for a moment, and a busy computer may be late
    for (let i = 0; i < 160 && String(await hint()) !== "100 %,true"; i++) await p.waitForTimeout(25);
    eq(await hint(), ["100 %", true], "100 % nicht angezeigt");
    await p.waitForTimeout(500);
    v = await view();
    ok(Math.abs(v.z / fit.z - 1) < 1e-6, `Zoom ${v.z / fit.z} statt 1`);
    // two fingers that only move do not zoom
    await input(p, "touch", [["down", 1, 400, 600], ["down", 2, 600, 600], ...Array.from({ length: 20 }, (_, i) => [["move", 1, 400, 600 - i * 10], ["move", 2, 600 + (i % 3) * 8, 600 - i * 10]]).flat()]);
    ok((await view()).z === v.z, "Scrollen mit zwei Fingern zoomt");
    await input(p, "touch", [["up", 1, 400, 410], ["up", 2, 600, 410]]);
    // locked zoom
    await p.click("[aria-label='Mehr']");
    await p.click("text=Zoom festhalten");
    await p.waitForTimeout(400);
    await pinch(200, 440);
    ok((await view()).z === v.z, "festgehaltener Zoom ändert sich");
  },

  async "Handballen: schreibt, wer den Stift hat"(p) {
    await newNotebook(p);
    await p.waitForTimeout(300);
    const view = () => p.evaluate(() => [window.__engine.offX, window.__engine.offY, window.__engine.zoom].join());
    const count = async () => (await page0(p)).s.length;
    const v = await view();
    // palm first, then the pencil, several lines without ever lifting the hand
    await input(p, "touch", [["down", 50, 600, 600], ["move", 50, 607, 592]], 45);
    for (let i = 0; i < 4; i++) {
      await input(p, "pen", [["down", 3, 200, 200 + i * 30]]);
      await input(p, "touch", [["move", 50, 600 + i * 40, 600 + i * 30], ["down", 60 + i, 640, 660], ["move", 60 + i, 560, 560]], 45);
      await input(p, "pen", [["move", 3, 300, 210 + i * 30], ["up", 3, 330, 200 + i * 30]]);
      await input(p, "touch", [["move", 60 + i, 700, 760], ["up", 60 + i, 700, 760]], 45);
    }
    ok((await count()) === 4, `${await count()} statt 4 Striche`);
    ok((await view()) === v, "Hand hat die Seite bewegt");
    // between two words the hand shifts a little, and a finger lands that grows into a palm
    await p.waitForTimeout(300);
    await input(p, "touch", [["up", 50, 700, 700], ["down", 51, 420, 420], ["move", 51, 440, 395]], 45);
    ok((await view()) === v, "Hand verschiebt beim Absetzen");
    await input(p, "touch", [["move", 51, 420, 380]], 95);
    await input(p, "touch", [["move", 51, 420, 200], ["up", 51, 420, 200]], 45);
    ok((await view()) === v, "aufgelegter Handballen verschiebt");
    // the system cancels the pencil: what is written stays, and it goes on without lifting
    await input(p, "pen", [["down", 3, 200, 400], ["move", 3, 240, 400], ["move", 3, 260, 405], ["cancel", 3, 260, 405]]);
    ok((await count()) === 5, "abgebrochener Strich verloren");
    await p.evaluate(() => {
      const el = document.querySelectorAll(".canvas-host canvas")[1];
      const b = el.getBoundingClientRect();
      const send = (type, x) => {
        const t = { identifier: 1, target: el, clientX: b.left + x, clientY: b.top + 405, force: 0.4, touchType: "stylus" };
        el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { changedTouches: [t] }));
      };
      for (let x = 270; x <= 400; x += 10) send("touchmove", x);
      send("touchend", 400);
    });
    const s = (await page0(p)).s;
    ok(s.length === 6 && s[5].points.length > 8, "nach dem Abbruch schreibt der Stift nicht weiter");
    // an end that never arrives must not block the next stroke
    await input(p, "pen", [["down", 3, 200, 500], ["move", 3, 240, 500], ["move", 3, 280, 500]]);
    await input(p, "pen", [["down", 4, 200, 540], ["move", 4, 240, 540], ["up", 4, 280, 540]]);
    ok((await count()) === 8, `hängender Strich: ${await count()} statt 8`);
    // beside the page first, then onto it
    const left = await p.evaluate(() => window.__engine.offX);
    await input(p, "pen", [["down", 5, left - 12, 300], ["move", 5, left + 30, 300], ["move", 5, left + 80, 300], ["up", 5, left + 90, 300]]);
    ok((await count()) === 9, "Strich vom Rand aus fehlt");
    // finger scrolling works again afterwards
    await p.waitForTimeout(1700);
    await input(p, "touch", [["down", 70, 500, 600], ["move", 70, 500, 580], ["move", 70, 500, 500], ["up", 70, 500, 500]]);
    ok((await view()) !== v, "Finger scrollt nicht mehr");
  },

  async "Hand liegt auf, Safari meldet den Stift nicht: der Buchstabe erscheint trotzdem"(p) {
    await newNotebook(p);
    await p.waitForTimeout(300);
    const count = async () => (await page0(p)).s.length;
    // like Safari: the pencil only as a touch, not as a pointer
    const stylus = (steps) =>
      p.evaluate(
        ([steps]) => {
          const el = document.querySelectorAll(".canvas-host canvas")[1];
          const b = el.getBoundingClientRect();
          for (const [type, x, y] of steps) {
            const t = { identifier: 9, target: el, clientX: b.left + x, clientY: b.top + y, force: 0.4, touchType: "stylus" };
            el.dispatchEvent(Object.assign(new Event("touch" + type, { bubbles: true, cancelable: true }), { changedTouches: [t] }));
          }
        },
        [steps],
      );
    await input(p, "touch", [["down", 50, 600, 600]], 45); // the hand
    await drag(p, line(200, 300, 260, 300));
    eq(await count(), 1, "normaler Strich");
    const o = Array.from({ length: 21 }, (_, i) => [300 + 14 * Math.cos(i * 0.314), 300 + 14 * Math.sin(i * 0.314)]);
    await stylus([["start", ...o[0]], ...o.slice(1).map((q) => ["move", ...q]), ["end", ...o.at(-1)]]);
    let s = (await page0(p)).s;
    eq(s.length, 2, "das O fehlt");
    ok(s[1].points.length > 15, `vom O sind nur ${s[1].points.length} Punkte da`);
    // a dot, which never moves
    await stylus([["start", 340, 280], ["end", 340, 280]]);
    eq(await count(), 3, "der i-Punkt fehlt");
    // reported both ways, as usual: written once, and normal writing goes on
    await input(p, "pen", [["down", 3, 400, 300]]);
    await stylus([["start", 400, 300]]);
    await input(p, "pen", [["move", 3, 430, 300]]);
    await stylus([["move", 430, 300]]);
    await input(p, "pen", [["up", 3, 440, 300]]);
    await stylus([["end", 440, 300]]);
    eq(await count(), 4, "doppelt geschrieben");
    // the beginning was swallowed, only the movement arrives
    await input(p, "pen", [["move", 8, 300, 360], ["move", 8, 330, 362], ["move", 8, 360, 360], ["up", 8, 360, 360]]);
    eq(await count(), 5, "Strich ohne gemeldeten Anfang fehlt");
    // neither a straggler after the end nor a pencil above the glass writes
    await input(p, "pen", [["move", 8, 362, 360]]);
    await p.evaluate(() => {
      const el = document.querySelectorAll(".canvas-host canvas")[1];
      const b = el.getBoundingClientRect();
      for (let i = 0; i < 5; i++) el.dispatchEvent(new PointerEvent("pointermove", { pointerId: 9, pointerType: "pen", buttons: 0, clientX: b.left + 300 + i * 20, clientY: b.top + 420, bubbles: true }));
    });
    await input(p, "pen", [["up", 9, 380, 420]]);
    eq(await count(), 5, "schreibt, ohne aufzusetzen");

    // The hand beside the sheet: taken from Safari also between two letters, but buttons can be tapped.
    const beside = (sel, r, wait = 0) =>
      p.evaluate(
        async ([sel, r, wait]) => {
          const el = document.querySelectorAll(".canvas-host canvas")[1];
          const b = el.getBoundingClientRect();
          const pen = (type, x) => el.dispatchEvent(new PointerEvent("pointer" + type, { pointerId: 3, pointerType: "pen", pressure: 0.5, buttons: type === "up" ? 0 : 1, clientX: b.left + x, clientY: b.top + 400, bubbles: true }));
          for (const [t, x] of [["down", 200], ["move", 220], ["move", 240], ["up", 240]]) pen(t, x);
          await new Promise((ok) => setTimeout(ok, wait));
          const t = { identifier: 7, clientX: b.left + 300, clientY: b.top + 480, radiusX: r, radiusY: r };
          const e = Object.assign(new Event("touchstart", { bubbles: true, cancelable: true }), { changedTouches: [t] });
          document.querySelector(sel).dispatchEvent(e);
          return e.defaultPrevented;
        },
        [sel, r, wait],
      );
    eq(await beside("[aria-label=Mehr]", 12, 50), true, "Hand gleich nach dem Strich");
    eq(await beside("body", 12, 500), true, "Hand neben dem Blatt zwischen zwei Buchstaben");
    eq(await beside("[aria-label=Mehr]", 50, 500), true, "Handballen auf einem Knopf");
    eq(await beside("[aria-label=Mehr]", 12, 500), false, "Finger kann keinen Knopf mehr antippen");
    eq(await beside("body", 12, 1700), false, "längst nicht mehr am Schreiben");
  },

  async "Neue Version kommt von selbst an"(p) {
    let app = "";
    await p.route("**/api/status", async (r) => {
      const a = await r.fetch();
      await r.fulfill({ response: a, json: { ...(await a.json()), ...(app && { app }) } });
    });
    const status = await p.evaluate(async () => (await (await fetch("./api/status")).json()).app);
    ok((await p.content()).includes(status) && /^index-/.test(status), "Server nennt eine andere Version: " + status);
    await newNotebook(p);
    await drag(p, line(200, 300, 400, 300));
    app = "index-neu1.js";
    await p.waitForTimeout(10_200);
    const back = () => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    let loads = 0;
    p.on("domcontentloaded", () => loads++);
    await back();
    await p.waitForSelector(".toast.update");
    await p.waitForTimeout(500);
    ok(loads === 0, "im Heft darf nichts von selbst neu laden");
    await library(p);
    await p.waitForTimeout(1500);
    ok(loads === 1, `${loads}× neu geladen statt einmal`);
    await p.waitForSelector(".library");
    await p.waitForTimeout(1500);
    ok(loads === 1, "lädt in einer Schleife neu");
    await p.click("[aria-label='Test öffnen']");
    await inEditor(p);
    ok((await page0(p)).s.length === 1, "Strich nach dem Aktualisieren weg");
  },

  async "Funktionsgraph: Vorschau, Fehlertext, landet als Tinte auf der Seite"(p) {
    await newNotebook(p);
    const open = async () => {
      await p.click("[aria-label=Einfügen]");
      await p.click(".menu >> text=Funktionsgraph");
    };
    await open();
    await p.fill("[aria-label='Formel 1']", "x^2 - ");
    ok((await p.textContent(".graph-form .hint")).includes("mittendrin"), "Fehler nicht erklärt");
    ok(await p.locator(".graph-form button:has-text('Einfügen')").isDisabled(), "kaputte Formel einfügbar");
    await p.fill("[aria-label='Formel 1']", "0,5x²-2");
    await p.click("text=+ weitere Funktion");
    await p.fill("[aria-label='Formel 2']", "1/x");
    await p.click(".graph-form button:has-text('Einfügen')");
    await p.waitForFunction(() => window.__engine.pages[0].strokes.length > 0);
    const r = await p.evaluate(() => {
      const { strokes, items } = window.__engine.pages[0];
      const of = (c) => strokes.filter((s) => s.color === c).map((s) => s.points);
      const ten = items.find((i) => i.text === "−2"); // left of the y axis or below the x axis
      return { a: of("#1f5fbf"), b: of("#d43a3a"), labels: items.map((i) => i.text), ten: !!ten };
    });
    ok(r.a.length === 1 && r.b.length === 2, `${r.a.length} und ${r.b.length} Kurvenstücke`);
    ok(r.labels.includes("2") && r.ten, "Zahlen an den Achsen fehlen: " + r.labels);
    // it really is that parabola: second differences are constant
    const pts = r.a[0].slice(5, -5);
    const at = (k) => pts[Math.round(((pts.length - 1) * k) / 4)][1];
    ok(Math.abs(at(0) - 2 * at(1) + at(2) - (at(2) - 2 * at(3) + at(4))) < 0.6 && at(2) > at(0), "keine Parabel");
    await p.click("[aria-label=Rückgängig]");
    ok((await page0(p)).s.length === 0, "nicht mit einem Schritt rückgängig");
    await open();
    ok((await p.inputValue("[aria-label='Formel 1']")) === "0,5x²-2", "letzte Formel vergessen");
  },

  async "Zwei Hefte nebeneinander: links blättern, rechts schreiben, tauschen"(p) {
    await newNotebook(p, "Mitschrift");
    await library(p);
    await importPdfs(p, "gross.pdf");
    await inEditor(p);
    await library(p);
    await p.click("[aria-label='Mitschrift öffnen'] >> nth=0");
    await inEditor(p);
    await p.click("[aria-label=Mehr]");
    await p.click("text=Heft daneben legen");
    await p.click(".beside-item:has-text('gross')");
    await p.waitForFunction(() => document.querySelector(".beside-page")?.textContent === "1 / 200");
    await p.waitForTimeout(500);
    const pageNo = () => p.textContent(".beside-page").then((s) => parseInt(s));
    const send = (type, steps, where = ".canvas-wrap") =>
      p.evaluate(
        ([type, steps, where]) => {
          const el = document.querySelectorAll(where + " canvas")[1];
          const b = el.getBoundingClientRect();
          for (const [t, id, x, y] of steps) el.dispatchEvent(new PointerEvent("pointer" + t, { pointerId: id, pointerType: type, pressure: 0.5, buttons: t === "up" ? 0 : 1, width: 20, height: 20, clientX: b.left + x, clientY: b.top + y, bubbles: true, cancelable: true }));
        },
        [type, steps, where],
      );
    const swipe = (n) => Array.from({ length: n }, (_, i) => ["move", 7, 200, 600 - i * 25]);
    // the hand on the other notebook while writing moves nothing there
    await send("pen", [["down", 3, 100, 200], ["move", 3, 150, 220]]);
    for (let k = 0; k < 4; k++) await send("touch", [["down", 7, 200, 600], ...swipe(24), ["up", 7, 200, 25]], ".beside");
    await send("pen", [["move", 3, 250, 220], ["up", 3, 250, 220]]);
    await p.waitForTimeout(300);
    ok((await pageNo()) === 1, "Hand blättert das andere Heft um");
    ok((await page0(p)).s.length === 1, "Strich fehlt");
    // finger and pencil turn pages there and write nothing
    for (let k = 0; k < 5; k++) await send(k % 2 ? "pen" : "touch", [["down", 7, 200, 600], ...swipe(24), ["up", 7, 200, 25]], ".beside");
    await p.waitForTimeout(900);
    const n = await pageNo();
    ok(n > 3, "Blättern im anderen Heft geht nicht: Seite " + n);
    const marks = () => p.evaluate(() => new Promise((res) => (indexedDB.open("meganotes").onsuccess = (e) => (e.target.result.transaction("pages").objectStore("pages").getAll().onsuccess = (x) => res(x.target.result.filter((q) => q.strokes.length || q.strokes.byteLength).length)))));
    await p.waitForTimeout(1200);
    ok((await marks()) === 1, "im anderen Heft wurde geschrieben");
    // the whole selection menu fits into the narrow half
    await p.click("[aria-label=Lasso]");
    await send("pen", [["down", 3, 60, 150], ["move", 3, 200, 250], ["move", 3, 300, 300], ["up", 3, 300, 300]]);
    await p.waitForSelector(".sel-menu");
    const cut = await p.evaluate(() => ((m) => [m.scrollWidth - m.clientWidth, m.getBoundingClientRect().right - innerWidth])(document.querySelector(".sel-menu")));
    ok(cut[0] <= 1 && cut[1] <= 0, "Auswahlmenü abgeschnitten: " + cut);
    await p.click("[aria-label=Stift]");
    // it is still there after opening the app again
    await p.reload();
    await p.waitForFunction((n) => document.querySelector(".beside-page")?.textContent === `${n} / 200`, n);
    await p.click("[aria-label='Hefte tauschen']");
    await p.waitForFunction(() => window.__engine?.pages.length === 200);
    // (the two notebooks load one after the other)
    await p.waitForFunction(() => document.querySelector(".beside-title")?.textContent === "Mitschrift").catch(() => ok(false, "nicht getauscht"));
    await p.waitForFunction((n) => document.querySelector(".page-pill span").textContent.startsWith(n + " /"), n);
    await p.click("[aria-label='Heft daneben schließen']");
    ok((await p.locator(".beside").count()) === 0, "schließt nicht");
  },

  async "Gerader Marker, Radierer nur für Marker, eigene Stärke und Farbe"(p) {
    await newNotebook(p);
    await drag(p, line(200, 300, 500, 300));
    await p.click("[aria-label=Textmarker]");
    await p.click("text=Gerade");
    await drag(p, [[200, 298], [260, 320], [380, 280], [500, 305]]);
    let c = await page0(p);
    const m = c.s[1];
    ok(m.kind === "highlighter" && m.points.length === 2 && m.points[0][1] === m.points[1][1], "Marker nicht gerade");
    await p.click("[aria-label=Radierer]");
    await p.click("text=Nur Marker");
    await p.click("text=Danach Stift");
    await drag(p, line(350, 250, 350, 350));
    c = await page0(p);
    ok(c.s.length === 1 && c.s[0].kind === "pen", "falscher Strich radiert");
    ok(await p.locator("[aria-label=Textmarker].active").count(), "nicht zum vorherigen Stift zurückgekehrt");
    await p.click("[aria-label=Stift]");
    const active = p.locator(".size-dot.active");
    await active.click();
    await p.locator("[aria-label=Strichstärke]").fill("100");
    await p.keyboard.press("Escape");
    await p.locator(".color-dot.active").click();
    await p.click(".palette [aria-label='Farbe #f2751a']");
    await drag(p, line(200, 400, 500, 400));
    c = await page0(p);
    ok(c.s[1].size === 8 && c.s[1].color === "#f2751a", "Stärke/Farbe: " + c.s[1].size + c.s[1].color);
    await p.reload();
    await inEditor(p);
    ok(await p.locator(".color-dot.active[aria-label='Farbe #f2751a']").count(), "eigene Farbe vergessen");
  },

  async "Abdeckband verdeckt und zeigt"(p) {
    await newNotebook(p);
    await drag(p, line(300, 300, 500, 300));
    await p.click("[aria-label=Einfügen]");
    await p.click(".menu >> text=Abdeckband");
    await drag(p, line(280, 298, 520, 302));
    await p.waitForTimeout(500);
    const dark = () =>
      p.evaluate(() => {
        const c = document.querySelector(".canvas-host canvas");
        const k = c.width / c.getBoundingClientRect().width;
        return c.getContext("2d").getImageData(400 * k, 300 * k, 1, 1).data[0] < 90;
      });
    for (let i = 0; i < 20 && (await dark()); i++) await p.waitForTimeout(150);
    ok(!(await dark()), "Schrift nicht verdeckt: " + (await p.evaluate(() => { const q = window.__engine.pages[0]; return JSON.stringify([q.strokes.length, (q.items ?? []).map((i) => [i.type, i.open])]); })));
    const tap = () => input(p, "touch", [["down", 9, 400, 300], ["up", 9, 400, 300]]);
    await tap();
    await p.waitForTimeout(500);
    ok(await dark(), "Schrift nach dem Antippen nicht sichtbar");
    await tap();
    await p.waitForTimeout(500);
    ok(!(await dark()), "Band schließt nicht wieder");
    ok((await page0(p)).s.length === 1, "Tipp hat etwas geschrieben");
  },

  async "Kopieren in ein anderes Heft, Bild überlebt das Löschen des Originals"(p) {
    await answer(p);
    const files = () =>
      p.evaluate(() => new Promise((res) => (indexedDB.open("meganotes").onsuccess = (e) => (e.target.result.transaction("files").objectStore("files").getAllKeys().onsuccess = (x) => res(x.target.result)))));
    await newNotebook(p, "Quelle");
    fs.copyFileSync(path.join(__dirname, "../public/icon-192.png"), file("bild.png"));
    await drag(p, line(250, 120, 700, 130));
    await p.click("[aria-label=Einfügen]");
    await pick(p, () => p.click('.menu >> text="Bild"'), "bild.png");
    await p.waitForSelector(".sel-menu");
    await p.evaluate(() => {
      const e = window.__engine;
      const g = e.pages[0];
      e.selectIds(g.id, new Set([...g.strokes, ...g.items].map((x) => x.id)));
    });
    await p.click(".sel-menu >> text=Kopieren");
    await p.waitForTimeout(900);
    await library(p);
    await p.click(".nb-new");
    await p.click(".menu >> text=Notizbuch");
    await p.fill("input[placeholder=Titel]", "Ziel");
    await p.click("text=Erstellen");
    await inEditor(p);
    await p.click("[aria-label=Lasso]");
    await p.click("text=Einsetzen");
    await p.waitForFunction(() => window.__engine?.pages[0]?.items?.length === 1 && window.__engine.pages[0].strokes.length === 1);
    ok((await files()).length === 2, "Bild nicht eigenständig kopiert");
    await p.waitForTimeout(900);
    await library(p);
    await p.locator(".nb-card", { hasText: "Quelle" }).first().locator("[aria-label=Optionen]").click();
    await p.click(".menu >> text=In den Papierkorb");
    await p.click("text=Papierkorb (1)");
    await p.click("[aria-label=Optionen]");
    await p.click(".menu >> text=Endgültig löschen");
    await p.waitForSelector("text=Der Papierkorb ist leer.");
    await p.click(".crumb");
    await p.locator("[aria-label='Ziel öffnen']").first().click();
    await inEditor(p);
    const id = (await page0(p)).i[0].fileId;
    ok((await files()).join() === id, "Bilddatei im Ziel fehlt");
  },

  async "PDF bleibt beim Hineinzoomen scharf"(p) {
    await importPdfs(p, "Blatt 1.pdf");
    await inEditor(p);
    await p.waitForTimeout(700);
    await p.evaluate(() => window.__engine.zoomBy(4, 230, 230));
    await p.waitForFunction(() => window.__engine.detail, null, { timeout: 6000 });
    await p.waitForTimeout(200);
    // sharp text has hard edges: share of grey among the dark pixels, with and without
    const soft = () =>
      p.evaluate(() => {
        const c = document.querySelector(".canvas-host canvas");
        const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        let black = 0,
          grey = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] < 40) black++;
          else if (d[i] < 200) grey++;
        }
        return black > 3000 ? grey / black : 9;
      });
    const sharp = await soft();
    await p.evaluate(() => {
      window.__engine.pdfDetail = () => null;
      window.__engine.requestRender();
    });
    await p.waitForTimeout(200);
    const before = await soft();
    ok(sharp < before * 0.8, `nicht schärfer: ${sharp.toFixed(3)} statt ${before.toFixed(3)}`);
  },

  async "Griffe an Formen und zittrige Linien"(p) {
    await newNotebook(p);
    await p.waitForTimeout(300);
    const ends = () =>
      p.evaluate(() => {
        const e = window.__engine,
          q = e.pages[0].strokes.at(-1).points,
          at = ([x, y]) => [Math.round(x * e.zoom + e.offX), Math.round(y * e.zoom + e.offY)];
        return { n: e.pages[0].strokes.length, a: at(q[0]), b: at(q.at(-1)), straight: q.every(([x, y]) => Math.abs((q.at(-1)[0] - q[0][0]) * (y - q[0][1]) - (q.at(-1)[1] - q[0][1]) * (x - q[0][0])) < 5) };
      });
    const near = (a, b, what) => ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 4, `${what}: ${a} statt ${b}`);
    // so much trembling that the path is far longer than the line
    const shaky = Array.from({ length: 121 }, (_, i) => [200 + i * 2, 200 + i * 0.6 + (i % 2) * 4]);
    await input(p, "pen", [["down", 3, ...shaky[0]], ...shaky.slice(1).map((q) => ["move", 3, ...q])]);
    await p.waitForTimeout(700);
    await input(p, "pen", [["move", 3, 420, 330], ["move", 3, 400, 400], ["up", 3, 400, 400]]);
    let l = await ends();
    ok(l.straight, "nicht gerade");
    near(l.b, [400, 400], "Ende folgt dem Stift nicht");
    // after lifting: pull the end, then the start, then move all of it by the middle
    const drag = async (type, knob, by) => {
      const k = await p.evaluate((i) => ((e) => ((q) => [q[0] * e.zoom + e.offX, q[1] * e.zoom + e.offY])(e.shapingNow().knobs[i]))(window.__engine), knob);
      const to = [k[0] + by[0], k[1] + by[1]];
      await input(p, type, [["down", 4, ...k], ["move", 4, k[0] + by[0] / 2, k[1] + by[1] / 2], ["move", 4, ...to], ["up", 4, ...to]]);
    };
    await drag("pen", 1, [158, -96]);
    l = await ends();
    near(l.b, [558, 304], "Griff am Ende");
    near(l.a, [200, 200], "Anfang verrutscht");
    await p.waitForTimeout(300); // right after the pencil a touch counts as the palm
    await drag("touch", 0, [50, 220]);
    l = await ends();
    near(l.a, [250, 420], "Griff am Anfang mit dem Finger");
    await drag("pen", 2, [20, 100]);
    l = await ends();
    near(l.a, [270, 520], "Verschieben an der Mitte");
    near(l.b, [578, 404], "Verschieben an der Mitte");
    ok(l.n === 1, "beim Ziehen wurde geschrieben");
    await p.click("[aria-label=Rückgängig]");
    near((await ends()).a, [250, 420], "Rückgängig");
    // the next line may start exactly where this one ends
    await input(p, "pen", [["down", 7, 558, 304], ...line(556, 310, 540, 380).map((q) => ["move", 7, ...q]), ["up", 7, 540, 380]]);
    ok((await ends()).n === 2, "am Linienende lässt sich nicht weiterzeichnen");
    await p.click("[aria-label=Rückgängig]");
    // writing elsewhere puts the handles away, a tap with the finger brings them back
    await input(p, "pen", [["down", 5, 300, 650], ...line(305, 650, 380, 660).map((q) => ["move", 5, ...q]), ["up", 5, 380, 660]]);
    ok((await ends()).n === 2, "daneben schreiben geht nicht");
    ok(await p.evaluate(() => !window.__engine.shaping), "Griffe bleiben stehen");
    await p.waitForTimeout(350);
    await input(p, "touch", [["down", 6, 404, 362], ["up", 6, 404, 362]]);
    ok(await p.evaluate(() => !!window.__engine.shaping), "Antippen zeigt keine Griffe");
  },

  async "Lasso: Rahmen, Wort antippen, ganze Zeile, durchstreichen"(p) {
    await newNotebook(p);
    await p.evaluate(() => {
      const e = window.__engine;
      // two lines of three words with four letters each
      const strokes = [];
      for (let r = 0; r < 2; r++)
        for (let w = 0; w < 3; w++)
          for (let l = 0; l < 4; l++) {
            const x = 60 + w * 70 + l * 11,
              y = 100 + r * 26;
            strokes.push({ id: `${r}${w}${l}`, kind: "pen", pen: "fountain", color: "#111111", size: 1.6, points: Array.from({ length: 12 }, (_, i) => [x + 4 + 4 * Math.cos(i / 2), y + 6 + 6 * Math.sin(i / 2), 0.5]) });
          }
      e.change(e.pages[0].id, { strokes });
    });
    await p.click("[aria-label=Lasso]");
    const sel = () => p.evaluate(() => [...(window.__engine.selection?.ids ?? [])].sort().join());
    const at = (x, y) => p.evaluate(([x, y]) => ((e) => [x * e.zoom + e.offX, y * e.zoom + e.offY])(window.__engine), [x, y]);
    const tap = async (x, y) => {
      const q = await at(x, y);
      await input(p, "pen", [["down", 3, ...q], ["up", 3, ...q]]);
    };
    const word = (r, w) => [0, 1, 2, 3].map((l) => `${r}${w}${l}`).join();
    await tap(142, 106);
    ok((await sel()) === word(0, 1), "Wort: " + (await sel()));
    await tap(142, 106);
    ok((await sel()) === [0, 1, 2].map((w) => word(0, w)).join(), "Zeile: " + (await sel()));
    await tap(400, 400);
    ok((await sel()) === "", "daneben tippen hebt nicht auf");
    const drag = async (...path) => {
      const q = await Promise.all(path.map(([x, y]) => at(x, y)));
      await input(p, "pen", [["down", 3, ...q[0]], ...q.slice(1).map((x) => ["move", 3, ...x]), ["up", 3, ...q.at(-1)]]);
    };
    await drag([255, 145], [200, 120], [123, 90]); // from the bottom right, that has to work too
    ok((await sel()) === [word(0, 1), word(0, 2), word(1, 1), word(1, 2)].join(), "Rahmen: " + (await sel()));
    await tap(400, 400);
    await p.click("button:has-text('Frei')");
    await drag(...line(56, 132, 112, 133, 40));
    ok((await sel()) === word(1, 0), "Durchstreichen: " + (await sel()));
    await tap(400, 400);
    await drag(...Array.from({ length: 40 }, (_, i) => [220 + 40 * Math.cos(i / 6.2), 106 + 12 * Math.sin(i / 6.2)]));
    ok((await sel()) === word(0, 2), "Umkreisen: " + (await sel()));
  },

  async "Eingerastete Formen folgen dem Stift"(p) {
    await newNotebook(p);
    await p.waitForTimeout(300);
    const hold = async (pts, then) => {
      await input(p, "pen", [["down", 3, ...pts[0]], ...pts.slice(1).map((q) => ["move", 3, ...q])]);
      await p.waitForTimeout(750);
      await input(p, "pen", [...then.map((q) => ["move", 3, ...q]), ["up", 3, ...then.at(-1)]]);
      const c = await page0(p);
      const xy = c.s.at(-1).points;
      const k = await p.evaluate(() => ({ z: window.__engine.zoom, x: window.__engine.offX, y: window.__engine.offY }));
      const X = xy.map((q) => q[0] * k.z + k.x),
        Y = xy.map((q) => q[1] * k.z + k.y);
      return { x: X.at(-1), y: Y.at(-1), w: Math.max(...X) - Math.min(...X), h: Math.max(...Y) - Math.min(...Y), y0: Y[0] };
    };
    const wobbly = line(200, 200, 500, 260).map(([x, y], i) => [x, y + (i % 2) * 2]);
    let r = await hold(wobbly, [[520, 300], [600, 420]]);
    ok(Math.abs(r.x - 600) < 2 && Math.abs(r.y - 420) < 2, `Linienende bei ${r.x},${r.y}`);
    r = await hold(wobbly, [[520, 230], [600, 206]]);
    ok(Math.abs(r.y - r.y0) < 0.5, "fast waagerechte Linie rastet nicht ein");
    const circle = Array.from({ length: 50 }, (_, i) => [400 + 60 * Math.cos((i / 49) * 6.28), 450 + 60 * Math.sin((i / 49) * 6.28)]);
    r = await hold(circle, [[480, 450], [520, 450]]);
    ok(Math.abs(r.w - 240) < 12 && Math.abs(r.h - 240) < 12, `Kreis: ${r.w} x ${r.h}`);
  },

  async "Lesezeichen und Seiten verschieben"(p) {
    const answers = [];
    await answer(p, () => answers.shift());
    await importPdfs(p, "gedreht.pdf");
    await inEditor(p);
    const ids = await p.evaluate(() => window.__engine.pages.map((x) => x.id));
    answers.push("Klausurthema", "5");
    await p.click(".page-more");
    await p.click(".menu >> text=Lesezeichen setzen");
    await p.click(".page-more");
    await p.click(".menu >> text=Verschieben zu Seite");
    await p.waitForFunction((id) => window.__engine.pages[4].id === id, ids[0]);
    await p.waitForTimeout(1000);
    await p.reload();
    await inEditor(p);
    await p.click("[aria-label='Nur Lesezeichen']");
    ok((await p.locator(".page-item").count()) === 1 && (await p.locator(".page-mark-name").textContent()) === "Klausurthema", "Lesezeichen fehlt");
  },

  async "Eingebaute KI: Zugangscode, Antwort über den eigenen Server, abgelaufene Anmeldung"(p) {
    let signedIn = false,
      asked = null;
    const json = (r, status, data) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
    await p.route("**/api/status", (r) => json(r, 200, { ai: true, signedIn }));
    await p.route("**/api/login", (r) => {
      signedIn = r.request().postDataJSON().code === "mein-code";
      return signedIn ? json(r, 200, { ok: true }) : json(r, 401, { error: "Der Zugangscode stimmt nicht." });
    });
    await p.route("**/api/ai/v1/messages*", (r) => {
      if (!signedIn) return json(r, 401, { type: "error", error: { type: "authentication_error", message: "Bitte melde dich mit deinem Zugangscode an." } });
      asked = { url: r.request().url(), body: r.request().postDataJSON() };
      const ev = [
        { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: asked.body.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Schau dir Zeile 2 an." } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
        { type: "message_stop" },
      ];
      return r.fulfill({ contentType: "text/event-stream", body: ev.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("") });
    });
    await p.reload();
    await newNotebook(p);
    await p.click("button:has-text('Tutor')");
    await p.fill("[aria-label=Zugangscode]", "falsch");
    await p.click("button:has-text('Freischalten')");
    await p.waitForSelector("text=Der Zugangscode stimmt nicht.");
    await p.fill("[aria-label=Zugangscode]", "mein-code");
    await p.click("button:has-text('Freischalten')");
    await p.click(".tutor-actions >> text=Hinweis");
    await p.waitForSelector("text=Schau dir Zeile 2 an.");
    ok(asked.url.startsWith(new URL("/", BASE).href), "Anfrage ging nicht an den eigenen Server");
    ok(!(await p.evaluate(() => JSON.stringify(localStorage))).includes("mein-code"), "Zugangscode liegt im Browser-Speicher");
    signedIn = false;
    await p.click(".tutor-actions >> text=Hinweis");
    await p.waitForSelector("[aria-label=Zugangscode]");
  },

  async "Auswahl drehen: Striche, Bild und Text, auch im PDF"(p, b) {
    await newNotebook(p);
    await drag(p, line(300, 200, 500, 200));
    // a text and an image next to it, then rotate everything by a quarter turn
    const before = await p.evaluate(async () => {
      const e = window.__engine,
        g = e.pages[0];
      e.addContent(g.id, { items: [{ id: "t1", type: "text", x: 150, y: 150, w: 120, text: "Drehtest", size: 20, color: "#1f5fbf" }, { id: "b1", type: "tape", x: 150, y: 220, w: 100, h: 20, color: "#f2a65a" }] });
      e.tools = { ...e.tools, tool: "lasso" };
      e.selectIds(g.id, new Set([e.pages[0].strokes[0].id, "t1", "b1"]));
      const s = e.selectionScreenRect();
      return { s, z: e.zoom };
    });
    const { s } = before;
    const cx = s.x + s.w / 2,
      cy = s.y + s.h / 2;
    const a0 = Math.atan2(s.y + s.h - cy, s.x - cx),
      R = Math.hypot(s.w, s.h) / 2;
    await drag(p, Array.from({ length: 13 }, (_, i) => [cx + R * Math.cos(a0 + (i / 12) * 1.55), cy + R * Math.sin(a0 + (i / 12) * 1.55)]));
    const c = await page0(p);
    const st = c.s[0].points;
    ok(Math.abs(st[0][0] - st.at(-1)[0]) < 1.5 && Math.abs(st.at(-1)[1] - st[0][1]) > 80, "Strich nicht um 90° gedreht: " + JSON.stringify([st[0], st.at(-1)]));
    ok(c.i.every((i) => Math.abs(i.rot - Math.PI / 2) < 0.01), "Drehung rastet nicht bei 90° ein: " + c.i.map((i) => i.rot));
    // the exported PDF must look like the page
    await exportAll(p, "gedreht-inhalt.pdf");
    const blueBox = `(x, w, h) => {
        const d = x.getImageData(0, 0, w, h).data;
        const b = [1e9, 1e9, 0, 0];
        for (let i = 0; i < d.length; i += 4)
          if (d[i + 2] > d[i] + 60 && d[i + 2] > 120) {
            const px = (i / 4) % w,
              py = Math.floor(i / 4 / w);
            b[0] = Math.min(b[0], px / w); b[1] = Math.min(b[1], py / h); b[2] = Math.max(b[2], px / w); b[3] = Math.max(b[3], py / h);
          }
        return b;
      }`;
    const blue = await p.evaluate(async (src) => {
      const box = (0, eval)(src);
      const e = window.__engine;
      await new Promise((r) => setTimeout(r, 400));
      const ink = [...e.cache.values()][0].ink;
      return box(ink.getContext("2d"), ink.width, ink.height);
    }, blueBox);
    const pdf = await onPdf(b, "gedreht-inhalt.pdf", async (src) => {
      const c = await window.draw(1, 3);
      return (0, eval)(src)(c.getContext("2d"), c.width, c.height);
    }, blueBox);
    ok(blue[3] - blue[1] > blue[2] - blue[0], "Text steht nicht senkrecht");
    ok(blue.every((v, i) => Math.abs(v - pdf[i]) < 0.012), `Text im PDF woanders: ${blue.map((v) => v.toFixed(3))} / ${pdf.map((v) => v.toFixed(3))}`);
  },

  async "Durchkritzeln und halten löscht nur das Darunterliegende"(p) {
    await newNotebook(p);
    await p.waitForTimeout(200);
    await drag(p, line(300, 300, 360, 300));
    await drag(p, line(100, 340, 800, 260, 60)); // long line passing through
    const zig = Array.from({ length: 9 }, (_, i) => (i % 2 ? [370, 292 + i * 2] : [290, 292 + i * 2])).flatMap((q, i, a) => (i ? line(...a[i - 1], ...q, 10).slice(1) : [q]));
    await input(p, "pen", [["down", 3, ...zig[0]], ...zig.slice(1).map((q) => ["move", 3, ...q])]);
    await p.waitForTimeout(750);
    await input(p, "pen", [["up", 3, ...zig.at(-1)]]);
    let c = await page0(p);
    ok(c.s.length === 1 && c.s[0].points[0][0] < 100, "falsch gelöscht: " + c.s.length);
    // without holding it is ordinary ink (hatching)
    await drag(p, zig);
    c = await page0(p);
    ok(c.s.length === 2, "Schraffur ohne Halten ging verloren");
    await p.click("[aria-label=Rückgängig]");
    await p.click("[aria-label=Rückgängig]");
    ok((await page0(p)).s.length === 2, "Rückgängig holt Gelöschtes nicht zurück");
  },

  async "Elemente einsetzen, eigene speichern, Lesemodus schreibt nicht"(p) {
    await answer(p, () => "Mein Pfeil");
    await newNotebook(p);
    const insert = async (name, tab = "Vorlagen") => {
      await p.click("[aria-label=Einfügen]");
      await p.click(".menu >> text=Elemente");
      await p.click(`.elements .seg-btn >> text=${tab}`);
      if (tab === "Sticker") {
        await p.click(`.stickers [aria-label=${name}]`);
        return p.waitForSelector(".sel-menu");
      }
      await p.click(`.el-item >> text="${name}"`);
      await p.waitForSelector(".sel-menu");
    };
    await insert("Achsenkreuz");
    const n = (await page0(p)).s.length;
    ok(n > 10, "Achsenkreuz fehlt");
    await p.click("[aria-label='Mehr für die Auswahl']");
    await p.click(".menu >> text=Als Element speichern");
    await p.waitForSelector(".sel-menu", { state: "detached" });
    await insert("Mein Pfeil", "Eigene");
    ok((await page0(p)).s.length === 2 * n, "eigenes Element fehlt");
    await insert("Haftnotiz gelb");
    await p.waitForFunction(() => window.__engine.pages[0].items?.length === 1);
    await insert("Katze", "Sticker");
    await insert("Merke", "Sticker");
    await p.waitForFunction(() => window.__engine.pages[0].items?.length === 3);
    await p.click("[aria-label=Lesemodus]");
    await drag(p, line(300, 500, 500, 420));
    await drag(p, line(300, 500, 500, 420), "touch");
    ok((await page0(p)).s.length === 2 * n, "im Lesemodus wurde geschrieben");
    await p.click("[aria-label=Lesemodus]");
    await p.click("[aria-label=Stift]");
    await p.locator(".size-dot.active").click();
    await p.click("text=Gestrichelt");
    await p.keyboard.press("Escape");
    await drag(p, line(200, 600, 700, 600, 50));
    const gaps = await p.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 300));
      const c = document.querySelector(".canvas-host canvas");
      const k = c.width / c.getBoundingClientRect().width;
      const d = c.getContext("2d").getImageData(210 * k, 600 * k, 480 * k, 1).data;
      let changes = 0;
      for (let i = 4; i < d.length; i += 4) if (d[i] < 128 !== d[i - 4] < 128) changes++;
      return changes;
    });
    ok(gaps > 20, "Linie nicht gestrichelt: " + gaps);
  },

  async "Handy: in Heft und Bibliothek ist alles erreichbar, nichts liegt übereinander"(p) {
    await p.setViewportSize({ width: 375, height: 667 });
    await newNotebook(p, "Ein ziemlich langer Titel für ein Heft");
    const check = (sel) =>
      p.evaluate((sel) => {
        const bad = [];
        const boxes = [...document.querySelectorAll(sel)].map((e) => [e.getAttribute("aria-label") ?? e.textContent, e.getBoundingClientRect()]).filter(([, r]) => r.width);
        for (const [n, r] of boxes) {
          if (r.left < -1 || r.right > innerWidth + 1) bad.push(n + " ragt hinaus");
          for (const [m, q] of boxes) if (m !== n && r.left + 1 < q.right - 1 && q.left + 1 < r.right - 1 && r.top + 1 < q.bottom - 1 && q.top + 1 < r.bottom - 1) bad.push(n + " über " + m);
        }
        if (document.documentElement.scrollWidth > innerWidth) bad.push("Seite breiter als das Handy");
        return bad;
      }, sel);
    const bad = await check(".nav button");
    ok(!bad.length, bad.join(", "));
    await drag(p, line(120, 400, 260, 420));
    await p.click("[aria-label=Rückgängig]");
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Wiederholen");
    ok((await page0(p)).s.length === 1, "Wiederholen");
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Lesemodus");
    await p.click("[aria-label=Lesemodus]");
    await p.click("[aria-label=Mehr]");
    const menu = await p.locator(".popover").evaluate((e) => [e.getBoundingClientRect().left, e.getBoundingClientRect().right]);
    ok(menu[0] >= 7 && menu[1] <= 368, "Menü klebt am Rand: " + menu);
    await p.click(".menu >> text=Lehrermodus");
    const exit = await p.locator(".teacher-exit").boundingBox();
    ok(exit.x + exit.width <= 375, "Lehrermodus: Beenden ist nicht zu sehen");
    await p.click(".teacher-exit");
    await library(p);
    const top = await check(".library header button, .library header input");
    ok(!top.length, "Bibliothek: " + top.join(", "));
  },

  async "Noten: eintragen, Schnitt, was die nächste ausmacht"(p) {
    await p.evaluate(async () => (await window.__sync.db()).put("folders", { id: "f1", name: "Mathe", color: "#d8453a", createdAt: 1 }));
    await p.reload();
    await p.click("text=Lernen");
    const add = async (label, more) => {
      ok(await p.locator(".dialog >> text=Sichern").isDisabled(), "ohne Note gesichert");
      await p.click(`.grade-steps button:text-is("${label}")`);
      await more?.();
      await p.click(".dialog >> text=Sichern");
      await p.waitForSelector(".grade-steps", { state: "detached" });
    };
    await p.click("text=Note eintragen");
    await p.click(".lesson-folders >> text=Mathe");
    await add("2−", async () => {
      await p.click(".grade-weights >> text=× 2");
      await p.fill("[aria-label=Wofür]", "Schulaufgabe");
    });
    await p.click(".grade-list li button");
    ok((await p.textContent(".grade-big strong")) === "2,30", "eine Note");
    await p.click(".grade-big >> text=Note");
    await add("5");
    await p.waitForSelector(".grade-big strong:has-text('3,20')");
    eq(await p.locator(".grade-next li span").allTextContents(), ["2,65", "2,90", "3,15", "3,40", "3,65", "3,90"], "Aussicht");
    await p.click(".grade-next >> text=× 3");
    ok((await p.textContent(".grade-next li span")) === "2,10", "Aussicht mit Gewicht");
    await p.click(".dialog >> text=Fertig");
    await p.click("[aria-label='Neue Note']");
    await p.fill("[aria-label='Name des Fachs']", "Deutsch");
    await add("1");
    await p.waitForSelector(".grade-total:has-text('2,10')"); // (3,2 + 1) / 2
    // change and delete
    await p.click(".grade-list li button:has-text('Mathe')");
    await p.click(".grade-subject ul button:has-text('5')");
    await p.click(".dialog >> text=Löschen");
    await p.waitForSelector(".grade-big strong:has-text('2,30')");
    await p.click(".grade-subject ul button:has-text('Schulaufgabe')");
    await p.click('.grade-steps button:text-is("1")');
    await p.click(".dialog >> text=Sichern");
    await p.waitForSelector(".grade-big strong:has-text('1,00')");
    await p.click(".dialog >> text=Fertig");
    // credits: everything counts by them
    await p.click("[aria-label='Neue Note']");
    await p.fill("[aria-label='Name des Fachs']", "Analysis I");
    await p.click(".dialog >> text=Uni");
    await add("1,7", () => p.click(".grade-weights >> text=9 LP"));
    await p.waitForSelector(".grade-total:has-text('1,70')");
    // from an exam that is over
    await p.evaluate(async () => { const d = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10); await (await window.__sync.db()).put("exams", { id: "e1", title: "Klausur Mathe", day: d, folderIds: ["f1"], notebookIds: [], topics: "", plan: [], createdAt: 1 }); });
    await p.reload();
    await p.click("text=Lernen");
    await p.click(".exams-past >> text=Klausur Mathe");
    await p.click(".exam-date >> text=Note");
    ok((await p.getAttribute(".lesson-folders button:has-text('Mathe')", "aria-pressed")) === "true" && (await p.inputValue("[aria-label=Wofür]")) === "Klausur Mathe", "nicht vorausgefüllt");
    await p.click(".dialog >> .seg >> text=1 – 6");
    await add("3");
    await p.click(".exam-date >> text=Note"); // the same mark again, not a second one
    ok((await p.getAttribute('.grade-steps button:text-is("3")', "aria-pressed")) === "true", "Note nicht wiedergefunden");
    await p.click(".dialog >> text=Abbrechen");
    await p.click(".dialog >> text=Fertig");
    const back = await p.evaluate(async () => (await window.__sync.db()).count("grades"));
    ok(back === 4, "Noten: " + back);
  },

  async "Kalender: Jahr, Monat, Woche und zurück"(p) {
    await p.click("text=Neues Notizbuch");
    await p.click(".tpl-groups >> text=Planen");
    await p.click(".tpl:has-text('Kalender')");
    await p.click(".tpl-years >> text=/^\\d{4}$/ >> nth=0");
    const year = (await p.textContent(".tpl-years .active")).trim();
    await p.click("text=Erstellen");
    await inEditor(p);
    ok((await p.textContent(".library, body")).includes("Kalender " + year), "Titel");
    const state = () => p.evaluate(() => { const e = window.__engine; return [e.pages[e.currentIndex()]?.template, e.pages.length]; });
    ok((await state())[1] >= 66, "Seiten: " + (await state())[1]);
    const tap = async (fx, fy) => {
      const [x, y] = await p.evaluate(([fx, fy]) => { const e = window.__engine; const h = document.querySelector(".canvas-host").getBoundingClientRect(); const r = e.pageScreenRect(e.pages[e.currentIndex()]); return [h.x + r.x + r.w * fx, h.y + r.y + r.h * fy]; }, [fx, fy]);
      await p.evaluate(([x, y]) => { const c = document.elementFromPoint(x, y); for (const t of ["pointerdown", "pointerup"]) c.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 9, pointerType: "touch", clientX: x, clientY: y, isPrimary: true, buttons: t === "pointerdown" ? 1 : 0 })); }, [x, y]);
      await p.waitForTimeout(500);
    };
    await tap(0.5, 0.2); // second month
    eq((await state())[0], `cal-m-${year}-02`, "Monat");
    await tap(0.5, 0.3);
    ok(/^cal-w-/.test((await state())[0]), "Woche: " + (await state())[0]);
    await tap(0.3, 0.03);
    eq((await state())[0], `cal-m-${year}-02`, "zurück zum Monat");
    await tap(0.3, 0.03);
    eq((await state())[0], `cal-y-${year}-01`, "zurück zum Jahr");
    // one more page is paper, not the same week again
    ok(await p.evaluate(() => window.__engine.spare.template === "dotted"), "Seite am Ende");
    await library(p);
    await p.click(".nb-new");
    await p.click(".menu >> text=Notizbuch");
    await p.click("text=Erstellen");
    await inEditor(p);
    ok(!(await p.evaluate(() => window.__engine.pages[0].template)).startsWith("cal"), "Kalender als Papier gemerkt");
  },

  async "Scannen: Blatt wird gefunden, entzerrt, aufgehellt und zur Seite"(p, b) {
    await sheetPhoto(b, "blatt.jpg");
    await newNotebook(p, "Scan");
    await p.click("[aria-label=Einfügen]");
    await pick(p, () => p.click("text=Blatt scannen"), "blatt.jpg");
    await p.waitForSelector(".scan-result");
    const corner = () => p.$$eval(".scan-handle:not(.edge)", (l) => l.map((x) => [parseFloat(x.style.left), parseFloat(x.style.top)]));
    const found = await corner();
    ok(found.every(([x, y]) => x > 5 && x < 95 && y > 3 && y < 97), "Blatt nicht gefunden: " + JSON.stringify(found));
    // pull a corner, turn, and one more shot that is thrown away
    const h = await p.locator("[aria-label='Ecke unten rechts']").boundingBox();
    await p.mouse.move(h.x + 22, h.y + 22);
    await p.mouse.down();
    await p.mouse.move(h.x + 32, h.y + 30, { steps: 3 });
    ok(await p.locator(".scan-loupe").isVisible(), "Lupe fehlt");
    await p.mouse.move(h.x + 22, h.y + 22, { steps: 3 });
    await p.mouse.up();
    for (let i = 0; i < 4; i++) await p.click("[aria-label=Drehen]");
    const again = await corner();
    ok(again.every(([x, y], i) => Math.abs(x - found[i][0]) < 1 && Math.abs(y - found[i][1]) < 1), "vier Vierteldrehungen: " + JSON.stringify(again));
    await pick(p, () => p.click("[aria-label='Weitere Aufnahme']"), "blatt.jpg");
    await p.waitForSelector("[aria-label='Aufnahme 2']");
    await p.click("[aria-label='Aufnahme löschen']");
    await p.click(".dialog >> text=Fertig");
    await p.waitForFunction(() => window.__engine.pages.length === 2 && !document.querySelector(".dialog"));
    const page = await p.evaluate(() => { const x = window.__engine.pages[1]; return { pdf: !!x.pdf, r: x.height / x.width }; });
    ok(page.pdf && Math.abs(page.r - Math.SQRT2) < 0.02, "Seite: " + JSON.stringify(page));
    // the paper is white in every corner now
    const light = () => p.evaluate(() => { const e = window.__engine; const c = document.querySelector(".canvas-host canvas"); const k = c.width / c.getBoundingClientRect().width; const r = e.pageScreenRect(e.pages[1]); const x = c.getContext("2d"); return [0.04, 0.96].map((f) => x.getImageData((r.x + r.w * f) * k, (r.y + Math.min(r.h, innerHeight * 0.5) * 0.5) * k, 1, 1).data[1]); });
    for (let i = 0; i < 40 && !(await light()).every((v) => v > 240); i++) await p.waitForTimeout(100);
    ok((await light()).every((v) => v > 240), "nicht weiß: " + (await light()));
    // from the library: a notebook of its own
    await library(p);
    await p.click(".nb-new");
    await pick(p, () => p.click(".menu >> text=Blatt scannen"), "blatt.jpg");
    await p.waitForSelector(".scan-result");
    await p.click(".dialog >> text=Fertig");
    await inEditor(p);
    ok((await p.textContent(".title-btn")).startsWith("Scan "), "Titel");
  },

  async "Bild zuschneiden: der Rest bleibt, wo er war"(p, b) {
    await sheetPhoto(b, "bild.jpg");
    await newNotebook(p, "Bild");
    await p.click("[aria-label=Einfügen]");
    await pick(p, () => p.click(".menu >> text=Bild"), "bild.jpg");
    await p.waitForFunction(() => window.__engine.selection?.ids.size === 1);
    const item = () => p.evaluate(() => window.__engine.pages[0].items[0]);
    const before = await item();
    await p.click("[aria-label='Mehr für die Auswahl']");
    await p.click("text=Zuschneiden");
    await p.locator("[aria-label='Kante links']").focus();
    for (let i = 0; i < 25; i++) await p.keyboard.press("ArrowRight");
    await p.locator("[aria-label='Kante unten']").focus();
    for (let i = 0; i < 50; i++) await p.keyboard.press("ArrowUp");
    await p.click(".dialog >> text=Fertig");
    await p.waitForFunction((id) => window.__engine.pages[0].items[0].fileId !== id, before.fileId);
    const now = await item();
    const near = (x, y, what) => ok(Math.abs(x - y) < 1.5, `${what}: ${x} statt ${y}`);
    near(now.x, before.x + before.w * 0.25, "x");
    near(now.y, before.y, "y");
    near(now.w, before.w * 0.75, "w");
    near(now.h, before.h * 0.5, "h");
    await p.click("[aria-label=Rückgängig]");
    eq((await item()).fileId, before.fileId, "Rückgängig");
  },

  async "Text: fett, zentriert, größer, mit Kasten, auch im PDF"(p) {
    await newNotebook(p, "Text");
    await p.click("[aria-label=Text]");
    const box = await p.locator(".canvas-host").boundingBox();
    await p.mouse.click(box.x + 200, box.y + 200);
    await p.waitForSelector("textarea.text-editor");
    await p.keyboard.type("Satz des Pythagoras");
    for (const b of ["Fett", "Größer", "Linksbündig", "Hintergrund #fff3b0"]) await p.click(`.text-bar [aria-label='${b}']`);
    await p.keyboard.type("!"); // still writing
    ok(await p.evaluate(() => document.activeElement.matches("textarea.text-editor")), "Eingabe verloren");
    await p.mouse.click(box.x + 200, box.y + 480);
    await p.waitForFunction(() => window.__engine.pages[0].items?.length);
    const t = await p.evaluate(() => window.__engine.pages[0].items[0]);
    eq([t.text, t.bold, t.align, t.bg, t.size > 14], ["Satz des Pythagoras!", true, "center", "#fff3b0", true], "Text");
    await exportAll(p, "text.pdf");
    const { PDFDocument } = require("pdf-lib");
    const doc = await PDFDocument.load(fs.readFileSync(file("text.pdf")));
    ok(doc.context.enumerateIndirectObjects().some(([, o]) => String(o).includes("/Helvetica-Bold")), "PDF nicht fett");
    if (process.env.KEEP) fs.copyFileSync(file("text.pdf"), process.env.KEEP);
  },

  async "Form ausfüllen und wieder leeren"(p) {
    await newNotebook(p, "Füllen");
    await p.evaluate(() => {
      const e = window.__engine;
      const ring = Array.from({ length: 41 }, (_, i) => [200 + 60 * Math.cos((i * Math.PI) / 20), 200 + 60 * Math.sin((i * Math.PI) / 20), 0.5]);
      const stroke = (id, points, more) => ({ id, kind: "pen", pen: "ballpoint", color: "#d03030", size: 2, points, shape: true, ...more });
      e.change(e.pages[0].id, { strokes: [stroke("ring", ring), stroke("strich", [[80, 300, 0.5], [300, 300, 0.5]])] });
    });
    await p.click("[aria-label=Lasso]");
    const all = (ids) => p.evaluate((ids) => window.__engine.selectIds(window.__engine.pages[0].id, new Set(ids)), ids);
    await all(["ring", "strich"]);
    await p.click("[aria-label='Mehr für die Auswahl']");
    await p.click("text=Ausfüllen");
    eq((await page0(p)).s.map((s) => !!s.fill), [true, false], "gefüllt");
    const middle = () => p.evaluate(() => { const e = window.__engine; const c = document.querySelector(".canvas-host canvas"); const k = c.width / c.getBoundingClientRect().width; const q = e.toScreen(e.pages[0].id, { x: 200, y: 195, w: 1, h: 1 }); return [...c.getContext("2d").getImageData(q.x * k, q.y * k, 1, 1).data].slice(0, 3); });
    await p.waitForTimeout(300);
    const [r, g] = await middle();
    ok(r > 230 && g < 225, "nicht getönt: " + r + " " + g);
    await exportAll(p, "voll.pdf");
    await all(["strich"]);
    await p.click("[aria-label='Mehr für die Auswahl']");
    ok(!(await p.locator("text=Ausfüllen").count()), "Linie lässt sich füllen");
    await p.keyboard.press("Escape");
    await p.mouse.click(5, 400);
    await all(["ring"]);
    await p.click("[aria-label='Mehr für die Auswahl']");
    await p.click("text=Füllung entfernen");
    eq((await page0(p)).s.map((s) => "fill" in s), [false, false], "geleert");
  },

  async "Zwischenablage und Hineinziehen: Bilder und Text aus anderen Apps"(p) {
    await p.context().grantPermissions(process.env.BROWSER === "webkit" ? ["clipboard-read"] : ["clipboard-read", "clipboard-write"], { origin: new URL(BASE).origin });
    await newNotebook(p, "Ablage");
    const items = () => p.evaluate(() => (window.__engine.pages[0].items ?? []).map((i) => [i.type, i.text ?? null]));
    const wait = (n) => p.waitForFunction((n) => (window.__engine.pages[0].items ?? []).length === n, n).catch(async () => ok(false, `${JSON.stringify(await items())} statt ${n}, Ereignisse: ${await p.evaluate(() => window.__clip)}`));
    await p.evaluate(() => { window.__clip = []; for (const n of ["keydown", "beforepaste", "paste"]) window.addEventListener(n, (e) => window.__clip.push(n + (e.key ? " " + e.key : "")), true); });
    // text from outside
    await p.evaluate(() => navigator.clipboard.writeText("Aus dem Buch"));
    await p.keyboard.press("ControlOrMeta+v");
    await wait(1);
    // a picture from outside, through the menu (WebKit on Linux doesn't hand on pictures, and lets only taps read)
    const safari = process.env.BROWSER === "webkit";
    if (safari) await p.evaluate(() => navigator.clipboard.writeText("Zweiter"));
    else await p.evaluate(async () => {
      const c = new OffscreenCanvas(50, 30);
      c.getContext("2d").fillRect(0, 0, 50, 30);
      await navigator.clipboard.write([new ClipboardItem({ "image/png": await c.convertToBlob() })]);
    });
    await p.click("[aria-label=Einfügen]");
    await p.click("text=Aus der Zwischenablage");
    await wait(2);
    eq(await items(), [["text", "Aus dem Buch"], safari ? ["text", "Zweiter"] : ["image", null]], "eingefügt");
    // what was copied here comes back as strokes, and other apps get a picture
    await p.evaluate(() => { const e = window.__engine; e.change(e.pages[0].id, { strokes: [{ id: "a", kind: "pen", color: "#000000", size: 2, points: [[100, 100, 0.5], [200, 180, 0.5]] }] }); e.selectIds(e.pages[0].id, new Set(["a"])); });
    await p.keyboard.press("Control+c");
    let types = [];
    for (let i = 0; i < 30 && !safari && !types.includes("image/png"); i++) (types = await p.evaluate(async () => (await navigator.clipboard.read()).flatMap((x) => x.types))), await p.waitForTimeout(100);
    ok(safari || types.includes("image/png"), "kein Bild für andere: " + types);
    await p.keyboard.press("Control+v");
    await p.waitForFunction(() => window.__engine.pages[0].strokes.length === 2);
    await p.waitForTimeout(300);
    eq((await items()).length, 2, "als Bild statt als Strich");
    // dropped where the finger lets go
    await p.evaluate(async () => {
      const c = new OffscreenCanvas(50, 30);
      c.getContext("2d").fillRect(0, 0, 50, 30);
      const d = new DataTransfer();
      d.items.add(new File([await c.convertToBlob()], "x.png", { type: "image/png" }));
      const h = document.querySelector(".canvas-host");
      const r = h.getBoundingClientRect();
      const e = new DragEvent("drop", { dataTransfer: d, bubbles: true, cancelable: true, clientX: r.x + 400, clientY: r.y + 300 });
      if (h.dispatchEvent(e)) throw new Error("der Browser würde die App verlassen");
    });
    await wait(3);
    const off = await p.evaluate(() => { const e = window.__engine; const i = e.pages[0].items.at(-1); const q = e.toScreen(e.pages[0].id, i); return [q.x + q.w / 2, q.y + q.h / 2]; });
    ok(Math.abs(off[0] - 400) < 2 && Math.abs(off[1] - 300) < 2, "falsche Stelle: " + off);
    // nothing changes while only reading
    await p.click("[aria-label=Lesemodus]");
    await p.evaluate(() => navigator.clipboard.writeText("Nicht hierher"));
    await p.keyboard.press("Control+v");
    await p.waitForTimeout(500);
    eq((await items()).length, 3, "im Lesemodus eingefügt");
  },

  async "Eigene Vorlagen: aus Datei und Seite, die nächste Seite hat sie auch, löschen schadet nicht"(p) {
    let name = "";
    await answer(p, () => name);
    const { PDFDocument, rgb } = require("pdf-lib");
    const doc = await PDFDocument.create();
    for (const c of [rgb(1, 0, 0), rgb(0, 0, 1)]) doc.addPage([400, 500]).drawRectangle({ x: 100, y: 200, width: 200, height: 100, color: c });
    const pdf = { name: "Cornell rot.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) };
    await p.click("text=Neues Notizbuch");
    await p.fill("[placeholder=Titel]", "Mit Vorlage");
    await p.click(".tpl-groups >> text=Eigene");
    await p.setInputFiles("[aria-label='Vorlage aus Datei']", pdf);
    await p.click(".tpl:has-text('Cornell rot 1')");
    await p.click("text=Erstellen");
    await p.waitForFunction(() => window.__engine?.pages.length === 1);
    const middle = (i) => p.waitForFunction((i) => {
      const e = window.__engine, pg = i < e.pages.length ? e.pages[i] : e.spare;
      const q = e.toScreen(pg.id, { x: 200, y: 250, w: 1, h: 1 });
      const c = document.querySelector(".canvas-host canvas");
      const k = c.width / c.getBoundingClientRect().width;
      if (q.y < 0 || q.y * k > c.height) return e.scrollToPage(i), false;
      const [r, g, b] = c.getContext("2d").getImageData(q.x * k, q.y * k, 1, 1).data;
      return r > 200 && g < 60 && b < 60;
    }, i);
    await middle(0);
    // the waiting page has it, and becomes real with it
    eq(await p.evaluate(() => { const e = window.__engine; return [e.spare.pdf.fileId === e.pages[0].pdf.fileId, e.spare.width, e.spare.height]; }), [true, 400, 500], "nächste Seite");
    await p.click("[aria-label='Seite hinzufügen']");
    await p.waitForFunction(() => window.__engine.pages.length === 2);
    await middle(1);
    // a page of one's own becomes a template, ink and all
    await library(p);
    await p.click(".nb-new");
    await p.click(".menu >> text=Notizbuch");
    await p.fill("[placeholder=Titel]", "Zettel");
    await p.click(".tpl-groups >> text=Schreiben");
    await p.click('.tpl >> text="Leer"');
    await p.click("text=Erstellen");
    await inEditor(p);
    await p.evaluate(() => { const e = window.__engine; e.change(e.pages[0].id, { strokes: [{ id: "a", kind: "pen", color: "#ff0000", size: 60, points: [[150, 250, 0.5], [250, 250, 0.5]] }] }); });
    const paper = async () => { await p.click("[aria-label='Mehr']"); await p.click("text=Papier & Vorlage"); await p.click(".tpl-groups >> text=Eigene"); };
    await paper();
    name = "Kopfzeile";
    await p.click("text=Diese Seite");
    await p.waitForSelector(".tpl:has-text('Kopfzeile')");
    await p.evaluate(() => { const e = window.__engine; e.change(e.pages[0].id, { strokes: [] }); });
    await p.click(".tpl:has-text('Kopfzeile')");
    await middle(0);
    eq(await p.evaluate(() => window.__engine.pages[0].strokes.length), 0, "Striche statt Papier");
    // ordinary paper again, then deleted: the first notebook keeps its pages
    await p.click(".tpl-groups >> text=Eigene");
    await p.click("text=Bearbeiten");
    for (const n of ["Kopfzeile", "Cornell rot 1"]) {
      await p.click(`.tpl:has-text('${n}')`);
      await p.waitForSelector(`.tpl:has-text('${n}')`, { state: "detached" });
    }
    await middle(0);
    await p.click(".tpl-groups >> nth=0 >> button >> nth=0");
    await p.click(".tpl >> nth=0");
    await p.waitForFunction(() => !window.__engine.pages[0].pdf);
    await p.waitForTimeout(1200);
    await p.reload();
    await p.click("[aria-label='Zurück zur Bibliothek']").catch(() => {});
    await p.click("[aria-label='Mit Vorlage öffnen']");
    await p.waitForFunction(() => window.__engine?.pages.length === 2);
    await middle(0);
  },

  async "PDF-Seiten drehen: Schrift, Text und Hintergrund drehen mit, auch im PDF"(p, b) {
    await importPdfs(p, "gedreht.pdf");
    await inEditor(p);
    await p.evaluate(() => {
      const e = window.__engine;
      for (const pg of [...e.pages])
        e.change(pg.id, {
          strokes: [{ id: crypto.randomUUID(), kind: "pen", pen: "ballpoint", color: "#ff0000", size: 12, points: Array.from({ length: 30 }, (_, i) => [40 + i * 4, 40, 0.5]) }],
          items: [{ id: crypto.randomUUID(), type: "text", x: 40, y: 100, w: 200, text: "Quer?", size: 30, color: "#0000ff", bg: "#ffe9a8" }],
        });
    });
    await exportAll(p, "vorher.pdf");
    const sizes = () => p.evaluate(() => window.__engine.pages.map((x) => [Math.round(x.width), Math.round(x.height), x.pdf.turn ?? 0]));
    const was = await sizes();
    await p.click("[aria-label='Mehr']");
    await p.click("text=Seite drehen");
    // the others at once through the overview
    await p.click("[aria-label=Exportieren]");
    await p.click("text=Seiten auswählen …");
    for (const i of [2, 3, 4, 5]) await p.click(`.grid-page[aria-label='Seite ${i}']`);
    await p.click(".grid-bar >> text=Drehen");
    await p.click(".grid-head >> text=Fertig").catch(() => {});
    await p.keyboard.press("Escape");
    eq(await sizes(), was.map(([w, h]) => [h, w, 90]), "gedreht");
    await p.waitForSelector(".grid-view", { state: "detached" });
    await exportAll(p, "nachher.pdf");
    const read = (name, turned) =>
      onPdf(b, name, async (turned) => {
        const out = [];
        for (let n = 1; n <= window.doc.numPages; n++) {
          let c = await window.draw(n, 1);
          if (turned) {
            const k = document.createElement("canvas");
            k.width = c.height;
            k.height = c.width;
            const x = k.getContext("2d");
            x.setTransform(0, 1, -1, 0, c.height, 0);
            x.drawImage(c, 0, 0);
            c = k;
          }
          // coarse, because letters are drawn slightly differently on their side
          const s = document.createElement("canvas");
          s.width = Math.round(c.width / 8);
          s.height = Math.round(c.height / 8);
          s.getContext("2d").drawImage(c, 0, 0, s.width, s.height);
          out.push([s.width, s.height, ...s.getContext("2d").getImageData(0, 0, s.width, s.height).data]);
        }
        return out;
      }, turned);
    const [then, now] = [await read("vorher.pdf", true), await read("nachher.pdf", false)];
    for (const [i, a] of then.entries()) {
      eq(now[i].slice(0, 2), a.slice(0, 2), `Seite ${i + 1}: Format`);
      const off = a.filter((v, k) => Math.abs(v - now[i][k]) > 70).length;
      ok(off < a.length * 0.004, `Seite ${i + 1} sieht anders aus: ${off} von ${a.length}`);
    }
    // three more times, and all is as it was
    for (let i = 0; i < 3; i++) {
      await p.click("[aria-label='Mehr']");
      await p.click("text=Seite drehen");
    }
    eq((await sizes())[0], was[0], "einmal herum");
    const s = (await page0(p)).s[0].points[0], it = (await page0(p)).i[0];
    ok(Math.hypot(s[0] - 40, s[1] - 40) < 0.01 && Math.hypot(it.x - 40, it.y - 100) < 0.01 && Math.abs(it.rot) < 1e-6, "nicht zurück: " + s + " " + JSON.stringify(it));
  },

  async "Zoomfenster: groß schreiben, rückt weiter, neue Zeile, nächste Seite"(p) {
    await newNotebook(p, "Zoom", "Liniert");
    await p.click("[aria-label='Mehr']");
    await p.click("text=Zoomfenster");
    await p.waitForFunction(() => window.__zoom?.pages.length);
    await p.waitForTimeout(200);
    const pen = (pts, type = "pen") =>
      p.evaluate(({ pts, type }) => {
        const el = document.querySelectorAll(".zoomwin canvas")[1];
        const r = el.getBoundingClientRect();
        const f = (t, [x, y]) => el.dispatchEvent(new PointerEvent("pointer" + t, { pointerId: 5, pointerType: type, pressure: t === "up" ? 0 : 0.5, buttons: t === "up" ? 0 : 1, clientX: r.x + x, clientY: r.y + y, bubbles: true, cancelable: true }));
        f("down", pts[0]);
        pts.slice(1).forEach((q) => f("move", q));
        f("up", pts.at(-1));
      }, { pts, type });
    const state = () => p.evaluate(() => { const e = window.__engine, z = window.__zoom, r = z.visibleRegion(z.pages[0]); return { x: r.x, y: r.y, w: r.w, h: r.h, here: e.page(z.pages[0].id).strokes.length, there: z.pages[0].strokes.length, i: e.pages.findIndex((q) => q.id === z.pages[0].id), n: e.pages.length }; });
    const wide = await p.evaluate(() => document.querySelector(".zoomwin-view").clientWidth);
    const a = await state();
    await pen(line(100, 60, 200, 60));
    let s = await state();
    eq([s.here, s.there, s.x], [1, 1, a.x], "erster Strich");
    const pt = await p.evaluate(() => window.__engine.pages[0].strokes[0].points[0]);
    ok(Math.abs(pt[0] - (a.x + 100 / 3)) < 1 && Math.abs(pt[1] - (a.y + 20)) < 1, "falsche Stelle: " + pt);
    // written into the last part: goes on by itself, and at the edge to the next line
    await pen(line(wide - 150, 60, wide - 60, 60));
    await p.waitForFunction((x) => { const z = window.__zoom; return z.visibleRegion(z.pages[0]).x > x + 60; }, a.x);
    ok((await p.evaluate(() => { const q = window.__engine.pages[0].strokes.at(-1).points; return Math.max(...q.slice(1).map((v, i) => Math.abs(v[0] - q[i][0]))); })) < 6, "Sprung im Strich");
    for (let i = 0; i < 4 && (await state()).y === a.y; i++) {
      await pen(line(wide - 150, 60, wide - 60, 60));
      await p.waitForTimeout(900);
    }
    s = await state();
    ok(s.y > a.y + 15 && s.y < a.y + 40 && Math.abs(s.x - a.x) < 1, "neue Zeile: " + JSON.stringify([a, s]));
    // rubbing out over several strokes is one step to undo
    for (const x of [60, 120, 180]) await pen(line(x, 100, x + 30, 100));
    const n = (await state()).here;
    await p.click("[aria-label=Radierer]");
    await p.evaluate(() => (window.__zoom.tools = { ...window.__zoom.tools, eraserMode: "stroke" }));
    await pen(line(50, 100, 220, 100, 40));
    await p.waitForTimeout(250);
    s = await state();
    ok(s.here < n && s.here === s.there, "radiert: " + n + " " + JSON.stringify(s));
    await p.click("[aria-label=Rückgängig]");
    s = await state();
    eq([s.here, s.there], [n, n], "ein Schritt zurück");
    // what is done on the page shows in the window
    await p.evaluate(() => { const e = window.__engine; e.change(e.pages[0].id, { strokes: [] }); });
    eq((await state()).there, 0, "Seite geleert");
    // the end of the page leads to the next one, which becomes real by writing
    for (let i = 0; i < 60 && (await state()).i === 0; i++) await p.click("[aria-label='Nächste Zeile']"), await p.waitForTimeout(200);
    await p.click("[aria-label=Stift]");
    await pen(line(100, 60, 200, 60));
    s = await state();
    eq([s.i, s.n, s.here, s.there], [1, 2, 1, 1], "nächste Seite");
    // that page goes away
    await p.waitForTimeout(300);
    await p.evaluate(() => { const e = window.__engine; e.setPages([e.pages[0]]); });
    await p.waitForFunction(() => { const e = window.__engine, z = window.__zoom; return !!e.page(z.pages[0].id); });
    await pen(line(100, 60, 200, 60));
    s = await state();
    eq([s.here, s.there], [1, 1], "nach dem Löschen");
    await p.click("[aria-label='Zoomfenster schließen']");
    ok(!(await p.locator(".zoom-frame").count()), "Rahmen bleibt");
  },

  async "Umzug: ZIP mit Ordnern hinein, alle Hefte als PDFs in Ordnern heraus"(p, b) {
    const tree = (q) =>
      q.evaluate(
        () =>
          new Promise((done) => {
            const r = indexedDB.open("meganotes");
            r.onsuccess = () => {
              const t = r.result.transaction(["folders", "notebooks"]);
              const f = t.objectStore("folders").getAll(), n = t.objectStore("notebooks").getAll();
              t.oncomplete = () => {
                const by = new Map(f.result.map((x) => [x.id, x]));
                const path = (id) => (id ? path(by.get(id).parentId) + by.get(id).name + "/" : "");
                done({ folders: f.result.length, list: n.result.map((x) => path(x.folderId) + x.title).sort() });
                r.result.close();
              };
            };
          }),
      );
    const doc = await PDFDocument.create();
    doc.addPage([300, 400]);
    fs.writeFileSync(file("eins.pdf"), await doc.save());
    const pack = `
import sys, zipfile, unicodedata
pdf = open(sys.argv[2], "rb").read()
z = zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED)
z.writestr("Uni/" + unicodedata.normalize("NFD", "Übungen") + "/Blatt 10.pdf", pdf)
z.writestr("Uni/" + unicodedata.normalize("NFD", "Übungen") + "/Blatt 2.pdf", pdf)
z.writestr("Uni/Skript.pdf", pdf)
z.writestr("Uni/kaputt.pdf", b"kein pdf")
z.writestr("Uni/liste.txt", b"text")
z.writestr("__MACOSX/Uni/._Skript.pdf", b"x")
z.close()`;
    require("child_process").execFileSync("python3", ["-I", "-c", pack, file("umzug.zip"), file("eins.pdf")]);
    const said = [];
    await answer(p, (text) => void said.push(text));
    await importPdfs(p, ["umzug.zip"]);
    for (let i = 0; i < 50 && !said.length; i++) await p.waitForTimeout(100);
    ok(said.length, "keine Meldung über die kaputte Datei");
    ok(/3 von 4/.test(said[0]) && /kaputt\.pdf/.test(said[0]), "Meldung: " + said[0]);
    const want = { folders: 2, list: ["Uni/Skript", "Uni/Übungen/Blatt 10", "Uni/Übungen/Blatt 2"] };
    eq(await tree(p), want, "Ordner");
    await p.waitForSelector("text=Uni");
    // out again, and into an empty library
    await p.click("[aria-label=Einstellungen]");
    await p.click("text=Alle Hefte als PDF");
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click("button:has-text('PDFs speichern')")]);
    await dl.saveAs(file("alle.zip"));
    const q = await (await b.newContext()).newPage();
    await q.goto(BASE);
    await importPdfs(q, ["alle.zip"]);
    await q.waitForSelector("text=3 PDFs importiert");
    eq(await tree(q), want, "nach dem Umzug");
    // a second time into the same folders
    await importPdfs(q, ["alle.zip"]);
    await q.waitForTimeout(1500);
    eq((await tree(q)).folders, 2, "Ordner doppelt");
    await q.context().close();
  },

  async "Gelöschte Seiten: zurückholen, endgültig löschen, aufräumen"(p) {
    await newNotebook(p, "Papierkorb");
    const deck = () => p.evaluate(() => window.__engine.pages.map((q) => q.strokes.length));
    const bin = (change) =>
      p.evaluate(
        (days) =>
          new Promise((done) => {
            const r = indexedDB.open("meganotes");
            r.onsuccess = () => {
              const t = r.result.transaction("bin", "readwrite"), s = t.objectStore("bin"), a = s.getAll();
              a.onsuccess = () => days && a.result.forEach((b) => s.put({ ...b, at: b.at - days * 86400000 }));
              t.oncomplete = () => (r.result.close(), done(a.result.length));
            };
          }),
        change,
      );
    await drag(p, line(200, 200, 400, 260));
    for (const n of [2, 3]) {
      await p.click("[aria-label='Mehr']");
      await p.click("text=Seite danach einfügen");
      await p.waitForFunction((n) => window.__engine.pages.length === n, n);
      await p.waitForTimeout(400);
      if (n === 2) for (const y of [200, 260]) await drag(p, line(200, y, 400, y + 40));
    }
    const all = await deck();
    eq([...all].sort(), [0, 1, 2], "Aufbau");
    const two = all.indexOf(2);
    const remove = async (i) => {
      await p.evaluate((i) => window.__engine.scrollToPage(i), i);
      await p.waitForTimeout(500);
      const n = (await deck()).length;
      await p.click("[aria-label='Mehr']");
      await p.click(".menu >> text=Seite löschen");
      await p.waitForFunction((n) => window.__engine.pages.length === n, n - 1);
      await p.waitForSelector(".toast.action");
    };
    await remove(two);
    eq(await bin(), 1, "Papierkorb");
    await p.click(".toast >> text=Rückgängig");
    await p.waitForFunction(() => window.__engine.pages.length === 3);
    eq([await deck(), await bin()], [all, 0], "sofort zurück");
    await remove(two);
    await remove((await deck()).indexOf(0)); // an empty page isn't worth keeping
    eq(await bin(), 1, "leere Seite");
    // long after: also after a restart
    await library(p);
    await p.reload();
    await p.click("[aria-label='Papierkorb öffnen']");
    await inEditor(p);
    const grid = () => p.click(".page-sidebar >> text=Übersicht");
    await grid();
    await p.click(".grid-page.binned");
    await p.click("text=Wiederherstellen");
    await p.waitForFunction(() => window.__engine.pages.length === 2);
    eq([(await deck()).sort(), await bin()], [[1, 2], 0], "wiederhergestellt");
    await p.waitForFunction(() => !document.querySelector(".grid-page.binned"));
    await p.click("text=Schließen");
    // for good
    await remove((await deck()).indexOf(2));
    eq(await p.evaluate(() => window.__engine.currentIndex()), 0, "steht nach dem Löschen auf der leeren Seite");
    await grid();
    await answer(p);
    await p.click(".grid-page.binned");
    await p.click("text=Endgültig löschen");
    await p.waitForFunction(() => !document.querySelector(".grid-page.binned"));
    eq(await bin(), 0, "endgültig");
    await p.click("text=Schließen");
    // after a month it is gone by itself
    await drag(p, line(200, 400, 400, 460));
    await p.click("[aria-label='Mehr']");
    await p.click("text=Seite danach einfügen");
    await p.waitForFunction(() => window.__engine.pages.length === 2);
    await p.waitForTimeout(400);
    await remove(0);
    eq(await bin(31), 1, "vor dem Aufräumen");
    await library(p);
    await p.reload();
    await p.waitForSelector("[aria-label='Papierkorb öffnen']");
    await p.waitForTimeout(500);
    eq(await bin(), 0, "nach einem Monat");
  },

  async "Tabelle einfügen: Größe ziehen, Linien bleiben einzeln"(p) {
    await newNotebook(p, "Tabelle");
    await p.click("[aria-label=Einfügen]");
    await p.click("text=Tabelle >> nth=-1");
    const g = await p.locator(".table-grid").boundingBox();
    const cell = (c, r) => [g.x + ((c - 0.5) * g.width) / 8, g.y + ((r - 0.5) * g.height) / 10];
    await p.mouse.move(...cell(2, 2));
    await p.mouse.down();
    await p.mouse.move(...cell(5, 7), { steps: 4 });
    await p.mouse.up();
    await p.keyboard.press("ArrowLeft");
    await p.click(".table-form >> text=4 × 7");
    await p.waitForFunction(() => window.__engine.selection?.ids.size === 13); // 5 upright, 8 across
    const s = (await page0(p)).s;
    eq(s.length, 13, "Linien");
    const box = await p.evaluate(() => window.__engine.selection.bbox);
    ok(box.w < 560 && box.x >= 0 && box.y >= 0, "passt nicht: " + JSON.stringify(box));
    await p.click("[aria-label=Rückgängig]");
    eq((await page0(p)).s.length, 0, "Rückgängig");
  },

  async "Seite verschwindet mitten im Strich: kein Fehler, danach geht alles weiter"(p) {
    await newNotebook(p, "Weg");
    await drag(p, line(200, 200, 400, 220));
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    const at = await p.evaluate(() => { const e = window.__engine; e.scrollToPage?.(1); const r = e.pageScreenRect(e.sheets[1]); return [r.x + 120, Math.max(200, r.y + 120)]; });
    for (const tool of ["Füller, Stift", "Radierer", "Lasso"]) {
      const button = p.locator(tool.startsWith("Füller") ? "[aria-label^=Stift], [aria-label^=Füller]" : `[aria-label^=${tool}]`).first();
      await button.click();
      const pen = (type, x, y) => p.evaluate(([type, x, y]) => document.querySelectorAll(".canvas-host canvas")[1].dispatchEvent(new PointerEvent("pointer" + type, { pointerId: 4, pointerType: "pen", pressure: 0.5, buttons: 1, clientX: x, clientY: y, bubbles: true, cancelable: true })), [type, x, y]);
      await pen("down", ...at);
      for (let i = 1; i < 6; i++) await pen("move", at[0] + i * 12, at[1] + i * 3);
      await p.click("[aria-label=Lesemodus]");
      await p.setViewportSize({ width: 1000 + tool.length * 7, height: 760 });
      await p.waitForTimeout(120);
      await pen("move", at[0] + 90, at[1]);
      await pen("up", at[0] + 90, at[1]);
      await p.click("[aria-label=Lesemodus]");
      await p.waitForTimeout(80);
    }
    eq(errors, [], "Fehler");
    ok(!(await p.evaluate(() => window.__engine.active)), "hängt noch");
    await p.locator("[aria-label^=Stift], [aria-label^=Füller]").first().click();
    const before = (await page0(p)).s.length;
    await drag(p, line(200, 260, 400, 280));
    ok((await page0(p)).s.length === before + 1, "schreibt nicht mehr");
  },

  async "Rechenaufgaben: neues Blatt aus der Übersicht, Einfügen ins Heft, Lösungen am Ende"(p) {
    await newNotebook(p, "Erstes");
    await library(p);
    await p.click(".nb-new");
    await p.click(".menu >> text=Lernmethoden");
    await p.click(".method-ways >> text=Rechenaufgaben");
    await p.click(".drill-topics >> text=Lineare Gleichungen");
    await p.click(".drill-how >> text=Mittel");
    await p.click(".drill-how >> text=16");
    ok((await p.locator(".drill-shown canvas").count()) === 3, "Beispiele fehlen");
    await p.click(".dialog >> text=Fertig");
    await p.waitForFunction(() => window.__engine?.pages.length === 2 && window.__engine.pages[1].bookmark);
    const look = () => p.evaluate(() => window.__engine.pages.map((q) => ({ mark: q.bookmark, w: q.width, h: q.height, f: (q.items ?? []).filter((i) => i.math).map((i) => ({ t: i.text, x: i.x, y: i.y, w: i.w })) })));
    const [a, b] = await look();
    ok(a.f.length === 16 && b.f.length === 16 && b.mark === "Lösungen", `${a.f.length} ${b.f.length} ${b.mark}`);
    ok(a.f.every((f) => f.x > 0 && f.x + f.w < a.w && f.y > 60 && f.y < a.h - 40), "Aufgabe neben dem Blatt");
    a.f.forEach((f, i) => {
      const x = Number(b.f[i].t.slice(4));
      const [l, r] = f.t.split(" = ").map((s) => Function("x", "return " + s.replace(/(\d)x/g, "$1*(x)"))(x));
      ok(Math.abs(l - r) < 1e-9, `${f.t} hat nicht die Lösung ${x}`);
    });
    ok((await p.textContent(".title-btn")) === "Lineare Gleichungen", "Titel");
    // into a notebook: the choice is remembered, the solutions go to the end
    await library(p);
    await p.click(".nb-new");
    await p.click(".menu >> text=Notizbuch");
    await p.fill("input[placeholder=Titel]", "Nachhilfe");
    await p.click("text=Erstellen");
    await p.waitForFunction(() => window.__engine?.pages.length === 1 && document.querySelector(".title-btn")?.textContent === "Nachhilfe");
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Seite danach einfügen");
    await p.waitForFunction(() => window.__engine.pages.length === 2);
    await p.evaluate(() => window.__engine.scrollToPage(0));
    await p.waitForTimeout(400);
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Lernmethoden");
    await p.click(".method-ways >> text=Rechenaufgaben");
    ok((await p.getAttribute(".drill-topics button:has-text('Lineare Gleichungen')", "aria-pressed")) === "true", "Auswahl nicht gemerkt");
    await p.click(".drill-topics >> text=Integrale");
    await p.click(".dialog >> text=Fertig");
    await p.waitForFunction(() => window.__engine.pages.length === 4);
    const all = await look();
    ok(all.map((q) => q.f.length).join() === "0,16,0,16" && all[3].mark === "Lösungen", JSON.stringify(all.map((q) => [q.f.length, q.mark])));
    await p.waitForTimeout(600);
    await p.reload();
    await p.waitForFunction(() => window.__engine?.pages.length === 4 && window.__engine.pages[1].items?.length === 33);
  },

  async "Merkbilder: Vertrautes daneben, Liste einfügen, Merkhilfe an der Karte"(p) {
    await newNotebook(p, "Bio");
    await methods(p, "Merkbilder");
    const f = (l) => p.locator(`[aria-label="${l}"]`);
    await f("Merken 1").fill("Gleichungen");
    ok((await f("Vertraut 1").inputValue()) === "Waage" && (await f("Symbol 1").textContent()) === "⚖️", "kein Vorschlag");
    await f("Bedeutung 1").fill("Zwei Terme, die gleich sind");
    // several lines at once; the rest of the list stays
    await f("Merken 2").evaluate((el) => {
      const d = new DataTransfer();
      d.setData("text/plain", "Hamstring; Muskel hinten am Bein\nUlna; Elle");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }));
    });
    ok((await f("Merken 3").inputValue()) === "Ulna" && (await f("Bedeutung 3").inputValue()) === "Elle" && (await f("Merken 4").count()) === 1, "Liste nicht eingefügt");
    await f("Symbol 2").click();
    ok(await p.locator("[aria-label='Klingt wie'] >> text=Hamster").count(), "klingt nicht wie Hamster");
    await p.click("[aria-label='Klingt wie'] >> text=Hamster");
    await f("Symbol 3").click();
    await f("Symbol suchen").fill("lineal");
    await p.click(".sign-grid button");
    await f("Vertraut 3").fill("meine Elle zum Messen");
    ok((await f("Symbol 3").textContent()) === "📏", "eigenes Wort ändert das Bild");
    await p.click(".dialog >> text=Fertig");
    await p.waitForFunction(() => window.__engine.pages.length === 2 && !document.querySelector(".dialog"));
    const page = await p.evaluate(() => { const q = window.__engine.pages[1]; return { t: q.template, w: q.width, h: q.height, items: q.items.map((i) => ({ type: i.type, x: i.x, y: i.y, w: i.w, text: i.text })) }; });
    ok(page.t === "links" && page.items.filter((i) => i.type === "image").length === 3, "drei Bilder: " + JSON.stringify(page.items));
    ok(page.items.some((i) => i.text === "Auf einer Waage gibt es keine negativen Gewichte."), "Unterschied fehlt");
    ok(page.items.every((i) => i.x > 0 && i.y > 0 && i.x + i.w < page.w && i.y < page.h), "neben dem Blatt");
    // while learning: help only when asked for
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Karteikarten");
    await p.click("text=3 lernen");
    ok(!(await p.locator(".card-hint").count()), "Merkhilfe verrät sich");
    await p.click("[aria-label='Merkhilfe zeigen']");
    ok((await p.textContent(".card-hint")).includes("Was ich links tue"), "Merkhilfe");
    await p.click("text=Antwort zeigen");
    await p.click(".grade.good");
    await p.click(".dialog >> text=Abbrechen");
    // and by hand: change words and picture of a hint
    await p.click(".card-list >> text=Ulna");
    await p.click("[aria-label=Merkbild]");
    await p.click(".sign-grid >> text=/^Bein$/");
    await p.locator(".hint-edit input").fill("Elle am Arm");
    await p.click("text=Sichern");
    await p.waitForSelector(".card-list");
    const hints = () => p.evaluate(() => new Promise((ok) => { const r = indexedDB.open("meganotes"); r.onsuccess = () => { const q = r.result.transaction("cards").objectStore("cards").getAll(); q.onsuccess = () => (r.result.close(), ok(q.result.map((c) => `${c.front}|${c.hint ?? ""}`).sort())); }; }));
    ok((await hints()).includes("Ulna|🦵\nElle am Arm"), JSON.stringify(await hints()));
    // cards without a picture can be taken along
    await p.click("text=Neue Karte");
    await p.fill("[placeholder='Frage oder Begriff']", "Inflation");
    await p.fill("[placeholder=Antwort]", "Preise steigen");
    await p.click("text=Sichern");
    await p.waitForSelector(".card-list >> text=Inflation");
    await p.click(".dialog >> text=Fertig");
    await methods(p, "Merkbilder");
    await p.click("text=Aus Karteikarten");
    ok((await f("Merken 1").inputValue()) === "Inflation" && (await f("Merken 2").inputValue()) === "", "nur Karten ohne Merkhilfe");
    await p.click(".dialog >> text=Fertig");
    await p.waitForFunction(() => window.__engine.pages.length === 3 && !document.querySelector(".dialog"));
    const last = await hints();
    ok(last.length === 4 && last.some((h) => h.startsWith("Inflation|🎈")), "Karte doppelt oder ohne Merkhilfe: " + JSON.stringify(last));
  },

  async "Gedächtnispalast: Stationen, Karten in der Reihenfolge, eigener Ort bleibt"(p) {
    await newNotebook(p, "Planeten");
    await methods(p, "Gedächtnispalast");
    const f = (l) => p.locator(`[aria-label="${l}"]`);
    await p.click(".palace-places >> text=Küche");
    ok(await p.isDisabled(".dialog >> text=Fertig"), "leerer Palast");
    for (const [i, t] of ["Merkur", "Venus", "Erde", "Mars"].entries()) await f(`Merken ${i + 1}`).fill(t);
    ok((await f("Symbol 3").textContent()) === "🌍", "Erde ohne Bild");
    await p.click(".dialog >> text=Fertig");
    await p.waitForFunction(() => window.__engine.pages.length === 2 && !document.querySelector(".dialog"));
    const count = () => p.evaluate(() => window.__engine.pages.map((q) => ["image", "tape", "text"].map((t) => (q.items ?? []).filter((i) => i.type === t).length).join("/")));
    ok((await count())[1] === "2/4/9", (await count()).join());
    // the cards show the station; the answer is what lies there
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Karteikarten");
    await p.click("text=4 lernen");
    for (const t of ["Merkur", "Venus"]) {
      await p.waitForSelector(".card-face img");
      await p.click("text=Antwort zeigen");
      ok((await p.textContent(".card-back")).includes(t), `${t} erwartet: ${await p.textContent(".card-back")}`);
      await p.click(".grade.good");
    }
    await p.click(".dialog >> text=Abbrechen");
    await p.click(".dialog >> text=Fertig");
    // a photo of one's own: tap to add a station, tap one to take it away, drag to move
    await methods(p, "Gedächtnispalast");
    const photo = await p.evaluate(() => { const c = document.createElement("canvas"); c.width = 400; c.height = 300; const x = c.getContext("2d"); x.fillStyle = "#8ab"; x.fillRect(0, 0, 400, 300); return c.toDataURL("image/png").split(",")[1]; });
    await p.setInputFiles("[aria-label='Foto eines Ortes']", { name: "a.png", mimeType: "image/png", buffer: Buffer.from(photo, "base64") });
    await p.waitForSelector(".scene.edit");
    await p.fill("[aria-label='Name des Ortes']", "Omas Garten");
    const b = await p.locator(".scene.edit").boundingBox();
    const at = (x, y) => [b.x + b.width * x, b.y + b.height * y];
    for (const q of [[0.2, 0.2], [0.5, 0.5], [0.8, 0.8], [0.5, 0.2]]) await p.mouse.click(...at(...q));
    await p.mouse.click(...at(0.5, 0.2));
    await p.mouse.move(...at(0.8, 0.8));
    await p.mouse.down();
    await p.mouse.move(...at(0.8, 0.4), { steps: 5 });
    await p.mouse.up();
    for (const [i, t] of ["A", "B", "C", "D"].entries()) await f(`Merken ${i + 1}`).fill(t);
    // more words than stations: the way goes on in the next room
    ok((await p.locator(".palace-view .scene").count()) === 2, "kein zweiter Ort");
    await f("Zeile 4 löschen").click();
    ok((await p.locator(".palace-view .scene").count()) === 1, "zweiter Ort bleibt");
    await p.click(".dialog >> text=Fertig");
    await p.waitForFunction(() => window.__engine.pages.length === 3 && !document.querySelector(".dialog"));
    const own = await p.evaluate(() => new Promise((ok) => { const r = indexedDB.open("meganotes"); r.onsuccess = () => { const q = r.result.transaction("elements").objectStore("elements").getAll(); q.onsuccess = () => (r.result.close(), ok(q.result)); }; }));
    const near = (q, x, y) => Math.hypot(q[0] - x, q[1] - y) < 0.03;
    ok(own.length === 1 && own[0].name === "Omas Garten" && own[0].place.length === 3 && near(own[0].place[2], 0.8, 0.4), JSON.stringify(own));
    // the place is there next time, but not among the drawings to insert
    await p.reload();
    await p.waitForFunction(() => window.__engine?.pages.length === 3);
    await methods(p, "Gedächtnispalast");
    await p.click(".palace-places >> text=Omas Garten");
    await p.waitForSelector(".scene.edit");
    await p.click("[aria-label='Omas Garten löschen']");
    await p.click(".question-buttons >> text=Löschen");
    await p.waitForFunction(() => !document.querySelector(".palace-places")?.textContent.includes("Omas"));
    ok((await count())[2] === "1/3/7", (await count()).join());
  },

  async "Zahlen merken: Bilder zu Ziffern, eigenes Bild, Merkhaken lernen"(p) {
    await newNotebook(p, "Geschichte");
    await methods(p, "Zahlen merken");
    await p.fill("[aria-label='Zahl 1']", "1789");
    await p.fill("[aria-label='Wofür 1']", "Französische Revolution");
    ok((await p.locator(".peg").allTextContents()).join() === "17📅Tag,89🍯Wabe", (await p.locator(".peg").allTextContents()).join());
    await p.click("[aria-label='89 Wabe']");
    await p.fill("[aria-label='Symbol suchen']", "biene");
    await p.click(".sign-grid button");
    ok((await p.locator(".peg").allTextContents())[1] === "89🐝Biene", "eigenes Bild nicht gemerkt");
    await p.click(".dialog >> text=Fertig");
    await p.waitForFunction(() => window.__engine.pages.length === 2 && !document.querySelector(".dialog"));
    const one = await p.evaluate(() => window.__engine.pages[1].items.map((i) => i.text ?? i.type).join());
    ok(one === "Französische Revolution,image,17,image,89,tape", one);
    // a long number goes on in the next box, no digit gets lost
    await methods(p, "Zahlen merken");
    await p.fill("[aria-label='Zahl 1']", "3," + "1415926535".repeat(5));
    await p.fill("[aria-label='Wofür 1']", "Pi");
    await p.click(".dialog >> text=Fertig");
    await p.waitForFunction(() => window.__engine.pages.length === 4 && !document.querySelector(".dialog"));
    const pi = await p.evaluate(() => window.__engine.pages.slice(2).flatMap((q) => q.items).filter((i) => /^\d+$/.test(i.text ?? "")).map((i) => i.text).join(""));
    ok(pi === "3" + "1415926535".repeat(5), "Ziffern fehlen: " + pi);
    await methods(p, "Zahlen merken");
    await p.click("text=Merkhaken");
    await p.click(".tens >> text=20–29");
    ok((await p.locator(".peg").count()) === 10, "zehn Bilder");
    await p.click("text=20–29 lernen");
    await p.waitForFunction(() => window.__engine.pages.length === 5 && !document.querySelector(".dialog"));
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Karteikarten");
    await p.waitForSelector("text=12 lernen");
  },

  async "Stoff sortieren: Art erkannt, Blätter und Verweise, aus der Prüfung heraus"(p) {
    await newNotebook(p, "Mathe");
    await library(p);
    await p.click("text=/^Lernen$/");
    await p.click("[aria-label='Neue Prüfung']");
    await p.fill("[aria-label='Name der Prüfung']", "Klausur");
    await p.click(".dialog >> text=Sichern");
    await p.fill(".exam-topics textarea", "Quadratische Gleichungen lösen\nFunktion\nKurvendiskussion\nHauptstadt von Peru");
    // traffic lights: what went worst or was never tried stands at the top next time
    await p.locator(".exam-topics textarea").blur();
    const light = (t, l) => p.click(`.lights [aria-label="${t}"] [aria-label="${l}"]`);
    await light("Quadratische Gleichungen lösen", "Noch nicht");
    await light("Quadratische Gleichungen lösen", "Sitzt");
    await light("Funktion", "Noch nicht");
    await light("Kurvendiskussion", "Teilweise");
    await p.waitForSelector(".lights [aria-label=Kurvendiskussion] [aria-checked=true]");
    await p.click(".dialog >> text=Fertig");
    await p.click(".exam-head, .exam button");
    await p.waitForSelector(".lights li");
    const names = await p.locator(".light-name b").allTextContents();
    ok(names.join() === "Hauptstadt von Peru,Funktion,Kurvendiskussion,Quadratische Gleichungen lösen", names.join());
    ok((await p.locator(".lights [aria-checked=true]").count()) === 3 && (await p.locator(".light-name small i").count()) === 3, "ein Versuch am Tag");
    await p.click(".study-ways >> text=Methoden");
    await p.click(".method-ways >> text=Stoff sortieren");
    const kinds = await p.locator(".kinds [aria-checked=true]").evaluateAll((l) => l.map((b) => b.getAttribute("aria-label")));
    ok(kinds.join() === "Können,Vergleichen,Verstehen,Merken", kinds.join());
    await p.click("[aria-label='Art 3'] >> [aria-label=Belegen]");
    await p.fill("[aria-label='Antwort 4']", "Lima");
    await p.click("[role=dialog][aria-label='Stoff sortieren'] .btn.primary");
    await p.waitForFunction(() => window.__engine?.pages.length === 5);
    const all = await p.evaluate(() => window.__engine.pages.map((q) => ({ t: q.template, id: q.id, links: (q.items ?? []).filter((i) => i.link).map((i) => i.link), box: q.strokes.length })));
    ok(all.map((q) => q.t).join() === "blank,steps,links,evidence,vocab", all.map((q) => q.t).join());
    ok(all[0].links.join() === all.slice(1).map((q) => `seite:${q.id}`).join() && all[0].box === 4, "Verweise: " + JSON.stringify(all[0]));
    ok((await p.textContent(".title-btn")) === "Lernweg Klausur", await p.textContent(".title-btn"));
  },

  async "Aus dem Kopf: erst ohne, dann daneben, Fehlendes wird zur Karte"(p) {
    await newNotebook(p, "Chemie");
    await stroke(p, [[300, 250], [330, 230], [360, 255], [400, 235]]);
    await methods(p, "Aus dem Kopf");
    await p.waitForSelector(".recall-bar");
    await p.waitForFunction(() => window.__engine.pages.length === 2 && window.__engine.currentIndex() === 1);
    await p.waitForTimeout(500);
    ok(!(await p.locator(".beside").count()), "Vorlage ist zu sehen");
    const wrap = async () => p.locator(".canvas-wrap .canvas-host").boundingBox();
    const write = async (fx, fy) => { const b = await wrap(); const [x, y] = [b.x + b.width * fx, b.y + b.height * fy]; await stroke(p, [[x, y], [x + 15, y - 15], [x + 30, y + 5], [x + 45, y - 10]]); };
    await write(0.3, 0.5);
    await p.waitForFunction(() => window.__engine.pages[1].strokes.length === 1);
    await p.click("text=Vergleichen");
    await p.waitForSelector(".beside .beside-page:text('1 / 2')");
    await p.waitForTimeout(400);
    await write(0.3, 0.7);
    await p.waitForFunction(() => window.__engine.pages[1].strokes.length === 2);
    const colors = await p.evaluate(() => window.__engine.pages[1].strokes.map((s) => s.color));
    ok(colors[0] !== colors[1] && colors[1] === "#d32f2f", colors.join());
    await p.click(".recall-bar >> text=Fertig");
    await p.waitForSelector("text=1 neue Karte");
    ok(!(await p.locator(".beside, .recall-bar").count()), "Vergleich bleibt offen");
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Karteikarten");
    await p.click("text=1 lernen");
    await p.waitForSelector(".card-face .picture img");
    ok((await p.textContent(".card-face")).includes("Chemie, Seite 1") && (await p.locator(".picture i").count()) === 1, "Karte ohne Frage");
    await p.click(".dialog >> text=Abbrechen");
    await p.click(".dialog >> text=Fertig");
    // the pen is back to what it was
    const pen = await p.evaluate(() => window.__engine.tools.penColor);
    ok(pen === colors[0], pen);
  },

  async "Lern-Feed: hochwischen, Antwort, Nochmal kommt wieder, ein Ende"(p) {
    await newNotebook(p, "Vokabeln");
    await p.evaluate(async () => {
      const d = await window.__sync.db();
      const nb = (await d.getAll("notebooks"))[0];
      for (const [i, [front, back]] of [["dog", "Hund"], ["cat", "Katze"], ["horse", "Pferd"]].entries()) await d.put("cards", { id: "c" + i, notebookId: nb.id, front, back, hint: i ? undefined : "🐶\nwuff", createdAt: i, due: i + 1, interval: 0, ease: 2.5, reps: 0 });
    });
    await library(p);
    await p.click("text=/^Lernen$/");
    await p.click("text=Lern-Feed");
    await p.waitForSelector(".reel >> text=dog");
    const at = async (i) => p.waitForFunction((i) => { const l = document.querySelector(".reels-list"); return Math.abs(l.scrollTop - i * l.clientHeight) < 3; }, i);
    ok(!(await p.locator(".card-hint, .card-back").count()), "Antwort verraten");
    await p.click(".reel >> nth=0 >> text=dog");
    await p.waitForSelector(".reel >> text=Hund");
    await p.waitForSelector(".reel .card-hint:has-text('wuff')");
    await p.click(".reel >> nth=0 >> text=Gewusst");
    await at(1);
    // passed over without an answer: stays due
    await p.keyboard.press("ArrowDown");
    await at(2);
    await p.keyboard.press("Enter");
    await p.click(".reel >> nth=2 >> text=Nochmal");
    await at(3);
    await p.waitForSelector(".reel >> nth=3 >> text=horse");
    await p.keyboard.press(" ");
    await p.click(".reel >> nth=3 >> text=Gewusst");
    await p.waitForSelector(".reel.end:has-text('1'):has-text('/ 2')");
    await at(4);
    await p.click(".reels >> text=Fertig");
    const cards = await p.evaluate(async () => (await (await window.__sync.db()).getAll("cards")).map((c) => [c.front, c.reps, c.due > Date.now()].join()));
    ok(cards.join(" ") === "dog,1,true cat,0,false horse,0,false", cards.join(" "));
    const log = await p.evaluate(async () => (await (await window.__sync.db()).getAll("sessions")).map((x) => x.kind + x.n).join());
    ok(log === "cards3", "Sitzung: " + log);
    ok(!(await p.locator(".reels").count()), "bleibt offen");
  },

  async "Kommt die App beim Laden nicht an, versucht sie es selbst noch einmal"(_p, b) {
    // a new browser each time: whatever was loaded before could come from its memory
    const start = async (refuse, slow) => {
      const c = await b.newContext({ serviceWorkers: "block" });
      const q = await c.newPage();
      const it = { q, loads: 0, go: () => {}, close: () => c.close() };
      // counted by loading the page: Safari may ask for the same file twice while doing so
      q.on("request", (r) => r.isNavigationRequest() && it.loads++);
      const wait = slow && new Promise((ok) => (it.go = ok));
      await q.route("**/assets/index-*.js", async (r) => {
        // the app also fetches its files for use without a connection: only starting it counts
        if (r.request().resourceType() !== "script") return r.continue();
        const load = it.loads;
        await wait;
        return load <= refuse ? r.abort("connectionreset") : r.continue();
      });
      await q.goto(BASE, { waitUntil: "commit" });
      return it;
    };
    const once = await start(1);
    await once.q.waitForSelector(".library");
    ok(once.loads === 2, `${once.loads} Versuche`);
    await once.close();
    // if it fails again right away: no endless loop but a button
    const twice = await start(2);
    await twice.q.waitForSelector(".boot-failed");
    ok(twice.loads === 2, `${twice.loads} Versuche vor dem Knopf`);
    await twice.q.click("text=Neu laden");
    await twice.q.waitForSelector(".library");
    await twice.close();
    // a very slow connection: the button is only an offer, the app still arrives
    const slow = await start(0, true);
    await slow.q.waitForSelector(".boot-failed:has-text('länger')", { timeout: 25_000 });
    slow.go();
    await slow.q.waitForSelector(".library");
    ok(!(await slow.q.locator(".boot-failed").count()), "Hinweis bleibt stehen");
    await slow.close();
  },

  async "Erster Eindruck: Beispiel, Lernwoche als Bild, Hinweis in Instagram und TikTok"(p, b) {
    await p.waitForSelector(".welcome .glimpses");
    ok(!(await p.locator(".other-app, .legal, .recommended").count()), "Hinweis ohne Grund");
    await p.click("text=Beispiel ansehen");
    await inEditor(p);
    const made = await p.evaluate(async () => [window.__engine.pages.map((x) => x.template).join(), (await (await window.__sync.db()).getAll("cards")).length]);
    ok(made[0] === "links,blank" && made[1] === 11, JSON.stringify(made));
    await library(p);
    ok(!(await p.locator(".welcome").count()), "Startseite bleibt");
    await p.evaluate(async () => {
      const d = await window.__sync.db();
      for (const [i, min] of [25, 50, 90].entries()) await d.put("sessions", { id: "w" + i, kind: "focus", at: Date.now() - i * 1000, ms: min * 60_000, full: true });
    });
    await p.click("text=/^Lernen$/");
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click("[aria-label='Woche als Bild teilen']")]);
    const png = fs.readFileSync(await dl.path());
    ok(dl.suggestedFilename() === "Lernwoche.png" && png.readUInt32BE(16) === 1080 && png.readUInt32BE(20) === 1920, "Bild: " + dl.suggestedFilename());
    for (const [name, ua] of [["Instagram", "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B91 Instagram 350.0"], ["TikTok", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B91 musical_ly_2024"]]) {
      const c = await b.newContext({ userAgent: ua, viewport: { width: 390, height: 780 } });
      const q = await c.newPage();
      await q.goto(BASE);
      await q.waitForSelector(".other-app");
      ok((await q.evaluate(() => document.documentElement.scrollWidth)) <= 390, name + ": ragt heraus");
      const over = await q.evaluate(() => { const l = [...document.querySelectorAll(".glimpses li")].map((x) => x.getBoundingClientRect()); return [...document.querySelectorAll(".glimpses li *")].some((e) => { const r = e.getBoundingClientRect(); const m = e.closest("li").getBoundingClientRect(); return r.width && (r.right > m.right + 1 || r.left < m.left - 1); }) || l.some((r, i) => i && r.left < l[i - 1].right); });
      ok(!over, name + ": Bilder überlappen");
      await c.close();
    }
  },

  async "Nichts ragt heraus: Tabellenfenster, Werkzeugleiste, Woche, Seitenleiste nach dem Heft daneben"(p) {
    await newNotebook(p, "Rahmen");
    const list = () => p.locator(".page-sidebar").count();
    eq(await list(), 1, "Seitenleiste am Anfang");
    for (const x of ["Heft daneben legen", "Heft daneben schließen"]) {
      await p.click("[aria-label=Mehr]");
      await p.click(`.menu >> text=${x}`);
    }
    await p.waitForSelector(".page-sidebar");
    // Safari made the squares wider than their columns
    await p.click("[aria-label=Einfügen]");
    await p.click(".menu >> text=Tabelle");
    await p.waitForSelector(".table-grid");
    const out = await p.evaluate(() => {
      const g = document.querySelector(".table-grid").getBoundingClientRect(), r = document.querySelector(".table-grid").lastElementChild.getBoundingClientRect();
      return [Math.round(r.right - g.right), Math.round(r.bottom - g.bottom), document.querySelector(".table-head").getBoundingClientRect().top >= r.bottom];
    });
    eq(out, [0, 0, true], "Kästchen der Tabelle");
    await p.click(".table-form .btn");
    // the bar for the set square and the one for making room don't lie on each other
    for (const x of ["Geodreieck und Zirkel", "Platz schaffen"]) {
      await p.click("[aria-label=Einfügen]");
      await p.click(`.menu >> text=${x}`);
      eq(await p.locator(".guide-bar").count(), 1, "Leisten bei " + x);
    }
    await p.click("[aria-label='Fertig mit Platz schaffen']");
    // another tool must not move the page
    await p.setViewportSize({ width: 820, height: 1180 });
    const heights = [];
    for (const t of ["Stift", "Textmarker", "Radierer", "Lasso", "Text"]) {
      await p.click(`.toolbar [aria-label='${t}']`);
      heights.push(await p.evaluate(() => Math.round(document.querySelector(".toolbar").getBoundingClientRect().height)));
    }
    ok(new Set(heights).size === 1, "Leiste verschieden hoch: " + heights);
    await library(p);
    await p.setViewportSize({ width: 1180, height: 820 });
    await p.evaluate(async () => (await window.__sync.db()).put("sessions", { id: "w", kind: "focus", at: Date.now(), ms: 75 * 60_000, full: true }));
    await p.click("text=/^Lernen$/");
    const head = await p.locator("[aria-label=Woche] h3").evaluate((e) => [e.getBoundingClientRect().height, parseFloat(getComputedStyle(e).fontSize)]);
    ok(head[0] < head[1] * 1.9, "Überschrift der Woche bricht um: " + head);
  },

  async "Heftnamen: vollständig, eine Größe, an Silben getrennt, nichts ragt heraus"(p) {
    await newNotebook(p, "Bio");
    await library(p);
    const long = ["Klausurvorbereitung", "Wahrscheinlichkeitsrechnung", "Differentialgleichungen Skript WS 26/27", "GoStudent – Nachhilfe Mathe 8. Klasse", "Quadratische Funktionen", "x".repeat(60), "Mathe"];
    await p.evaluate(async (long) => {
      const d = await window.__sync.db();
      const n = (await d.getAll("notebooks"))[0];
      for (const [i, title] of long.entries()) await d.put("notebooks", { ...n, id: "n" + i, title, updatedAt: Date.now() + i });
      await d.put("folders", { id: "f", name: "Wirtschaftswissenschaften", createdAt: 1 });
    }, long);
    await p.reload();
    await p.waitForSelector(".nb-title >> text=Mathe");
    for (const width of [1180, 820, 390, 320]) {
      await p.setViewportSize({ width, height: 900 });
      const bad = await p.evaluate(() =>
        [...document.querySelectorAll(".nb-card .nb-title")].flatMap((e) => {
          const text = e.firstChild.data;
          const card = e.closest(".nb-card").getBoundingClientRect();
          const box = e.getBoundingClientRect();
          const why = [];
          if (e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 1) why.push("abgeschnitten");
          if (box.right > card.right + 1 || box.top < e.previousElementSibling.getBoundingClientRect().bottom) why.push("daneben");
          // where a new line begins inside a word, there has to be a hyphen
          let before = null;
          for (let i = 0; i < text.length; i++) {
            const r = document.createRange();
            r.setStart(e.firstChild, i), r.setEnd(e.firstChild, i + 1);
            const q = [...r.getClientRects()].at(-1);
            if (!q || text[i] === "\u00ad") continue;
            if (before !== null && q.top > before + 4 && /\p{L}/u.test(text[i]) && /\p{L}/u.test(text[i - 1]) && !text.startsWith("xxx")) why.push("getrennt vor " + text.slice(i, i + 6));
            before = q.top;
          }
          return why.length ? [`${text.slice(0, 26)}: ${why}`] : [];
        }),
      );
      const dates = await p.evaluate(() => [...document.querySelectorAll(".nb-card .nb-date")].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
      ok(!dates.length, `${width}: Datum abgeschnitten: ${dates}`);
      ok(!bad.length, `${width}: ${bad.join("; ")}`);
      ok((await p.evaluate(() => new Set([...document.querySelectorAll(".nb-title")].map((e) => getComputedStyle(e).fontSize)).size)) === 1, "verschiedene Größen");
    }
    // the menu of a notebook and of a folder can be reached
    await p.click(".nb-card:has-text('Mathe') >> [aria-label=Optionen] >> nth=0");
    await p.waitForSelector(".menu >> text=Umbenennen");
    await p.keyboard.press("Escape");
  },

  async "Garten: laufende Zeit zählt sofort, am Ende steht eine Pflanze"(p) {
    await p.click("text=/^Lernen$/");
    const garden = p.locator("[aria-label=Garten]");
    ok((await garden.textContent()).includes("0 Pflanzen") && (await garden.locator(".dream").count()) === 5, "leerer Garten");
    await garden.locator("text=/25 Min/").click();
    await p.waitForSelector(".grows");
    ok(!(await garden.locator(".dream, button").count()), "Traumgarten bleibt stehen");
    const back = async (min) => {
      await p.evaluate((ms) => {
        const t = JSON.parse(localStorage.getItem("meganotes.timer.v1"));
        t.timer.from -= ms;
        localStorage.setItem("meganotes.timer.v1", JSON.stringify(t));
      }, min * 60_000);
      await p.reload();
      await p.waitForSelector(".learn-hub");
    };
    const size = () => p.locator(".grows").evaluate((g) => +/[\d.]+/.exec(g.getAttribute("transform"))[0]);
    const small = await size();
    await back(12);
    ok((await p.textContent(".today-face b")) === "12" && (await size()) > small + 0.3, "laufende Zeit: " + (await p.textContent(".today-face b")));
    ok((await p.locator("[aria-label=Woche] .week-sum").textContent()).includes("12 Min."), "Woche ohne laufende Zeit");
    ok((await garden.textContent()).includes("0 Pflanzen"), "zu früh gezählt");
    await back(13);
    // seen through: the plant stays, and the time isn't counted twice
    await p.click(".learn-hub .clock-btn");
    await p.click("text=Beenden");
    await p.waitForFunction(() => document.querySelector("[aria-label=Garten]").textContent.includes("1 Pflanze"));
    ok(!(await p.locator(".grows").count()) && (await p.textContent(".today-face b")) === "25", "doppelt gezählt: " + (await p.textContent(".today-face b")));
  },

  async "Formel: Tastenfeld, antippen und ändern, aus Text, vergrößern, in der PDF"(p) {
    await newNotebook(p, "Formeln");
    await p.click("[aria-label=Einfügen]");
    await p.click(".menu >> text=/^Formel$/");
    const NEXT = "Weiter zur nächsten Stelle";
    const keys = async (...l) => { for (const k of l) await p.click(`.formula-keys [aria-label='${k}']`); };
    const field = "[aria-label='Formel eingeben']";
    const typed = async (t) => ok((await p.inputValue(field)) === t, `${await p.inputValue(field)} statt ${t}`);
    ok(await p.isDisabled(".dialog >> text=Fertig"), "leere Formel lässt sich einsetzen");
    await keys("x", "Hochgestellt", "2", NEXT, "Gleich", "Bruch", "Wurzel", "Löschen", "1", NEXT, "4", NEXT);
    await typed("x^(2) = (1)/(4)");
    // what is selected goes into the root
    await p.evaluate((f) => document.querySelector(f).setSelectionRange(8, 15), field);
    await keys("Wurzel");
    await typed("x^(2) = sqrt((1)/(4))");
    await p.click(".dialog >> text=Fertig");
    const item = () => p.evaluate(() => window.__engine.pages[0].items?.[0]);
    await p.waitForFunction(() => window.__engine.pages[0].items?.length === 1);
    const one = await item();
    ok(one.math && one.text === "x^(2) = sqrt((1)/(4))" && one.w > 50 && one.w < 200, JSON.stringify(one));
    // it is drawn: ink in the upper and the lower half
    const dark = () => p.evaluate(() => {
      const e = window.__engine, i = e.pages[0].items[0];
      e.clearSelection();
      e.requestRender();
      return new Promise((ok) => setTimeout(() => {
        const b = e.toScreen(e.pages[0].id, { x: i.x, y: i.y, w: i.w, h: 30 });
        const c = [...document.querySelectorAll(".page-host canvas, .editor canvas, canvas")].sort((a, b) => b.width * b.height - a.width * a.height)[0];
        const k = c.width / c.clientWidth;
        const d = c.getContext("2d").getImageData(b.x * k, b.y * k, b.w * k, b.h * k).data;
        let n = 0;
        for (let j = 0; j < d.length; j += 4) {
          // the amount of ink: thin lines come out black or grey, depending on where they fall
          const v = d[j] + d[j + 1] + d[j + 2];
          if (d[j + 3] > 200 && v < 540) n += 1 - v / 765;
        }
        ok(n);
      }, 300));
    });
    ok((await dark()) > 60, "Formel nicht gezeichnet");
    // tap to change it: the same item, in its place
    await p.click("[aria-label=Text]");
    const at = await p.evaluate(() => { const e = window.__engine, i = e.pages[0].items[0], r = e.toScreen(e.pages[0].id, { x: i.x, y: i.y, w: i.w, h: 20 }), h = document.querySelector("canvas").getBoundingClientRect(); return [h.x + r.x + r.w / 2, h.y + r.y + r.h / 2]; });
    await p.mouse.click(...at);
    await typed("x^(2) = sqrt((1)/(4))");
    await p.fill(field, "x = 1/2\n2x = 1");
    await p.click(".dialog >> text=Abbrechen");
    ok((await item()).text === one.text, "Abbrechen ändert die Formel");
    await p.mouse.click(...at);
    await p.fill(field, "x = 1/2\n2x = 1");
    await p.click(".dialog >> text=Fertig");
    const two = await item();
    ok(two.id === one.id && two.x === one.x && two.text === "x = 1/2\n2x = 1" && two.w < one.w, "geändert: " + JSON.stringify(two));
    // resizing keeps the shape
    await p.evaluate(() => { const e = window.__engine; e.upsertItem(e.pages[0].id, { id: "t", type: "text", x: 100, y: 500, w: 200, text: "a/b + sqrt(2)", size: 20, color: "#1d1d1f" }); });
    await p.click("[aria-label=Lasso]");
    await p.evaluate(() => { const e = window.__engine; e.selectIds(e.pages[0].id, new Set(["t"])); });
    await p.click("[aria-label='Mehr für die Auswahl']");
    await p.click(".menu >> text=Als Formel setzen");
    const t = await p.evaluate(() => window.__engine.pages[0].items.find((i) => i.id === "t"));
    ok(t.math && t.w < 120 && t.size === 20, "aus Text: " + JSON.stringify(t));
    await p.click("[aria-label=Exportieren]");
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click(".menu >> text=Ganzes Notizbuch als PDF")]);
    const pdf = fs.readFileSync(await dl.path()).toString("latin1");
    ok((pdf.match(/\/Subtype \/Image/g) ?? []).length >= 2, "Formeln fehlen in der PDF");
    await p.waitForTimeout(1200);
    await p.reload();
    await p.waitForFunction(() => window.__engine?.pages[0]?.items?.filter((i) => i.math).length === 2);
  },

  async "Rechner: rechnen, Ergebnis weiterverwenden, aufs Blatt, daneben schreiben"(p) {
    await newNotebook(p);
    await p.click("[aria-label=Einfügen]");
    await p.click(".menu >> text=Rechner");
    const key = (t) => p.click(`.calc-keys >> button:text-is("${t}")`);
    for (const k of ["2", "·", "sin", "3", "0", ")", "+", "4"]) await key(k);
    ok((await p.textContent(".calc output")) === "= 5", "Vorschau: " + (await p.textContent(".calc output")));
    await key("=");
    for (const k of ["÷", "2", "="]) await key(k);
    ok((await p.locator(".calc li b").last().textContent()) === "2,5", "Ans geht nicht");
    await p.keyboard.type("1/0");
    await p.keyboard.press("Enter");
    await p.waitForSelector(".calc [role=alert]");
    await key("C");
    await p.keyboard.type("tan(45)");
    for (let i = 0; i < 4; i++) await p.click("[aria-label='Zeichen löschen']");
    ok((await p.inputValue("[aria-label=Rechnung]")) === "", "tan( wird nicht als Ganzes gelöscht");
    await drag(p, line(600, 400, 700, 420));
    ok((await page0(p)).s.length === 1, "neben dem Rechner kann man nicht schreiben");
    await p.click("[aria-label='Rechnung aufs Blatt']");
    await p.waitForFunction(() => window.__engine.pages[0].items?.[0]?.text === "Ans÷2 = 2,5");
    await p.click("[aria-label='Rechner schließen']");
    ok((await p.locator(".calc").count()) === 0, "Rechner geht nicht zu");
  },

  async "Seitenübersicht: verschieben, kopieren, löschen, als Bilder teilen"(p) {
    await newNotebook(p, "Zweitheft");
    await library(p);
    await p.click(".nb-new");
    await p.click(".menu >> text=Notizbuch");
    await p.fill("input[placeholder=Titel]", "Erstheft");
    await p.click("text=Erstellen");
    await p.waitForFunction(() => window.__engine?.pages.length === 1 && document.querySelector(".title-btn")?.textContent === "Erstheft");
    ok((await p.locator(".tab").count()) === 2, "Tabs fehlen");
    await p.click("[aria-label=Mehr]");
    await pick(p, () => p.click(".menu >> text=PDF-Seiten einfügen"), "gedreht.pdf");
    await p.waitForFunction(() => window.__engine.pages.length === 6);
    const ids = () => p.evaluate(() => window.__engine.pages.map((x) => x.id));
    const a = await ids();
    await p.click("[aria-label='Alle Seiten im Überblick']");
    const g = (i) => p.click(`.grid-page[aria-label='Seite ${i}']`);
    await p.click(".grid-head >> text=Auswählen");
    await g(2);
    await g(4);
    await p.click(".grid-bar >> text=Verschieben");
    await g(1);
    let b = await ids();
    ok(b.join() === [a[1], a[3], a[0], a[2], a[4], a[5]].join(), "falsche Reihenfolge");
    await g(1);
    await g(3);
    await p.click(".grid-bar >> text=In anderes Heft");
    await p.click(".menu >> text=Zweitheft");
    await p.waitForSelector("text=2 Seiten ans Ende");
    await g(1);
    await g(3);
    await p.click(".grid-bar >> text=Löschen");
    await p.waitForFunction(() => window.__engine.pages.length === 4);
    await p.click(".toast.action >> text=Rückgängig");
    await p.waitForFunction((x) => window.__engine.pages.map((q) => q.id).join() === x, b.join());
    await g(1);
    await g(2);
    await p.click(".grid-bar >> text=Teilen");
    const names = [];
    p.on("download", (d) => names.push(d.suggestedFilename()));
    await p.click(".menu >> text=Als Bilder");
    for (let i = 0; i < 40 && names.length < 2; i++) await p.waitForTimeout(100);
    ok(names.join().replaceAll("_", " ") === "Erstheft - Seite 1.png,Erstheft - Seite 2.png", "Bilder: " + names);
    // the copied PDF page must survive deleting the notebook it came from
    await p.click(".grid-head >> text=Schließen");
    await p.click(".tab >> text=Zweitheft");
    await p.waitForFunction(() => window.__engine?.pages.length === 3);
    ok((await p.evaluate(() => window.__engine.pages[1].pdf?.fileId)) !== undefined, "PDF-Seite nicht kopiert");
    await library(p);
    await answer(p);
    await p.locator(".nb-card", { hasText: "Erstheft" }).first().locator("[aria-label=Optionen]").click();
    await p.click(".menu >> text=In den Papierkorb");
    await p.click("text=Papierkorb (1)");
    await p.click("[aria-label=Optionen]");
    await p.click(".menu >> text=Endgültig löschen");
    await p.waitForSelector("text=Der Papierkorb ist leer.");
    ok(await p.evaluate(() => new Promise((r) => (indexedDB.open("meganotes").onsuccess = (e) => (e.target.result.transaction("files").objectStore("files").count().onsuccess = (x) => r(x.target.result === 1))))), "geteilte PDF-Datei wurde gelöscht");
  },

  async "PDF: Gliederung und Links, nur sichere Adressen"(p) {
    const { PDFDocument, PDFName, PDFString, PDFNumber } = require("pdf-lib");
    const d = await PDFDocument.create();
    const pg = Array.from({ length: 4 }, () => d.addPage([400, 600]));
    const link = (y, extra) => d.context.register(d.context.obj({ Type: "Annot", Subtype: "Link", Rect: [50, y, 200, y + 30], Border: [0, 0, 0], ...extra }));
    const uri = (u) => ({ A: { S: "URI", URI: PDFString.of(u) } });
    pg[0].node.set(PDFName.of("Annots"), d.context.obj([link(500, { Dest: [pg[2].ref, PDFName.of("Fit")] }), link(400, uri("https://example.com/skript")), link(300, uri("javascript:alert(1)"))]));
    const root = d.context.nextRef(),
      item = d.context.nextRef();
    d.context.assign(item, d.context.obj({ Title: PDFString.of("Kapitel Ableitungen"), Parent: root, Dest: [pg[3].ref, PDFName.of("Fit")] }));
    d.context.assign(root, d.context.obj({ Type: "Outlines", First: item, Last: item, Count: PDFNumber.of(1) }));
    d.catalog.set(PDFName.of("Outlines"), root);
    fs.writeFileSync(file("links.pdf"), await d.save());
    await pick(p, () => p.click("text=PDF oder ZIP importieren"), "links.pdf");
    await inEditor(p);
    await p.waitForTimeout(300);
    const tapAt = async (y) => {
      const [x, sy] = await p.evaluate((y) => {
        const e = window.__engine;
        const r = e.toScreen(e.pages[0].id, { x: 120, y, w: 0, h: 0 });
        const h = document.querySelector(".canvas-host").getBoundingClientRect();
        return [h.x + r.x, h.y + r.y];
      }, y);
      await p.mouse.click(x, sy);
      await p.waitForTimeout(400);
    };
    await p.click("[aria-label=Lesemodus]");
    await tapAt(285); // javascript: link
    ok((await p.locator(".menu").count()) === 0, "unsicherer Link angeboten");
    await tapAt(185);
    ok(await p.locator(".menu >> text=Öffnen: example.com/skript").isVisible(), "Weblink fehlt");
    await p.keyboard.press("Escape");
    await tapAt(85);
    ok((await p.evaluate(() => window.__engine.currentIndex())) === 2, "interner Link springt falsch");
    await p.click("[aria-label=Gliederung]");
    await p.click("text=Kapitel Ableitungen");
    await p.waitForTimeout(200);
    ok((await p.evaluate(() => window.__engine.currentIndex())) === 3, "Gliederung springt falsch");
  },

  async "Tonaufnahme: Schrift läuft beim Abspielen mit, Absturz verliert nichts"(p) {
    await newNotebook(p, "Vorlesung");
    const start = async () => {
      await p.click("[aria-label=Mehr]");
      await p.click(".menu >> text=Aufnahmen");
      await p.click("text=Aufnahme starten");
      await p.waitForSelector(".rec-pill");
    };
    await start();
    await p.waitForTimeout(500);
    await drag(p, line(300, 200, 500, 200));
    await p.waitForTimeout(1800);
    await drag(p, line(300, 300, 500, 300));
    await p.waitForTimeout(600);
    await p.click(".rec-pill >> text=Stoppen");
    await p.waitForSelector(".rec-pill", { state: "detached" });
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Aufnahmen");
    await p.locator(".card-list li button").first().click();
    // how dark is each of the two lines while the recording plays?
    const dark = () =>
      p.evaluate(() => {
        const c = document.querySelector(".canvas-host canvas");
        const k = c.width / c.getBoundingClientRect().width;
        return [200, 300].map((y) => c.getContext("2d").getImageData(400 * k, y * k, 1, 1).data[0]);
      });
    await p.waitForFunction(() => document.querySelector(".player audio")?.currentTime > 1.2 && document.querySelector(".player audio").currentTime < 1.8);
    await p.waitForTimeout(150);
    const mid = await dark();
    ok(mid[0] < 90 && mid[1] > 190, "Schrift läuft nicht mit: " + mid);
    await p.waitForFunction(() => document.querySelector(".player audio").ended);
    await p.waitForTimeout(200);
    ok((await dark()).every((v) => v < 90), "am Ende fehlt Schrift");
    // tap on the second line jumps to when it was written
    await input(p, "touch", [["down", 1, 400, 300], ["up", 1, 400, 300]]);
    await p.waitForTimeout(150);
    const at = await p.evaluate(() => document.querySelector(".player audio").currentTime);
    ok(at > 0.7 && at < 3, "Tippen springt falsch: " + at);
    await p.click("[aria-label='Aufnahme schließen']");
    // the app dies in the middle of a recording
    await start();
    await p.waitForTimeout(4800);
    await p.reload();
    await inEditor(p);
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Aufnahmen");
    await p.waitForSelector(".card-list li:nth-child(2)");
  },

  async "Karteikarten aus der Auswahl lernen und wiederfinden"(p) {
    await answer(p);
    await newNotebook(p, "Vokabeln");
    await drag(p, line(300, 200, 500, 200));
    await p.evaluate(() => {
      const e = window.__engine;
      e.tools = { ...e.tools, tool: "lasso" };
      e.selectIds(e.pages[0].id, new Set([e.pages[0].strokes[0].id]));
    });
    await p.click("[aria-label='Mehr für die Auswahl']");
    await p.click(".menu >> text=Karteikarte daraus machen");
    ok(await p.locator("text=Sichern").isDisabled(), "leere Rückseite erlaubt");
    await p.fill("textarea >> nth=1", "eine Linie");
    await p.click("text=Sichern");
    await library(p);
    await p.click("text=Karteikarten (1 fällig)");
    await p.click("text=1 lernen");
    await p.waitForSelector(".card-face img");
    ok(!(await p.locator("text=eine Linie").count()), "Antwort schon sichtbar");
    await p.click("text=Antwort zeigen");
    await p.click(".grade.again");
    await p.click("text=Antwort zeigen");
    await p.click(".grade.good");
    await p.waitForSelector("text=Geschafft");
    const c = await p.evaluate(() => new Promise((r) => (indexedDB.open("meganotes").onsuccess = (e) => (e.target.result.transaction("cards").objectStore("cards").getAll().onsuccess = (x) => r(x.target.result[0])))));
    const h = (c.due - Date.now()) / 3600000;
    ok(c.interval === 1 && h > 3 && h < 29, "falscher Abstand: " + c.interval + " / " + h);
  },

  async "KI liest Handschrift: als Text einsetzen und in der Suche finden"(p) {
    let calls = 0;
    await p.route("**/api/status", (r) => r.fulfill({ contentType: "application/json", body: '{"ai":true,"signedIn":true}' }));
    await p.route("**/api/ai/v1/messages*", (r) => {
      const b = r.request().postDataJSON();
      calls++;
      ok(b.messages[0].content[0].type === "image", "kein Bild geschickt");
      return r.fulfill({ contentType: "application/json", body: JSON.stringify({ id: "m", type: "message", role: "assistant", model: b.model, content: [{ type: "text", text: "Kettenregel <b>f(g(x))</b>" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }) });
    });
    await p.reload();
    await newNotebook(p, "Handschrift");
    for (let i = 0; i < 5; i++) await drag(p, line(300, 200 + i * 30, 500, 210 + i * 30, 10));
    await p.waitForTimeout(1000);
    await library(p);
    await p.fill("input[placeholder=Suchen]", "kettenregel");
    await p.click("text=Handschrift lesen");
    await p.click(".hit");
    await inEditor(p);
    ok(calls === 1, "unerwartet viele Anfragen: " + calls);
    await p.evaluate(() => {
      const e = window.__engine;
      e.tools = { ...e.tools, tool: "lasso" };
      e.selectIds(e.pages[0].id, new Set(e.pages[0].strokes.slice(0, 2).map((s) => s.id)));
    });
    await p.click("[aria-label='Mehr für die Auswahl']");
    await p.click(".menu >> text=In Text umwandeln");
    await p.click("text=Handschrift ersetzen");
    const c = await page0(p);
    ok(c.s.length === 3 && c.i[0].text === "Kettenregel <b>f(g(x))</b>", "Text nicht eingesetzt");
  },

  async "Lernuhr: lernen, Pause, weiter, Zeit landet beim richtigen Fach"(p) {
    await p.clock.install();
    await p.goto(BASE);
    await p.click("text=Ersten Ordner anlegen");
    await p.fill(".dialog input", "Mathe");
    await p.click('.dialog .link.strong');
    await p.click("button:has-text('Notizbuch')");
    await p.fill("input[placeholder=Titel]", "Heft");
    await p.click("text=Erstellen");
    await inEditor(p);
    // the clock also runs on by itself while the test is clicking
    const near = async (min, msg) => {
      const [m, x] = (await p.locator(".clock-btn").textContent()).split(":").map(Number);
      ok(min * 60 - (m * 60 + x) >= 0 && min * 60 - (m * 60 + x) < 30, `${msg}: ${m}:${x}`);
    };
    await p.click("[aria-label=Lernuhr]");
    await p.click(".rhythm:has-text('Pomodoro')");
    await p.click(".clock-pop >> text=Start");
    await p.clock.fastForward(60_000);
    await near(24, "Uhr");
    // held: time stands still
    await p.click(".clock-btn");
    await p.click("text=Anhalten");
    await p.clock.fastForward("10:00");
    await near(24, "angehalten");
    await p.click(".clock-pop >> text=Weiter");
    await p.keyboard.press("Escape");
    // survives a restart
    await p.clock.fastForward(60_000);
    await p.reload();
    await inEditor(p);
    await near(23, "nach Neustart");
    await p.clock.fastForward(23 * 60_000 + 1500);
    await p.click("text=Pause machen");
    await p.waitForSelector(".big-clock.rest");
    await p.clock.fastForward(5 * 60_000 + 1000);
    await p.click(".big-clock >> text=Weiterlernen");
    // a phase that is stopped early counts, but nothing grows
    await p.clock.fastForward(10 * 60_000);
    await p.click(".clock-btn");
    await p.click("text=Beenden");
    await library(p).catch(() => {});
    await p.clock.runFor(1000);
    const list = await p.evaluate(async () => (await window.__sync.db()).getAll("sessions"));
    eq(list.sort((a, b) => a.at - b.at).map((s) => [Math.round(s.ms / 60_000), !!s.full, s.parts.length]), [[25, true, 1], [10, false, 1]], "Aufgeschrieben");
    await p.click("[aria-label='Pfad'] >> text=Dokumente");
    await p.click("text=Lernen");
    ok((await p.textContent(".subjects")).includes("Mathe35 Min."), "Fach fehlt: " + (await p.textContent(".subjects")));
    eq((await p.textContent(".grown")).trim(), "1 Pflanze", "gewachsen");
  },

  async "Lernuhr: Hintergrundklang nur beim Lernen"(p) {
    await newNotebook(p, "Heft");
    const plays = (want) => p.waitForFunction((w) => window.__sound() === w, want, { timeout: 5000 });
    await p.click("[aria-label=Lernuhr]");
    await p.click(".sounds >> text=Meer");
    await plays("meer"); // to try it out
    await p.click(".sounds >> text=Regen");
    await plays("regen");
    await p.click(".clock-pop >> text=Start");
    await p.waitForTimeout(6500); // goes on after the trial
    await plays("regen");
    await p.click(".clock-btn");
    await p.click("text=Anhalten");
    await plays(null);
    await p.click(".clock-pop >> text=Weiter");
    await plays("regen");
    await p.click(".clock-pop >> text=Pause");
    await plays(null);
    await p.click(".big-clock >> text=Weiterlernen");
    await plays("regen");
    await p.click(".clock-btn");
    await p.click(".sounds >> text=Regen");
    await plays(null);
    await p.click(".sounds >> text=Feuer");
    await plays("feuer");
    await p.click("text=Beenden");
    await plays(null);
  },

  async "Lernuhr: vergessene Stoppuhr und lange Abwesenheit"(p) {
    await p.clock.install();
    await p.goto(BASE);
    await p.click("text=Lernen");
    await p.click("text=Stoppuhr");
    await p.click(".panel >> text=Start");
    await p.clock.fastForward(20 * 60_000);
    // asleep over night
    await p.clock.fastForward(9 * 3600_000);
    await p.clock.runFor(1000);
    await p.click(".running .clock-btn");
    await p.click("text=Beenden");
    await p.clock.runFor(500);
    const [s] = await p.evaluate(async () => (await window.__sync.db()).getAll("sessions"));
    ok(s.ms <= 21 * 60_000 && s.ms >= 19 * 60_000, "Nacht mitgezählt: " + s.ms / 60_000);
  },

  async "Aufgaben: anlegen, Datum, abhaken"(p) {
    await p.click("text=Lernen");
    await p.fill("[aria-label='Neue Aufgabe']", "Blatt 7");
    await p.click("[aria-label='Datum wählen']");
    await p.click(".menu >> text=Morgen");
    await p.keyboard.press("Tab");
    await p.click("[aria-label='Aufgabe hinzufügen']");
    ok((await p.textContent(".todos li")).includes("Morgen"), "Datum fehlt");
    await p.click("[role=checkbox]");
    await p.waitForSelector(".todos li.done");
    await p.reload();
    await p.waitForSelector(".todos li.done:has-text('Blatt 7')");
  },

  async "Karteikarten mit Formeln: einsetzen, gesetzt anzeigen, abfragen"(p) {
    await newNotebook(p, "Formelkarten");
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Karteikarten");
    await p.click(".dialog button:has-text('Neue Karte')");
    const front = p.locator(".side-text textarea").first(),
      back = p.locator(".side-text textarea").last();
    await front.fill("Ableitung von  nach x");
    await front.evaluate((e) => e.setSelectionRange(14, 14));
    await p.click("[aria-label='Formel auf die Vorderseite']");
    await p.fill("[aria-label='Formel eingeben']", "x^3/3");
    await p.keyboard.press("Escape");
    ok((await p.locator(".dialog").count()) >= 1 && (await front.inputValue()) === "Ableitung von  nach x", "Escape schließt auch die Karte");
    await p.waitForTimeout(50);
    await p.click("[aria-label='Formel auf die Vorderseite']");
    await p.fill("[aria-label='Formel eingeben']", "x^3/3");
    await p.click(".dialog[aria-label=Formel] >> text=Fertig");
    ok((await front.inputValue()) === "Ableitung von $x^3/3$ nach x", await front.inputValue());
    ok((await p.locator(".side-shown canvas").count()) === 1, "Vorschau fehlt");
    await back.fill("$x^2$");
    await p.click(".dialog >> text=Sichern");
    await p.waitForSelector(".card-list canvas[aria-label='x^3/3']");
    ok(!(await p.textContent(".card-list")).includes("$"), "Dollarzeichen zu sehen");
    // money is no formula
    await p.click(".card-list li button");
    await back.fill("$5 und $6");
    ok((await p.locator(".side-shown").count()) === 1, "Geldbetrag als Formel");
    await back.fill("$x^2$");
    await p.click(".dialog >> text=Sichern");
    await p.click(".cards-top button:has-text('lernen')");
    await p.waitForSelector(".card-face canvas[aria-label='x^3/3']");
    await p.click("text=Antwort zeigen");
    await p.waitForSelector(".card-back canvas[aria-label='x^2']");
  },

  async "Karteikarten: Liste einfügen, auswählen, schreiben, zuordnen"(p) {
    const cards = () => p.evaluate(async () => (await window.__sync.db()).getAll("cards"));
    const words = { dog: "Hund", cat: "Katze", house: "Haus", tree: "Baum", "to run": "laufen, rennen" };
    await newNotebook(p, "Vokabeln");
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Karteikarten");
    await p.click("[aria-label='Mehr zu den Karten']");
    await p.click(".menu >> text=Liste einfügen");
    await p.fill("[aria-label=Liste]", Object.entries(words).map((x) => x.join("\t")).join("\n"));
    await p.click("text=5 sichern");
    await p.waitForSelector("text=5 lernen");
    const front = () => p.textContent(".card-face p");
    // choose: one wrong, comes back at the end
    await p.click(".card-ways >> text=Auswählen");
    const missed = await front();
    const wrong = await p.$$eval(".choices button", (l, right) => l.findIndex((x) => x.textContent !== right), words[missed]);
    await p.click(`.choices button >> nth=${wrong}`);
    await p.waitForSelector(".choices .right");
    await p.click("text=Weiter");
    await p.waitForFunction((x) => document.querySelector(".card-face p")?.textContent !== x, missed);
    for (let i = 0; i < 5; i++) {
      const f = await front();
      await p.click(`.choices button:text-is("${words[f]}")`);
      await p.waitForFunction((x) => document.querySelector(".card-face p")?.textContent !== x, f);
    }
    await p.waitForSelector(".round-end:has-text('4'):has-text('/ 5')");
    await p.click("text=Fertig");
    ok((await cards()).every((c) => c.due > Date.now() && c.reps === 1), "Abstände");
    // type, the other way round
    await p.click("[aria-label='Mehr zu den Karten']");
    await p.click(".menu >> text=Rückseite zuerst");
    await p.click(".card-ways >> text=Schreiben");
    const back = Object.fromEntries(Object.entries(words).map(([a, x]) => [x, a]));
    for (let i = 0; i < 5; i++) {
      const f = await front();
      await p.fill("[aria-label=Antwort]", i ? back[f].toUpperCase() : "xx");
      await p.keyboard.press("Enter");
      await p.waitForSelector(i ? ".answer.right" : ".answer.wrong");
      if (!i) await p.click("text=War richtig");
      else await p.keyboard.press("Enter");
      await p.waitForFunction((x) => document.querySelector(".card-face p")?.textContent !== x, f);
    }
    await p.click(".round-end >> text=Fertig");
    // pairs
    await p.click(".card-ways >> text=Zuordnen");
    ok((await p.locator(".pairs button").count()) === 10, "Kacheln");
    for (const [a, x] of Object.entries(words)) {
      await p.click(`.pairs button:text-is("${a}")`);
      await p.click(`.pairs button:text-is("${x}")`);
    }
    await p.waitForSelector(".round-end:has-text('5'):has-text('/ 5')");
    await p.click("text=Fertig");
    ok((await cards()).every((c) => c.reps === 1), "Üben verschiebt nicht fällige Karten");
    const n = await p.evaluate(async () => (await (await window.__sync.db()).getAll("sessions")).filter((s) => s.kind === "cards").map((s) => s.n));
    ok(n.join() === "5,5,5", "Runden: " + n);
  },

  async "Stundenplan: anlegen, heutige Stunde öffnet das Heft"(p) {
    await p.clock.install({ time: new Date(2026, 2, 3, 8, 50) }); // a Tuesday
    await p.reload();
    await newNotebook(p, "Analysis");
    await library(p);
    await p.evaluate(async () => { const d = await window.__sync.db(); const n = (await d.getAll("notebooks"))[0]; await d.put("folders", { id: "f1", name: "Mathe", color: "#d8453a", createdAt: 1 }); await d.put("notebooks", { ...n, folderId: "f1" }); });
    await p.reload();
    await p.click("text=Lernen");
    await p.click("text=Stundenplan anlegen");
    await p.click("[aria-label='Neue Stunde am Montag']");
    ok(await p.locator(".dialog >> text=Sichern").isDisabled(), "ohne Namen gesichert");
    await p.click(".lesson-folders >> text=Mathe");
    await p.click(".dialog >> text=Sichern");
    for (const [name, room] of [["Deutsch", "A 12"], ["Sport", ""]]) {
      await p.click("[aria-label='Neue Stunde am Dienstag']");
      await p.fill("[aria-label='Name der Stunde']", name);
      await p.fill("[aria-label=Raum]", room);
      await p.click(".dialog >> text=Sichern");
      await p.waitForSelector(`.plan-lesson:has-text('${name}')`);
    }
    // only every other week: the 3rd of March 2026 is in week 10
    await p.click("[aria-label='Neue Stunde am Dienstag']");
    await p.fill("[aria-label='Name der Stunde']", "Labor");
    await p.click(".lesson-weeks >> text=Ungerade KW");
    await p.click(".dialog >> text=Sichern");
    await p.waitForSelector(".plan-lesson.other:has-text('Labor')");
    ok((await p.textContent(".dialog h2")).includes("KW 10"), "Kalenderwoche");
    await p.click("[aria-label^='Sport']");
    await p.click(".lesson-folders >> text=Mathe"); // the name they typed stays
    await p.click(".dialog >> text=Sichern");
    await p.click(".dialog >> text=Fertig");
    await p.waitForSelector(".lesson.past:has-text('Deutsch'):has-text('A 12')");
    await p.waitForSelector(".lesson.on:has-text('08:45'):has-text('Sport')");
    ok((await p.locator(".lesson").count()) === 2, "Stunden von anderen Tagen");
    await p.click(".lesson.on");
    await inEditor(p);
    await p.waitForSelector(".title-btn:has-text('Analysis')");
  },

  async "Speicher antwortet beim Start nicht oder mit einem Fehler: die App kommt trotzdem"(p) {
    await newNotebook(p, "Wach");
    await p.waitForTimeout(1200);
    await library(p);
    await p.addInitScript(() => {
      const open = IDBFactory.prototype.open;
      let n = 0;
      IDBFactory.prototype.open = function (...a) {
        const how = sessionStorage.getItem("stuck");
        // never answers
        if (how === "1") {
          sessionStorage.setItem("stuck", "2");
          const r = open.call(this, "nichts");
          r.addEventListener = () => {};
          return r;
        }
        const r = open.apply(this, how === "3" && n++ < 1 ? ["meganotes", 1] : a); // an error: that version is too old
        if (how === "3" && n === 1) {
          const get = Object.getOwnPropertyDescriptor(IDBRequest.prototype, "error").get;
          Object.defineProperty(r, "error", { get: () => get.call(r) && new DOMException("not now", "UnknownError") });
        }
        return r;
      };
    });
    await p.evaluate(() => sessionStorage.setItem("stuck", "1"));
    await p.reload();
    await p.waitForSelector("[aria-label='Wach öffnen']", { timeout: 11000 });
    eq(await p.evaluate(() => sessionStorage.getItem("stuck")), "2", "kein zweiter Versuch");
    await p.evaluate(() => sessionStorage.setItem("stuck", "3"));
    await p.reload();
    await p.waitForSelector("[aria-label='Wach öffnen']", { timeout: 4000 });
  },

  async "Verbindung zum Speicher verloren: es wird trotzdem gesichert"(p) {
    await newNotebook(p);
    await drag(p, line(200, 300, 400, 300));
    await p.waitForTimeout(1200);
    await p.evaluate(async () => (await window.__sync.db()).close());
    await drag(p, line(200, 400, 400, 400));
    await p.waitForTimeout(1500);
    eq(await p.locator(".save-error").count(), 0, "Meldung");
    await p.reload();
    await inEditor(p);
    eq((await page0(p)).s.length, 2, "Striche");
  },

  async "Speicher voll: geschlossen, geöffnet, weitergeschrieben, nichts geht verloren"(p) {
    await newNotebook(p, "Voll");
    await drag(p, line(200, 300, 400, 300));
    await p.waitForTimeout(1200);
    await p.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...a) {
        if (window.__full && this.name === "pages") throw new DOMException("voll", "QuotaExceededError");
        return put.apply(this, a);
      };
      window.__full = true;
    });
    await drag(p, line(200, 400, 400, 400));
    await p.waitForSelector(".save-error");
    await library(p);
    await p.waitForSelector(".save-error");
    await p.click("[aria-label='Voll öffnen']");
    await inEditor(p);
    eq((await page0(p)).s.length, 2, "beim Öffnen");
    await drag(p, line(200, 500, 400, 500));
    await p.evaluate(() => void (window.__full = false));
    await p.waitForSelector(".save-error", { state: "detached" });
    await p.reload();
    await inEditor(p);
    eq((await page0(p)).s.length, 3, "gesichert");
  },

  async "Beschriebene Seite, die in keinem Heft steht, kommt zurück"(p) {
    await newNotebook(p, "Lücke");
    await drag(p, line(200, 200, 400, 200));
    await p.waitForTimeout(1200);
    await library(p);
    const run = (what) =>
      p.evaluate(async (what) => {
        const d = await window.__sync.db();
        const [nb] = await d.getAll("notebooks");
        const page = await d.get("pages", nb.pageIds[0]);
        if (what === "lost") {
          await d.put("pages", { ...page, id: "lost" });
          await d.put("pages", { ...page, id: "empty", strokes: [], items: [] });
          await d.put("pages", { ...page, id: "other", notebookId: "missing" });
        }
        return nb.pageIds.map((x) => (x === page.id ? "own" : x));
      }, what);
    await run("lost");
    await p.reload();
    await p.waitForTimeout(700);
    eq(await run(), ["own"], "zu früh"); // it may just be on its way from another device
    await p.evaluate(() => {
      const o = JSON.parse(localStorage["meganotes.stray"]);
      for (const k in o) o[k] -= 2 * 86400000;
      localStorage["meganotes.stray"] = JSON.stringify(o);
    });
    await p.reload();
    await p.waitForTimeout(700);
    eq(await run(), ["own", "lost"], "zurück");
  },

  async "Geodreieck, Lineal, Zirkel: Stift folgt der Kante, Finger schieben und drehen"(p) {
    await newNotebook(p, "Geometrie");
    await p.click("[aria-label=Einfügen]");
    await p.click("text=Geodreieck und Zirkel");
    await p.waitForTimeout(250);
    const CM = 72 / 2.54;
    // from centimetres on the instrument to the screen
    const at = (...uv) =>
      p.evaluate(
        ([uv, CM]) => {
          const e = window.__engine,
            g = e.guide;
          const [c, s] = [Math.cos(g.a), Math.sin(g.a)];
          return uv.map(([u, v]) => { const q = e.toScreen(g.pageId, { x: g.x + (u * c - v * s) * CM, y: g.y + (u * s + v * c) * CM, w: 0, h: 0 }); return [q.x, q.y]; });
        },
        [uv, CM],
      );
    const last = async () => (await page0(p)).s.at(-1);
    const count = async () => (await page0(p)).s.length;
    const cm = (s) => +(Math.hypot(s.points[0][0] - s.points.at(-1)[0], s.points[0][1] - s.points.at(-1)[1]) / CM).toFixed(4);
    const guide = () => p.evaluate(() => ({ ...window.__engine.guide }));
    const near = (a, b, what, by = 0.6) => ok(Math.abs(a - b) < by, `${what}: ${a} statt ${b}`);
    // wobbly along the long edge: straight, from one millimetre to another
    await drag(p, await at([-3, 0.1], [0, -0.1], [2, 0.2], [4.23, 0.1]));
    eq([cm(await last()), (await last()).points.length], [7.2, 2], "Linie");
    // beyond the edge it ends at the corner
    await drag(p, await at([2, 0], [6, 0], [12, 0.1]));
    eq(cm(await last()), 6, "Ende der Kante");
    // away from it everything is as always
    await drag(p, await at([-3, 2], [0, 2.6], [3, 2]));
    ok(!(await last()).shape, "frei gezeichnet");
    // the pencil in the middle, or a finger, moves it and draws nothing
    await p.waitForTimeout(1700);
    const n = await count();
    let g = await guide();
    const mid = (await at([1.5, -2.5]))[0];
    await drag(p, [mid, [mid[0] + 30, mid[1] + 20], [mid[0] + 60, mid[1] + 40]]);
    const z = await p.evaluate(() => window.__engine.zoom);
    near((await guide()).x - g.x, 60 / z, "mit dem Stift verschoben");
    await p.waitForTimeout(1700);
    g = await guide();
    const m = (await at([1.5, -2.5]))[0];
    const off = await p.evaluate(() => window.__engine.offY);
    await drag(p, [m, [m[0] - 30, m[1]], [m[0] - 60, m[1] - 50]], "touch", 5);
    near((await guide()).y - g.y, -50 / z, "mit dem Finger verschoben");
    eq(await p.evaluate(() => window.__engine.offY), off, "Seite mitgeschoben");
    // two fingers turn it
    const [a, b] = await at([-2, -1.2], [2, -1.2]);
    const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      r = (b[0] - a[0]) / 2;
    const w = (d) => [r * Math.cos((d * Math.PI) / 180), r * Math.sin((d * Math.PI) / 180)];
    await input(p, "touch", [["down", 5, ...a], ["down", 6, ...b], ...[8, 16, 24, 31.2].flatMap((d) => [["move", 5, c[0] - w(d)[0], c[1] - w(d)[1]], ["move", 6, c[0] + w(d)[0], c[1] + w(d)[1]]]), ["up", 5, ...a], ["up", 6, ...b]]);
    near(((await guide()).a * 180) / Math.PI, 31, "gedreht", 0.01);
    eq(await count(), n, "beim Schieben gezeichnet");
    await drag(p, await at([-1, 0], [1, 0], [2, 0]));
    const s = await last();
    near((Math.atan2(s.points[1][1] - s.points[0][1], s.points[1][0] - s.points[0][0]) * 180) / Math.PI, 31, "Linie im Winkel", 0.01);
    // compass: open it to 4 cm, a full circle closes
    await p.click("[aria-label=Zirkel]");
    const [k] = await p.evaluate(() => { const e = window.__engine, g = e.guide; const q = e.toScreen(g.pageId, { x: g.x + g.r, y: g.y, w: 0, h: 0 }); return [[q.x + 30, q.y]]; });
    await drag(p, [k, [k[0] + 10, k[1]], [k[0] + (CM + 0.8) * z, k[1]]]);
    near((await guide()).r / CM, 4, "Öffnung", 0.001);
    const round = Array.from({ length: 73 }, (_, i) => [4.05 * Math.cos((i * Math.PI) / 36), 4 * Math.sin((i * Math.PI) / 36)]);
    await drag(p, await at(...round));
    const o = await last();
    near(cm(o), 0, "geschlossen", 0.001);
    const gc = await guide();
    ok(o.points.every(([x, y]) => Math.abs(Math.hypot(x - gc.x, y - gc.y) / CM - 4) < 0.001), "nicht rund");
    // it comes along to another page, and goes away
    await p.click("[aria-label='Seite hinzufügen']");
    const old = gc.pageId;
    await p.waitForFunction((old) => { const e = window.__engine, on = e.currentPage().id; return on !== old && e.guide?.pageId === on; }, old).catch(() => ok(false, "auf der alten Seite geblieben"));
    await p.click("[aria-label='Zeichengerät weglegen']");
    ok(!(await p.evaluate(() => window.__engine.guide)), "noch da");
    await p.waitForSelector(".guide-bar", { state: "detached" });
  },

  async "Schrift aufräumen: gerade auf der Linie, ein Schritt zurück"(p) {
    await newNotebook(p, "Krakelig", "Liniert");
    const wave = (x, y, m) => Array.from({ length: 41 }, (_, i) => [x + i * 1.5, y + i * 1.5 * m + 6 * Math.cos(i * 0.785)]);
    for (const [k, m] of [[0, 0.09], [1, -0.07]]) for (let w = 0; w < 4; w++) await drag(p, wave(180 + k * 8 + w * 85, 300 + k * 66 + w * 85 * m, m));
    await p.waitForTimeout(400);
    const before = (await page0(p)).s;
    await p.click("[aria-label=Lasso]");
    await drag(p, [[140, 240], [600, 460]]);
    await p.click("[aria-label='Mehr für die Auswahl']");
    await p.click("text=Schrift aufräumen");
    const low = (s) => Math.max(...s.points.map((q) => q[1]));
    const now = (await page0(p)).s;
    const rows = [now.slice(0, 4), now.slice(4)].map((r) => r.map(low));
    for (const r of rows) ok(Math.max(...r) - Math.min(...r) < 1.6, "nicht gerade: " + r);
    ok(Math.max(...before.slice(0, 4).map(low)) - Math.min(...before.slice(0, 4).map(low)) > 10, "war schon gerade");
    eq(await p.evaluate(() => window.__engine.selection.ids.size), 8, "Auswahl weg");
    await p.click("[aria-label=Rückgängig]");
    eq((await page0(p)).s.map((s) => s.points[0]), before.map((s) => s.points[0]), "zurück");
  },

  async "Verknüpfungen: Seite, Weg zurück, Webadresse, Heft, im PDF"(p) {
    await newNotebook(p, "Analysis");
    for (let i = 0; i < 3; i++) {
      await p.click("[aria-label='Seite hinzufügen']");
      await p.waitForTimeout(450);
    }
    await p.evaluate(() => window.__engine.scrollToPage(0));
    await p.waitForTimeout(300);
    const add = async (choose) => {
      await p.click("[aria-label=Einfügen]");
      await p.click(".menu >> text=Verknüpfung");
      await choose();
      await p.waitForSelector(".dialog", { state: "detached" });
      await p.waitForTimeout(250);
      await p.evaluate(() => window.__engine.clearSelection());
    };
    const tap = async (n) => {
      const at = await p.evaluate((n) => { const e = window.__engine, t = e.pages[0].items[n]; const r = e.toScreen(e.pages[0].id, { x: t.x + t.w / 2, y: t.y + 12, w: 0, h: 0 }); return [r.x, r.y]; }, n);
      await input(p, "touch", [["down", 9, ...at], ["up", 9, ...at]]);
      await p.waitForTimeout(500);
    };
    const where = () => p.evaluate(() => window.__engine.pages.findIndex((q) => q.id === window.__engine.currentPage().id));
    await add(() => p.click(".link-pages [aria-label='Seite 3']"));
    eq((await page0(p)).i[0].text, "Seite 3", "Beschriftung");
    await tap(0);
    eq(await where(), 2, "Sprung");
    await p.click("text=Zurück zu Seite 1");
    await p.waitForTimeout(300);
    eq(await where(), 0, "Rückweg");
    // no address, no link; then a real one, which only opens after a second tap
    await p.evaluate(() => { const e = window.__engine; const t = e.pages[0].items[0]; e.upsertItem(e.pages[0].id, { ...t, y: 100 }); });
    await add(async () => {
      await p.click(".dialog >> text=Webadresse");
      await p.fill("[aria-label=Webadresse]", "javascript:alert(1)");
      ok(await p.isDisabled(".dialog .btn.primary"), "keine Webadresse");
      await p.fill("[aria-label=Webadresse]", "example.org/mathe");
      await p.click(".dialog .btn.primary");
    });
    eq((await page0(p)).i[1].link, "https://example.org/mathe", "Adresse");
    await tap(1);
    await p.click(".menu >> text=Öffnen: example.org/mathe", { trial: true });
    await p.keyboard.press("Escape");
    await p.mouse.click(5, 400);
    // both are in the PDF as real links
    await exportAll(p, "links.pdf");
    const doc = await PDFDocument.load(fs.readFileSync(file("links.pdf")));
    const annots = doc.getPage(0).node.Annots().asArray().map((r) => doc.context.lookup(r).toString());
    eq(annots.length, 2, "Links im PDF");
    ok(annots.some((a) => a.includes(doc.getPage(2).ref.toString())), "Ziel im PDF: " + annots);
    ok(annots.some((a) => a.includes("https://example.org/mathe")), "Adresse im PDF");
    // a copy points to its own pages
    await p.waitForTimeout(900);
    await library(p);
    await p.click("[aria-label=Optionen]");
    await p.click("text=Duplizieren");
    await p.waitForTimeout(700);
    const copy = await p.evaluate(async () => {
      const d = await new Promise((ok) => (indexedDB.open("meganotes").onsuccess = (e) => ok(e.target.result)));
      const all = (s) => new Promise((ok) => (d.transaction(s).objectStore(s).getAll().onsuccess = (e) => ok(e.target.result)));
      const nbs = (await all("notebooks")).sort((a, b) => a.createdAt - b.createdAt);
      const first = (await all("pages")).find((x) => x.id === nbs[1].pageIds[0]);
      return first.items[0].link === `seite:${nbs[1].pageIds[2]}`;
    });
    ok(copy, "Kopie zeigt ins alte Heft");
    // from another notebook into this one, to the page
    await p.click(".lib-quick >> text=Notizbuch");
    await p.fill("input[placeholder=Titel]", "Übersicht");
    await p.click("text=Erstellen");
    await inEditor(p);
    await p.waitForTimeout(400);
    await add(async () => {
      await p.click("[aria-label='Anderes Heft wählen']");
      await p.click(".beside-item >> text=/^Analysis$/");
      await p.click(".link-pages [aria-label='Analysis, Seite 4']");
    });
    await tap(0);
    await p.waitForFunction(() => document.querySelector(".title-btn")?.textContent === "Analysis" && window.__engine.pages.length > 3);
    await p.waitForTimeout(400);
    eq(await where(), 3, "Seite im anderen Heft");
  },

  async "Alles auswählen, nach vorn und hinten, Seite leeren"(p) {
    await newNotebook(p, "Stapel");
    await drag(p, line(200, 300, 300, 300));
    await drag(p, line(200, 340, 300, 340));
    await drag(p, line(200, 380, 300, 380));
    await p.evaluate(() => { const e = window.__engine, q = e.pages[0]; e.change(q.id, { strokes: q.strokes.map((s, i) => (i ? s : { ...s, fill: true })) }); });
    const ids = async () => (await page0(p)).s.map((s) => s.id);
    const [a, b2, c] = await ids();
    await p.evaluate((id) => { const e = window.__engine; e.selectIds(e.pages[0].id, new Set([id])); }, a);
    await p.click("[aria-label='Mehr für die Auswahl']");
    await p.click("text=Nach vorn");
    eq(await ids(), [b2, c, a], "vorn");
    await p.click("[aria-label='Mehr für die Auswahl']");
    await p.click("text=Nach hinten");
    eq(await ids(), [a, b2, c], "hinten");
    await p.evaluate(() => window.__engine.clearSelection());
    await p.click("[aria-label=Lasso]");
    await p.click(".toolbar >> text=Alles");
    eq(await p.evaluate(() => window.__engine.selection.ids.size), 3, "alles");
    await p.click("[aria-label=Mehr]");
    await p.click("text=Seite leeren");
    eq((await ids()).length, 0, "geleert");
    await p.click("[aria-label=Rückgängig]");
    eq((await ids()).length, 3, "zurück");
  },

  async "Zur Seite blättern: wischen, zurückfedern, vergrößert schieben, schreiben"(p) {
    await newNotebook(p, "Quer");
    for (let i = 0; i < 3; i++) {
      await p.click("[aria-label='Seite hinzufügen']");
      await p.waitForTimeout(450);
    }
    await p.waitForFunction(() => window.__engine.currentIndex() === 3);
    await p.waitForTimeout(300);
    // a jump beats a swipe that is still gliding
    await p.evaluate(() => { const e = window.__engine; e.inertia(0, 3); e.scrollToPage(1); });
    await p.waitForTimeout(300);
    eq(await p.evaluate(() => window.__engine.currentIndex()), 1, "weitergeglitten");
    await p.evaluate(() => { const k = "meganotes.settings.v1"; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? "{}"), sideways: true })); });
    for (let i = 0; i < 100; i++) {
      if (await p.evaluate(async () => (await (await window.__sync.db()).getAll("notebooks"))[0].lastPage === 1)) break;
      await p.waitForTimeout(100);
    }
    await p.reload();
    await inEditor(p);
    await p.waitForTimeout(500);
    const at = () => p.evaluate(() => window.__engine.currentIndex());
    const rect = (i) => p.evaluate((i) => { const e = window.__engine; return { ...e.pageScreenRect(e.pages[i]), vw: e.vw, vh: e.vh }; }, i);
    const swipe = async (x0, x1, y0 = 500, y1 = 505, n = 8, id = 7) => {
      await input(p, "touch", [["down", id, x0, y0]]);
      for (let i = 1; i <= n; i++) {
        await input(p, "touch", [["move", id, x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]]);
        await p.waitForTimeout(16);
      }
      await input(p, "touch", [["up", id, x1, y1]]);
      await p.waitForTimeout(300);
      await p.waitForFunction(() => !window.__engine.interacting); // stopped gliding
    };
    const middle = async (i) => { const r = await rect(i); ok(Math.abs(r.x + r.w / 2 - r.vw / 2) < 1, `Seite ${i + 1} nicht in der Mitte: ${JSON.stringify(r)}`); };
    eq(await at(), 1, "gemerkte Seite");
    await middle(1);
    ok((await rect(2)).x >= (await rect(2)).vw, "nächste Seite ragt herein");
    await swipe(600, 250);
    eq(await at(), 2, "weiter");
    await middle(2);
    await swipe(250, 600);
    await swipe(250, 600);
    eq(await at(), 0, "zurück");
    // before the first there is nothing, and a small pull springs back
    await swipe(250, 600);
    eq(await at(), 0, "vor der ersten");
    await middle(0);
    await swipe(600, 540, 500, 503, 20);
    eq(await at(), 0, "kleiner Zug");
    await middle(0);
    // down inside the page as always
    await swipe(400, 405, 700, 300);
    eq(await at(), 0, "nach unten");
    ok((await rect(0)).y < -50, "nicht geschoben");
    // enlarged: first to the edge of the page, then on
    await p.evaluate(() => { const e = window.__engine; e.scrollToPage(0); e.zoomBy(1.6, 100, 300); });
    await p.waitForTimeout(300);
    await swipe(600, 420);
    eq(await at(), 0, "vergrößert verschoben");
    ok((await rect(0)).x < 0, "nichts verschoben");
    await swipe(700, 100);
    await swipe(700, 100);
    eq(await at(), 1, "über den Rand geblättert");
    // the pencil writes on the page that is shown, and the page behind the last one is ready
    await p.evaluate(() => { window.__engine.fitWidth(); window.__engine.scrollToPage(3); });
    await p.waitForFunction(() => window.__engine.currentIndex() === 3 && window.__engine.sheets.length > 4).catch(() => ok(false, "keine leere nächste Seite"));
    await p.waitForTimeout(300);
    await swipe(600, 200);
    eq(await at(), 4, "leere nächste Seite");
    await drag(p, line(200, 300, 400, 320));
    await p.waitForTimeout(400);
    eq(await p.evaluate(() => [window.__engine.pages.length, window.__engine.pages[4]?.strokes.length]), [5, 1], "geschrieben");
    eq(await at(), 4, "stehen geblieben");
    await middle(4);
    // keyboard, or a remote control for presentations
    await p.keyboard.press("PageUp");
    eq(await at(), 3, "Taste zurück");
    await p.keyboard.press("PageDown");
    eq(await at(), 4, "Taste weiter");
    await p.keyboard.press("PageDown");
    eq(await at(), 5, "Taste zur leeren Seite");
    await p.keyboard.press("PageUp");
    eq(await at(), 4, "und zurück");
    await p.keyboard.press("Control+a");
    eq(await p.evaluate(() => window.__engine.selection?.ids.size), 1, "alles auswählen");
  },

  async "Gedruckter Text in PDFs: auswählen, kopieren, markieren, als Karte"(p) {
    const { PDFDocument, StandardFonts, degrees } = require("pdf-lib");
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    for (const turn of [0, 90]) {
      const pg = d.addPage([400, 600]);
      if (turn) pg.setRotation(degrees(turn));
      ["Eine Funktion heisst stetig, wenn", "kleine Aende-", "rungen nur kleine Folgen haben."].forEach((t, i) => pg.drawText(t, { x: 40, y: 500 - i * 24, size: 16, font }));
    }
    fs.writeFileSync(file("worte.pdf"), await d.save());
    await p.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
    await p.evaluate(() => { window.__said = ""; navigator.clipboard.writeText = async (t) => void (window.__said = t); });
    await pick(p, () => p.click("text=PDF oder ZIP importieren"), "worte.pdf");
    await inEditor(p);
    await p.click("[aria-label=Lasso]");
    const on = (i, pts) => p.evaluate(([i, pts]) => { const e = window.__engine; const h = document.querySelector(".canvas-host").getBoundingClientRect(); return pts.map(([x, y]) => { const r = e.toScreen(e.pages[i].id, { x, y, w: 0, h: 0 }); return [h.x + r.x, h.y + r.y]; }); }, [i, pts]);
    const pull = async (i, a, b) => {
      const [s, t] = await on(i, [a, b]);
      await p.mouse.move(...s);
      await p.mouse.down();
      await p.mouse.move((s[0] + t[0]) / 2, (s[1] + t[1]) / 2, { steps: 6 });
      await p.mouse.move(...t, { steps: 6 });
      await p.mouse.up();
      await p.waitForSelector(".sel-menu >> text=Markieren");
    };
    const said = async () => { await p.click(".sel-menu >> text=Kopieren"); await p.waitForFunction(() => window.__said); return p.evaluate(() => { const t = window.__said; window.__said = ""; return t; }); };
    // from "stetig" to "nur", over the line ends (y from the top: 600 - 500 = 100)
    await pull(0, [205, 96], [100, 143]);
    eq(await said(), "stetig, wenn kleine Aenderungen nur", "Text");
    // a tap means one word
    const [t] = await on(0, [[75, 95]]);
    await p.mouse.click(...t);
    eq(await said(), "Eine Funktion".split(" ")[1], "Wort");
    // a marker exactly over the lines
    await pull(0, [45, 96], [290, 96]);
    await p.click(".sel-menu >> text=Markieren");
    const s = await p.evaluate(() => window.__engine.pages[0].strokes.map((s) => [s.kind, s.points[0], s.points.at(-1), s.size]));
    eq(s.length, 1, "Marker");
    ok(s[0][0] === "highlighter" && s[0][1][0] > 38 && s[0][1][0] < 52 && Math.abs(s[0][1][1] - 95) < 3 && s[0][2][0] > 265, JSON.stringify(s));
    // on a turned page, straight into a card
    await p.evaluate(() => window.__engine.scrollToPage(1));
    await p.waitForTimeout(400);
    const w = await p.evaluate(() => [window.__engine.pages[1].width, window.__engine.pages[1].height]);
    eq(w, [600, 400], "gedreht");
    await pull(1, [504, 45], [504, 270]);
    await p.click(".sel-menu >> text=Karteikarte");
    eq(await p.evaluate(() => [...document.querySelectorAll(".dialog textarea")].map((x) => x.value).join("|")), "|Eine Funktion heisst stetig, wenn", "Karte");
    await p.click(".dialog >> text=Abbrechen");
  },

  async "Platz schaffen zwischen den Zeilen, Ausgewähltes auf die andere Seite ziehen"(p) {
    await newNotebook(p, "Platz");
    for (const y of [250, 300, 350]) await drag(p, line(200, y, 400, y));
    const ys = () => p.evaluate(() => { const e = window.__engine; const b = e.pages[0]; return b.strokes.map((s) => Math.round(e.toScreen(b.id, { x: s.points[0][0], y: s.points[0][1], w: 0, h: 0 }).y)); });
    const y0 = await ys();
    await p.click("[aria-label=Einfügen]");
    await p.click("text=Platz schaffen");
    await p.waitForSelector(".room-bar");
    await drag(p, line(300, 322, 300, 402));
    const y1 = await ys();
    eq([y1[0], y1[1]], [y0[0], y0[1]], "oben bleibt");
    ok(Math.abs(y1[2] - y0[2] - 80) <= 3, `unten rückt: ${y0} ${y1}`);
    ok(!(await p.isVisible(".room-bar")), "danach vorbei");
    // pulling up closes the gap, but never runs into the line above
    await p.click("[aria-label=Einfügen]");
    await p.click("text=Platz schaffen");
    await drag(p, line(300, 360, 300, 120));
    const y2 = await ys();
    ok(y2[2] > y2[1] && y2[2] - y2[1] < 20, `zu weit: ${y2}`);
    await p.evaluate(() => { window.__engine.undo(); window.__engine.undo(); });
    eq(await ys(), y0, "rückgängig");
    // on a full page the rest goes to the next one, whole lines, and back in one step
    await p.evaluate(() => { const e = window.__engine; const a = e.pages[0]; const st = a.strokes[0]; window.__few = a.strokes; e.change(a.id, { strokes: Array.from({ length: 20 }, (_, i) => [0, 1].map((k) => ({ ...st, id: `z${i}-${k}`, points: [[80 + k * 90, 100 + i * 36 + k * 3, 0.5], [150 + k * 90, 108 + i * 36 + k * 3, 0.5]] }))).flat() }, { record: false }); });
    await p.click("[aria-label=Einfügen]");
    await p.click("text=Platz schaffen");
    await drag(p, line(300, 322, 300, 442));
    const spread = () => p.evaluate(() => window.__engine.pages.map((x) => [x.strokes.length, x.strokes.every((s) => s.points.every((q) => q[1] > 0 && q[1] < x.height)), x.strokes.every((s) => x.strokes.some((o) => o.id === s.id.replace(/.$/, (c) => 1 - c)))]));
    const full = await spread();
    ok(full.length === 2 && full[0][0] + full[1][0] === 40 && full[1][0] >= 2 && full.every((x) => x[1] && x[2]), `voll: ${JSON.stringify(full)}`);
    await p.evaluate(() => window.__engine.undo());
    eq((await spread()).map((x) => x[0]), [40, 0], "volle Seite rückgängig");
    await p.evaluate(() => { const e = window.__engine; e.change(e.pages[0].id, { strokes: window.__few }, { record: false }); });
    // to the next page and back
    await p.evaluate(() => { const e = window.__engine; e.scrollToPage(0); e.selectIds(e.pages[0].id, new Set([e.pages[0].strokes[0].id])); });
    await p.evaluate(() => { const e = window.__engine; const h = e.vh; const b = e.pages[1]; const top = e.toScreen(b.id, { x: 0, y: 0, w: 0, h: 0 }).y; e.offY -= top - h * 0.6; e.clampView(); e.requestRender(); });
    await p.waitForTimeout(200);
    // (the first line is out of sight now: select one that isn't)
    await p.evaluate(() => { const e = window.__engine; const a = e.pages[0]; const y = (e.vh * 0.3 - e.toScreen(a.id, { x: 0, y: 0, w: 0, h: 0 }).y) / e.zoom; e.clearSelection(); e.change(a.id, { strokes: [...a.strokes, { ...a.strokes[0], id: "wander", points: [[100, y, 0.5], [160, y + 6, 0.5], [220, y, 0.5]] }] }); e.selectIds(a.id, new Set(["wander"])); });
    const from = await p.evaluate(() => { const e = window.__engine; const r = e.selectionScreenRect(); const h = document.querySelector(".canvas-host").getBoundingClientRect(); return [h.x + r.x + r.w / 2, h.y + r.y + r.h / 2, h.y + e.vh * 0.8]; });
    await p.click("[aria-label=Lasso]");
    await p.evaluate(() => { const e = window.__engine; e.selectIds(e.pages[0].id, new Set(["wander"])); });
    await p.mouse.move(from[0], from[1]);
    await p.mouse.down();
    await p.mouse.move(from[0] + 30, (from[1] + from[2]) / 2, { steps: 5 });
    await p.mouse.move(from[0] + 30, from[2], { steps: 5 });
    await p.mouse.up();
    const where = () => p.evaluate(() => window.__engine.pages.map((x) => x.strokes.filter((s) => s.id === "wander").length));
    eq(await where(), [0, 1], "umgezogen");
    const r = await p.evaluate(() => { const e = window.__engine; const r = e.selectionScreenRect(); const h = document.querySelector(".canvas-host").getBoundingClientRect(); return [e.selection.pageId === e.pages[1].id, h.y + r.y + r.h / 2]; });
    ok(r[0] && Math.abs(r[1] - from[2]) < 3, `liegt woanders: ${r} ${from}`);
    await p.evaluate(() => window.__engine.undo());
    eq(await where(), [1, 0], "ein Schritt zurück");
    await p.evaluate(() => window.__engine.redo());
    await p.waitForTimeout(1500);
    await p.reload();
    await inEditor(p);
    eq(await where(), [0, 1], "gespeichert");
  },

  async "Frühere Stände: was weg war, kommt zurück"(p) {
    await newNotebook(p, "Damals");
    for (let i = 0; i < 6; i++) await drag(p, line(200, 260 + i * 40, 420, 270 + i * 40));
    await p.waitForTimeout(1500);
    const n = async () => (await page0(p)).s.length;
    const open = async () => {
      await p.click("[aria-label=Mehr]");
      await p.click("text=Frühere Stände");
      await p.waitForSelector("[role=dialog][aria-label='Frühere Stände']");
      await p.waitForTimeout(400);
    };
    await open();
    ok(await p.isVisible("text=noch keine früheren Stände"), "leer erwartet");
    await p.click(".dialog >> text=Abbrechen");
    await p.click("[aria-label=Mehr]");
    await p.click("text=Seite leeren");
    await p.waitForTimeout(1500);
    // also after a restart, when nothing can be undone any more
    await p.reload();
    await inEditor(p);
    eq(await n(), 0, "geleert");
    await open();
    eq(await p.locator(".past-list .grid-page").count(), 1, "Stände");
    await p.click(".dialog >> text=Zurückholen");
    eq(await n(), 6, "zurück");
    await p.evaluate(() => window.__engine.undo());
    eq(await n(), 0, "rückgängig");
    await p.evaluate(() => window.__engine.redo());
    await p.waitForTimeout(1500);
    await p.reload();
    await inEditor(p);
    eq(await n(), 6, "gespeichert");
    // gone with the notebook
    await p.evaluate(async () => { const d = await window.__sync.db(); const nb = (await d.getAll("notebooks"))[0]; await window.__sync.deleteNotebook(nb); if ((await d.count("history")) !== 0) throw new Error("Stand bleibt liegen"); });
  },

  async "Rückgängig zeigt, was es ändert"(p) {
    await newNotebook(p, "Woanders");
    await drag(p, line(200, 200, 400, 200));
    await p.waitForTimeout(700);
    await p.evaluate(() => window.__engine.scrollToPage(1));
    await p.waitForTimeout(300);
    const seen = () => p.evaluate(() => { const e = window.__engine; const r = e.toScreen(e.pages[0].id, { x: 0, y: 0, w: 1, h: 1 }); return { y: r.y > -400 && r.y < e.vh, n: e.pages[0].strokes.length }; });
    ok(!(await seen()).y, "Seite noch zu sehen");
    await p.click("[aria-label=Rückgängig]");
    await p.waitForTimeout(200);
    eq(await seen(), { y: true, n: 0 }, "rückgängig");
    // what is already on the screen doesn't move
    const at = await p.evaluate(() => window.__engine.offY);
    await p.click("[aria-label=Wiederholen]");
    await p.waitForTimeout(200);
    eq(await seen(), { y: true, n: 1 }, "wiederholt");
    eq(await p.evaluate(() => window.__engine.offY), at, "Ansicht bewegt");
  },

  async "Weit herausgezoomt: alle Seiten da, und das Zeichnen kommt zur Ruhe"(p) {
    await newNotebook(p, "Übersicht");
    for (let i = 0; i < 9; i++) {
      await p.click("[aria-label='Mehr']");
      await p.click(".menu >> text=Seite duplizieren");
      await p.waitForFunction((n) => window.__engine.pages.length === n, i + 2);
    }
    await p.setViewportSize({ width: 1100, height: 1900 });
    await p.waitForTimeout(300);
    const r = await p.evaluate(async () => {
      const e = window.__engine;
      for (let i = 0; i < 12; i++) e.zoomBy(0.7);
      e.scrollToPage(4);
      await new Promise((r) => setTimeout(r, 1500));
      const near = e.sheets.filter((_, i) => e.near(i));
      let n = 0;
      const build = e.build.bind(e);
      e.build = (...a) => (n++, build(...a));
      await new Promise((r) => setTimeout(r, 500));
      return { near: near.length, drawn: near.filter((s) => e.cache.has(s.id)).length, again: n };
    });
    ok(r.near > 6, "zu wenige Seiten zu sehen: " + r.near);
    eq(r.drawn, r.near, "gezeichnet");
    eq(r.again, 0, "immer wieder gezeichnet");
  },

  async "Schreiben, während Seiten eingefügt oder gelöscht werden"(p) {
    await newNotebook(p, "Gleichzeitig");
    await drag(p, line(200, 200, 400, 200));
    await p.waitForTimeout(1200);
    // the database is busy for a while, as with a big PDF
    const busy = () =>
      p.evaluate(async () => {
        const d = await new Promise((r) => (indexedDB.open("meganotes").onsuccess = (e) => r(e.target.result)));
        const s = d.transaction("notebooks", "readwrite").objectStore("notebooks");
        const end = performance.now() + 2500;
        const again = () => (s.get("x").onsuccess = () => performance.now() < end && again());
        again();
      });
    const act = async (item) => {
      await busy();
      await p.click("[aria-label='Mehr']");
      await p.click(`.menu >> text=${item}`);
      await p.waitForTimeout(200);
    };
    const ink = () => p.evaluate(() => window.__engine.pages.map((q) => q.strokes.length));
    await act("Seite duplizieren");
    await drag(p, line(200, 260, 400, 260));
    await p.waitForFunction(() => window.__engine.pages.length === 2);
    eq(await ink(), [2, 1], "beim Duplizieren");
    await p.waitForTimeout(2500);
    // deleting the second page while the first is written on, and the waiting page at the end becomes a real one
    await p.evaluate(() => window.__engine.scrollToPage(1));
    await p.waitForTimeout(400);
    await act("Seite löschen");
    const at = await p.evaluate(() => { const e = window.__engine; e.scrollToPage(2); const r = e.pageScreenRect(e.sheets[2]); return Math.round(r.y); });
    await drag(p, line(200, at + 150, 400, at + 150));
    await p.waitForTimeout(3500);
    eq(await ink(), [2, 1], "beim Löschen");
    await p.reload();
    await inEditor(p);
    eq(await ink(), [2, 1], "gesichert");
  },

  async "Zwei Fenster: dasselbe Heft, nichts wird überschrieben"(p) {
    await newNotebook(p, "Doppelt");
    const pause = () => p.waitForTimeout(1300);
    await drag(p, line(200, 300, 400, 300));
    await pause();
    const q = await p.context().newPage();
    await q.goto(p.url());
    await inEditor(q);
    const both = async (n, what) => { for (const x of [p, q]) await x.waitForFunction((n) => window.__engine.pages[0].strokes.length === n, n).catch(async () => ok(false, `${what}: ${(await page0(p)).s.length} und ${(await page0(q)).s.length} statt ${n}`)); };
    await drag(q, line(200, 400, 400, 400));
    await both(2, "zweites Fenster");
    // at the same time, before either has saved
    await p.bringToFront();
    await drag(p, line(200, 500, 400, 500));
    await q.bringToFront();
    await drag(q, line(200, 600, 400, 600));
    await both(4, "gleichzeitig");
    // undoing takes back only what was done here
    await p.bringToFront();
    await p.click("[aria-label=Rückgängig]");
    await both(3, "rückgängig");
    await pause();
    // a new notebook appears in the library of the other window
    await library(q);
    await library(p);
    await p.click(".lib-quick >> text=Notizbuch");
    await p.fill("input[placeholder=Titel]", "Neues");
    await p.click("text=Erstellen");
    await inEditor(p);
    await q.waitForSelector("[aria-label='Neues öffnen']");
    await q.click("[aria-label='Doppelt öffnen']");
    await inEditor(q);
    eq((await page0(q)).s.length, 3, "gesichert");
    // alone again, and still everything is saved
    await q.close();
    await drag(p, line(200, 300, 400, 300));
    await pause();
    await p.reload();
    await inEditor(p);
    eq((await page0(p)).s.length, 1, "allein");
  },

  async "Zwei Fenster speichern im selben Augenblick: Rückgängig bleibt rückgängig"(p) {
    // slow messages between the windows make the rare moment certain
    await p.context().addInitScript(() => {
      const B = window.BroadcastChannel;
      window.BroadcastChannel = class extends B {
        set onmessage(f) {
          super.onmessage = (e) => setTimeout(() => f(e), 300);
        }
      };
    });
    await p.reload();
    await newNotebook(p, "Zugleich");
    await p.waitForTimeout(1300);
    const q = await p.context().newPage();
    await q.goto(p.url());
    await inEditor(q);
    await q.waitForTimeout(700);
    const n = async (x) => (await page0(x)).s.length;
    for (const [round, wait] of [700, 1000, 1300].entries()) {
      await drag(p, line(200, 300 + round * 40, 400, 300 + round * 40));
      await drag(q, line(200, 500 + round * 40, 400, 500 + round * 40));
      await p.waitForTimeout(wait);
      await p.evaluate(() => window.__engine.undo());
      await p.waitForTimeout(3200);
      eq([await n(p), await n(q)], [round + 1, round + 1], `Runde ${round + 1}`);
    }
    await q.close();
    await p.reload();
    await inEditor(p);
    eq(await n(p), 3, "gespeichert");
  },

  async "Speicher voll: Antippen bleibt nicht ohne Antwort"(p) {
    await newNotebook(p, "Alt");
    await library(p);
    await p.waitForTimeout(500);
    await p.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...a) {
        if (window.__full && this.name === "notebooks") throw new DOMException("voll", "QuotaExceededError");
        return put.apply(this, a);
      };
      window.__full = true;
    });
    const rename = async () => {
      await p.click("[aria-label=Optionen]");
      await p.click(".menu >> text=Umbenennen");
      await p.fill(".question input", "Neu");
      await p.click(".question >> text=Sichern");
    };
    await rename();
    await p.waitForSelector(".question >> text=Der Speicher ist voll");
    await p.click(".question >> text=OK");
    await p.evaluate(() => void (window.__full = false));
    await rename();
    await p.waitForSelector("[aria-label='Neu öffnen']");
    // in the background nothing pops up
    await p.waitForTimeout(100);
    await p.evaluate(() => {
      performance.now = ((o) => () => o() + 60_000)(performance.now.bind(performance));
      void Promise.reject(new Error("x"));
    });
    await p.waitForTimeout(200);
    eq(await p.locator(".question").count(), 0, "Fenster ohne Antippen");
    p.expected("voll", "x");
  },

  async "Bibliothek: mehrere Hefte auswählen, verschieben, als PDF, löschen, Farben ändern"(p) {
    await importPdfs(p, ["Blatt 10.pdf", "Blatt 2.pdf", "Blatt 1.pdf"]);
    await p.waitForFunction(() => document.querySelectorAll(".nb-card .nb-title").length >= 3);
    const pickAll = async (...names) => {
      await p.click("text=Auswählen");
      for (const n of names) await p.click(`[aria-label='${n} öffnen']`);
    };
    await pickAll("Blatt 1", "Blatt 2");
    await p.waitForSelector("text=2 ausgewählt");
    const [zip] = await Promise.all([p.waitForEvent("download"), p.click("text=Als PDF")]);
    await zip.saveAs(file("auswahl.zip"));
    const names = require("child_process").execFileSync("python3", ["-I", "-c", "import sys,zipfile;print(','.join(zipfile.ZipFile(sys.argv[1]).namelist()))", file("auswahl.zip")]).toString().trim();
    eq(names, "Blatt 1.pdf,Blatt 2.pdf", "ZIP");
    await p.waitForSelector(".lib-bar", { state: "detached" });
    // into a new folder at once
    await pickAll("Blatt 1", "Blatt 2");
    await p.click(".lib-bar >> text=Verschieben");
    await p.click(".menu >> text=Neuer Ordner");
    await p.fill(".question input", "Übungen");
    await p.click(".question >> text=Sichern");
    await p.waitForSelector("text=2 Hefte");
    eq(await titles(p), ["Übungen", "Blatt 10"], "nach dem Verschieben");
    // color of the folder and of a cover
    await p.click("[aria-label=Ordner-Optionen]");
    await p.click(".menu >> text=Farbe");
    await p.click(".swatches.pick button >> nth=4");
    await p.waitForFunction(() => getComputedStyle(document.querySelector(".folder-body")).backgroundColor === "rgb(154, 130, 207)");
    await p.click("[aria-label='Übungen öffnen']");
    await p.click("text=Auswählen");
    await p.click(".picking >> text=Alle");
    await p.click(".lib-bar >> text=Papierkorb");
    await p.waitForSelector("text=Dieser Ordner ist noch leer.");
    await p.click(".crumb-link");
    await p.click("text=Papierkorb (2)");
    // the search works here, too, and only what can be seen is chosen
    await pickAll("Blatt 1", "Blatt 2");
    await p.fill("[placeholder=Suchen]", "blatt 2");
    await p.waitForSelector("text=1 ausgewählt");
    await p.click(".lib-bar >> text=Wiederherstellen");
    await p.fill("[placeholder=Suchen]", "");
    await p.waitForFunction(() => document.querySelectorAll(".nb-card").length === 1);
    eq(await titles(p), ["Blatt 1"], "im Papierkorb");
    await p.click("text=Papierkorb leeren");
    await p.click(".question button:has-text('Löschen')");
    await p.waitForSelector("text=Der Papierkorb ist leer.");
    await p.click(".crumb");
    await p.waitForSelector("text=1 Heft");
  },

  async "Heft duplizieren: Kopie bleibt, wenn das Original endgültig weg ist"(p) {
    await importPdfs(p, ["Blatt 2.pdf"]);
    await inEditor(p);
    await drag(p, line(300, 300, 500, 300));
    await library(p);
    const menu = async (name, item) => { await p.locator(".nb-card", { has: p.locator(`[aria-label='${name} öffnen']`) }).last().locator("[aria-label=Optionen]").click(); await p.click(`.menu >> text=${item}`); };
    await menu("Blatt 2", "Duplizieren");
    await p.waitForSelector("[aria-label='Blatt 2 Kopie öffnen']");
    await menu("Blatt 2 Kopie", "Duplizieren");
    await p.waitForSelector("[aria-label='Blatt 2 Kopie 2 öffnen']");
    await menu("Blatt 2", "In den Papierkorb");
    await p.click("text=Papierkorb (1)");
    await p.click("text=Papierkorb leeren");
    await p.click(".question button:has-text('Löschen')");
    await p.waitForSelector("text=Der Papierkorb ist leer.");
    await p.click(".crumb");
    await p.click("[aria-label='Blatt 2 Kopie öffnen']");
    await inEditor(p);
    eq((await page0(p)).s.length, 1, "Strich in der Kopie");
    eq(await p.evaluate(async () => { const d = await window.__sync.db(); const id = window.__engine.pages[0].pdf.fileId; return [!!(await d.get("files", id)), await d.count("files"), await d.count("pages")]; }), [true, 1, 2 * (await p.evaluate(() => window.__engine.pages.length))], "PDF und Seiten");
    // what is written in the copy stays there
    await drag(p, line(300, 400, 500, 400));
    await library(p);
    await p.click("[aria-label='Blatt 2 Kopie 2 öffnen']");
    await inEditor(p);
    eq((await page0(p)).s.length, 1, "Strich in der anderen Kopie");
  },

  async "Papierkorb: auch das einzige Heft lässt sich zurückholen"(p) {
    await newNotebook(p, "Einziges");
    await library(p);
    await p.click("[aria-label=Optionen]");
    await p.click(".menu >> text=In den Papierkorb");
    await p.click(".empty >> text=Papierkorb (1)");
    await p.click("[aria-label=Optionen]");
    await p.click(".menu >> text=Wiederherstellen");
    await p.waitForSelector("text=Der Papierkorb ist leer.");
    await p.reload();
    await p.waitForSelector("[aria-label='Einziges öffnen']");
  },

  async "Karteikarten vorlesen: Sprache je Seite, nur Stimmen vom Gerät"(p) {
    await p.addInitScript(() => {
      window.__said = [];
      const voices = [
        { lang: "en-US", name: "Server", localService: false, default: true },
        { lang: "en_GB", name: "Daniel", localService: true },
        { lang: "de-DE", name: "Anna", localService: true },
        { lang: "ru-RU", name: "Server", localService: false },
      ];
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
      Object.defineProperty(window, "speechSynthesis", { value: { getVoices: () => voices, cancel: () => window.__said.push("still"), speak: (u) => window.__said.push([u.text, u.lang, u.voice?.name]) } });
    });
    await p.reload();
    await newNotebook(p, "Vokabeln");
    await p.click("[aria-label='Mehr']");
    await p.click(".menu >> text=Karteikarten");
    await p.click("[aria-label='Mehr zu den Karten']");
    await p.click("text=Liste einfügen");
    await p.fill("[aria-label=Liste]", "dog; Hund");
    await p.click("text=1 sichern");
    await p.click("text=1 lernen");
    const said = () => p.evaluate(() => window.__said.filter((x) => x !== "still"));
    await p.click("[aria-label=Vorlesen]");
    eq(await said(), [], "spricht ohne Sprache");
    await p.click(".menu >> text=Englisch");
    eq(await said(), [["dog", "en-GB", "Daniel"]], "Vorderseite");
    ok(await p.isVisible("text=Antwort zeigen"), "Karte hat sich umgedreht");
    await p.click("[aria-label=Vorlesen]");
    eq((await said()).length, 2, "fragt noch einmal");
    await p.click("text=Antwort zeigen");
    const last = [];
    await answer(p, (text) => void last.push(text));
    await p.locator("[aria-label=Vorlesen]").nth(1).click();
    await p.click(".menu >> text=Russisch");
    for (let i = 0; i < 50 && !last.length; i++) await p.waitForTimeout(50);
    await p.waitForSelector(".question", { state: "detached" });
    eq([last.length, (await said()).length], [1, 2], "Text ginge an einen Server");
    await p.locator("[aria-label=Vorlesen]").nth(1).click();
    await p.click(".menu >> text=Deutsch");
    eq((await said()).at(-1), ["Hund", "de-DE", "Anna"], "Rückseite");
    // the other way round, each side keeps its language
    await p.click(".grade.good");
    await p.click("text=Fertig");
    await p.click("[aria-label='Mehr zu den Karten']");
    await p.click("text=Rückseite zuerst");
    await p.click("text=Trotzdem wiederholen");
    await p.click("[aria-label=Vorlesen]");
    eq((await said()).at(-1), ["Hund", "de-DE", "Anna"], "umgedreht");
  },

  async "Prüfung: Plan, abhaken, Lernzettel und Lückenkarten aus Markiertem"(p) {
    await newNotebook(p, "Analysis");
    // two passages, one of them underneath a tape
    await p.evaluate(() => {
      const e = window.__engine;
      const s = (id, y, kind = "pen", size = 2) => ({ id, kind, color: kind === "pen" ? "#1d1d1f" : "#ffe45c", size, points: Array.from({ length: 30 }, (_, i) => [80 + i * 8, y + Math.sin(i) * 3, 0.5]) });
      e.addContent(e.pages[0].id, { strokes: [s("kopf", 100), s("satz", 130), s("mark", 130, "highlighter", 16), s("unten", 400)], items: [{ id: "tape", type: "tape", x: 70, y: 385, w: 260, h: 30, color: "#e8c85a" }] });
    });
    await library(p);
    await p.click("text=Lernen");
    await p.click("[aria-label='Neue Prüfung']");
    ok(await p.locator(".dialog >> text=Sichern").isDisabled(), "ohne Namen gesichert");
    await p.fill("[aria-label='Name der Prüfung']", "Mathe");
    await p.click(".exam-scope label:has-text('Analysis')");
    await p.click(".dialog >> text=Sichern");
    await p.waitForSelector(".plan li:has-text('Analysis · Seite 1')");
    ok(await p.locator(".study-ways .send-way:has-text('Karten lernen')").isDisabled(), "Karten ohne Karten");
    await p.click(".study-ways .send-way:has-text('Lückenkarten'):has-text('2 Markierungen')");
    await p.waitForSelector("text=2 neue Karten");
    await p.click(".study-ways .send-way:has-text('Lückenkarten')");
    await p.waitForSelector("text=Zu allem Markierten gibt es schon Karten");
    await p.click(".study-ways .send-way:has-text('2 fällig')");
    await p.click("text=2 lernen");
    await p.waitForSelector(".picture:not(.open) i");
    await p.click("text=Antwort zeigen");
    await p.waitForSelector(".picture.open");
    await p.click(".dialog .dialog >> text=Abbrechen");
    await p.click(".dialog .dialog >> text=Fertig");
    // cards are part of the plan from now on
    await p.click(".dialog >> text=Fertig");
    await p.click(".exam li:has-text('Seite 1') [role=checkbox]");
    await p.waitForSelector(".exam li.done");
    await p.reload();
    await p.waitForSelector(".exam li.done:has-text('Seite 1')");
    await p.click(".exam-head");
    await p.click(".study-ways .send-way:has-text('Lernzettel')");
    await inEditor(p);
    const { s, i } = await page0(p);
    ok(s.length === 3 && s.filter((x) => x.kind === "highlighter").length === 1, `Striche: ${s.map((x) => x.kind)}`);
    ok(!i.some((x) => x.type === "tape") && i.some((x) => x.text === "Analysis · Seite 1") && i.some((x) => x.text === "Lernzettel Mathe"), "Beschriftung: " + i.map((x) => x.text));
    ok(Math.min(...s.flatMap((x) => x.points.map((q) => q[1]))) > 90, "liegt auf der Überschrift");
  },

  async "Lernen mit KI: Lernzettel, Karten, Probeklausur aus einem Ordner"(p) {
    const asked = [];
    await p.route("**/api/status", (r) => r.fulfill({ contentType: "application/json", body: '{"ai":true,"signedIn":true}' }));
    await p.route("**/api/ai/v1/messages*", (r) => {
      const body = r.request().postDataJSON();
      asked.push(body);
      const key = body.output_config.format.schema.required[0];
      const answer = {
        sections: { sections: [{ heading: "Ableitung", points: ["(xⁿ)' = n·xⁿ⁻¹", ...Array.from({ length: 8 }, () => "Lang. ".repeat(190))] }, { heading: "", points: [] }, "Unsinn"] },
        cards: { cards: [{ front: "Was ist f'?", back: "Die Steigung" }, { front: "", back: "x" }] },
        tasks: { tasks: [{ question: "Leite x² ab.", points: 20, solution: "2x" }, { question: "Leite x³ ab.", points: 40, solution: "3x²" }] },
      }[key];
      const ev = [
        { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: JSON.stringify(answer) } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
        { type: "message_stop" },
      ];
      return r.fulfill({ contentType: "text/event-stream", body: ev.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("") });
    });
    await p.reload();
    await newNotebook(p, "Ana");
    await drag(p, line(300, 200, 500, 200));
    await library(p);
    const tools = async () => {
      await p.click(".nb-card:has(.nb-title:text-is('Ana')) >> [aria-label=Optionen]");
      await p.click(".menu >> text=Lernen");
    };
    await tools();
    await p.click(".study-ai >> text=Karteikarten");
    await p.waitForSelector("text=1 neue Karte");
    await p.click(".study-ai >> text=Lernzettel");
    await inEditor(p);
    let all = await p.evaluate(() => window.__engine.pages.map((x) => (x.items ?? []).map((i) => ({ text: i.text, y: i.y, size: i.size }))));
    ok(all.length >= 3 && all[0][2].text === "Ableitung" && all.flat().every((i) => i.y < 800), "Lernzettel: " + JSON.stringify(all.map((x) => x.map((i) => [i.text.slice(0, 12), i.y]))));
    await library(p);
    await tools();
    await p.click(".study-ai >> text=Probeklausur");
    await p.waitForFunction(() => window.__engine?.pages.length === 3);
    all = await p.evaluate(() => window.__engine.pages.map((x) => (x.items ?? []).map((i) => i.text)));
    ok(all[0][1].endsWith("60 Punkte") && all[0].includes("Leite x² ab.") && all[1].includes("Leite x³ ab.") && all[2].includes("Lösungen") && all[2].includes("2x"), "Klausur: " + JSON.stringify(all));
    ok(asked.length === 3 && asked.every((b) => b.stream && b.messages[0].content.length === 2 && b.messages[0].content[0].type === "image"), "Anfragen");
    // what was made is not material again
    await library(p);
    await p.click(".nb-card:has-text('Lernzettel') >> [aria-label=Optionen]");
    ok(!(await p.locator(".menu >> text=/^Lernen$/").count()), "Lernzettel aus Lernzettel");
  },

  async "Manipulierte Sicherung macht die App nicht kaputt"(p, b) {
    await answer(p);
    const make = (name, h, tail = "") => {
      const j = Buffer.from(JSON.stringify(h));
      const l = Buffer.alloc(4);
      l.writeUInt32LE(j.length);
      fs.writeFileSync(file(name), Buffer.concat([Buffer.from("MEGANOT2"), l, j, Buffer.from(tail)]));
    };
    const page = (x) => ({ id: "p", notebookId: "n", width: 595, height: 842, template: "gibtsnicht", paper: "url(https://boese.example/x)", strokes: [], updatedAt: 1, ...x });
    make("boese.meganotes", {
      notebooks: [
        { id: "n", title: { x: 1 }, cover: "url(https://boese.example/y)", pageIds: ["p", "p", 7, "fehlt"], createdAt: "x", updatedAt: null, folderId: "a" },
        { id: "leer", title: "Leer", pageIds: "kein Array" },
        null,
      ],
      pages: [
        page({
          strokes: [{ id: "s", kind: "pen", color: "red;}", size: 1e9, points: [[1, 2, 3], "x", [null, 1], [1e300, 5, 0.5], [90, 90, 0.5]] }, { id: "t", points: 5 }, 3],
          items: [{ id: "i", type: "text", x: 10, y: 10, w: 200, text: "<img src=x onerror=window.boese=1>", size: "groß", color: 1 }, { id: "j", type: "image", x: 0, y: 0, w: 10, h: 10, fileId: "f" }, { type: "script" }],
          marks: "nein",
        }),
      ],
      folders: [{ id: "a", name: "A", parentId: "b" }, { id: "b", name: "B", parentId: "a" }],
      elements: [{ id: "e", strokes: null }],
      grades: [{ id: "g", title: "Mathe", scale: "schule", value: "x" }, { id: "h", title: "<b>Mathe", scale: "uni", value: 1e9, weight: -5, day: "gestern" }, 5],
      cards: [{ id: "c", notebookId: "n", front: "<script>window.boese=1</script>", back: 5, ease: "x", due: 0 }],
      audio: [{ id: "r", notebookId: "n" }],
      files: [{ id: "f", name: "x", type: "text/html", size: 5 }],
    }, "<b>x>");
    const outside = [];
    p.on("request", (r) => /boese/.test(r.url()) && outside.push(r.url()));
    await p.click("[aria-label=Einstellungen]");
    for (const [n, h] of [["a", null], ["b", { notebooks: [], files: [{ size: -5, id: "x" }] }], ["c", []]]) {
      make(n + ".meganotes", h);
      await pick(p, () => p.click("text=Sicherung einspielen"), n + ".meganotes");
      await p.waitForTimeout(150);
    }
    await pick(p, () => p.click("text=Sicherung einspielen"), "boese.meganotes");
    await p.waitForTimeout(600);
    await p.reload();
    await p.waitForSelector(".library");
    await p.locator("[aria-label='A öffnen'], [aria-label='B öffnen']").first().click(); // the circle is broken up
    if (!(await p.locator("[aria-label='Ohne Titel öffnen']").count())) await p.locator(".folder-btn").first().click();
    await p.locator("[aria-label='Ohne Titel öffnen']").first().click();
    await inEditor(p);
    await p.waitForFunction(() => window.__engine.cache.size > 0);
    const c = await page0(p);
    ok(c.s.length === 1 && c.s[0].points.length === 3 && c.i.length === 2, "falsch bereinigt: " + JSON.stringify(c).slice(0, 300));
    await p.click("[aria-label=Mehr]");
    await p.click(".menu >> text=Karteikarten");
    await p.waitForSelector(".card-list li");
    ok(!(await p.evaluate(() => window.boese)), "fremder Code lief");
    ok(!outside.length, "Anfrage nach außen: " + outside);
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
    await answer(p, (text) => void dialogs.push(text));
    await importPdfs(p, ["Blatt 10.pdf", "kaputt.pdf", "Blatt 2.pdf", "Blatt 1.pdf"]);
    await p.waitForFunction(() => document.querySelectorAll(".nb-card .nb-title").length >= 3);
    for (let i = 0; i < 50 && !dialogs.length; i++) await p.waitForTimeout(100);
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
    await p.waitForFunction(() => document.querySelector(".page-pill span")?.textContent.replace(/\s/g, "") === "137/201", null, { timeout: 4000 });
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

  async "Als Datei senden: ein PDF, das bei anderen wieder ein Heft ist"(p, b) {
    await importPdfs(p, ["Blatt 1.pdf"]);
    await inEditor(p);
    await drag(p, line(200, 200, 400, 260));
    await p.waitForTimeout(1000);
    const send = async (q, name) => {
      await q.click("[aria-label=Exportieren]");
      await q.click(".menu >> text=Heft senden");
      const share = await q.evaluate(() => fetch("./api/status").then((r) => r.json()).then((r) => !!r.share, () => false));
      ok((await q.locator(".send-way").count()) === (share ? 2 : 1), "Link nur mit Server");
      const [dl] = await Promise.all([q.waitForEvent("download"), q.click(".send-way:has-text('Datei')")]);
      await dl.saveAs(file(name));
    };
    await send(p, "geschickt.pdf");
    // for everyone else it is an ordinary PDF
    ok((await onPdf(b, "geschickt.pdf", async () => window.doc.numPages)) === 1, "kein lesbares PDF");
    const q = await (await b.newContext({ acceptDownloads: true })).newPage();
    await q.goto(BASE);
    await importPdfs(q, ["geschickt.pdf"]);
    await q.click(".dialog button:has-text('Öffnen')");
    await inEditor(q);
    eq((await page0(q)).s.length, 1, "Schrift ist nicht mehr änderbar");
    ok(await q.evaluate(() => !!window.__engine.pages[0].pdf), "PDF-Hintergrund fehlt");
    await drag(q, line(200, 400, 400, 460));
    await q.waitForTimeout(1000);
    await send(q, "retour.pdf");
    await library(p);
    await pick(p, () => p.click("button:has-text('PDF oder ZIP importieren')"), "retour.pdf");
    await p.click(".dialog button:has-text('zusammenführen')");
    await inEditor(p);
    eq((await page0(p)).s.length, 2, "nicht zusammengeführt");
    // for handing in: without anything hidden inside
    await exportAll(p, "abgabe.pdf");
    ok((await onPdf(b, "abgabe.pdf", async () => (await window.doc.getAttachments())?.size ?? 0)) === 0, "Abgabe enthält das Heft");
    ok((await onPdf(b, "geschickt.pdf", async () => (await window.doc.getAttachments())?.size ?? 0)) === 1, "Prüfung sieht Anhänge nicht");
    await q.context().close();
  },

  async "Manipulierte Hefte ändern nichts an den eigenen"(p) {
    await newNotebook(p, "Meins");
    await drag(p, line(200, 200, 400, 260));
    await p.waitForTimeout(1000);
    const mine = await p.evaluate(() => ({ page: window.__engine.pages[0].id, nb: window.__engine.pages[0].notebookId }));
    await library(p);
    const page = (id, more) => ({ id, notebookId: mine.nb, width: 600, height: 800, template: "blank", paper: "#fff", strokes: [], ...more });
    const evil = async (name, h) => {
      const json = Buffer.from(typeof h === "string" ? h : JSON.stringify({ app: "meganotes", format: 1, version: "v", seen: ["v"], files: [], ...h }));
      const len = Buffer.alloc(4);
      len.writeUInt32LE(json.length);
      const d = await PDFDocument.create();
      d.addPage([300, 400]);
      await d.attach(Buffer.concat([len, json]), "heft.meganotes");
      fs.writeFileSync(file(name), await d.save());
    };
    // steals the name of a page that belongs to another notebook
    await evil("fremd.pdf", { notebook: { id: "neu", title: "<img src=x onerror=alert(1)>", cover: "url(//x)", pageIds: [mine.page, "p2", "fehlt"] }, pages: [page(mine.page), page("p2", { strokes: [{ id: "s", points: { $f: [0, 9e9] } }, 5], items: [{ id: "i", type: "script" }], pdf: 7 })] });
    await pick(p, () => p.click("button:has-text('PDF oder ZIP importieren')"), "fremd.pdf");
    await p.click(".dialog button:has-text('Öffnen')");
    await inEditor(p);
    ok(await p.evaluate((id) => window.__engine.pages.length === 2 && !window.__engine.pages.some((x) => x.id === id), mine.page), "Seite überschrieben");
    await library(p);
    // broken ones are still ordinary PDFs
    for (const [i, h] of ["{", "null", '{"app":"meganotes","format":1}', { notebook: { id: "x", pageIds: ["a"] }, pages: [page("a", { pdf: { fileId: "gibtsnicht", pageIndex: 0 } })] }].entries()) {
      await evil(`kaputt${i}.pdf`, h);
      await pick(p, () => p.click("button:has-text('PDF oder ZIP importieren')"), `kaputt${i}.pdf`);
      await inEditor(p);
      ok(await p.evaluate(() => !!window.__engine.pages[0].pdf), "kein normaler Import: " + i);
      await library(p);
    }
    await p.click("[aria-label='Meins öffnen'] >> nth=0");
    await inEditor(p);
    eq((await page0(p)).s.length, 1, "eigenes Heft verändert");
  },

  async "Sicherung auf ein leeres Gerät übertragen"(p, b) {
    await importPdfs(p, "gedreht.pdf");
    await inEditor(p);
    await p.evaluate(() => {
      const e = window.__engine;
      e.change(e.pages[1].id, { strokes: [{ id: "s", kind: "pen", pen: "fountain", color: "#000000", size: 2, points: [[10, 10, 0.5], [90, 90, 0.5]] }] });
    });
    await library(p);
    // things that are not pages must travel along, too
    await p.evaluate(
      () =>
        new Promise((res, rej) => {
          indexedDB.open("meganotes").onsuccess = (e) => {
            const tx = e.target.result.transaction(["notebooks", "elements", "audio", "cards"], "readwrite");
            tx.objectStore("notebooks").getAll().onsuccess = (x) => {
              const notebookId = x.target.result[0].id;
              tx.objectStore("elements").put({ id: "e", name: "E", createdAt: 1, strokes: [{ id: "q", kind: "pen", color: "#000000", size: 2, points: [[1, 1, 0.5], [9, 9, 0.5]] }], items: [], bbox: { x: 0, y: 0, w: 10, h: 10 } });
              tx.objectStore("elements").put({ id: "v", name: "V", createdAt: 0, strokes: [], items: [], bbox: { x: 0, y: 0, w: 400, h: 500 }, sheet: { fileId: "vf", width: 400, height: 500 } });
              tx.objectStore("audio").put({ id: "a", notebookId, name: "A", startedAt: 5, duration: 9, type: "audio/webm", data: new Blob(["ton"], { type: "audio/webm" }) });
              tx.objectStore("cards").put({ id: "c", notebookId, front: "F", back: "B", image: new Blob(["bild"], { type: "image/png" }), imageSide: "back", createdAt: 1, due: 1, interval: 2, ease: 2, reps: 3 });
            };
            tx.oncomplete = () => res();
            tx.onerror = () => rej(tx.error);
          };
        }),
    );
    await p.click("[aria-label=Einstellungen]");
    await p.evaluate(async () => (await window.__sync.db()).put("grades", { id: "g1", title: "Bio", folderId: null, scale: "schule", value: 2.3, weight: 2, name: "Ex", day: "2026-01-01", createdAt: 1 }));
    await p.click("text=Sicherung erstellen");
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click("text=Sicherung speichern")]);
    await dl.saveAs(file("b.meganotes"));
    const whole = fs.readFileSync(file("b.meganotes"));
    fs.writeFileSync(file("halb.meganotes"), whole.subarray(0, -50));
    // a page that claims more points than there are
    const bad = Buffer.from(whole);
    const at = bad.indexOf('"points":');
    ok(at > 0, "keine Seite in der Sicherung");
    bad.write("9", at + 9);
    fs.writeFileSync(file("kaputt.meganotes"), bad);
    const ink = (p) => p.evaluate(async () => { const l = await (await window.__sync.db()).getAll("pages"); return JSON.stringify(l.map((x) => [x.id, x.width, x.items ?? [], x.strokes.map((s) => [s.id, s.kind, s.pen, s.color, s.size, [...s.points]])]).sort()); });
    const inkBefore = await ink(p);
    const ctx = await b.newContext();
    const q = await ctx.newPage();
    const msgs = [];
    await answer(q, (text) => void msgs.push(text));
    await q.goto(BASE);
    await q.click("[aria-label=Einstellungen]");
    await pick(q, () => q.click("text=Sicherung einspielen"), "halb.meganotes");
    await q.waitForTimeout(400);
    ok(msgs.some((m) => m.includes("keine vollständige")), "abgeschnittene Sicherung angenommen");
    msgs.length = 0;
    await pick(q, () => q.click("text=Sicherung einspielen"), "kaputt.meganotes");
    await q.waitForTimeout(400);
    eq([msgs.at(-1).includes("keine vollständige"), await ink(q)], [true, "[]"], "kaputte Seite");
    await pick(q, () => q.click("text=Sicherung einspielen"), "b.meganotes");
    await q.waitForSelector("[aria-label='gedreht öffnen']");
    eq(await ink(q), inkBefore, "Schrift nach dem Übertragen");
    await q.click("[aria-label='gedreht öffnen']");
    await inEditor(q);
    ok((await q.evaluate(() => window.__engine.pages[1].strokes.length)) === 1, "Striche fehlen");
    eq(await q.evaluate(async () => (await window.__sync.db()).getAll("grades").then((l) => l.map((g) => [g.title, g.value, g.weight, g.name, g.day]))), [["Bio", 2.3, 2, "Ex", "2026-01-01"]], "Noten");
    await q.waitForFunction(() => window.__engine.cache.size > 0);
    const more = await q.evaluate(async () => {
      const d = await new Promise((r) => (indexedDB.open("meganotes").onsuccess = (e) => r(e.target.result)));
      const all = (s) => new Promise((r) => (d.transaction(s).objectStore(s).getAll().onsuccess = (e) => r(e.target.result)));
      const [e, a, c] = [await all("elements"), await all("audio"), await all("cards")];
      return [e.find((x) => x.id === "e")?.strokes.length, Object.values(e.find((x) => x.id === "v")?.sheet ?? {}).join("/"), await a[0]?.data.text(), a[0]?.data.type, await c[0]?.image.text(), c[0]?.imageSide, c[0]?.interval].join();
    });
    ok(more === "1,vf/400/500,ton,audio/webm,bild,back,2", "Elemente, Ton oder Karten fehlen: " + more);
    await ctx.close();
  },

  async "Die nächste Seite wartet schon, gespeichert wird sie erst mit Inhalt"(p) {
    await newNotebook(p, "Fluss", "Kariert", "Kariert");
    const state = () =>
      p.evaluate(async () => {
        const e = window.__engine;
        const d = await new Promise((r) => (indexedDB.open("meganotes").onsuccess = (x) => r(x.target.result)));
        const all = (s) => new Promise((r) => (d.transaction(s).objectStore(s).getAll().onsuccess = (x) => r(x.target.result)));
        const nb = (await all("notebooks"))[0];
        const stored = await all("pages");
        d.close();
        return { pages: e.pages.map((x) => x.strokes.length), spare: e.spare && `${e.spare.template} ${e.spare.strokes.length}`, nb: nb.pageIds.length, stored: stored.length, same: nb.pageIds.join() === e.pages.map((x) => x.id).join() };
      });
    const pill = () => p.evaluate(() => document.querySelector(".page-pill span").textContent.replace(/\s/g, ""));
    const pen = (i, dy = 0) =>
      p.evaluate(
        ([i, dy]) => {
          const e = window.__engine;
          e.scrollToPage(i);
          const id = [...e.pages, e.spare][i].id;
          const r = e.pageScreenRect(id);
          const el = document.querySelectorAll(".canvas-host canvas")[1];
          const box = el.getBoundingClientRect();
          const ev = (t, x) => el.dispatchEvent(new PointerEvent("pointer" + t, { pointerId: 7, pointerType: "pen", pressure: 0.5, buttons: 1, clientX: box.left + r.x + 120 + x, clientY: box.top + r.y + 150 + dy, bubbles: true, cancelable: true }));
          ev("down", 0);
          for (let k = 1; k < 15; k++) ev("move", k * 6);
          ev("up", 90);
        },
        [i, dy],
      );
    eq(await state(), { pages: [0], spare: "grid 0", nb: 1, stored: 1, same: true }, "neues Heft");
    await pen(0);
    await p.waitForTimeout(1000);
    eq(await state(), { pages: [1], spare: "grid 0", nb: 1, stored: 1, same: true }, "Seite 1 beschrieben");
    // write on without ever adding a page
    await pen(1);
    await pen(1, 40);
    await pen(2);
    await p.waitForTimeout(1200);
    eq(await state(), { pages: [1, 2, 1], spare: "grid 0", nb: 3, stored: 3, same: true }, "weitergeschrieben");
    ok((await pill()) === "3/4", "Anzeige: " + (await pill()));
    ok((await p.locator(".page-item").count()) === 4, "Seitenleiste zeigt die wartende Seite nicht");
    // look at the empty one, choose other paper for it: now it counts
    await p.click("[aria-label='Nächste leere Seite']");
    await p.waitForFunction(() => window.__engine.currentIndex() === 3);
    ok((await pill()) === "4/4", "Anzeige auf der leeren Seite: " + (await pill()));
    eq((await state()).nb, 3, "nur angesehen, trotzdem gespeichert");
    await p.click("[aria-label=Mehr]");
    ok((await p.locator(".menu >> text=Seite löschen").count()) === 0, "leere Seite lässt sich löschen");
    await p.click(".menu >> text=Papier & Vorlage");
    await p.click(".tpl-pop .tpl-groups >> text=Schreiben");
    await p.click('.tpl-pop .tpl >> text="Liniert"');
    await p.keyboard.press("Escape");
    await p.waitForTimeout(500);
    let s = await state();
    ok(s.nb === 4 && s.spare === "lined-plain 0" && s.same, "Papier der leeren Seite: " + JSON.stringify(s));
    // undo takes the stroke away, reading mode the spare page
    await pen(4);
    await p.keyboard.press("Control+z");
    await p.waitForTimeout(1000);
    s = await state();
    ok(s.pages.join() === "1,2,1,0,0" && s.same, "Rückgängig: " + JSON.stringify(s));
    await p.click("[aria-label=Lesemodus]");
    ok((await state()).spare === null, "leere Seite im Lesemodus");
    await p.click("[aria-label=Lesemodus]");
    // the teacher's arrow keeps going, and what is there survives a restart
    await p.click("[aria-label=Lehrermodus]");
    for (let i = 0; i < 2; i++) await p.click("[aria-label='Nächste Seite']");
    ok((await p.evaluate(() => window.__engine.currentIndex())) === 6, "Pfeil im Lehrermodus bleibt stehen");
    await p.click("text=Beenden");
    await p.waitForTimeout(1200);
    s = await state();
    ok(s.nb === 6 && s.same, "nach dem Blättern: " + JSON.stringify(s));
    await exportAll(p, "fluss.pdf");
    const n = (await PDFDocument.load(fs.readFileSync(file("fluss.pdf")))).getPageCount();
    ok(n === 6, "Export mit " + n + " Seiten");
    await library(p);
    await p.waitForSelector("text=6 Seiten");
  },

  async "Nur Ordner, und Fenster gehen beim Danebentippen nicht zu"(p) {
    ok((await p.locator("text=/Modul/").count()) === 0, "es gibt noch Module");
    await p.click("text=Ersten Ordner anlegen");
    await p.fill("[placeholder='z. B. Analysis 1']", "Lineare Algebra");
    for (const [x, y] of [[20, 20], [1100, 700], [590, 800]]) await p.mouse.click(x, y);
    ok((await p.inputValue("[placeholder='z. B. Analysis 1']")) === "Lineare Algebra", "Eingabe verloren");
    await p.click("text=Abbrechen");
    ok((await p.locator(".dialog").count()) === 0, "Abbrechen schließt nicht");
    await p.click("text=Ersten Ordner anlegen");
    await p.fill("[placeholder='z. B. Analysis 1']", "Lineare Algebra");
    await p.click("text=Erstellen");
    await p.waitForSelector("h1:has-text('Lineare Algebra')");
    await p.click(".lib-quick >> text=Notizbuch");
    await p.fill("input[placeholder=Titel]", "Übungen");
    await p.mouse.click(20, 400);
    await p.click("text=Erstellen");
    await p.waitForFunction(() => window.__engine?.pages.length > 0);
    await library(p);
    // a module from an older version is simply a folder
    await p.evaluate(async () => {
      const d = await new Promise((r) => (indexedDB.open("meganotes").onsuccess = (e) => r(e.target.result)));
      await new Promise((r) => (d.transaction("folders", "readwrite").objectStore("folders").put({ id: "alt", name: "Altes Modell", kind: "module", createdAt: 1, parentId: null }).onsuccess = r));
      d.close();
      sessionStorage.clear();
    });
    await p.reload();
    await p.waitForSelector("text=Altes Modell");
    await p.waitForSelector("text=1 Heft");
    ok((await p.locator("text=/Modul/").count()) === 0, "alte Module heißen noch so");
  },

  async "Seitenanzeige: hinter dem Strich stehen immer alle Blätter, auch das leere am Ende"(p) {
    await newNotebook(p, "Zählen", "Liniert");
    const pill = (want, msg) =>
      p.waitForFunction((w) => document.querySelector(".page-pill span").textContent.replace(/\s/g, "") === w, want, { timeout: 4000 }).catch(async () => ok(false, `${msg}: ${await p.textContent(".page-pill span")} statt ${want}`));
    const write = async (i) => {
      await p.evaluate((i) => window.__engine.scrollToPage(i), i);
      await p.waitForTimeout(80);
      const r = await p.evaluate((i) => window.__engine.pageScreenRect([...window.__engine.pages, window.__engine.spare][i].id), i);
      await drag(p, line(r.x + 120, r.y + 90, r.x + 260, r.y + 120));
    };
    await pill("1/2", "neues Heft");
    await write(0);
    await write(1);
    await pill("2/3", "zwei beschrieben");
    // just looking never changes how many there are
    await p.mouse.move(590, 500);
    const wheel = async (d) => {
      for (let i = 0; i < 14; i++) await p.mouse.wheel(0, d);
      await p.waitForTimeout(150);
    };
    await wheel(400);
    await pill("3/3", "ganz unten");
    await p.evaluate(() => window.__engine.scrollToPage(1));
    await pill("2/3", "zurück auf der zweiten");
    await wheel(-400);
    await pill("1/3", "ganz oben");
    // the arrow keys reach the empty one, too
    await p.keyboard.press("PageDown");
    await pill("2/3", "Taste");
    await p.keyboard.press("PageDown");
    await pill("3/3", "Taste zur leeren Seite");
    await write(2);
    await pill("3/4", "letzte Seite beschrieben");
    // the teacher's bar says the same
    await p.click("[aria-label=Lehrermodus]");
    ok(/3\s*\/\s*4/.test(await p.textContent(".teacher-bar")), "Lehrerleiste: " + (await p.textContent(".teacher-bar")));
    await p.click("text=Beenden");
    // without the empty one there are only three
    await p.click("[aria-label=Lesemodus]");
    await pill("3/3", "Lesemodus");
  },

  async "Die Seite bleibt dieselbe, wenn das Fenster schmaler wird oder mehrere Seiten hineinpassen"(p) {
    await newNotebook(p, "Stehen bleiben");
    for (const i of [0, 1, 2]) {
      await p.evaluate((i) => window.__engine.scrollToPage(i), i);
      await p.waitForTimeout(60);
      const r = await p.evaluate((i) => window.__engine.pageScreenRect([...window.__engine.pages, window.__engine.spare][i].id), i);
      await drag(p, line(r.x + 120, r.y + 90, r.x + 260, r.y + 120));
    }
    const at = () => p.evaluate(() => window.__engine.currentIndex());
    await p.evaluate(() => window.__engine.scrollToPage(1));
    eq(await at(), 1, "angesprungen");
    for (const [w, h] of [[390, 800], [1180, 820], [820, 1180], [390, 800]]) {
      await p.setViewportSize({ width: w, height: h });
      await p.waitForTimeout(250);
      eq(await at(), 1, `bei ${w} x ${h}`);
    }
    await p.click("[aria-label=Seitenübersicht]");
    await p.waitForTimeout(350);
    eq(await at(), 1, "Seitenübersicht offen");
    eq(await p.evaluate(() => [...document.querySelectorAll(".page-pill span")].map((x) => x.textContent.replace(/\s/g, ""))), ["2/4"], "Anzeige");
  },

  async "Tasten wirken nur auf das oberste Fenster"(p) {
    await newNotebook(p, "Tasten");
    await drag(p, line(300, 200, 500, 260));
    await p.click("[aria-label=Lasso]");
    await p.keyboard.press("Control+a");
    await p.waitForFunction(() => window.__engine.selection);
    const ink = () => p.evaluate(() => window.__engine.pages[0].strokes.length);
    await p.click("[aria-label=Mehr]");
    await p.keyboard.press("Backspace");
    eq(await ink(), 1, "unter dem Menü gelöscht");
    await p.click(".menu >> text=Lernmethoden");
    await p.waitForSelector(".dialog");
    await p.keyboard.press("Delete");
    await p.keyboard.press("Control+z");
    eq(await ink(), 1, "unter dem Fenster gelöscht");
    await p.click(".dialog >> text=Fertig");
    // one Escape, one window
    await p.click(".page-sidebar >> text=Übersicht").catch(async () => (await p.click("[aria-label=Seitenübersicht]"), await p.click(".page-sidebar >> text=Übersicht")));
    await p.click(".grid-head >> text=Auswählen");
    await p.click(".grid-page");
    await p.click(".grid-bar >> text=Teilen");
    await p.waitForSelector(".menu");
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.querySelector(".menu"));
    ok(await p.locator(".grid-view").count(), "Escape schließt Menü und Übersicht zugleich");
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => !document.querySelector(".grid-view"));
  },

  async "Der Rechner bleibt im Bild, auch wenn das iPad gedreht wird"(p) {
    await newNotebook(p, "Drehen");
    await p.click("[aria-label=Einfügen]");
    await p.click(".menu >> text=Rechner");
    const box = () => p.evaluate(() => (({ left, top, right }) => ({ left, top, right }))(document.querySelector(".calc").getBoundingClientRect()));
    const head = await p.locator(".calc header .spacer").boundingBox();
    const from = [head.x + head.width / 2, head.y + 10];
    await stroke(p, [from, [1160, 500], [1175, 790]]);
    ok((await box()).left > 700, "lässt sich nicht verschieben: " + JSON.stringify(await box()));
    await p.setViewportSize({ width: 700, height: 560 });
    await p.waitForTimeout(200);
    const b = await box();
    ok(b.left >= 0 && b.right <= 700 && b.top < 505, "nicht mehr im Bild: " + JSON.stringify(b));
  },

  async "Bibliothek: Kleinigkeiten in Karten und Menüs"(p) {
    await newNotebook(p, "Alt");
    await library(p);
    const put = (store, rows) =>
      p.evaluate(
        async ([store, rows]) => {
          const d = await new Promise((r) => (indexedDB.open("meganotes").onsuccess = (e) => r(e.target.result)));
          const s = d.transaction(store, "readwrite").objectStore(store);
          const all = await new Promise((r) => (s.getAll().onsuccess = (e) => r(e.target.result)));
          const ago = (n) => Date.now() - n * 86400000;
          for (const x of rows) {
            const { days, binned, ...rest } = x;
            await new Promise((r) => (s.put({ ...all[0], ...rest, ...(days ? { createdAt: ago(days), updatedAt: ago(days) } : {}), ...(binned ? { trashedAt: ago(binned) } : {}) }).onsuccess = r));
          }
          d.close();
        },
        [store, rows],
      );
    await put("notebooks", [{ days: 20 }, { id: "x", title: "Fast weg", binned: 29.5 }, { id: "y", title: "Lange her", days: 500 }]);
    await put("folders", [{ id: "o", name: "Einziger", createdAt: 1, parentId: null }]);
    await p.reload();
    await p.waitForSelector("text=Einziger");
    // a date needs its year only where one could mix it up; otherwise the number of pages has no room
    const meta = (t) => p.locator(".nb-card", { hasText: t }).locator(".nb-date").textContent();
    ok(!/20\d\d/.test(await meta("Alt")) && (await meta("Alt")).includes("1 Seite"), "Datum: " + (await meta("Alt")));
    ok(/20\d\d/.test(await meta("Lange her")), "Jahr fehlt: " + (await meta("Lange her")));
    // a folder that can't go anywhere doesn't offer it
    await p.click("[aria-label=Ordner-Optionen]");
    ok((await p.locator(".menu >> text=Umbenennen").count()) === 1 && !(await p.locator(".menu >> text=Verschieben nach").count()), "leeres Menü zum Verschieben");
    await p.keyboard.press("Escape");
    // straight to what one wants to do
    await p.click("text=Jetzt sichern");
    await p.waitForFunction(() => {
      const r = [...document.querySelectorAll(".dialog h3")].find((x) => x.textContent === "Sicherung")?.getBoundingClientRect();
      return r && r.top > 0 && r.bottom < innerHeight;
    });
    await p.keyboard.press("Escape");
    await p.click("text=/Papierkorb \\(1\\)/");
    ok((await meta("Fast weg")) === "wird in 1 Tag gelöscht", "Einzahl: " + (await meta("Fast weg")));
  },

  async "Lernuhr: kurze Zeiten gehen in Einerschritten"(p) {
    await p.click("[aria-label=Lernuhr]");
    await p.click(".clock-pop >> text=Eigener");
    const rest = () => p.locator(".clock-pop .stepper", { hasText: "Pause" }).locator("b").textContent();
    eq(await rest(), "5", "am Anfang");
    await p.click("[aria-label='Pause kürzer']");
    eq(await rest(), "4", "kürzer");
    await p.click("[aria-label='Pause länger']");
    await p.click("[aria-label='Pause länger']");
    eq(await rest(), "10", "länger");
  },

  async "Startet nach dem ersten Besuch ohne Internet"(p, b) {
    await newNotebook(p, "Offline-Heft");
    // (waitForFunction doesn't wait for async conditions, so poll by hand)
    let ready = false;
    for (let i = 0; i < 50 && !ready; i++) {
      ready = await p.evaluate(async () => {
        const keys = (await (await caches.open("meganotes-v3")).keys()).map((r) => r.url);
        return ["pdf.worker", ".css", "index.html", "jsQR", "make-"].every((x) => keys.some((u) => u.includes(x))) && keys.some((u) => /index-.*\.js/.test(u));
      });
      if (!ready) await p.waitForTimeout(200);
    }
    ok(ready, "App wurde nicht für offline gespeichert");
    await p.context().setOffline(true);
    await p.goto(BASE);
    await p.waitForSelector("text=Offline-Heft", { timeout: 8000 });
  },
};

/** A time zone where it is noon: a day of learning begins at 4, so what began 25 minutes ago can belong to yesterday. */
const noon = () => {
  const ahead = 12 - new Date().getUTCHours();
  return ahead ? `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}` : "UTC"; // the signs are the other way round there
};
(async () => {
  await fixtures();
  const safari = process.env.BROWSER === "webkit";
  // WebKit only stores files in a profile on disk, like the installed app
  const browser = safari
    ? {
        // requests that a service worker answers can't be mocked there
        newContext: (o) => playwright.webkit.launchPersistentContext(fs.mkdtempSync(path.join(tmp, "profil-")), { serviceWorkers: "block", ...o }),
        async newPage(o) {
          const c = await this.newContext(o);
          const p = await c.newPage();
          p.close = () => c.close();
          return p;
        },
        close: async () => {},
      }
    : await playwright.chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  let failed = 0;
  const queue = Object.entries(tests).filter(([n]) => n.includes(process.argv[3] || "") && !(safari && /^Tonaufnahme/.test(n))); // no microphone there
  const worker = async () => {
    for (let t; (t = queue.shift()); ) {
      const [name, fn] = t;
      const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, acceptDownloads: true, ...(/ohne Internet/.test(name) ? { serviceWorkers: "allow" } : {}), ...(/^Garten: laufende/.test(name) ? { timezoneId: noon() } : {}) });
      const p = await ctx.newPage();
      p.setDefaultTimeout(12000);
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      p.expected = (...m) => m.forEach((x) => ok(errors.some((e) => e.endsWith(x)) && errors.splice(errors.findIndex((e) => e.endsWith(x)), 1), "Fehler blieb aus: " + x));
      try {
        await p.goto(BASE);
        await p.waitForSelector(".library");
        await fn(p, browser);
        ok(!(await p.locator(".crash").count()), "App abgestürzt");
        ok(!errors.length, "Fehler in der Seite: " + errors.join("; "));
        console.log("✓", name);
      } catch (e) {
        failed++;
        console.log("✗", name, "\n   ", String(e.message).split("\n").slice(0, 4).join("\n    "), errors.length ? "\n    Seite: " + errors.slice(0, 3).join("; ") : "", "\n   ", /smoke\.cjs:\d+/.exec(String(e.stack).split("\n").filter((l) => /smoke\.cjs:/.test(l))[0] ?? "")?.[0] ?? "");
      }
      await ctx.close();
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.AT_ONCE ?? 3) }, worker));
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})();
