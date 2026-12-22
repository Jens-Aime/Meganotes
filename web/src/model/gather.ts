// Making something to learn from out of what someone has marked in their notes: every
// highlighted passage and everything under a covering tape. Works without any AI.
import { itemBBox, textHeight } from "../ink/items";
import { strokeBBox, translateStroke, unionBBox, type BBox } from "../ink/geometry";
import { renderBase, renderPageImage } from "../ink/pageRender";
import { isDark } from "../ink/render";
import { addPages, createNotebook, db, getNotebook, getPages, listFolders, listNotebooks, localChange, newPage, saveFile } from "./db";
import { uid } from "./ids";
import { addCards, changeCard } from "./cards";
import type { Made } from "../learn/pages";
import { A4, type Card, type Notebook, type Page, type PageItem, type Stroke, type TextItem } from "./types";

export interface Scope {
  folderIds: string[];
  notebookIds: string[];
}

/** All notebooks meant by a scope, folders with everything below them. */
export async function booksOf(scope: Scope): Promise<Notebook[]> {
  const folders = await listFolders();
  const inside = new Set(scope.folderIds);
  for (let n = -1; n !== inside.size; ) {
    n = inside.size;
    for (const f of folders) if (f.parentId && inside.has(f.parentId)) inside.add(f.id);
  }
  return (await listNotebooks())
    .filter((n) => !n.trashedAt && !n.made && (scope.notebookIds.includes(n.id) || (n.folderId && inside.has(n.folderId))))
    .sort((a, b) => a.title.localeCompare(b.title, "de", { numeric: true }));
}

/** Something marked on a page. */
export interface Spot {
  /** first stroke or tape: the same spot always has the same name */
  id: string;
  /** the marked part */
  marks: BBox[];
  /** … with everything written that belongs to it */
  box: BBox;
}

const grow = (b: BBox, x: number, y = x): BBox => ({ x: b.x - x, y: b.y - y, w: b.w + 2 * x, h: b.h + 2 * y });
const overlap = (a: BBox, b: BBox) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const touches = (a: BBox, b: BBox) => overlap(a, b) > 0;
const inPage = (b: BBox, p: Page): BBox => {
  const x = Math.max(0, b.x),
    y = Math.max(0, b.y);
  return { x, y, w: Math.max(1, Math.min(p.width, b.x + b.w) - x), h: Math.max(1, Math.min(p.height, b.y + b.h) - y) };
};

export function spots(page: Page): Spot[] {
  const marks = [
    ...page.strokes.filter((s) => s.kind === "highlighter").map((s) => ({ id: s.id, box: strokeBBox(s) })),
    ...(page.items ?? []).filter((i) => i.type === "tape").map((i) => ({ id: i.id, box: itemBBox(i) })),
  ].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  // several lines marked one below the other belong together
  const groups: { id: string; marks: BBox[]; box: BBox }[] = [];
  for (const m of marks) {
    const near = groups.filter((g) => touches(grow(g.box, 14, 7), m.box));
    const all = [...near.flatMap((g) => g.marks), m.box];
    const rest = groups.filter((g) => !near.includes(g));
    groups.splice(0, groups.length, ...rest, { id: near[0]?.id ?? m.id, marks: all, box: unionBBox(all)! });
  }
  const written: BBox[] = [
    ...page.strokes.filter((s) => s.kind === "pen").map(strokeBBox),
    ...(page.items ?? []).filter((i) => i.type === "text").map(itemBBox),
  ];
  return groups
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
    .map((g) => {
      // letters that stick out of the marked area, and long boxes only if mostly inside
      const mine = written.filter((w) => overlap(w, g.box) > Math.min(0.35 * w.w * w.h, 0.8 * g.box.w * g.box.h));
      return { ...g, box: inPage(grow(unionBBox([g.box, ...mine])!, 6), page) };
    });
}

/** What was added to a page afterwards: a card for each group, with that part covered. */
export async function cardsOfGaps(notebookId: string, page: Page, added: Set<string>, front: string): Promise<number> {
  const marked = { ...page, items: page.items?.filter((i) => i.type !== "tape"), strokes: page.strokes.map((s) => (added.has(s.id) ? { ...s, kind: "highlighter" as const } : s)) };
  const found = spots(marked).filter((s) => s.box.w * s.box.h > 60);
  const book = await getNotebook(notebookId);
  return book && found.length ? makeCards([{ book, page, index: 0, spots: found }], front) : 0;
}

