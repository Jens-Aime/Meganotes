// Walks through every screen with a school year of notes, takes a picture of each one and prints
// what a person would notice: cut off text, covered or tiny buttons, things sticking out.
//   npm run build   then, in web/:   node tests/rundgang.cjs [folder for the pictures]
//   W=820 H=1180 DARK=1 TAG=hoch   another size, dark, name of the pictures
//   ONLY='^(lernen|freunde)'       only some of the steps
//   BROWSER=chromium               default is webkit, the engine of the iPad
// Look at the pictures, too: most mistakes are only seen there. Known and fine: "KLEIN" on links
// (their hit area is bigger than they look) and the two buttons in the closed part of the settings.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const playwright = require("playwright");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mega-tour-"));
const OUT = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), "rundgang"));
const W = +(process.env.W ?? 1180),
  H = +(process.env.H ?? 820),
  T = process.env.TAG ?? "quer",
  O = path.join(OUT, T + "-");
const CODE = "rundgang-code-lang";

/** Runs in the page: what looks wrong right now? */
const look = () => {
  const out = [];
  const W = innerWidth,
    H = innerHeight;
  const name = (e) => `${e.tagName.toLowerCase()}.${(e.className?.baseVal ?? e.className ?? "").toString().trim().split(/\s+/).slice(0, 2).join(".")}`;
  const label = (e) => (e.getAttribute("aria-label") || e.textContent || e.placeholder || "").trim().slice(0, 30);
  const shown = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (let x = e; x; x = x.parentElement) {
      const c = getComputedStyle(x);
      if (c.visibility === "hidden" || c.display === "none" || +c.opacity < 0.05) return false;
    }
    return true;
  };
  const scrolls = (e) => {
    for (let x = e.parentElement; x; x = x.parentElement) {
      const c = getComputedStyle(x);
      if (/(auto|scroll|hidden|clip)/.test(c.overflowX + c.overflowY)) return x;
    }
    return null;
  };
  const layers = [...document.querySelectorAll("[role=dialog], .dialog, .popover, .menu, .question")].filter(shown);
  const top = layers.at(-1);
  const bad = /\bundefined\b|\bNaN\b|\[object |Invalid Date|\bnull\b|\$\{/;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const t = walk.currentNode;
    if (bad.test(t.data) && t.parentElement && shown(t.parentElement)) out.push(["TEXT", name(t.parentElement), t.data.slice(0, 60)]);
  }
  if (document.documentElement.scrollWidth > W + 1) out.push(["SEITE BREITER", "", String(document.documentElement.scrollWidth)]);
  for (const e of document.querySelectorAll("button, a[href], input, select, textarea, [role=button]")) {
    if (!shown(e) || e.type === "file") continue;
    const r = e.getBoundingClientRect();
    const s = scrolls(e);
    if (!label(e) && !e.labels?.length && !e.title) out.push(["OHNE NAMEN", name(e), e.outerHTML.slice(0, 90)]);
    const fixed = !s || s === document.body || s === document.documentElement;
    if (fixed && (r.left < -1 || r.right > W + 1)) out.push(["RAGT HERAUS", name(e), label(e)]);
    if (e.tagName === "BUTTON" && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflow !== "visible" && getComputedStyle(e).textOverflow !== "ellipsis")
      out.push(["KNOPF ABGESCHNITTEN", name(e), label(e)]);
    const small = Math.min(r.width, r.height);
    if (e.type !== "checkbox" && e.type !== "range" && e.type !== "radio" && small < 24 && !e.closest(".cal, .calendar"))
      out.push(["KLEIN", name(e), label(e) + " " + Math.round(r.width) + "x" + Math.round(r.height)]);
    if (top && !top.contains(e)) continue;
    if (e.disabled) continue;
    const x = r.left + r.width / 2,
      y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > W || y > H) continue;
    if (s) {
      const q = s.getBoundingClientRect();
      if (x < q.left || x > q.right || y < q.top || y > q.bottom) continue;
    }
    const at = document.elementFromPoint(x, y);
    if (at && at !== e && !e.contains(at) && !at.contains(e) && !(e.labels && [...e.labels].some((l) => l.contains(at)))) out.push(["VERDECKT", name(e), label(e) + " von " + name(at)]);
  }
  for (const e of document.querySelectorAll("h1,h2,h3,b,small,span,p,li,label,td,th")) {
    if (e.children.length || !e.textContent.trim() || !shown(e)) continue;
    const c = getComputedStyle(e);
    if (/(hidden|clip)/.test(c.overflowX) && e.scrollWidth > e.clientWidth + 1 && c.textOverflow !== "ellipsis") out.push(["TEXT ABGESCHNITTEN", name(e), e.textContent.slice(0, 40)]);
    if (parseFloat(c.fontSize) < 10.5) out.push(["SCHRIFT WINZIG", name(e), c.fontSize + " " + e.textContent.slice(0, 20)]);
    const p = e.closest("button, .panel, .dialog, li");
    if (p) {
      const a = e.getBoundingClientRect(),
        q = p.getBoundingClientRect();
      if (a.right > q.right + 3 || a.left < q.left - 3) {
        const s = scrolls(e);
        if (!s || !p.contains(s)) out.push(["TEXT RAGT HERAUS", name(e) + " in " + name(p), e.textContent.slice(0, 40)]);
      }
    }
  }
  // children that stick out of a grid or overlap the next one below
  for (const g of document.querySelectorAll("*")) {
    const c = getComputedStyle(g);
    if (!/^(inline-)?(grid|flex)$/.test(c.display) || !shown(g) || g.closest("svg")) continue;
    const q = g.getBoundingClientRect();
    if (!/visible/.test(c.overflowX)) continue;
    for (const k of g.children) {
      if (!shown(k)) continue;
      const kc = getComputedStyle(k);
      if (/absolute|fixed|sticky/.test(kc.position)) continue;
      const r = k.getBoundingClientRect();
      if (r.right > q.right + 4 || r.bottom > q.bottom + 6 || r.left < q.left - 14) {
        out.push(["KIND RAGT HERAUS", name(g) + " > " + name(k), Math.round(r.right - q.right) + "/" + Math.round(r.bottom - q.bottom) + " " + label(k)]);
        break;
      }
    }
  }
  return out;
};

