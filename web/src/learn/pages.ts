// Turns what was put together in the learning dialogs into pages to write on and cards to repeat.
import { itemBox, linkBox, textHeight, wrapText } from "../ink/items";
import { linkBlocks, storyBlocks } from "../ink/templates";
import { db, newPage, saveFile } from "../model/db";
import { uid } from "../model/ids";
import { A4, type Card, type ImageItem, type Page, type PageItem, type SavedElement, type TapeItem, type TextItem } from "../model/types";
import { bridgeFor } from "./bridges";
import { pegsFor, type Peg } from "./numbers";
import { drawPlace, PLACE, PLACES, type Place } from "./places";

export type NewCard = Pick<Card, "front" | "back" | "image" | "imageSide" | "hint">;
export interface Made {
  name: string;
  /** go where the person is */
  pages: Page[];
  /** … and these to the end */
  after?: Page[];
  cards?: NewCard[];
  /** cards there are already that get something to hold on to */
  hints?: { id: string; hint: string }[];
  /** exercises, not notes of one's own */
  tasks?: boolean;
}
/** Something to remember and what it is tied to. */
export interface Tie {
  term: string;
  meaning: string;
  s: string;
  name: string;
  /** the card it comes from */
  card?: string;
}

const INK = "#1d1d1f";
const GREY = "#7b7d84";
const MM = 72 / 25.4;
const BADGE = "#4a5bd4";
const TAPES = ["#f0b8c8", "#b9d4f0", "#c9e4b8", "#f3d9a0"];

const text = (t: Partial<TextItem> & { text: string }): TextItem => ({ id: uid(), type: "text", x: 0, y: 0, w: 200, size: 14, color: INK, ...t });
const png = (c: HTMLCanvasElement, type = "image/png") => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Bild fehlgeschlagen"))), type, 0.88));

/** Typed text in the middle of a box, smaller if there is much of it. */
function centred(s: string, x: number, y: number, w: number, h: number, size: number, more: Partial<TextItem> = {}): TextItem {
  const t = text({ text: s, x, y, w, size, align: "center", ...more });
  const long = Math.max(...s.split(/\s+/).map((p) => p.length));
  while (t.size > 9 && (textHeight(t) > h || wrapText(t).some((l) => !l.includes(" ") && l.length < long && l.length > 3 && !s.split(/\s+/).includes(l)))) t.size -= 1;
  t.y = y + (h - textHeight(t)) / 2;
  return t;
}