export interface Found {
  book: Notebook;
  page: Page;
  index: number;
  spots: Spot[];
}
export async function findSpots(books: Notebook[]): Promise<Found[]> {
  const out: Found[] = [];
  for (const book of books)
    for (const [index, page] of (await getPages(book)).entries()) {
      const s = spots(page);
      if (s.length) out.push({ book, page, index, spots: s });
    }
  return out;
}

// ------------------------------------------------------------------ pages made by the app

const MARGIN = 44;
const INK = "#1d1d1f";
const GREY = "#7b7d84";
const ACCENT = "#4a5bd4";

/** Fills A4 pages from top to bottom. */
export class Sheet {
  pages: Page[] = [];
  private y = 0;
  readonly width = A4.width - 2 * MARGIN;
  constructor(private template = "blank") {
    this.turn();
  }
  turn() {
    this.pages.push(newPage("", this.template));
    this.y = MARGIN;
  }
  private get page() {
    return this.pages[this.pages.length - 1];
  }
  room(h: number) {
    if (this.y + h > A4.height - MARGIN && this.y > MARGIN) this.turn();
    const y = this.y;
    this.y += h;
    return y;
  }
  gap(h: number) {
    this.y += h;
  }
  text(text: string, { size = 13, color = INK, indent = 0, gap = 4, keep = 0 } = {}) {
    // long texts may continue on the next page
    for (const part of split(text, size, this.width - indent, A4.height - 2 * MARGIN)) {
      const t: TextItem = { id: uid(), type: "text", x: MARGIN - 4 + indent, y: 0, w: this.width - indent + 8, text: part, size, color };
      const h = textHeight(t);
      if (this.y + h + keep > A4.height - MARGIN && this.y > MARGIN) this.turn();
      t.y = this.room(h);
      this.page.items = [...(this.page.items ?? []), t];
    }
    this.gap(gap);
  }
  title(text: string, sub: string) {
    this.text(text, { size: 24, gap: 0 });
    this.text(sub, { size: 11, color: GREY, gap: 14 });
  }
  heading(text: string) {
    if (this.y > MARGIN + 60) this.gap(8);
    this.text(text, { size: 17, color: ACCENT, gap: 2, keep: 40 });
  }
  caption(text: string) {
    this.text(text, { size: 10, color: GREY, gap: 0, keep: 60 });
  }
  /** Something from another page; scaled down if it is too wide. */
  piece(box: BBox, strokes: Stroke[], items: PageItem[]) {
    const k = Math.min(1, this.width / box.w, (A4.height - 2 * MARGIN) / box.h);
    const top = this.room(box.h * k);
    const move = (x: number, y: number) => [MARGIN + (x - box.x) * k, top + (y - box.y) * k] as const;
    this.page.strokes.push(
      ...strokes.map((s) => {
        const { t: _t, ...rest } = translateStroke(s, 0, 0);
        return { ...rest, id: uid(), size: s.size * k, points: s.points.map(([x, y, p]) => [...move(x, y), p] as Stroke["points"][number]) };
      }),
    );
    this.page.items = [
      ...(this.page.items ?? []),
      ...items.map((i) => {
        const [x, y] = move(i.x, i.y);
        return { ...i, id: uid(), x, y, w: i.w * k, ...("h" in i ? { h: i.h * k } : { size: i.size * k }) } as PageItem;
      }),
    ];
    this.gap(12);
  }
}

/** Cuts a text that is higher than a page, at line breaks if possible. */
function split(text: string, size: number, w: number, max: number): string[] {
  const h = (t: string) => textHeight({ id: "", type: "text", x: 0, y: 0, w: w + 8, text: t, size, color: INK });
  if (h(text) <= max) return [text];
  const lines = text.includes("\n") ? text.split("\n") : (text.match(/[\s\S]{1,900}(?:\s|$)/g) ?? [text]);
  if (lines.length < 2) return [text.slice(0, 4000)];
  const half = Math.ceil(lines.length / 2);
  const join = (l: string[]) => l.join(text.includes("\n") ? "\n" : "");
  return [...split(join(lines.slice(0, half)), size, w, max), ...split(join(lines.slice(half)), size, w, max)];
}

export async function keepSheet(sheet: Pick<Sheet, "pages">, title: string, made: NonNullable<Notebook["made"]>, folderId: string | null): Promise<string> {
  const nb = await createNotebook({ title, cover: made === "sheet" ? "#d9a43a" : "#5aa3c8", template: "blank", paper: "#ffffff", pages: sheet.pages, folderId });
  await addPages({ ...nb, made }, []);
  return nb.id;
}