/** Runs in the page: five folders, twelve notebooks, tasks, exams, grades, cards, weeks of learning. */
const seed = async (big = 60) => {
  const d = await window.__sync.db();
  let q = 7;
  const R = () => (q = (q * 16807) % 2147483647) / 2147483647;
  const DAY = 864e5,
    now = Date.now();
  const word = (x, y, len, color, size) => {
    const out = [];
    let cx = x;
    const pts = [];
    const n = Math.max(6, Math.round(len / 1.3));
    const f = 0.55 + R() * 0.3;
    for (let i = 0; i < n; i++) {
      const t = i * f;
      pts.push([cx + Math.sin(t) * 2.2, y + Math.cos(t * 1.02) * (3.2 + 1.6 * Math.sin(i / 7 + x)), 0.35 + 0.35 * Math.abs(Math.sin(t / 2))]);
      cx += 1.3;
    }
    out.push({ id: "s" + Math.floor(R() * 1e12), kind: "pen", pen: "fountain", color, size, points: pts, updatedAt: 1 });
    return out;
  };
  const written = (lines, w) => {
    const st = [];
    for (let l = 0; l < lines; l++) {
      const y = 78 + l * 24;
      if (l % 9 === 0) {
        st.push(...word(56, y, 60 + R() * 90, "#1f5fd0", 2.4));
        st.push({
          id: "h" + l + R(),
          kind: "pen",
          color: "#c0504d",
          size: 1.6,
          points: [
            [56, y + 8, 0.5],
            [120, y + 8.6, 0.5],
            [190, y + 8, 0.5],
          ],
        });
        continue;
      }
      let x = 56;
      while (x < w - 90) {
        const len = 14 + R() * 42;
        st.push(...word(x, y, len, "#1d1d1f", 1.9));
        x += len + 9;
      }
      if (l % 7 === 3)
        st.push({
          id: "m" + l + R(),
          kind: "highlighter",
          color: "#ffd84d",
          size: 14,
          points: [
            [60, y, 0.5],
            [170, y, 0.5],
          ],
        });
    }
    return st;
  };
  const F = [
    ["f1", "Mathematik", "#7f95d6"],
    ["f2", "Biologie", "#5aa38a"],
    ["f3", "Geschichte und Politik", "#d98b5f"],
    ["f4", "Englisch", "#c96f8f"],
    ["f5", "Nachhilfe", "#9a82cf"],
  ];
  for (const [i, [id, name, color]] of F.entries()) await d.put("folders", { id, name, color, createdAt: now - 90 * DAY + i, parentId: null });
  const N = [
    ["Analysis II – Mitschrift", "f1", big, "grid"],
    ["Lineare Algebra", "f1", 9, "grid"],
    ["Übungsblätter Wahrscheinlichkeitsrechnung", "f1", 4, "blank"],
    ["Zellbiologie", "f2", 6, "lined"],
    ["Weimarer Republik", "f3", 5, "lined"],
    ["Vocabulary", "f4", 3, "lined"],
    ["Schüler: Bruchrechnen", "f5", 4, "grid"],
    ["Notizen", null, 2, "dotted"],
    ["Einkauf & Ideen", null, 1, "lined"],
    ["Seminararbeit Funktionalanalysis Entwurf", null, 7, "lined"],
    ["Klausur-Zusammenfassung", null, 3, "blank"],
    ["Tagebuch", null, 12, "lined"],
  ];
  const C = ["#2f4b7c", "#c0504d", "#3f8f6b", "#d9a43a", "#7a4f9a", "#3a3a3a", "#5aa3c8", "#e07a5f"];
  for (const [i, [title, folderId, n, template]] of N.entries()) {
    const ids = [];
    for (let k = 0; k < n; k++) {
      const id = `n${i}p${k}`;
      ids.push(id);
      const items = k === 0 ? [{ id: "t" + i, type: "text", x: 56, y: 30, w: 400, text: title, size: 20, color: "#1d1d1f", bold: true }] : [];
      await d.put("pages", {
        id,
        notebookId: "n" + i,
        width: 595.28,
        height: 841.89,
        template,
        paper: "#ffffff",
        strokes: written(k === n - 1 && n > 1 ? 11 : 30, 595),
        items,
        updatedAt: now - i * DAY,
        ...(k === 2 ? { bookmark: "Wichtig" } : {}),
      });
    }
    await d.put("notebooks", {
      id: "n" + i,
      title,
      cover: C[i % 8],
      pageIds: ids,
      createdAt: now - (40 - i) * DAY,
      updatedAt: now - i * 1.7 * DAY,
      openedAt: now - i * 1.7 * DAY,
      folderId,
      favorite: i === 0 || i === 3,
      lastPage: 0,
    });
  }
  const day = (o) => new Date(now + o * DAY).toLocaleDateString("sv-SE");
  for (const [i, [t, o, f, done]] of [
    ["Übungsblatt 9 abgeben", 1, "f1"],
    ["Vokabeln Unit 5", 0, "f4"],
    ["Referat vorbereiten: Ursachen der Inflation 1923", 6, "f3"],
    ["Zeichnung Zelle fertig", -2, "f2"],
    ["Buch zurückgeben", null, null],
    ["Protokoll", -1, "f2", 1],
  ].entries())
    await d.put("todos", { id: "td" + i, title: t, day: o === null ? null : day(o), folderId: f, doneAt: done ? now : null, createdAt: now - i });
  for (const [i, [t, o, f, tp]] of [
    ["Analysis-Klausur", 12, "f1", "Folgen\nReihen\nTaylorentwicklung\nMehrfachintegrale"],
    ["Bio-Test", 5, "f2", "Zellatmung\nMitose"],
  ].entries())
    await d.put("exams", {
      id: "e" + i,
      title: t,
      day: day(o),
      folderIds: [f],
      notebookIds: [],
      topics: tp,
      plan: [0, 1, 2, 3].map((k) => ({ id: `e${i}s${k}`, day: day(k * 2), kind: ["pages", "cards", "repeat", "test"][k], notebookId: i ? "n3" : "n0", from: 0, to: 3, done: k === 0 && !i })),
      createdAt: now,
    });
  for (const [i, [w, a, z, t, r, f]] of [
    [1, "08:15", "09:45", "Analysis II", "HS 3", "f1"],
    [1, "10:15", "11:45", "Lineare Algebra", "HS 1", "f1"],
    [2, "08:00", "09:30", "Biologie", "B12", "f2"],
    [3, "10:00", "11:30", "Geschichte", "204", "f3"],
    [4, "08:15", "09:45", "Analysis II", "HS 3", "f1"],
    [5, "12:00", "13:30", "English", "A1", "f4"],
  ].entries())
    await d.put("lessons", { id: "l" + i, day: w, from: a, to: z, title: t, room: r, folderId: f });
  for (const [i, [t, v, f]] of [
    ["Klausur 1", 2, "f1"],
    ["Klausur 2", 1.3, "f1"],
    ["Test", 3, "f2"],
    ["Referat", 1.7, "f3"],
  ].entries())
    await d.put("grades", { id: "g" + i, title: t, name: t, folderId: f, scale: "uni", value: v, weight: 1, day: day(-20 + i * 3), createdAt: now }).catch(() => {});
  for (let i = 0; i < 45; i++)
    if (R() < 0.75)
      for (let k = 0; k < 1 + Math.floor(R() * 3); k++)
        await d.put("sessions", {
          id: `se${i}-${k}`,
          kind: k === 2 ? "cards" : "focus",
          at: now - i * DAY - k * 36e5,
          ms: [25, 50, 40, 90][Math.floor(R() * 4)] * 6e4,
          full: true,
          ...(k === 2 ? { n: 20 } : { parts: [{ folderId: F[Math.floor(R() * 5)][0], notebookId: null, ms: 25 * 6e4 }] }),
        });
  const K = [
    ["Mitochondrium", "Kraftwerk der Zelle: erzeugt ATP in der Atmungskette"],
    ["Taylorreihe von $e^x$", "$\\sum x^n / n!$"],
    ["to accomplish", "etwas erreichen, vollbringen"],
    ["Hyperinflation in Deutschland", "1923, Höhepunkt im November"],
    ["Osmose", "Diffusion von Wasser durch eine halbdurchlässige Membran"],
  ];
  for (let i = 0; i < 40; i++) {
    const [f, b] = K[i % 5];
    await d.put("cards", {
      id: "c" + i,
      notebookId: ["n3", "n0", "n5", "n4", "n3"][i % 5],
      front: f + (i > 4 ? ` (${i})` : ""),
      back: b,
      createdAt: now - DAY * i,
      due: i < 18 ? now - 1000 : now + DAY * i,
      interval: i % 9,
      ease: 2.5,
      reps: i % 4,
    });
  }
  return [...d.objectStoreNames];
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = spawn(process.execPath, [path.join(__dirname, "../../server/server.mjs")], {
    env: { PATH: process.env.PATH, PORT: "0", STATIC_DIR: path.join(__dirname, "../dist"), DATA_DIR: path.join(tmp, "data"), APP_CODE: CODE, INSECURE_COOKIE: "1" },
  });
  process.on("exit", () => (srv.kill(), fs.rmSync(tmp, { recursive: true, force: true })));
  const BASE = await new Promise((ok) =>
    srv.stdout.on("data", (d) => {
      const m = /port (\d+)/.exec(d);
      if (m) ok("http://localhost:" + m[1] + "/");
    }),
  );
  const signedIn = await fetch(BASE + "api/login", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ code: CODE }) });
  const cookie = signedIn.headers.get("set-cookie").split(";")[0].slice("mega=".length);
  const c = await playwright[process.env.BROWSER ?? "webkit"].launchPersistentContext(path.join(tmp, "profile"), {
    viewport: { width: W, height: H },
    hasTouch: true,
    colorScheme: process.env.DARK ? "dark" : "light",
    serviceWorkers: "block",
    acceptDownloads: true,
  });
  await c.addCookies([{ name: "mega", value: cookie, url: BASE }]);
  const p = c.pages()[0] ?? (await c.newPage());
  p.setDefaultTimeout(2500);
  p.on("pageerror", (e) => console.log("FEHLER", e.message));
  p.on("console", (m) => m.type() === "error" && !/Failed to load|Refused to (apply|execute)/.test(m.text()) && console.log("KONSOLE", m.text().slice(0, 200)));
  await p.goto(BASE);
  await p.waitForSelector(".library");
  await p.evaluate(seed, 30);
  const t = Date.now();
  await p.reload();
  await p.waitForSelector(".nb-title");
  console.log(T, "Bibliothek nach", Date.now() - t, "ms");
  await p.waitForTimeout(1500);
  let n = 0;
  const said = new Set();
  const shot = async (name, ms = 350) => {
    await p.waitForTimeout(ms);
    await p.screenshot({ path: `${O}${String(++n).padStart(2, "0")}-${name}.png` });
    for (const [k, e, x] of await p.evaluate(look)) {
      const key = k + e + (k === "VERDECKT" ? x.split(" von ").at(-1) : "");
      if (!said.has(key)) (said.add(key), console.log(`  ${T} ${name}: ${k} ${e} | ${x}`));
    }
  };
  const step = async (name, f) => {
    if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
    try {
      await f();
    } catch (e) {
      console.log(`  ${T} ${name}: SCHRITT GEHT NICHT ${e.message.split("\n")[0]}`);
      await p.screenshot({ path: `${O}zz-${name}.png` });
    }
  };
  const esc = async () => {
    for (let i = 0; i < 5; i++) {
      const qu = p.locator(".question .btn", { hasText: /^(Abbrechen|OK|Nein)/ });
      if (await qu.count()) {
        await qu.first().click();
        await p.waitForTimeout(120);
        continue;
      }
      const po = p.locator(".popover-backdrop");
      if (await po.count()) {
        await p.mouse.click(4, H - 4);
        await p.waitForTimeout(100);
        continue;
      }
      if (await p.locator(".menu-layer, .menu").count()) {
        await p.keyboard.press("Escape");
        await p.waitForTimeout(80);
        continue;
      }
      const x = p.locator(".dialog-head button:enabled, .grid-head button:enabled", { hasText: /^(Abbrechen|Fertig|Schließen)$/ }).last();
      if (!(await x.count())) break;
      await x.click();
      await p.waitForTimeout(150);
    }
  };
  const lib = async () => {
    await esc();
    if (!(await p.locator(".library").count())) await p.click("[aria-label='Zurück zur Bibliothek']");
    await p.waitForSelector(".library");
  };
  await shot("bibliothek");
  await p.evaluate(() => {
    const e = document.querySelector(".library");
    (e.scrollHeight > e.clientHeight ? e : document.scrollingElement).scrollTo(0, 1e5);
  });
  await shot("bibliothek-unten");
  await p.evaluate(() => {
    document.querySelector(".library").scrollTo(0, 0);
    scrollTo(0, 0);
  });
  await step("ordner", async () => {
    await p.click("[aria-label='Mathematik öffnen']");
    await shot("ordner");
    await p.locator("[aria-label=Optionen]").first().click();
    await shot("heft-menue");
    await esc();
    await p.click(".crumb-link");
  });
  await step("ordnermenue", async () => {
    await p.locator("[aria-label='Ordner-Optionen']").first().click();
    await shot("ordner-menue");
    await esc();
  });
  await step("neu", async () => {
    await p.click(".lib-quick >> text=Notizbuch");
    await shot("neues-heft");
    await esc();
    await p.click(".lib-quick >> text=/^ ?Ordner$/");
    await shot("neuer-ordner");
    await esc();
    await p.click(".lib-quick >> text=Sortieren");
    await shot("sortieren");
    await esc();
    if (await p.locator(".lib-quick >> text=Empfangen").count()) {
      await p.click(".lib-quick >> text=Empfangen");
      await shot("empfangen");
      await esc();
    }
  });
  await step("auswahl", async () => {
    await p.click(".lib-quick >> text=Auswählen");
    await p.locator(".nb-btn, .nb-cover").nth(2).click();
    await shot("auswaehlen");
    await p.click(".picking >> text=Fertig");
  });
  await step("suche", async () => {
    await p.fill("input[placeholder=Suchen]", "zell");
    await shot("suche", 700);
    await p.fill("input[placeholder=Suchen]", "");
  });
  await step("karten", async () => {
    await p.click(".lib-quick >> text=Karteikarten");
    await shot("karten-lernen");
    await p.keyboard.press(" ");
    await shot("karte-antwort");
    await esc();
  });
  await step("uhr", async () => {
    await p.locator(".lib-actions .clock-btn, .lib-actions button").first().click();
    await shot("uhr");
    await esc();
  });
  await step("einstellungen", async () => {
    await p.click(".lib-actions [aria-label=Einstellungen]");
    await shot("einstellungen");
    for (let i = 1; i < 4; i++) {
      await p.evaluate(() => {
        const e = [...document.querySelectorAll(".dialog, .dialog *")].filter((x) => x.scrollHeight > x.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(x).overflowY)).at(-1);
        e?.scrollBy(0, e.clientHeight * 0.9);
      });
      await shot("einstellungen" + i, 150);
    }
    await esc();
  });
  await step("lernen", async () => {
    await p.click(".views >> text=Lernen");
    await shot("lernen", 700);
    for (let i = 1; i < 5; i++) {
      const more = await p.evaluate(() => {
        const e = [document.scrollingElement, ...document.querySelectorAll(".library, .lib-main")].find((x) => x.scrollHeight > x.clientHeight + 10);
        const a = e?.scrollTop;
        e?.scrollBy(0, innerHeight * 0.85);
        return e && e.scrollTop !== a;
      });
      if (!more) break;
      await shot("lernen" + i, 250);
    }
  });
  await step("pruefung", async () => {
    await p.evaluate(() => {
      document.querySelector(".library").scrollTo(0, 0);
      scrollTo(0, 0);
    });
    await p.click("text=Analysis-Klausur");
    await shot("pruefung");
    await esc();
  });
  await step("feed", async () => {
    await p.click(".views >> text=Lernen");
    await p.click("text=Lern-Feed");
    await shot("lernfeed");
    await p.keyboard.press(" ");
    await shot("lernfeed-antwort");
    await p.click(".reels [aria-label=Schließen], .reels button >> nth=0");
  });
  await step("freunde", async () => {
    await p.click(".views >> text=Freunde");
    await shot("freunde", 700);
  });
  await step("editor", async () => {
    await p.click(".views >> text=Dokumente");
    const t = Date.now();
    await p.locator("[aria-label='Analysis II – Mitschrift öffnen']").first().click();
    await p.waitForFunction(() => window.__engine?.pages.length);
    console.log(T, "Heft mit 30 vollen Seiten offen nach", Date.now() - t, "ms");
    await shot("heft", 1200);
  });
  for (const l of ["Einfügen", "Mehr", "Exportieren"])
    await step(l, async () => {
      await p.click(`[aria-label='${l}']`);
      await shot("menue-" + l);
      const more = await p.evaluate(() => {
        const e = document.querySelector(".menu");
        if (!e || e.scrollHeight <= e.clientHeight + 4) return false;
        e.scrollTo(0, 1e5);
        return true;
      });
      if (more) await shot("menue-" + l + "2", 150);
      await esc();
    });
  for (const l of ["Textmarker", "Radierer", "Lasso", "Text", "Füller", "Stift"])
    await step(l, async () => {
      const e = p.locator(`.toolbar [aria-label='${l}'], .toolbar button:text-is('${l}')`).first();
      if (await e.count()) {
        await e.click();
        await shot("werkzeug-" + l, 200);
        await e.click();
        await shot("werkzeug2-" + l, 200);
        await esc();
      }
    });
  const MORE = await p
    .evaluate(async () => {
      document.querySelector(".nav [aria-label=Mehr], [aria-label=Mehr]").click();
      await new Promise((r) => setTimeout(r, 200));
      return [...document.querySelectorAll(".menu button")].map((b) => b.textContent.trim());
    })
    .catch(() => []);
  console.log(T, "Mehr:", MORE.join(" | "));
  await esc();
  for (const m of MORE.filter((x) => !/leeren|löschen|Vollbild|abspielen|Lesemodus|Lehrermodus/i.test(x)))
    await step("mehr-" + m, async () => {
      await p.click("[aria-label=Mehr]");
      await p.locator(".menu button", { hasText: m }).first().click();
      await shot("mehr-" + m.replace(/[^\wäöüß]+/gi, "_").slice(0, 24), 450);
      await esc();
      for (const s of ["Zoomfenster schließen", "Rechner schließen", "Heft daneben schließen", "Aus dem Kopf beenden", "Zeichengerät weglegen", "Fertig mit Platz schaffen"]) {
        const x = p.locator(`[aria-label='${s}']`);
        if (await x.count()) await x.first().click();
      }
    });
  const INS = await p
    .evaluate(async () => {
      document.querySelector("[aria-label=Einfügen]").click();
      await new Promise((r) => setTimeout(r, 200));
      return [...document.querySelectorAll(".menu button")].map((b) => b.textContent.trim());
    })
    .catch(() => []);
  console.log(T, "Einfügen:", INS.join(" | "));
  await esc();
  for (const m of INS.filter((x) => !/Foto|Bild|PDF|Kamera|Datei|Zwischenablage|Blatt scannen/i.test(x)))
    await step("ein-" + m, async () => {
      await p.click("[aria-label=Einfügen]");
      await p.locator(".menu button", { hasText: m }).first().click();
      await shot("ein-" + m.replace(/[^\wäöüß]+/gi, "_").slice(0, 24), 450);
      await esc();
    });
  await step("uebersicht", async () => {
    if (!(await p.locator(".page-sidebar").count())) await p.click("[aria-label=Seitenübersicht]");
    await p.locator(".page-sidebar [aria-label^='Alle Seiten'], .page-sidebar button:has-text('Übersicht')").first().click();
    await shot("uebersicht", 1200);
    await esc();
  });
  console.log(T, n, "Bilder in", OUT);
  await c.close();
  process.exit(0);
})().catch((e) => {
  console.log("ABBRUCH", e.message.slice(0, 400));
  process.exit(1);
});