export function drawSign(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number) {
  ctx.save();
  ctx.font = `${size}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const m = ctx.measureText(s);
  const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
    h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  const k = Math.min(1, size / Math.max(w, h, 1));
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = "#000";
  ctx.fillText(s, m.actualBoundingBoxLeft - w / 2, m.actualBoundingBoxAscent - h / 2);
  ctx.restore();
}

/** Signs as pictures: they look the same on every device and in every PDF. */
class Signs {
  private files = new Map<string, Promise<string>>();
  item(s: string, x: number, y: number, size: number): Promise<ImageItem> {
    let file = this.files.get(s);
    if (!file) {
      file = (async () => {
        const c = document.createElement("canvas");
        c.width = c.height = 256;
        drawSign(c.getContext("2d")!, s, 128, 128, 244);
        const id = uid();
        await saveFile({ id, name: "", type: "image/png", data: await png(c) });
        return id;
      })();
      this.files.set(s, file);
    }
    return file.then((fileId) => ({ id: uid(), type: "image", x: x - size / 2, y: y - size / 2, w: size, h: size, fileId }));
  }
}

const sheets = <T>(list: T[], each: number): T[][] => Array.from({ length: Math.ceil(list.length / each) }, (_, i) => list.slice(i * each, (i + 1) * each));

/** What will be seen when someone asks for help with a card. */
export const hintOf = (t: Pick<Tie, "s" | "name">, why = "") => [t.s, t.name && why ? `${t.name}: ${why}` : t.name || why].filter(Boolean).join("\n");

/** New and familiar side by side, with room for what fits and what doesn't. */
export async function tiePages(ties: Tie[]): Promise<Made> {
  const signs = new Signs();
  const pages: Page[] = [];
  const cards: NewCard[] = [];
  const hints: Made["hints"] = [];
  for (const some of sheets(ties, 3)) {
    const page = newPage("", "links");
    const items: PageItem[] = [];
    const blocks = linkBlocks(page.width, page.height);
    for (const [i, t] of some.entries()) {
      const { left, right, same, other } = blocks[i];
      const pad = 8;
      items.push(centred(t.term, left.x + pad, left.y + pad, left.w - 2 * pad, t.meaning ? left.h * 0.52 : left.h - 2 * pad, 24, { bold: true }));
      if (t.meaning) items.push(centred(t.meaning, left.x + pad, left.y + left.h * 0.56, left.w - 2 * pad, left.h * 0.38, 15));
      const name = t.name ? 24 : 0;
      if (t.s) items.push(await signs.item(t.s, right.x + right.w / 2, right.y + (right.h - name) / 2, right.h - name - 2 * pad));
      if (t.name) items.push(centred(t.name, right.x + pad, right.y + right.h - name - 4, right.w - 2 * pad, name, 13, { color: GREY }));
      const known = bridgeFor(t.term);
      const fits = known && known.s === t.s ? known : null;
      // typed text stands on the lines
      const size = (7.5 * MM) / 1.3;
      if (fits) for (const [box, s] of [[same, fits.same], [other, fits.other]] as const) items.push(text({ text: s, x: box.x - 4, y: box.y + 14 - 1, w: box.w + 8, size }));
      const hint = t.s || t.name ? hintOf(t, fits?.same) : "";
      if (t.card) hint && hints.push({ id: t.card, hint });
      else if (t.meaning) cards.push({ front: t.term, back: t.meaning, ...(hint ? { hint } : {}) });
    }
    pages.push({ ...page, items });
  }
  return { name: "Merkbilder", pages, cards, hints };
}

/** Numbers as a row of pictures, the digits covered. */
export async function numberPages(list: { number: string; what: string }[]): Promise<Made> {
  const signs = new Signs();
  const pages: Page[] = [];
  const cards: NewCard[] = [];
  // a long number goes on in the next box
  const parts = list.flatMap(({ number, what }) => {
    const pegs = pegsFor(number);
    if (what) cards.push({ front: what, back: number.trim(), hint: `${pegs.map((p) => p.s).join(" ")}\n${pegs.map((p) => p.word).join(", ")}` });
    return pegs.length ? sheets(pegs, 8).map((some, i) => ({ pegs: some, what: i ? "" : what })) : [{ pegs, what }];
  });
  for (const some of sheets(parts, 3)) {
    const page = newPage("", "story");
    const items: PageItem[] = [];
    const blocks = storyBlocks(page.width, page.height);
    for (const [i, { pegs, what }] of some.entries()) {
      const b = blocks[i];
      if (what) items.push(centred(what, b.x + 8, b.y + 4, b.w - 16, 24, 15, { bold: true }));
      const top = b.y + (what ? 28 : 8);
      const step = Math.min(110, (b.w - 16) / Math.max(1, pegs.length));
      const size = Math.min(step * 0.82, b.y + b.pictures - top - 28);
      const from = b.x + b.w / 2 - (step * (pegs.length - 1)) / 2;
      for (const [k, p] of pegs.entries()) {
        const x = from + k * step;
        items.push(await signs.item(p.s, x, top + size / 2, size));
        items.push(centred(p.n, x - step / 2, top + size + 2, step, 24, 15, { bold: true }));
      }
      if (pegs.length) items.push({ id: uid(), type: "tape", x: from - step / 2, y: top + size + 3, w: step * pegs.length, h: 23, color: TAPES[i % TAPES.length] } satisfies TapeItem);
    }
    pages.push({ ...page, items });
  }
  return { name: "Zahlen", pages, cards };
}

/** The pictures for ten numbers on a page, the words covered, and cards to learn them. */
export async function pegPages(list: Peg[]): Promise<Made> {
  const signs = new Signs();
  const pages: Page[] = [];
  for (const some of sheets(list, 10)) {
    const page = newPage("", "blank");
    const M = 14 * MM;
    const [w, h] = [(page.width - 2 * M) / 2, (page.height - 2 * M) / 5];
    const size = h * 0.66;
    const items: PageItem[] = [];
    for (const [i, p] of some.entries()) {
      const [x, y] = [M + Math.floor(i / 5) * w, M + (i % 5) * h];
      items.push(centred(p.n, x, y, w * 0.34, size, 34, { bold: true, color: BADGE }));
      items.push(await signs.item(p.s, x + w * 0.64, y + size / 2, size * 0.92));
      items.push(centred(p.word, x + w * 0.34, y + size + 2, w * 0.6, 26, 16));
      items.push({ id: uid(), type: "tape", x: x + w * 0.4, y: y + size + 2, w: w * 0.48, h: 25, color: TAPES[i % TAPES.length] } satisfies TapeItem);
    }
    pages.push({ ...page, items });
  }
  return { name: "Merkhaken", pages, cards: list.map((p) => ({ front: p.n, back: p.word, hint: p.s })) };
}

// ---------------------------------------------------------------- memory palace

/** A place to put things in: one of ours or a photo of one's own. */
export interface Scene {
  id: string;
  name: string;
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number) => void;
  spots: { x: number; y: number; name: string }[];
}
export const ownScene = (p: Place): Scene => ({ id: p.id, name: p.name, width: PLACE.w, height: PLACE.h, draw: (ctx, w) => drawPlace(ctx, p, w / PLACE.w), spots: p.spots });
export const SCENES = PLACES.map(ownScene);
export const photoScene = (id: string, name: string, img: CanvasImageSource, width: number, height: number, spots: [number, number][]): Scene => ({
  id,
  name,
  width,
  height,
  draw: (ctx, w) => ctx.drawImage(img, 0, 0, w, (w * height) / width),
  spots: spots.map(([x, y]) => ({ x, y, name: "" })),
});

export async function listPlaces(): Promise<SavedElement[]> {
  return (await (await db()).getAll("elements")).filter((e) => e.place).sort((a, b) => b.createdAt - a.createdAt);
}
/** A photo with its stations, to walk through it again another time. */
export async function savePlace(name: string, picture: Blob, w: number, h: number, place: [number, number][]) {
  const fileId = uid();
  const element: SavedElement = { id: uid(), name, createdAt: Date.now(), strokes: [], items: [{ id: uid(), type: "image", x: 0, y: 0, w, h, fileId }], bbox: { x: 0, y: 0, w, h }, place };
  const tx = (await db()).transaction(["files", "elements"], "readwrite");
  void tx.objectStore("files").put({ id: fileId, name: "", type: picture.type, data: picture });
  void tx.objectStore("elements").put(element);
  await tx.done;
  return element;
}
export async function changePlace(id: string, place: [number, number][]) {
  const tx = (await db()).transaction("elements", "readwrite");
  const now = await tx.store.get(id);
  if (now) void tx.store.put({ ...now, place });
  await tx.done;
}

const badge = (ctx: CanvasRenderingContext2D, n: number, x: number, y: number, r: number) => {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 7);
  ctx.fillStyle = BADGE;
  ctx.fill();
  ctx.lineWidth = r * 0.16;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.font = `700 ${r * 1.15}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`${n}`, x, y + r * 0.06);
  ctx.restore();
};
/** The place with numbered stations; `signs` lie there, if there are any. `bare` only leaves room for them. */
export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene, w: number, count: number, signs: string[] = [], bare = false) {
  scene.draw(ctx, w);
  const h = (w * scene.height) / scene.width;
  const size = Math.min(w, h) * 0.13;
  scene.spots.slice(0, count).forEach((p, i) => {
    const [x, y] = [p.x * w, p.y * h];
    if (signs[i]) {
      if (!bare) {
        ctx.save();
        ctx.shadowColor = "rgba(20,20,40,0.45)";
        ctx.shadowBlur = size * 0.12;
        drawSign(ctx, signs[i], x, y, size);
        ctx.restore();
      }
      badge(ctx, i + 1, x - size * 0.5, y - size * 0.5, size * 0.24);
    } else badge(ctx, i + 1, x, y, size * 0.3);
  });
}