/** Something from the learning methods as a notebook of its own. */
export async function keepMade(made: Made, folderId: string | null): Promise<string> {
  const pages = [...made.pages, ...(made.after ?? [])];
  const id = made.tasks ? await keepSheet({ pages }, made.name, "tasks", folderId) : (await createNotebook({ title: made.name, cover: "#e07a5f", template: "blank", paper: "#ffffff", pages, folderId })).id;
  if (made.cards?.length) await addCards(id, made.cards);
  for (const h of made.hints ?? []) await changeCard(h.id, { hint: h.hint });
  return id;
}

const today = () => new Date().toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" });

const png = (c: HTMLCanvasElement) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Bild fehlgeschlagen"))), "image/png"));

/** Everything marked in the notes, in the own handwriting, on a few pages. */
export async function makeSheet(found: Found[], title: string, folderId: string | null): Promise<string> {
  const sheet = new Sheet();
  sheet.title(title, today());
  let book = "";
  const several = new Set(found.map((f) => f.book.id)).size > 1;
  for (const f of found) {
    if (several && f.book.id !== book) sheet.heading(f.book.title);
    book = f.book.id;
    sheet.caption(`${several ? "" : `${f.book.title} · `}Seite ${f.index + 1}`);
    // print and light ink on dark paper can only be taken along as a picture
    const dark = isDark(f.page.paper);
    const base = f.page.pdf || dark ? await (dark ? renderPageImage(open(f.page), f.page.height * 2.5) : renderBase({ ...f.page, template: "blank" }, 2.5)) : null;
    for (const s of f.spots) {
      const items: PageItem[] = [];
      if (base) {
        const k = base.width / f.page.width;
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(s.box.w * k));
        c.height = Math.max(1, Math.round(s.box.h * k));
        c.getContext("2d")!.drawImage(base, -s.box.x * k, -s.box.y * k);
        const fileId = uid();
        await saveFile({ id: fileId, name: "", type: "image/png", data: await png(c) });
        items.push({ id: "", type: "image", ...s.box, fileId });
      }
      const inside = (b: BBox) => overlap(b, s.box) > 0.5 * b.w * b.h;
      sheet.piece(s.box, dark ? [] : f.page.strokes.filter((x) => inside(strokeBBox(x))), dark ? items : [...items, ...(f.page.items ?? []).filter((i) => i.type !== "tape" && inside(itemBBox(i)))]);
    }
  }
  return keepSheet(sheet, title, "sheet", folderId);
}

/** With all covering tapes lifted. */
const open = (p: Page): Page => ({ ...p, items: p.items?.filter((i) => i.type !== "tape") });

/** One card per spot: the marked part is covered until the answer is shown. */
export async function makeCards(found: Found[], front = ""): Promise<number> {
  const d = await db();
  const now = Date.now();
  let n = 0;
  for (const f of found) {
    for (const s of f.spots) {
      const id = `s-${s.id}`;
      if (await d.getKey("cards", id)) continue;
      // the lines around it say what is asked for
      const written = [
        ...f.page.strokes.filter((x) => x.kind === "pen").map(strokeBBox),
        ...(f.page.items ?? []).filter((i) => i.type !== "tape").map(itemBBox),
      ].filter((b) => b.h < 90 && b.y < s.box.y + s.box.h + 8);
      const above = (n: number) => written.filter((b) => b.y + b.h > s.box.y - n);
      // with a question of its own the card looks further up for what stands before it
      const near = front && !above(44).some((b) => !overlap(b, s.box)) ? above(130) : above(44);
      const wide = f.page.pdf ? { x: 0, y: s.box.y - 40, w: f.page.width, h: s.box.h + 56 } : grow(unionBBox([s.box, ...near])!, 8);
      const box = inPage(wide, f.page);
      const image = await png(await renderPageImage(open(f.page), Math.min(1400, Math.max(box.w, box.h) * 2), box));
      const cover = s.marks.map((m) => {
        const b = inPage(grow(m, 3, 2), f.page);
        return [(b.x - box.x) / box.w, (b.y - box.y) / box.h, b.w / box.w, b.h / box.h] as [number, number, number, number];
      });
      await d.put("cards", { id, notebookId: f.book.id, front, back: "", image, cover, createdAt: now + n, due: now, interval: 0, ease: 2.5, reps: 0 } satisfies Card);
      n++;
    }
    localChange(f.book.id, { cards: true });
  }
  return n;
}