/** One page to look at, with the names covered, and a card for every station, in the order of the way. */
export interface Room<T extends Tie = Tie> {
  scene: Scene;
  ties: T[];
}

/** Who has more to remember than a place has stations walks on into the next one. */
export function journey<T extends Tie>(first: Scene, ties: T[]): Room<T>[] {
  const rooms: Room<T>[] = [{ scene: first, ties: ties.slice(0, first.spots.length) }];
  const at = SCENES.findIndex((s) => s.id === first.id);
  for (let done = rooms[0].ties.length, k = at + 1; done < ties.length; k++) {
    const scene = SCENES[k % SCENES.length];
    const some = ties.slice(done, done + scene.spots.length);
    rooms.push({ scene, ties: some });
    done += some.length;
  }
  return rooms;
}

export async function palacePages(rooms: Room[]): Promise<Made> {
  const all: Made[] = [];
  for (const r of rooms) if (r.ties.length) all.push(await roomPage(r));
  return { name: all[0].name, pages: all.flatMap((m) => m.pages), cards: all.flatMap((m) => m.cards ?? []) };
}

async function roomPage({ scene, ties: list }: Room): Promise<Made> {
  const signs = new Signs();
  const page = newPage("", "blank");
  const M = 12 * MM;
  const w = page.width - 2 * M,
    h = Math.min((w * scene.height) / scene.width, page.height * 0.56);
  const wide = (h * scene.width) / scene.height; // tall photos don't fill the page
  const left = (page.width - wide) / 2,
    top = M + 34;
  const k = 1600 / Math.max(scene.width, scene.height);
  const [pw, ph] = [Math.round(scene.width * k), Math.round(scene.height * k)];
  const paint = (upTo: number, only = -1) => {
    const c = document.createElement("canvas");
    c.width = pw;
    c.height = ph;
    const ctx = c.getContext("2d")!;
    if (only < 0) drawScene(ctx, scene, pw, upTo, list.map((t) => t.s), true);
    else {
      scene.draw(ctx, pw);
      const p = scene.spots[only];
      badge(ctx, only + 1, p.x * pw, p.y * ph, Math.min(pw, ph) * 0.05);
    }
    return c;
  };
  const fileId = uid();
  await saveFile({ id: fileId, name: "", type: "image/jpeg", data: await png(paint(list.length), "image/jpeg") });
  const items: PageItem[] = [
    text({ text: scene.name, x: M - 4, y: M - 6, w, size: 22, bold: true }),
    { id: uid(), type: "image", x: left, y: top, w: wide, h, fileId },
  ];
  const size = Math.min(wide, h) * 0.13;
  const rows = Math.ceil(list.length / 2);
  const first = top + h + 14;
  const row = Math.min(30, (page.height - M - first) / Math.max(rows, 1));
  const col = w / 2;
  const cards: NewCard[] = [];
  for (const [i, t] of list.entries()) {
    const p = scene.spots[i];
    if (t.s) items.push(await signs.item(t.s, left + p.x * wide, top + p.y * h, size));
    const x = M + (i < rows ? 0 : col),
      y = first + (i % rows) * row;
    items.push(text({ text: `${i + 1}`, x: x - 4, y, w: 28, size: Math.min(14, row * 0.5), color: BADGE, bold: true }));
    items.push(text({ text: t.term, x: x + 24, y, w: col - 34, size: Math.min(14, row * 0.5) }));
    items.push({ id: uid(), type: "tape", x: x + 26, y: y + 1, w: col - 40, h: row - 5, color: TAPES[i % TAPES.length] } satisfies TapeItem);
    // the card looks at the station and what is around it
    const all = paint(0, i);
    const c = document.createElement("canvas");
    const [cw, ch] = [Math.min(pw, Math.min(pw, ph) * 0.8), Math.min(ph, Math.min(pw, ph) * 0.6)];
    c.width = 640;
    c.height = Math.round((640 * ch) / cw);
    const [cx, cy] = [Math.max(0, Math.min(pw - cw, p.x * pw - cw / 2)), Math.max(0, Math.min(ph - ch, p.y * ph - ch / 2))];
    c.getContext("2d")!.drawImage(all, cx, cy, cw, ch, 0, 0, c.width, c.height);
    all.width = 0;
    cards.push({ front: "", back: t.meaning ? `${t.term}\n${t.meaning}` : t.term, image: await png(c, "image/jpeg"), imageSide: "front", ...(t.s ? { hint: hintOf(t) } : {}) });
  }
  return { name: scene.name, pages: [{ ...page, items }], cards };
}

// ---------------------------------------------------------------- sorting what has to be learned

export type Kind = "do" | "tie" | "see" | "prove" | "keep";
export const KINDS: { kind: Kind; label: string; template: string; color: string }[] = [
  { kind: "do", label: "Können", template: "steps", color: "#3f8f6b" },
  { kind: "tie", label: "Vergleichen", template: "links", color: "#d0721f" },
  { kind: "see", label: "Verstehen", template: "map", color: "#4a5bd4" },
  { kind: "prove", label: "Belegen", template: "evidence", color: "#9a5ab8" },
  { kind: "keep", label: "Merken", template: "cards", color: "#c0504d" },
];

/** What a topic most likely is, from its words alone. It can be changed with one tap. */
export function guessKind(topic: string, meaning = ""): Kind {
  const t = topic.toLowerCase();
  if (/\b(wie man|anleitung|berechnen|bestimmen|lösen|auflösen|ableiten|zeichnen|konstruieren|umformen|durchführen|anwenden|schreiben|aufstellen|verfahren|regel|beweisen|rechnen|nachweis|kochen|programmieren)/.test(t)) return "do";
  if (/\b(jahr|jahreszahl|datum|vokabel|hauptst|definition|formel|name|begriff|zahl)|\d{3,}/.test(t) || meaning) return "keep";
  if (/\b(vergleich|unterschied|oder|gegenüber|vs\.?)\b/.test(t) || bridgeFor(topic)) return "tie";
  if (/\b(argument|quelle|studie|beispiel|statistik|these|beleg|kritik)/.test(t)) return "prove";
  return "see";
}

export async function sortedPages(title: string, topics: { topic: string; meaning: string; kind: Kind }[]): Promise<Made> {
  const cards: NewCard[] = [];
  const pages: Page[] = [];
  const list: { topic: string; kind: Kind; page?: string }[] = [];
  const of = (k: Kind) => topics.filter((t) => t.kind === k);
  const M = 12 * MM;
  for (const { kind, template } of KINDS) {
    const mine = of(kind);
    if (!mine.length) continue;
    if (kind === "tie") {
      const ties = mine.map((t): Tie => {
        const b = bridgeFor(t.topic);
        return { term: t.topic, meaning: t.meaning, s: b?.s ?? "", name: b?.name ?? "" };
      });
      const made = await tiePages(ties);
      mine.forEach((t, i) => list.push({ topic: t.topic, kind, page: made.pages[Math.floor(i / 3)].id }));
      pages.push(...made.pages);
      cards.push(...made.cards!);
    } else if (kind === "keep") {
      const each = Math.floor((A4.height - 34 * MM) / (8 * MM));
      for (const some of sheets(mine, each)) {
        const page = newPage("", "vocab");
        // the lines of that sheet start at 25 mm, 8 mm apart
        page.items = some.flatMap((t, i) => {
          const y = (25 + 8 * i) * MM - 21;
          const one = (s: string, x: number, w: number) => {
            const it = text({ text: s.replace(/\s+/g, " "), x, y, w, size: 14 });
            while (it.size > 7 && wrapText(it).length > 1) it.size -= 0.5;
            return { ...it, y: (25 + 8 * i) * MM - it.size * 1.12 - 4 };
          };
          return [one(t.topic, 8, page.width * 0.36 - 12), ...(t.meaning ? [one(t.meaning, page.width * 0.36 + 4, page.width * 0.64 - 12)] : [])];
        });
        pages.push(page);
        some.forEach((t) => list.push({ topic: t.topic, kind, page: page.id }));
      }
      for (const t of mine) if (t.meaning) cards.push({ front: t.topic, back: t.meaning });
    } else {
      for (const t of mine) {
        const page = newPage("", template);
        page.items = [text({ text: t.topic, x: M - 4, y: M + 4.2 * MM, w: page.width - 2 * M, size: t.topic.length > 60 ? 10 : 14, bold: true })];
        page.bookmark = t.topic.slice(0, 60);
        pages.push(page);
        list.push({ topic: t.topic, kind, page: page.id });
      }
    }
  }
  // the way through all of it, with a box to tick for every topic
  const over: Page[] = [];
  let y = 1e9;
  let last: Kind | null = null;
  for (const e of list) {
    if (y + 60 > A4.height - M) {
      over.push({ ...newPage("", "blank"), items: [text({ text: title, x: M - 4, y: M - 4, w: A4.width - 2 * M, size: 24, bold: true })] });
      y = M + 44;
      last = null;
    }
    const page = over[over.length - 1];
    const kind = KINDS.find((k) => k.kind === e.kind)!;
    if (last !== e.kind) {
      if (last) y += 8;
      page.items!.push(text({ text: kind.label, x: M - 4, y, w: 300, size: 16, bold: true, color: kind.color }));
      y += 32;
    }
    last = e.kind;
    const s = 12;
    page.strokes.push({ id: uid(), kind: "pen", pen: "ballpoint", color: kind.color, size: 1.2, shape: true, points: [[0, 0], [s, 0], [s, s], [0, s], [0, 0]].map(([a, b]) => [M + a, y + 7 + b, 0.5]) });
    const link = linkBox(e.topic.length > 48 ? `${e.topic.slice(0, 46)} …` : e.topic, `seite:${e.page}`);
    page.items!.push({ ...link, id: uid(), x: M + 24, y });
    y += itemBox({ ...link, id: "" }).h + 7;
  }
  return { name: title, pages: [...over, ...pages], cards };
}

/** A single sheet to write on. */
export const sheetOf = (template: string, name: string): Made => ({ name, pages: [newPage("", template)] });
