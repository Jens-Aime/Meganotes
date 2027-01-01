// The drawing surface: viewport (pan/zoom), page rendering, pen input,
// shapes, eraser, lasso selection, text boxes, images and undo/redo.
// Framework-free on purpose so the hot path (Apple Pencil input) never
// waits for React.

import type { Page, PageItem, PenKind, Point, Stroke, TapeItem, TextItem, TutorMark } from "../model/types";
import { mergeList, same } from "../sync/merge";
import { uid } from "../model/ids";
import { HAND_SLOP, HAND_TAPS, logInput, nearHand, PALM, PEN_BUSY, PEN_RECENT, PINCH_SLOP, restZoom, type Sample, SLOP, speed } from "./gestures";
import { drawLiveStroke, drawStrokes, drawTemplate, isDark } from "../ink/render";
import { freeCanvas, drawPageContent, renderBase, renderInk } from "../ink/pageRender";
import { connected, hitStroke, isClosed, strokeBBox, strokeCrossed, strokeInLasso, unionBBox, pointInPolygon, type BBox } from "../ink/geometry";
import { drawItems, drawTape, drawTapes, hitItem, itemBBox, itemBox } from "../ink/items";
import { calmAngle, CM, drawGuide, follow, knobAngle, measured, openTo, partAt, railAt, type Guide, type GuideKind, type Rail } from "./guide";
import { renderPdfRegion } from "../pdf/pdf";
import { calendarTap, templateShapes } from "../ink/templates";
import { tidy } from "../ink/tidy";
import { adjustShape, isScribble, moveHandle, recognizeShape, shapeHandles, shapeOf, type ShapeKind } from "../ink/shapes";

export type Tool = "pen" | "highlighter" | "eraser" | "lasso" | "text" | "tape" | "laser" | "fade";

export interface ToolState {
  tool: Tool;
  penKind: PenKind;
  penColor: string;
  penSize: number;
  penLine: "solid" | "dash" | "dot";
  hlColor: string;
  hlSize: number;
  eraserSize: number;
  eraserMode: "stroke" | "partial";
  /** erase only highlighter, leave the ink alone */
  eraserHl: boolean;
  /** switch back to the previous pen after erasing */
  eraserBack: boolean;
  /** highlighter draws straight lines */
  hlStraight: boolean;
  tapeColor: string;
  textSize: number;
  fingerDraw: boolean;
  shapeHold: boolean;
  lassoMode: "rect" | "free";
}

interface Snap {
  strokes: Stroke[];
  items: PageItem[];
}

interface Change {
  pageId: string;
  before: Snap;
  after: Snap;
}
interface Op extends Change {
  /** the other page, if something was moved from one to the other */
  also?: Change;
}
const EDGE = 46; // px from the edge of the screen where dragging scrolls on

export interface Selection {
  pageId: string;
  ids: Set<string>; // stroke and item ids
  bbox: BBox;
}

export interface EngineCallbacks {
  onPageChanged(page: Page): void;
  onHistory(canUndo: boolean, canRedo: boolean): void;
  onView(currentIndex: number, zoom: number): void;
  onSelection(sel: Selection | null): void;
  onMarkTap(page: Page, mark: TutorMark): void;
  onPenDetected(): void;
  onEditText(page: Page, item: TextItem, isNew: boolean): void;
  onEraserDone?(): void;
  /** tap in reading mode, or with a finger, that hit nothing of ours */
  onTap?(page: Page, x: number, y: number): void;
  /** the lasso found nothing written on a PDF page: maybe the printed text is meant */
  onLassoMissed?(page: Page, path: [number, number][], frame: boolean): void;
  /** making room between lines was started or is over */
  onSpacing?(on: boolean): void;
  /** something new begins: whatever refers to the printed text can go */
  onTextLeft?(): void;
  /** the selection is being moved, scaled or turned */
  onDragging?(on: boolean): void;
  /** something was crossed out and removed */
  onScribbled?(count: number): void;
  /** two- or three-finger tap */
  onFingerTap?(fingers: 2 | 3): void;
  /** a stroke was finished (used by the live tutor) */
  onStrokeDone?(page: Page, stroke: Stroke): void;
}

interface CacheEntry {
  scale: number;
  version: number;
  base: HTMLCanvasElement | null; // only kept for PDF pages (slow to render)
  ink: HTMLCanvasElement;
  lastUsed: number;
}

interface Transform {
  dx: number;
  dy: number;
  s: number;
  ax: number;
  ay: number;
  /** rotation around (cx, cy), clockwise in radians; not combined with moving or scaling */
  r?: number;
  cx?: number;
  cy?: number;
}

const GAP = 22; // pt between pages
const PAD = 28; // px around the document
const MAX_CACHE = 6;
const DESK = "#e8e6e1";
const DESK_DARK = "#1c1d20";
/** what a finger taps beside the page, even right after writing */
const TAPPABLE = "button, a, input, textarea, select, label, summary, [role], [contenteditable], [tabindex]";
/** pointer id for a pencil taken over from the touch events */
const RESCUED = -77;
/** so close to an edge (screen pixels) the pencil follows it */
const REACH = 14;
const DRAWING = new Set(["pen", "highlighter", "eraser", "laser", "fade"]);
const HANDLE = 16; // px, scale handle radius

function snap(p: Page): Snap {
  return { strokes: p.strokes, items: p.items ?? [] };
}

function turn(x: number, y: number, t: Transform): [number, number] {
  if (!t.r) return [x, y];
  const c = Math.cos(t.r),
    s = Math.sin(t.r),
    dx = x - t.cx!,
    dy = y - t.cy!;
  return [t.cx! + dx * c - dy * s, t.cy! + dx * s + dy * c];
}

export function transformStroke(s: Stroke, t: Transform): Stroke {
  return {
    ...s,
    size: s.size * t.s,
    res: (s.res ?? 0.6) * t.s,
    points: s.points.map(([x, y, p]) => {
      const [px, py] = turn(t.ax + (x - t.ax) * t.s + t.dx, t.ay + (y - t.ay) * t.s + t.dy, t);
      return [px, py, p] as Point;
    }),
  };
}

export function transformItem(it: PageItem, t: Transform): PageItem {
  if (t.r) {
    // the centre travels, the item turns around it
    const b = itemBox(it);
    const [cx, cy] = turn(b.x + b.w / 2, b.y + b.h / 2, t);
    return { ...it, x: cx - b.w / 2, y: cy - b.h / 2, rot: ((it.rot ?? 0) + t.r) % (Math.PI * 2) };
  }
  const x = t.ax + (it.x - t.ax) * t.s + t.dx;
  const y = t.ay + (it.y - t.ay) * t.s + t.dy;
  if (it.type !== "text") return { ...it, x, y, w: it.w * t.s, h: it.h * t.s };
  return { ...it, x, y, w: it.w * t.s, size: it.size * t.s };
}

export class NoteEngine {
  /** where the pencil is right now, if two notebooks lie side by side */
  private static penIn: NoteEngine | null = null;
  pages: Page[] = [];
  zoom = 1;
  offX = 0;
  offY = 0;
  /** called after every frame (used to position DOM overlays) */
  frameListeners = new Set<() => void>();
  /** a change isn't complete yet: what others did has to wait */
  holding = false;
  /** a step the zoom window is still working on */
  unfinished: Op | null = null;
  /** the zoom window writes on the same page */
  helper: NoteEngine | null = null;
  /** called with every new version of a page */
  pageListeners = new Set<(p: Page) => void>();

  private host: HTMLElement;
  private main: HTMLCanvasElement;
  private over: HTMLCanvasElement;
  private mctx: CanvasRenderingContext2D;
  private octx: CanvasRenderingContext2D;
  private dpr = 1;
  private vw = 0;
  private vh = 0;
  private layout: { y: number; x: number }[] = [];
  private docW = 0;
  private docH = 0;
  private cache = new Map<string, CacheEntry>();
  private versions = new Map<string, number>();
  private building = new Set<string>();
  private raf = 0;
  private overlayRaf = 0;
  private interacting = false;
  private idleTimer = 0;
  private undoStack: Op[] = [];
  private redoStack: Op[] = [];
  private ro: ResizeObserver;
  private fitted = false;
  private darkDesk = false;
  private editingId: string | null = null;

  // input state
  private touches = new Map<number, { x: number; y: number; slop: number; hand: boolean }>();
  private gesture: null | {
    kind: "pan" | "pinch";
    /** the page follows only after a clear movement; until then nothing happens */
    panning: boolean;
    zooming: boolean;
    slop: number;
    /** a mostly straight movement stays straight */
    axis: "x" | "y" | null;
    zoom0: number;
    offX0: number;
    offY0: number;
    d0: number;
    m0: { x: number; y: number };
    samples: Sample[];
    moved: number;
  } = null;
  private inertiaRaf = 0;
  private live: null | {
    pointerId: number;
    page: Page;
    stroke: Stroke;
    shaped: boolean;
    holdX: number;
    holdY: number;
    holdTimer: number;
    /** the recognised shape and where the pen was when it snapped */
    snapped?: { kind: ShapeKind; points: Point[]; grab: [number, number]; moving: boolean };
    time: number; // timestamp of the newest sample
    /** the edge of the ruler (or the circle of the compass) it follows */
    rail?: Rail | null;
    at?: Point;
  } = null;
  /** set square, ruler or compass lying on the page */
  guide: Guide | null = null;
  private edgeRaf = 0;
  private spacing: { pageId: string; y: number } | null = null;
  private textMark: { pageId: string; boxes: BBox[] } | null = null;
  private guideGrab: null | { part: "knob" | "body"; from: Guide; start: Map<number, [number, number]>; now: Map<number, [number, number]> } = null;
  private erasing: null | { pointerId: number; page: Page; before: Snap; x: number; y: number; changed: boolean } = null;
  private lasso: null | { pointerId: number; page: Page; poly: [number, number][] } = null;
  private dragSel: null | {
    pointerId: number;
    page: Page;
    mode: "move" | "scale" | "rotate" | "space";
    sx: number;
    sy: number;
    /** where the pointer is now */
    py: number;
    /** how far up and down it may go when making room */
    room?: [number, number];
    t: Transform;
  } = null;
  /** handles on a clean shape, to change it after drawing */
  private shaping: null | {
    pageId: string;
    id: string;
    drag: null | { pointerId: number; handle: number; dx: number; dy: number; stroke: Stroke };
  } = null;
  private shapingTimer = 0;
  private tap: null | { pointerId: number; x: number; y: number; t: number } = null;
  selection: Selection | null = null;
  private playback: { from: number; to: number; now: number } | null = null;
  /** how many strokes of a page are still to come in the playback */
  private dimmed = new Map<string, number>();
  /** jumps to a time in the recording being played; set by the player */
  seekTo: ((t: number) => boolean) | null = null;
  /** reading mode: every pointer scrolls, nothing is written */
  private reading = false;
  private cursor: null | { x: number; y: number; r: number } = null;
  private lastLiveDraw = 0;
  private taping: null | { pointerId: number; pageId: string; x: number; y: number; x2: number; y2: number } = null;
  /** time and place of the last pencil contact, to tell the writing hand from a gesture */
  private penAt = -1e9;
  private penPos = { x: 0, y: 0 };
  /** the pencil touches the screen */
  private penDown = false;
  /** the pencil is on the screen but nothing is drawn (system cancelled it, or it started beside the page) */
  private penLost = false;
  /** this contact of the pencil has been reported as a pointer, and where it began as a touch */
  private penSeen = false;
  private penDownAt = -1e9;
  private penEnd = { id: -1, t: -1e9 };
  private penTouch: null | { clientX: number; clientY: number; timeStamp: number } = null;
  /** the page can be moved, but not zoomed */
  zoomLocked = false;
  private sideways = false;
  /** the page a swipe started on */
  private turnedFrom = -1;
  private wheeled = { x: 0, t: 0 };
  private zoomAnim = 0;
  private zoomTimer = 0;
  private zoomHint = document.createElement("div");
  private multi: null | { fingers: number; t: number } = null;
  /** sharp rendering of the visible part of a PDF page while zoomed in */
  private detail: null | { pageId: string; turn?: number; zoom: number; region: BBox; canvas: HTMLCanvasElement } = null;
  private detailJob = "";
  /** teacher mode: laser trails and disappearing ink (never saved) */
  private ephemeral: { pageId: string; kind: "laser" | "fade"; color: string; size: number; pts: [number, number, number][]; end: number }[] = [];
  private ephLive: null | { pointerId: number; item: NoteEngine["ephemeral"][number] } = null;
  private ephRaf = 0;

  constructor(
    host: HTMLElement,
    public tools: ToolState,
    private cb: EngineCallbacks,
  ) {
    this.host = host;
    this.main = document.createElement("canvas");
    this.over = document.createElement("canvas");
    for (const c of [this.main, this.over]) {
      c.style.position = "absolute";
      c.style.inset = "0";
      c.style.width = "100%";
      c.style.height = "100%";
      host.appendChild(c);
    }
    this.over.style.touchAction = "none";
    this.zoomHint.className = "zoom-hint";
    host.appendChild(this.zoomHint);
    this.mctx = this.main.getContext("2d")!;
    // desynchronized: lower latency where supported (ignored elsewhere)
    this.octx = (this.over.getContext("2d", { desynchronized: true }) ?? this.over.getContext("2d"))!;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.bindInput();
    this.resize();
  }

  destroy() {
    if (NoteEngine.penIn === this) NoteEngine.penIn = null;
    clearTimeout(this.shapingTimer);
    this.ro.disconnect();
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.overlayRaf);
    cancelAnimationFrame(this.inertiaRaf);
    cancelAnimationFrame(this.zoomAnim);
    clearTimeout(this.zoomTimer);
    this.unbind?.();
    this.zoomHint.remove();
    this.main.remove();
    this.over.remove();
    for (const id of [...this.cache.keys()]) this.drop(id);
    this.frameListeners.clear();
    this.pageListeners.clear();
  }

  // ---------------------------------------------------------------- pages

  /** Paper for the empty page that always waits at the end; null = none. Set by the editor. */
  spareFor: (pages: Page[]) => Page | null = () => null;
  /** That page. It isn't part of `pages` (and is saved nowhere) until something is on it, but everybody sees it: whoever counts pages counts it. */
  spare: Page | null = null;
  /** everything on the desk: the pages and the spare one */
  private sheets: Page[] = [];

  private refreshSheets() {
    const want = this.reading ? null : this.spareFor(this.pages);
    const have = this.spare;
    const fits =
      want && have && !this.pages.some((p) => p.id === have.id) &&
      (["template", "paper", "width", "height"] as const).every((k) => want[k] === have[k]) && want.pdf?.fileId === have.pdf?.fileId;
    if (!fits) this.spare = want;
    this.sheets = this.spare ? [...this.pages, this.spare] : this.pages;
    this.computeLayout();
    this.dropLost();
  }

  /** The page under the pencil may go away in the middle of a stroke: someone deleted it, or reading mode hides it. */
  private dropLost() {
    const gone = (id?: string) => !!id && !this.sheets.some((p) => p.id === id);
    if (gone(this.live?.page.id)) {
      clearTimeout(this.live!.holdTimer);
      this.live = null;
    }
    if (gone(this.erasing?.page.id)) this.erasing = null;
    if (gone(this.lasso?.page.id)) this.lasso = null;
    if (gone(this.dragSel?.page.id)) this.dragSel = null;
    if (gone(this.taping?.pageId)) this.taping = null;
    if (gone(this.shaping?.pageId)) this.shaping = null;
  }

  /** Put the new version of a page in its place; the spare page becomes a real one. */
  private replace(page: Page) {
    if (page.id === this.spare?.id) {
      const here = this.currentPage()?.id;
      this.pages = [...this.pages, page];
      this.spare = null;
      this.refreshSheets();
      this.clampView();
      this.stay(here); // the new page below must not change which one someone is on
      this.requestRender();
    } else {
      const i = this.pages.findIndex((p) => p.id === page.id);
      if (i >= 0) this.pages[i] = this.sheets[i] = page;
    }
    this.pageListeners.forEach((f) => f(page));
  }

  /** The page behind this one, maybe the spare one. */
  pageAfter(id: string): Page | undefined {
    return this.sheets[this.sheets.findIndex((p) => p.id === id) + 1];
  }

  strokeDone(page: Page, s: Stroke) {
    this.cb.onStrokeDone?.(page, s);
  }

  /** Put this place of a page into the upper left corner. */
  lookAt(pageId: string, x: number, y: number, zoom: number) {
    const l = this.layout[this.sheets.findIndex((p) => p.id === pageId)];
    if (!l) return;
    this.fitted = true;
    this.zoom = zoom;
    this.offX = -(l.x + x) * zoom;
    this.offY = -(l.y + y) * zoom;
    this.clampView();
    this.requestRender();
    this.requestOverlay();
    this.scheduleIdle();
  }

  /** screen px per point */
  get scale() {
    return this.zoom;
  }
  get height() {
    return this.vh;
  }
  /** what lies over the page and moves with it goes in here */
  get frameHost() {
    return this.host.parentElement!;
  }

  /** The page someone is looking at (maybe the spare one). */
  currentPage(): Page | undefined {
    return this.sheets[this.currentIndex()];
  }

  setPages(pages: Page[], keepView = true) {
    this.pages = pages;
    this.refreshSheets();
    for (const p of this.sheets) if (!this.versions.has(p.id)) this.versions.set(p.id, 0);
    for (const id of [...this.cache.keys()]) if (!this.page(id)) this.drop(id);
    if (this.selection && !this.page(this.selection.pageId)) this.clearSelection();
    if (!keepView || !this.fitted) this.fitWidth();
    this.clampView();
    this.requestRender();
  }

  /** Other pages or another order, without moving what someone is looking at. */
  setPagesInPlace(pages: Page[]) {
    const i = this.currentIndex();
    const id = this.sheets[i]?.id;
    const { x, y } = this.layout[i] ?? { x: 0, y: 0 };
    this.setPages(pages);
    const k = this.sheets.findIndex((p) => p.id === id);
    if (k >= 0) this.offY += (y - this.layout[k].y) * this.zoom;
    if (k >= 0 && this.sideways) this.offX += (x - this.layout[k].x) * this.zoom;
    this.clampView();
    this.requestRender();
  }

  /** Call after a page's content changed outside the engine (e.g. tutor marks, template). */
  pageUpdated(page: Page, contentChanged = true) {
    this.replace(page);
    if (contentChanged) {
      this.bump(page.id);
      const e = this.cache.get(page.id);
      if (e) e.base = null;
    }
    this.refreshSheets(); // the last page's paper may be different now
    this.requestRender();
  }

  /** The page as it is after another device changed it. */
  pageFromElsewhere(page: Page) {
    const old = this.page(page.id);
    if (!old) return;
    // undoing must only take back what was done here: put the others' changes into every step
    const reuse = <T extends { id: string }>(now: T[], was: T[]) => {
      const by = new Map(was.map((x) => [x.id, x]));
      return now.map((x) => (same(by.get(x.id), x) ? by.get(x.id)! : x));
    };
    page = { ...page, strokes: reuse(page.strokes, old.strokes), items: reuse(page.items ?? [], old.items ?? []) };
    const rebase = (s: Snap): Snap => ({
      ...s,
      strokes: mergeList(old.strokes, s.strokes, page.strokes, true),
      items: mergeList(old.items ?? [], s.items ?? [], page.items ?? [], true),
    });
    if (this.erasing?.page.id === page.id) this.erasing.before = rebase(this.erasing.before);
    for (const op of [...this.undoStack, ...this.redoStack, ...(this.unfinished ? [this.unfinished] : [])].flatMap((o): Change[] => (o.also ? [o, o.also] : [o]))) {
      if (op.pageId !== page.id) continue;
      op.before = rebase(op.before);
      op.after = rebase(op.after);
    }
    if (this.live?.page.id === page.id) this.live.page = page;
    const sameBack = page.template === old.template && page.paper === old.paper && page.width === old.width && page.height === old.height && same(page.pdf, old.pdf);
    const added = page.strokes.slice(old.strokes.length);
    const onlyInk = sameBack && old.strokes.every((s, i) => page.strokes[i] === s) && same(page.items, old.items ?? []);
    const e = this.cache.get(page.id);
    const version = this.versions.get(page.id) ?? 0;
    if (onlyInk && e && e.version === version && !page.items?.some((i) => i.type === "tape")) {
      // someone is writing along: paint only the new strokes
      this.replace(page);
      const ctx = e.ink.getContext("2d")!;
      ctx.setTransform(e.scale, 0, 0, e.scale, 0, 0);
      drawStrokes(ctx, added, isDark(page.paper));
      this.versions.set(page.id, version + 1);
      e.version = version + 1;
      this.requestRender();
    } else if (sameBack) {
      this.replace(page);
      this.bump(page.id);
      this.requestRender();
    } else this.pageUpdated(page);
    if (this.selection?.pageId === page.id) {
      const there = new Set([...page.strokes, ...(page.items ?? [])].map((x) => x.id));
      this.setSelection(page, new Set([...this.selection.ids].filter((id) => there.has(id))));
    }
  }

  /** Is something being drawn, erased or moved right now? */
  get active() {
    return !!(this.live || this.taping || this.erasing || this.lasso || this.dragSel || this.shaping?.drag || this.ephLive || this.guideGrab);
  }

  /** In the middle of something that other people's strokes would disturb (writing isn't). */
  get occupied() {
    return this.holding || (this.active && !this.live);
  }

  page(id: string) {
    return this.sheets.find((p) => p.id === id) ?? null;
  }

  private bump(id: string) {
    this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
  }

  /** Playing a recording: ink written later than `now` is only hinted at. */
  setPlayback(p: { from: number; to: number; now: number } | null) {
    const before = this.playback;
    this.playback = p;
    for (const page of this.pages) {
      const n = this.later(page)?.size ?? 0;
      const last = before ? (this.dimmed.get(page.id) ?? 0) : 0;
      this.dimmed.set(page.id, n);
      if (n === last) continue;
      this.bump(page.id);
      this.requestRender();
    }
  }

  private later(page: Page): Set<string> | undefined {
    const pb = this.playback;
    if (!pb) return undefined;
    const ids = page.strokes.filter((s) => s.t && s.t > pb.now && s.t >= pb.from && s.t <= pb.to).map((s) => s.id);
    return ids.length ? new Set(ids) : undefined;
  }

  setReading(on: boolean) {
    this.reading = on;
    if (on) this.clearSelection();
    this.refreshSheets();
    this.clampView();
    this.requestRender();
  }

  setDarkDesk(dark: boolean) {
    this.darkDesk = dark;
    this.requestRender();
  }

  /** Pages side by side, one at a time: a swipe turns the page. */
  setSideways(on: boolean) {
    if (on === this.sideways) return;
    const i = this.currentIndex();
    this.sideways = on;
    this.computeLayout();
    this.scrollToPage(i);
  }

  private computeLayout() {
    this.docW = Math.max(1, ...this.sheets.map((p) => p.width));
    if (this.sideways) {
      // the next page waits just outside the screen
      const step = this.cell();
      this.layout = this.sheets.map((p, i) => ({ x: i * step + (this.docW - p.width) / 2, y: 0 }));
      this.docH = Math.max(1, ...this.sheets.map((p) => p.height));
      return;
    }
    let y = 0;
    this.layout = this.sheets.map((p) => {
      const l = { x: (this.docW - p.width) / 2, y };
      y += p.height + GAP;
      return l;
    });
    this.docH = Math.max(1, y - GAP);
  }

  // ---------------------------------------------------------------- view

  private resize() {
    const r = this.host.getBoundingClientRect();
    const here = this.currentIndex();
    const page = this.sheets[here]?.id;
    const atFit = this.fitted && r.width > 0 && r.width !== this.vw && Math.abs(this.zoom / this.fitZoom() - 1) < 0.01;
    const top = -this.offY / this.zoom;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.vw = r.width;
    this.vh = r.height;
    for (const c of [this.main, this.over]) {
      c.width = Math.max(1, Math.round(r.width * this.dpr));
      c.height = Math.max(1, Math.round(r.height * this.dpr));
    }
    if (this.sideways) this.computeLayout();
    if (!this.fitted && this.pages.length) this.fitWidth();
    else if (atFit) {
      // turned the iPad or opened a side panel: still fits, still the same place
      this.zoom = this.fitZoom();
      this.offY = -top * this.zoom;
      this.scheduleIdle();
    }
    if (this.sideways) this.offX = this.range(here)[1];
    this.clampView();
    this.stay(page);
    this.requestRender();
    this.drawOverlay();
  }

  /** from one page to the next, when they lie side by side */
  private cell() {
    return this.docW + (PAD * 2 + 4) / this.fitZoom();
  }

  /** Between these the page may be moved sideways without turning it. */
  private range(i: number) {
    const left = i * this.cell() * this.zoom,
      w = this.docW * this.zoom;
    if (w + PAD * 2 <= this.vw) return [(this.vw - w) / 2 - left, (this.vw - w) / 2 - left];
    return [this.vw - w - PAD - left, PAD - left];
  }

  /** After a swipe: on to the next page, or back to where it belongs. */
  private settle(from: number, vx: number) {
    this.turnedFrom = from;
    const [min, max] = this.range(from);
    const over = this.offX < min ? this.offX - min : this.offX > max ? this.offX - max : 0;
    const turn = Math.abs(over) > this.vw * 0.22 || (Math.abs(over) > 4 && Math.abs(vx) > 0.35 && Math.sign(vx) === Math.sign(over));
    const to = Math.max(0, Math.min(this.sheets.length - 1, from - (turn ? Math.sign(over) : 0)));
    if (!over) return false;
    this.turnTo(to, over > 0);
    return true;
  }

  /** Glides to a page; `end`: to its right side, when coming from there. */
  private turnTo(i: number, end = false) {
    const [min, max] = this.range(i);
    const x0 = this.offX,
      y0 = this.offY;
    const x1 = i === this.turnedFrom ? Math.max(min, Math.min(max, x0)) : end ? min : max;
    const y1 = i === this.turnedFrom ? y0 : PAD;
    const t0 = performance.now();
    cancelAnimationFrame(this.inertiaRaf);
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 240);
      const e = 1 - (1 - k) ** 3;
      this.offX = x0 + (x1 - x0) * e;
      this.offY = y0 + (y1 - y0) * e;
      if (k === 1) this.clampView();
      this.requestRender();
      this.requestOverlay();
      if (k < 1) this.inertiaRaf = requestAnimationFrame(step);
      else this.scheduleIdle();
    };
    this.interacting = true;
    step();
  }

  /** the zoom at which the page fills the width: 100 % */
  private fitZoom() {
    return Math.max(0.2, Math.min((this.vw - PAD * 2) / this.docW, 2.2));
  }

  /** Limits, and rest at 100 %, 150 % … */
  private calmZoom(z: number) {
    const fit = this.fitZoom();
    return restZoom(Math.max(fit * 0.5, Math.min(Math.max(6, fit * 3), z)), fit);
  }

  private showZoom(at: number | null) {
    const h = this.zoomHint;
    h.textContent = `${Math.round((this.zoom / this.fitZoom()) * 100)} %`;
    // the iPad cannot tap back, so coming to rest is something to see
    h.className = "zoom-hint on" + (at ? " rest" : "");
    clearTimeout(this.zoomTimer);
    this.zoomTimer = window.setTimeout(() => (h.className = "zoom-hint"), 900);
  }

  /** Glide to a zoom, keeping the given screen point where it is. */
  private glideTo(zoom: number, cx: number, cy: number) {
    const from = this.zoom;
    const px = (cx - this.offX) / from;
    const py = (cy - this.offY) / from;
    const t0 = performance.now();
    cancelAnimationFrame(this.zoomAnim);
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 180);
      this.zoom = from + (zoom - from) * (1 - (1 - k) ** 3);
      this.offX = cx - px * this.zoom;
      this.offY = cy - py * this.zoom;
      this.clampView();
      this.requestRender();
      this.requestOverlay();
      this.showZoom(k === 1 ? 1 : null);
      if (k < 1) this.zoomAnim = requestAnimationFrame(step);
      else this.scheduleIdle();
    };
    this.interacting = true;
    step();
  }

  fitWidth() {
    if (!this.vw) return;
    const at = this.currentIndex();
    this.zoom = this.fitZoom();
    const ci = this.fitted ? at : 0; // asked before the zoom changed
    this.fitted = true;
    if (this.sideways) this.offX = this.range(ci)[1];
    this.offY = PAD - (this.layout[ci]?.y ?? 0) * this.zoom;
    this.clampView();
    this.stay(this.sheets[ci]?.id);
    this.requestRender();
    this.scheduleIdle();
  }

  private clampView() {
    if (this.sideways) {
      const i = this.currentIndex();
      const [min, max] = this.range(i);
      if (this.gesture?.panning) {
        // the finger pulls the next page in; before the first and behind the last it gets heavy
        const [first, last] = [this.range(0)[1], this.range(this.sheets.length - 1)[0]];
        if (this.offX > first) this.offX = first + (this.offX - first) * 0.35;
        if (this.offX < last) this.offX = last + (this.offX - last) * 0.35;
      } else this.offX = Math.min(max, Math.max(min, this.offX));
      const h = (this.sheets[i]?.height ?? 0) * this.zoom;
      this.offY = Math.min(PAD, Math.max(Math.min(PAD, this.vh - h - PAD * 3), this.offY));
      return;
    }
    const cw = this.docW * this.zoom;
    const ch = this.docH * this.zoom;
    if (cw + PAD * 2 <= this.vw) this.offX = (this.vw - cw) / 2;
    else this.offX = Math.min(PAD, Math.max(this.vw - cw - PAD, this.offX));
    const minY = Math.min(PAD, this.vh - ch - PAD * 3);
    this.offY = Math.min(PAD, Math.max(minY, this.offY));
  }

  /** From the year to a month, to a week and back. */
  followCalendar(page: Page, x: number, y: number) {
    const to = calendarTap(page, x, y);
    if (!to) return;
    const at = (t: string) => this.pages.findIndex((p) => p.template.startsWith(t));
    const i = at(to);
    // the first and the last week may belong to a month outside
    this.scrollToPage(i >= 0 ? i : Math.max(at("cal-y"), 0));
  }

  scrollToPage(index: number) {
    const l = this.layout[index];
    if (!l) return;
    cancelAnimationFrame(this.inertiaRaf); // or a swipe that is still gliding wins
    this.offY = PAD - l.y * this.zoom;
    if (this.sideways) this.offX = this.range(index)[1];
    this.clampView();
    this.stay(this.sheets[index].id);
    this.requestRender();
    this.scheduleIdle();
  }

  /** The page someone went to. It is the current one until the view moves, even if several fit on the screen. */
  private aim: { id: string; y: number; offY: number; zoom: number } | null = null;
  private stay(id: string | undefined) {
    const l = this.layout[this.sheets.findIndex((p) => p.id === id)];
    if (id && l) this.aim = { id, y: l.y, offY: this.offY, zoom: this.zoom };
  }

  /** Back to a view as it was: how far a page was scrolled, and how big. */
  viewNow(pageId: string) {
    const l = this.layout[this.pages.findIndex((p) => p.id === pageId)];
    return l ? { id: pageId, x: this.sideways ? this.offX + l.x * this.zoom : this.offX, y: this.offY + l.y * this.zoom, zoom: this.zoom } : null;
  }
  backTo(v: { id: string; x: number; y: number; zoom: number }) {
    const l = this.layout[this.pages.findIndex((p) => p.id === v.id)];
    if (!l) return;
    this.zoom = v.zoom;
    this.offX = this.sideways ? v.x - l.x * v.zoom : v.x;
    this.offY = v.y - l.y * v.zoom;
    this.clampView();
    this.requestRender();
    this.scheduleIdle();
  }

  /** Scroll so that a region of a page (page coords) is visible. */
  revealRegion(pageId: string, r: BBox) {
    const i = this.sheets.findIndex((p) => p.id === pageId);
    const l = this.layout[i];
    if (!l) return;
    const top = (l.y + r.y) * this.zoom + this.offY;
    const bottom = top + r.h * this.zoom;
    const there = !this.sideways || i === this.currentIndex();
    if (!there) this.offX = this.range(i)[1];
    if (!there || top < 80 || bottom > this.vh - 80) {
      this.offY = this.vh / 3 - (l.y + r.y) * this.zoom;
      this.clampView();
      this.requestRender();
      this.scheduleIdle();
    }
  }

  zoomBy(f: number, cx = this.vw / 2, cy = this.vh / 2) {
    const z = Math.max(0.25, Math.min(6, this.zoom * f));
    const px = (cx - this.offX) / this.zoom;
    const py = (cy - this.offY) / this.zoom;
    this.zoom = z;
    this.offX = cx - px * z;
    this.offY = cy - py * z;
    this.clampView();
    this.requestRender();
    this.scheduleIdle();
  }

  currentIndex(): number {
    if (this.sideways) {
      const middle = (this.vw / 2 - this.offX) / this.zoom;
      return Math.max(0, Math.min(this.sheets.length - 1, Math.round((middle - this.docW / 2) / this.cell())));
    }
    if (this.aim && this.aim.offY === this.offY && this.aim.zoom === this.zoom) {
      const i = this.sheets.findIndex((p) => p.id === this.aim!.id);
      if (i >= 0 && this.layout[i].y === this.aim.y) return i;
    }
    // scrolled to the very end: that is the last page, however short it is
    const end = this.vh - this.docH * this.zoom - PAD * 3;
    if (end < PAD && this.offY <= end + 1) return Math.max(0, this.sheets.length - 1);
    const cy = (this.vh * 0.4 - this.offY) / this.zoom;
    let best = 0;
    for (let i = 0; i < this.layout.length; i++) {
      if (this.layout[i].y <= cy) best = i;
    }
    // pages so short that the one before is still there as a whole: then it is that one
    while (best > 0 && this.layout[best - 1].y * this.zoom + this.offY >= 0) best--;
    return best;
  }

  /** Visible part of the current page, in page coordinates. */
  visibleRegion(page: Page): BBox {
    const r = this.pageScreenRect(page);
    if (!r) return { x: 0, y: 0, w: page.width, h: page.height };
    const x0 = Math.max(0, -r.x / this.zoom);
    const y0 = Math.max(0, -r.y / this.zoom);
    const x1 = Math.min(page.width, (this.vw - r.x) / this.zoom);
    const y1 = Math.min(page.height, (this.vh - r.y) / this.zoom);
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  }

  /** screen (css px) -> page coordinates; returns null if not over a page */
  hitPage(sx: number, sy: number, slack = 0): { page: Page; x: number; y: number } | null {
    const dx = (sx - this.offX) / this.zoom;
    const dy = (sy - this.offY) / this.zoom;
    for (let i = 0; i < this.sheets.length; i++) {
      const p = this.sheets[i];
      const l = this.layout[i];
      if (dx >= l.x - slack && dx <= l.x + p.width + slack && dy >= l.y - slack && dy <= l.y + p.height + slack) {
        return { page: p, x: dx - l.x, y: dy - l.y };
      }
    }
    return null;
  }

  private toPage(page: Page, sx: number, sy: number) {
    const i = this.sheets.findIndex((p) => p.id === page.id);
    const l = this.layout[i] ?? { x: 0, y: 0 };
    return { x: (sx - this.offX) / this.zoom - l.x, y: (sy - this.offY) / this.zoom - l.y };
  }

  pageScreenRect(page: Page | string) {
    const id = typeof page === "string" ? page : page.id;
    const i = this.sheets.findIndex((p) => p.id === id);
    const l = this.layout[i];
    if (!l) return null;
    const p = this.sheets[i];
    return {
      x: this.offX + l.x * this.zoom,
      y: this.offY + l.y * this.zoom,
      w: p.width * this.zoom,
      h: p.height * this.zoom,
    };
  }

  /** Page-coordinate rectangle → screen rectangle (css px, relative to the canvas). */
  toScreen(pageId: string, r: BBox) {
    const pr = this.pageScreenRect(pageId);
    if (!pr) return null;
    return { x: pr.x + r.x * this.zoom, y: pr.y + r.y * this.zoom, w: r.w * this.zoom, h: r.h * this.zoom };
  }

  // ---------------------------------------------------------------- render

  requestRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  private scheduleIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => {
      this.interacting = false;
      if (this.guide && !this.guideInView()) this.layGuide(this.guide.kind); // comes along
      this.requestRender();
    }, 180);
  }

  private targetScale(page: Page) {
    const cap = Math.min(4, 4096 / Math.max(page.width, page.height));
    const want = this.zoom * this.dpr;
    // quantize so tiny zoom changes don't trigger re-renders
    const q = Math.pow(2, Math.round(Math.log2(want) * 4) / 4);
    return Math.min(cap, q);
  }

  /** ids not drawn into the page cache (being dragged or edited) */
  private excluded(pageId: string): Set<string> | undefined {
    const ex = new Set<string>();
    if (this.dragSel?.page.id === pageId && this.selection) this.selection.ids.forEach((i) => ex.add(i));
    if (this.editingId) ex.add(this.editingId);
    if (this.shaping?.drag && this.shaping.pageId === pageId) ex.add(this.shaping.id);
    return ex.size ? ex : undefined;
  }

  private async build(page: Page, scale: number) {
    const key = page.id;
    if (this.building.has(key)) return;
    this.building.add(key);
    try {
      const version = this.versions.get(key) ?? 0;
      const old = this.cache.get(key);
      let base: HTMLCanvasElement | null = null;
      if (page.pdf) {
        base = old?.base && old.scale === scale ? old.base : await renderBase(page, scale);
      }
      const ink = document.createElement("canvas");
      ink.width = Math.max(1, Math.round(page.width * scale));
      ink.height = Math.max(1, Math.round(page.height * scale));
      const cur = this.page(key) ?? page;
      const repaint = () => {
        this.bump(key);
        this.requestRender();
      };
      renderInk(ink, base, cur, scale, this.excluded(key), repaint, this.later(cur));
      // the page might have changed while the PDF rendered; then just retry
      if ((this.versions.get(key) ?? 0) === version) {
        const before = this.cache.get(key);
        this.cache.set(key, { scale, version, base, ink, lastUsed: performance.now() });
        freeCanvas(before?.ink);
        if (before?.base !== base) freeCanvas(before?.base);
        this.evict();
      }
    } finally {
      this.building.delete(key);
      this.requestRender();
    }
  }

  private evict() {
    if (this.cache.size <= MAX_CACHE) return;
    // never one that is on the screen: it would be drawn again at once, pushing out the next one, without end
    const near = new Set(this.sheets.filter((_, i) => this.near(i)).map((p) => p.id));
    const entries = [...this.cache.entries()].filter(([k]) => !near.has(k)).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    while (entries.length && this.cache.size > MAX_CACHE) this.drop(entries.shift()![0]);
  }

  /** on the screen or just next to it */
  private near(i: number) {
    const l = this.layout[i],
      p = this.sheets[i];
    const x = this.offX + l.x * this.zoom,
      y = this.offY + l.y * this.zoom;
    return y <= this.vh + 200 && y + p.height * this.zoom >= -200 && x <= this.vw + 200 && x + p.width * this.zoom >= -200;
  }

  private drop(id: string) {
    const c = this.cache.get(id);
    this.cache.delete(id);
    freeCanvas(c?.ink);
    freeCanvas(c?.base);
  }

  private lastView = { i: -1, z: 0 };

  private render() {
    const ci = this.currentIndex();
    if (ci !== this.lastView.i || this.zoom !== this.lastView.z) {
      this.lastView = { i: ci, z: this.zoom };
      this.cb.onView(ci, this.zoom);
    }
    const ctx = this.mctx;
    const dpr = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.darkDesk ? DESK_DARK : DESK;
    ctx.fillRect(0, 0, this.main.width, this.main.height);
    const now = performance.now();
    for (let i = 0; i < this.sheets.length; i++) {
      const page = this.sheets[i];
      const l = this.layout[i];
      const sx = this.offX + l.x * this.zoom;
      const sy = this.offY + l.y * this.zoom;
      const sw = page.width * this.zoom;
      const sh = page.height * this.zoom;
      if (!this.near(i)) continue;
      const visible = sy < this.vh && sy + sh > 0 && sx < this.vw && sx + sw > 0;

      // shadow + paper
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.16)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = page.paper;
      ctx.fillRect(sx, sy, sw, sh);
      ctx.restore();

      const want = this.targetScale(page);
      let entry = this.cache.get(page.id);
      const version = this.versions.get(page.id) ?? 0;
      const stale = !entry || entry.version !== version || (!this.interacting && Math.abs(entry.scale - want) > 0.01);
      if (stale && !this.building.has(page.id) && (!this.interacting || !entry)) {
        void this.build(page, want);
        entry = this.cache.get(page.id); // the old drawing is gone if the new one is ready already
      }
      const highZoom = this.zoom * dpr > want * 1.15;
      const detail = page.pdf && highZoom && visible && !this.interacting ? this.pdfDetail(page) : null;
      if (visible && highZoom && !this.interacting && (!page.pdf || detail)) {
        // zoomed in beyond the cache: draw vectors directly for crisp ink
        ctx.save();
        ctx.beginPath();
        ctx.rect(sx, sy, sw, sh);
        ctx.clip();
        ctx.setTransform(dpr * this.zoom, 0, 0, dpr * this.zoom, sx * dpr, sy * dpr);
        drawTemplate(ctx, page);
        if (detail) ctx.drawImage(detail.canvas, detail.region.x, detail.region.y, detail.region.w, detail.region.h);
        drawPageContent(ctx, page, this.excluded(page.id), undefined, this.later(page));
        ctx.restore();
      } else if (entry) {
        entry.lastUsed = now;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(entry.ink, sx, sy, sw, sh);
      }
      if (page.marks?.length) this.drawMarks(ctx, page, sx, sy);
    }
    this.frameListeners.forEach((f) => f());
  }

  /** The sharp cut-out for the current view, or null while it is being rendered. */
  private pdfDetail(page: Page) {
    const v = this.visibleRegion(page);
    const d = this.detail;
    if (d && d.pageId === page.id && d.turn === page.pdf?.turn && d.zoom === this.zoom) {
      const r = d.region;
      if (v.x >= r.x - 0.5 && v.y >= r.y - 0.5 && v.x + v.w <= r.x + r.w + 0.5 && v.y + v.h <= r.y + r.h + 0.5) return d;
    }
    const zoom = this.zoom;
    const job = [page.id, page.pdf?.turn, zoom, v.x, v.y, v.w, v.h].join();
    if (job !== this.detailJob) {
      this.detailJob = job;
      const scale = zoom * this.dpr;
      renderPdfRegion(page.pdf!.fileId, page.pdf!.pageIndex, scale, v, page.pdf!.turn)
        .then((canvas) => {
          if (this.detailJob !== job) return;
          this.detail = { pageId: page.id, turn: page.pdf?.turn, zoom, region: { x: v.x, y: v.y, w: canvas.width / scale, h: canvas.height / scale }, canvas };
          this.requestRender();
        })
        .catch(() => {});
    }
    return null;
  }

  private drawMarks(ctx: CanvasRenderingContext2D, page: Page, sx: number, sy: number) {
    const z = this.zoom;
    ctx.save();
    let n = 0;
    page.marks!.forEach((m) => {
      const color = m.kind === "error" ? "#e0464e" : m.kind === "good" ? "#2f9e6b" : "#e8a33d";
      const x = sx + m.x * page.width * z;
      const y = sy + m.y * page.height * z;
      const w = m.w * page.width * z;
      const h = m.h * page.height * z;
      if (m.id.startsWith("live:")) {
        // live tutor: a small dot in the margin, not a big box
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(Math.max(sx + 12, x - 14), y + h / 2, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 0.5;
        ctx.beginPath();
        ctx.moveTo(x, y + h + 2);
        ctx.lineTo(x + w, y + h + 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
        return;
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 8);
      ctx.stroke();
      ctx.setLineDash([]);
      const bx = x + w,
        by = y;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(bx, by, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = "600 12px -apple-system, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(++n), bx, by + 0.5);
    });
    ctx.restore();
  }

  private markAt(sx: number, sy: number): { page: Page; mark: TutorMark } | null {
    for (const page of this.pages) {
      if (!page.marks?.length) continue;
      const r = this.pageScreenRect(page)!;
      for (const m of page.marks) {
        const x = r.x + m.x * r.w,
          y = r.y + m.y * r.h,
          w = m.w * r.w,
          h = m.h * r.h;
        if (m.id.startsWith("live:")) {
          const dx = Math.max(r.x + 12, x - 14);
          if ((sx - dx) ** 2 + (sy - (y + h / 2)) ** 2 < 20 ** 2) return { page, mark: m };
          continue;
        }
        const nearBadge = (sx - (x + w)) ** 2 + (sy - y) ** 2 < 22 ** 2;
        if (nearBadge || (sx >= x && sx <= x + w && sy >= y && sy <= y + h)) return { page, mark: m };
      }
    }
    return null;
  }

  requestOverlay() {
    if (this.overlayRaf) return;
    this.overlayRaf = requestAnimationFrame(() => {
      this.overlayRaf = 0;
      this.drawOverlay();
    });
  }

  private drawOverlay() {
    const ctx = this.octx;
    const dpr = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.over.width, this.over.height);
    const pageTransform = (page: Page) => {
      const r = this.pageScreenRect(page)!;
      ctx.setTransform(dpr * this.zoom, 0, 0, dpr * this.zoom, r.x * dpr, r.y * dpr);
    };
    if (this.live) {
      pageTransform(this.live.page);
      drawLiveStroke(ctx, this.live.stroke);
    }
    this.drawShapeHandles(ctx, pageTransform);
    const on = this.guide && !this.reading ? this.page(this.guide.pageId) : null;
    if (on) {
      pageTransform(on);
      drawGuide(ctx, this.guide!, 1 / this.zoom, isDark(on.paper));
      if (this.live?.rail && this.live.at) {
        pageTransform(this.live.page);
        const s = this.toScreen(this.live.page.id, { x: this.live.at[0], y: this.live.at[1], w: 0, h: 0 })!;
        this.pill(ctx, measured(this.live.rail), s.x, Math.max(20, s.y - 44));
      }
    }
    if (this.lasso && this.lasso.poly.length > 1) {
      pageTransform(this.lasso.page);
      ctx.lineWidth = 1.2 / this.zoom;
      ctx.setLineDash([5 / this.zoom, 4 / this.zoom]);
      ctx.strokeStyle = "#3478f6";
      ctx.fillStyle = "rgba(52,120,246,0.06)";
      ctx.beginPath();
      this.lasso.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const marked = this.textMark && this.page(this.textMark.pageId);
    if (marked) {
      pageTransform(marked);
      ctx.fillStyle = "rgba(52,120,246,0.26)";
      for (const b of this.textMark!.boxes) ctx.fillRect(b.x, b.y, b.w, b.h);
    }
    if (this.selection) {
      const page = this.page(this.selection.pageId);
      if (page) {
        pageTransform(page);
        const d = this.dragSel;
        const t = d?.t ?? { dx: 0, dy: 0, s: 1, ax: 0, ay: 0 };
        if (d) {
          ctx.save();
          ctx.translate(t.ax + t.dx, t.ay + t.dy);
          ctx.scale(t.s, t.s);
          ctx.translate(-t.ax, -t.ay);
          if (t.r) {
            ctx.translate(t.cx!, t.cy!);
            ctx.rotate(t.r);
            ctx.translate(-t.cx!, -t.cy!);
          }
          const ids = this.selection.ids;
          drawItems(
            ctx,
            (page.items ?? []).filter((i) => ids.has(i.id)),
          );
          drawStrokes(
            ctx,
            page.strokes.filter((s) => ids.has(s.id)),
            isDark(page.paper),
          );
          drawTapes(
            ctx,
            (page.items ?? []).filter((i) => ids.has(i.id)),
          );
          ctx.restore();
        }
        const b = this.selection.bbox;
        const x = t.ax + (b.x - t.ax) * t.s + t.dx;
        const y = t.ay + (b.y - t.ay) * t.s + t.dy;
        const w = b.w * t.s,
          h = b.h * t.s;
        ctx.save();
        if (t.r) {
          ctx.translate(t.cx!, t.cy!);
          ctx.rotate(t.r);
          ctx.translate(-t.cx!, -t.cy!);
        }
        // (making room shows a line instead)
        if (d?.mode === "space") ctx.beginPath(), ctx.rect(0, 0, 0, 0), ctx.clip();
        ctx.lineWidth = 1.5 / this.zoom;
        ctx.setLineDash([6 / this.zoom, 4 / this.zoom]);
        ctx.strokeStyle = "#3478f6";
        ctx.strokeRect(x, y, w, h);
        ctx.setLineDash([]);
        // scale handle
        ctx.fillStyle = "#fff";
        ctx.lineWidth = 2 / this.zoom;
        ctx.beginPath();
        ctx.arc(x + w, y + h, 9 / this.zoom, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // rotate handle: a circle with a turning arrow
        const u = 1 / this.zoom;
        ctx.translate(x, y + h);
        ctx.scale(u, u);
        ctx.beginPath();
        ctx.arc(0, 0, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, 5.5, -2.4, 2.2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-7.6, -5.8);
        ctx.lineTo(-3.4, -4.6);
        ctx.lineTo(-4.8, -0.6);
        ctx.stroke();
        ctx.restore();
        if (t.r !== undefined && d?.mode === "rotate") {
          const s = this.toScreen(page.id, { x: t.cx!, y: t.cy!, w: 0, h: 0 })!;
          this.pill(ctx, `${Math.round((t.r * 180) / Math.PI)}°`, s.x, s.y);
        }
      }
    }
    const spaced = this.spacing && this.page(this.spacing.pageId);
    if (spaced) {
      pageTransform(spaced);
      this.drawSpacing(ctx, spaced);
    }
    if (this.taping) {
      const t = this.tapeRect();
      const page = this.page(this.taping.pageId);
      if (page) {
        pageTransform(page);
        ctx.globalAlpha = 0.75;
        drawTape(ctx, { ...t, color: this.tools.tapeColor });
        ctx.globalAlpha = 1;
      }
    }
    if (this.ephemeral.length) this.drawEphemeral(ctx);
    if (this.cursor) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.strokeStyle = "rgba(60,60,60,0.7)";
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(this.cursor.x, this.cursor.y, this.cursor.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  /** A small label on the screen, e.g. with an angle. */
  private pill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.font = "600 14px -apple-system, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const w = Math.max(54, ctx.measureText(text).width + 20);
    ctx.fillStyle = "rgba(43,44,48,0.92)";
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - 14, w, 28, 9);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.fillText(text, x, y + 0.5);
  }

  // ---------------------------------------------------------------- set square, ruler, compass

  /** Lay one into the middle of what is visible, or take it away. */
  layGuide(kind: GuideKind | null) {
    const page = kind && this.currentPage();
    if (!page) this.guide = null;
    else {
      const v = this.visibleRegion(page);
      const old = this.guide?.kind === kind ? this.guide : null;
      this.guide = {
        kind,
        pageId: page.id,
        x: v.x + v.w / 2,
        y: v.y + v.h / 2 + (kind === "set" ? 3 * CM : 0),
        a: old?.a ?? 0,
        r: old?.r ?? 3 * CM,
      };
    }
    this.guideGrab = null;
    this.requestOverlay();
  }

  private guideInView() {
    const g = this.guide!;
    const r = this.toScreen(g.pageId, { x: g.x - 6 * CM, y: g.y - 6 * CM, w: 12 * CM, h: 12 * CM });
    return !!r && r.y < this.vh - 40 && r.y + r.h > 40 && r.x < this.vw && r.x + r.w > 0;
  }

  /** Takes hold of it, if the pointer is on it and doesn't want to draw along an edge. */
  private grabGuide(e: PointerEvent, p: { x: number; y: number }): boolean {
    const g = this.guide;
    const page = g && this.page(g.pageId);
    if (!page) return false;
    const q = this.toPage(page, p.x, p.y);
    const finger = e.pointerType === "touch" && !this.tools.fingerDraw;
    const px = 1 / this.zoom;
    const part = partAt(g, q.x, q.y, px, e.pointerType === "touch");
    if (!part) return false;
    const draws = this.tools.tool === "pen" || this.tools.tool === "highlighter";
    if (part === "body" && !finger && draws && railAt(g, q.x, q.y, REACH * px)) return false;
    this.capture(e.pointerId);
    this.guideGrab = { part, from: { ...g }, start: new Map([[e.pointerId, [q.x, q.y]]]), now: new Map([[e.pointerId, [q.x, q.y]]]) };
    return true;
  }

  /** A finger was added or lifted: go on from here. */
  private regrabGuide(id: number, at: { x: number; y: number } | null) {
    const h = this.guideGrab!;
    if (at) {
      const q = this.toPage(this.page(this.guide!.pageId)!, at.x, at.y);
      h.now.set(id, [q.x, q.y]);
    } else h.now.delete(id);
    if (!h.now.size) this.guideGrab = null;
    else this.guideGrab = { part: h.part, from: { ...this.guide! }, start: new Map(h.now), now: h.now };
  }

  private moveGuide(id: number, p: { x: number; y: number }) {
    const h = this.guideGrab!,
      g = this.guide;
    const page = g && this.page(g.pageId);
    if (!page) return;
    const q = this.toPage(page, p.x, p.y);
    h.now.set(id, [q.x, q.y]);
    const [a0, b0] = [...h.start.values()],
      [a, b] = [...h.now.values()];
    const from = h.from;
    if (h.part === "knob") {
      const [dx, dy] = [a[0] - from.x, a[1] - from.y];
      if (g.kind === "compass") g.r = openTo(Math.hypot(dx, dy) - 30 / this.zoom);
      const w = Math.atan2(dy, dx) - knobAngle(g);
      g.a = g.kind === "compass" ? w : calmAngle(w);
    } else {
      const turn = a0 && b0 && b && g.kind !== "compass";
      const m0 = turn ? [(a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2] : a0,
        m = turn ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : a;
      if (turn) {
        const by = Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.atan2(b0[1] - a0[1], b0[0] - a0[0]);
        g.a = calmAngle(from.a + by);
      }
      const d = g.a - from.a,
        [c, s] = [Math.cos(d), Math.sin(d)];
      const [ox, oy] = [from.x - m0[0], from.y - m0[1]];
      g.x = Math.max(0, Math.min(page.width, m[0] + ox * c - oy * s));
      g.y = Math.max(0, Math.min(page.height, m[1] + ox * s + oy * c));
    }
    this.requestOverlay();
  }

  // ---------------------------------------------------------------- history & changes

  private pushOp(op: Op) {
    this.undoStack.push(op);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.cb.onHistory(true, false);
  }

  /**
   * Change a page's strokes and/or items. Records an undo step unless
   * `record` is false. `incremental` paints a new stroke straight onto the
   * cached bitmap instead of re-rendering the page.
   */
  change(pageId: string, next: Partial<Snap>, opts: { record?: boolean; incremental?: Stroke; before?: Snap } = {}) {
    const page = this.page(pageId);
    if (!page) return;
    const before = opts.before ?? snap(page);
    const np: Page = {
      ...page,
      strokes: next.strokes ?? page.strokes,
      items: next.items ?? page.items ?? [],
      updatedAt: Date.now(),
    };
    if (opts.record !== false) this.pushOp({ pageId, before, after: snap(np) });
    this.commit(page, np, opts.incremental);
  }

  private commit(page: Page, np: Page, incremental?: Stroke) {
    this.replace(np);
    const e = this.cache.get(page.id);
    const prev = this.versions.get(page.id) ?? 0;
    this.versions.set(page.id, prev + 1);
    // (tape lies above the ink, so pages with tape are drawn completely)
    if (incremental && e && e.version === prev && !np.items?.some((i) => i.type === "tape")) {
      // fast path: paint the new stroke onto the cached bitmap …
      const ctx = e.ink.getContext("2d")!;
      ctx.setTransform(e.scale, 0, 0, e.scale, 0, 0);
      drawStrokes(ctx, [incremental], isDark(np.paper));
      e.version = prev + 1;
      // … and onto the screen, instead of redrawing everything after each stroke
      if (!this.raf && !this.interacting && !np.marks?.length) {
        const r = this.pageScreenRect(np)!;
        const m = this.mctx;
        const k = this.dpr * this.zoom;
        m.save();
        m.setTransform(k, 0, 0, k, r.x * this.dpr, r.y * this.dpr);
        m.beginPath();
        m.rect(0, 0, np.width, np.height);
        m.clip();
        drawStrokes(m, [incremental], isDark(np.paper));
        m.restore();
        this.cb.onPageChanged(np);
        return;
      }
    }
    this.cb.onPageChanged(np);
    this.requestRender();
  }

  private applySnap(pageId: string, s: Snap) {
    const page = this.page(pageId);
    if (!page) return;
    this.commit(page, { ...page, strokes: s.strokes, items: s.items, updatedAt: Date.now() });
  }

  /** Go to what was undone if none of it can be seen, otherwise it would look as if nothing happened. */
  private showChange({ pageId, before: a, after: b }: { pageId: string; before: Snap; after: Snap }) {
    const only = <T>(x: T[], y: T[]) => {
      const s = new Set(y);
      return x.filter((v) => !s.has(v));
    };
    const [sa, sb, ia, ib] = [a.strokes, b.strokes, a.items ?? [], b.items ?? []];
    const box = unionBBox([...[...only(sa, sb), ...only(sb, sa)].map(strokeBBox), ...[...only(ia, ib), ...only(ib, ia)].map(itemBBox)]);
    const r = box && this.toScreen(pageId, box);
    if (!r || (r.x < this.vw && r.x + r.w > 0 && r.y < this.vh && r.y + r.h > 0)) return;
    this.offX += this.vw / 2 - (r.x + r.w / 2);
    this.offY += this.vh / 2 - (r.y + r.h / 2);
    this.clampView();
    this.requestRender();
    this.scheduleIdle();
  }

  undo() {
    const op = this.undoStack.pop();
    if (!op) return;
    this.clearSelection();
    // (without the other page, what was moved would be lost or there twice)
    if (!op.also || (this.page(op.pageId) && this.page(op.also.pageId))) {
      this.applySnap(op.pageId, op.before);
      if (op.also) this.applySnap(op.also.pageId, op.also.before);
    }
    this.showChange(op);
    this.redoStack.push(op);
    this.cb.onHistory(this.undoStack.length > 0, true);
  }

  redo() {
    const op = this.redoStack.pop();
    if (!op) return;
    this.clearSelection();
    if (!op.also || (this.page(op.pageId) && this.page(op.also.pageId))) {
      this.applySnap(op.pageId, op.after);
      if (op.also) this.applySnap(op.also.pageId, op.also.after);
    }
    this.showChange(op);
    this.undoStack.push(op);
    this.cb.onHistory(true, this.redoStack.length > 0);
  }

  resetHistory() {
    this.undoStack = [];
    this.redoStack = [];
    this.cb.onHistory(false, false);
  }

  // ---------------------------------------------------------------- items (text & images)

  /** Hide an item from the canvas while React shows an editor for it. */
  setEditing(id: string | null) {
    this.editingId = id;
    this.pages.forEach((p) => {
      if (p.items?.some((i) => i.id === id) || id === null) this.bump(p.id);
    });
    this.requestRender();
  }

  /** Stop hiding an item, but only if it is still the one being edited. */
  endEditing(id: string) {
    if (this.editingId === id) this.setEditing(null);
  }

  upsertItem(pageId: string, item: PageItem) {
    const page = this.page(pageId);
    if (!page) return;
    const items = page.items ?? [];
    const exists = items.some((i) => i.id === item.id);
    this.change(pageId, { items: exists ? items.map((i) => (i.id === item.id ? item : i)) : [...items, item] });
  }

  /** Gives the selected text box a link, or takes it away. */
  linkSelection(link: string | null) {
    const page = this.selectionPage(),
      t = this.selectedText();
    if (!page || !t) return;
    const { link: _, ...plain } = t;
    this.upsertItem(page.id, link ? { ...plain, link } : plain);
  }

  removeItem(pageId: string, id: string) {
    const page = this.page(pageId);
    if (!page?.items?.some((i) => i.id === id)) return;
    this.change(pageId, { items: page.items.filter((i) => i.id !== id) });
  }

  /** Add strokes/items from outside (e.g. the AI) as one undo step. */
  addContent(pageId: string, add: { strokes?: Stroke[]; items?: PageItem[] }) {
    const page = this.page(pageId);
    if (!page) return;
    this.change(pageId, {
      strokes: add.strokes?.length ? [...page.strokes, ...add.strokes] : page.strokes,
      items: add.items?.length ? [...(page.items ?? []), ...add.items] : page.items,
    });
  }

  // ---------------------------------------------------------------- selection

  clearSelection() {
    if (!this.selection) return;
    this.selection = null;
    this.cb.onSelection(null);
    this.requestOverlay();
  }

  selectIds(pageId: string, ids: Set<string>) {
    const page = this.page(pageId);
    if (page) this.setSelection(page, ids);
  }

  private setSelection(page: Page, ids: Set<string>) {
    const boxes = [
      ...page.strokes.filter((s) => ids.has(s.id)).map(strokeBBox),
      ...(page.items ?? []).filter((i) => ids.has(i.id)).map(itemBBox),
    ];
    const bbox = unionBBox(boxes);
    if (!bbox || !ids.size) {
      this.clearSelection();
      return;
    }
    this.selection = { pageId: page.id, ids, bbox };
    this.cb.onSelection(this.selection);
    this.requestOverlay();
  }

  /** Screen rectangle of the selection, for placing the context menu. */
  selectionScreenRect() {
    if (!this.selection) return null;
    return this.toScreen(this.selection.pageId, this.selection.bbox);
  }

  selectionPage(): Page | null {
    return this.selection ? this.page(this.selection.pageId) : null;
  }

  /** The selected text items (for editing via the menu). */
  selectedText(): TextItem | null {
    const page = this.selectionPage();
    if (!page || !this.selection) return null;
    const items = (page.items ?? []).filter((i) => this.selection!.ids.has(i.id));
    const strokes = page.strokes.filter((s) => this.selection!.ids.has(s.id));
    return items.length === 1 && items[0].type === "text" && !strokes.length ? items[0] : null;
  }

  deleteSelection() {
    const page = this.selectionPage();
    if (!page || !this.selection) return;
    const ids = this.selection.ids;
    this.clearSelection();
    this.change(page.id, {
      strokes: page.strokes.filter((s) => !ids.has(s.id)),
      items: (page.items ?? []).filter((i) => !ids.has(i.id)),
    });
  }

  /** Is there anything selected that has a colour? (pictures and stickers don't) */
  get colorable() {
    const page = this.selectionPage();
    const ids = this.selection?.ids;
    return !!page && !!ids && (page.strokes.some((s) => ids.has(s.id)) || (page.items ?? []).some((i) => i.type !== "image" && ids.has(i.id)));
  }

  /** Are there closed shapes in the selection, and are they all filled? */
  /** Is there something among pictures or filled shapes that could lie above or below? */
  get stackable() {
    const page = this.selectionPage(),
      ids = this.selection?.ids;
    if (!page || !ids) return false;
    const pictures = (page.items ?? []).filter((i) => i.type === "image");
    const mine = page.strokes.filter((s) => ids.has(s.id));
    return (pictures.length > 1 && pictures.some((i) => ids.has(i.id)) && pictures.some((i) => !ids.has(i.id))) || (page.strokes.some((s) => s.fill) && mine.length > 0 && mine.length < page.strokes.length);
  }
  stackSelection(front: boolean) {
    const page = this.selectionPage(),
      ids = this.selection?.ids;
    if (!page || !ids) return;
    const sort = <T extends { id: string }>(l: T[]) => {
      const [mine, rest] = [l.filter((x) => ids.has(x.id)), l.filter((x) => !ids.has(x.id))];
      return front ? [...rest, ...mine] : [...mine, ...rest];
    };
    this.change(page.id, { strokes: sort(page.strokes), items: sort(page.items ?? []) });
  }

  /** Everything on the page in view; false if it is empty. */
  selectAll() {
    const page = this.currentPage();
    const ids = new Set([...(page?.strokes ?? []), ...(page?.items ?? [])].map((x) => x.id));
    if (!page || !ids.size || this.reading) return false;
    this.selectIds(page.id, ids);
    return true;
  }

  get fillable(): "no" | "empty" | "full" {
    const ids = this.selection?.ids;
    const closed = this.selectionPage()?.strokes.filter((s) => ids?.has(s.id) && s.kind === "pen" && isClosed(s)) ?? [];
    return !closed.length ? "no" : closed.every((s) => s.fill) ? "full" : "empty";
  }
  fillSelection(fill: boolean) {
    const page = this.selectionPage();
    const ids = this.selection?.ids;
    if (!page || !ids) return;
    this.change(page.id, {
      strokes: page.strokes.map((s) => {
        if (!ids.has(s.id) || s.kind !== "pen" || !isClosed(s)) return s;
        const { fill: _, ...rest } = s;
        return fill ? { ...rest, fill } : rest;
      }),
    });
  }

  /** Makes the selected writing level and even; false if there was nothing to do. */
  tidySelection() {
    const page = this.selectionPage();
    const ids = this.selection?.ids;
    if (!page || !ids) return false;
    const { lines, dots } = page.pdf ? { lines: [], dots: [] } : templateShapes(page.template, page.width, page.height, false);
    const heights = [...lines.filter((l) => l.y1 === l.y2 && Math.abs(l.x2 - l.x1) > page.width * 0.5).map((l) => l.y1), ...dots.map((d) => d.y)];
    const rules = heights.sort((a, b) => a - b).filter((y, i, l) => !i || y - l[i - 1] > 2);
    const neat = tidy(page.strokes.filter((s) => ids.has(s.id)), rules);
    if (!neat.size) return false;
    this.change(page.id, { strokes: page.strokes.map((s) => neat.get(s.id) ?? s) });
    this.selectIds(page.id, ids);
    return true;
  }

  recolorSelection(color: string) {
    const page = this.selectionPage();
    if (!page || !this.selection) return;
    const ids = this.selection.ids;
    this.change(page.id, {
      strokes: page.strokes.map((s) => (ids.has(s.id) ? { ...s, color } : s)),
      items: (page.items ?? []).map((i) => (ids.has(i.id) && i.type !== "image" ? { ...i, color } : i)),
    });
    this.requestOverlay();
  }

  /** The selected strokes and items, for copying. */
  selectionContent(): { strokes: Stroke[]; items: PageItem[]; bbox: BBox } | null {
    const page = this.selectionPage();
    if (!page || !this.selection) return null;
    const { ids, bbox } = this.selection;
    return { strokes: page.strokes.filter((s) => ids.has(s.id)), items: (page.items ?? []).filter((i) => ids.has(i.id)), bbox };
  }

  /** Paste into the middle of what is visible of the current page and select it. */
  paste(c: { strokes: Stroke[]; items: PageItem[]; bbox: BBox }) {
    const page = this.currentPage();
    if (!page) return;
    const v = this.visibleRegion(page);
    const fit = (want: number, size: number, max: number) => Math.max(0, Math.min(want, max - size));
    // small random offset, so pasting twice doesn't hide the first copy
    const nudge = (Math.random() - 0.5) * 24;
    const dx = fit(v.x + (v.w - c.bbox.w) / 2 + nudge, c.bbox.w, page.width) - c.bbox.x;
    const dy = fit(v.y + (v.h - c.bbox.h) / 2 + nudge, c.bbox.h, page.height) - c.bbox.y;
    const t = { dx, dy, s: 1, ax: 0, ay: 0 };
    const strokes = c.strokes.map((s) => ({ ...transformStroke(s, t), id: uid() }));
    const items = c.items.map((i) => ({ ...transformItem(i, t), id: uid() }));
    this.addContent(page.id, { strokes, items });
    this.selectIds(page.id, new Set([...strokes, ...items].map((x) => x.id)));
  }

  duplicateSelection() {
    const page = this.selectionPage();
    if (!page || !this.selection) return;
    const ids = this.selection.ids;
    const t = { dx: 16, dy: 16, s: 1, ax: 0, ay: 0 };
    const strokes = page.strokes.filter((s) => ids.has(s.id)).map((s) => ({ ...transformStroke(s, t), id: uid() }));
    const items = (page.items ?? []).filter((i) => ids.has(i.id)).map((i) => ({ ...transformItem(i, t), id: uid() }));
    this.addContent(page.id, { strokes, items });
    this.setSelection(this.page(page.id)!, new Set([...strokes.map((s) => s.id), ...items.map((i) => i.id)]));
  }

  // ---------------------------------------------------------------- handles on shapes

  /** The shape with handles, as it is right now, with the handles in page coordinates. */
  private shapingNow() {
    const s = this.tools.tool === "pen" || this.tools.tool === "highlighter" ? this.shaping : null;
    const page = s && this.page(s.pageId);
    const stroke = s?.drag?.stroke ?? page?.strokes.find((x) => x.id === s!.id);
    const shape = stroke && shapeOf(stroke.points);
    if (!page || !stroke || !shape) return null;
    const handles = shapeHandles(shape);
    // The knobs sit a little outside, so the next line can start exactly at a corner.
    const [mx, my] = handles[handles.length - 1];
    const out = 20 / this.zoom;
    const knobs = handles.map(([x, y], i) => {
      let [vx, vy] = [x - mx, y - my];
      if (i === handles.length - 1) {
        if (shape.kind !== "line") return [x, y];
        [vx, vy] = [shape.corners[1][1] - shape.corners[0][1], shape.corners[0][0] - shape.corners[1][0]];
        if (vy > 0) [vx, vy] = [-vx, -vy]; // above the line
      }
      const n = Math.hypot(vx, vy) || 1;
      return [x + (vx / n) * out, y + (vy / n) * out];
    });
    return { page, stroke, shape, handles, knobs };
  }

  private showHandles(pageId: string, id: string) {
    this.shaping = { pageId, id, drag: null };
    if (!this.shapingNow()) this.shaping = null;
    this.restShaping();
    this.requestOverlay();
  }

  /** They go away by themselves, so they are never in the way for long. */
  private restShaping() {
    clearTimeout(this.shapingTimer);
    if (this.shaping) this.shapingTimer = window.setTimeout(() => this.hideHandles(), 8000);
  }

  private hideHandles() {
    clearTimeout(this.shapingTimer);
    if (!this.shaping || this.shaping.drag) return;
    this.shaping = null;
    this.requestOverlay();
  }

  private grabHandle(e: PointerEvent, p: { x: number; y: number }): boolean {
    const now = this.shapingNow();
    if (!now) return false;
    const r = this.pageScreenRect(now.page)!;
    let best = -1,
      near = e.pointerType === "touch" ? 28 : 15;
    now.knobs.forEach(([x, y], i) => {
      const d = Math.hypot(r.x + x * this.zoom - p.x, r.y + y * this.zoom - p.y);
      if (d < near) [best, near] = [i, d];
    });
    if (best < 0) return false;
    clearTimeout(this.shapingTimer);
    const at = this.toPage(now.page, p.x, p.y);
    const [hx, hy] = now.handles[best];
    this.capture(e.pointerId);
    this.shaping!.drag = { pointerId: e.pointerId, handle: best, dx: hx - at.x, dy: hy - at.y, stroke: now.stroke };
    this.shapeStart = now.shape;
    this.bump(now.page.id);
    this.requestRender();
    this.requestOverlay();
    return true;
  }
  /** the shape as it was when the handle was grabbed */
  private shapeStart: ReturnType<typeof shapeOf> = null;

  private dragHandle(p: { x: number; y: number }) {
    const s = this.shaping!,
      d = s.drag!;
    const page = this.page(s.pageId);
    if (!page || !this.shapeStart) return;
    const q = this.toPage(page, p.x, p.y);
    d.stroke = { ...d.stroke, points: moveHandle(this.shapeStart, d.handle, [q.x + d.dx, q.y + d.dy]) };
    this.requestOverlay();
  }

  private dropHandle(cancelled: boolean) {
    const s = this.shaping!,
      { stroke } = s.drag!;
    const page = this.page(s.pageId);
    s.drag = null;
    const before = page?.strokes.find((x) => x.id === s.id);
    if (page && before && !cancelled && before.points !== stroke.points) {
      this.change(page.id, { strokes: page.strokes.map((x) => (x.id === s.id ? stroke : x)) });
    } else {
      this.bump(s.pageId);
      this.requestRender();
    }
    this.restShaping();
    this.requestOverlay();
  }

  private drawShapeHandles(ctx: CanvasRenderingContext2D, transform: (p: Page) => void) {
    const now = this.shapingNow();
    if (!now) return;
    transform(now.page);
    if (this.shaping!.drag) drawStrokes(ctx, [now.stroke], isDark(now.page.paper));
    const u = 1 / this.zoom;
    ctx.save();
    ctx.lineWidth = 2 * u;
    ctx.strokeStyle = "#3478f6";
    now.knobs.forEach(([x, y], i) => {
      const middle = i === now.knobs.length - 1;
      ctx.fillStyle = middle ? "#3478f6" : "#fff";
      ctx.beginPath();
      ctx.arc(x, y, (middle ? 5 : 7) * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }

  // ---------------------------------------------------------------- input

  private unbind?: () => void;

  private bindInput() {
    const el = this.over;
    const opts = { passive: false } as AddEventListenerOptions;
    const down = (e: PointerEvent) => this.onDown(e);
    const move = (e: PointerEvent) => this.onMove(e);
    const up = (e: PointerEvent) => this.onUp(e, false);
    const cancel = (e: PointerEvent) => this.onUp(e, true);
    const leave = () => {
      if (this.cursor && !this.erasing) {
        this.cursor = null;
        this.requestOverlay();
      }
    };
    const wheel = (e: WheelEvent) => this.onWheel(e);
    const prevent = (e: Event) => e.preventDefault();
    const begin = (e: TouchEvent) => (e.preventDefault(), this.missedPen(e));
    const touch = (e: TouchEvent) => (begin(e), this.rescuePen(e));
    el.addEventListener("pointerdown", down, opts);
    el.addEventListener("pointermove", move, opts);
    el.addEventListener("pointerup", up, opts);
    el.addEventListener("pointercancel", cancel, opts);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("wheel", wheel, opts);
    el.addEventListener("touchstart", begin, opts);
    el.addEventListener("touchmove", touch, opts);
    el.addEventListener("touchend", touch, opts);
    el.addEventListener("touchcancel", touch, opts);
    // The hand may also lie on the toolbar or the page list. Safari takes it for a long press there
    // and keeps the pencil to itself until the hand is lifted, so such a touch is taken from it.
    const guard = (e: TouchEvent) => {
      const t = e.changedTouches[0] as (Touch & { touchType?: string }) | undefined;
      const target = e.target as Element;
      if (!t || el.contains(target)) return;
      if (t.touchType === "stylus") return this.note("daneben", { pointerType: "pen", pointerId: t.identifier });
      const since = performance.now() - this.penAt;
      const wide = Math.max(t.radiusX || 0, t.radiusY || 0) * 2;
      // between two letters, too; but a finger may tap a button at any time
      const hand = this.writing || since < PEN_BUSY || (since < PEN_RECENT && (wide > PALM || (nearHand(this.penPos, this.local(t).x, this.local(t).y) && !target.closest?.(TAPPABLE))));
      this.note(hand ? "Hand daneben" : "daneben", { pointerType: "touch", pointerId: t.identifier, width: wide });
      if (hand) e.preventDefault();
    };
    document.addEventListener("touchstart", guard, { capture: true, passive: false });
    el.addEventListener("gesturestart", prevent, opts);
    el.addEventListener("contextmenu", prevent, opts);
    this.unbind = () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchstart", begin);
      el.removeEventListener("touchmove", touch);
      el.removeEventListener("touchend", touch);
      el.removeEventListener("touchcancel", touch);
      document.removeEventListener("touchstart", guard, { capture: true });
      el.removeEventListener("gesturestart", prevent);
      el.removeEventListener("contextmenu", prevent);
    };
  }

  private capture(id: number) {
    try {
      this.over.setPointerCapture(id);
    } catch {
      /* pointer already gone */
    }
  }

  private local(e: { clientX: number; clientY: number }) {
    const r = this.over.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private isDrawPointer(e: PointerEvent) {
    if (e.pointerType === "pen" || e.pointerType === "mouse") return true;
    // with "draw with the finger" on, the hand holding a pencil must not draw either
    return this.tools.fingerDraw && this.touches.size === 0 && !this.gesture && performance.now() - this.penAt > PEN_RECENT * 2;
  }

  private note(what: string, e: { pointerType: string; pointerId: number; width?: number }) {
    logInput(`${(performance.now() / 1000).toFixed(2)} ${what} ${e.pointerType} #${e.pointerId} ${Math.round(e.width ?? 0)}px${this.touches.size ? ` t${this.touches.size}` : ""}`);
  }

  /**
   * Safari sometimes cancels the pencil because of the hand, although it is still writing.
   * The plain touch events go on, so take it up from there instead of losing the rest.
   */
  private rescuePen(e: TouchEvent) {
    if (!this.penLost && !this.busyWith(RESCUED)) return;
    const pen = [...e.changedTouches].find((t) => (t as Touch & { touchType?: string }).touchType === "stylus");
    if (!pen) return;
    const ends = e.type !== "touchmove";
    const like = {
      pointerId: RESCUED,
      pointerType: "pen",
      button: 0,
      buttons: ends ? 0 : 1,
      pressure: pen.force || 0.4,
      width: 1,
      height: 1,
      clientX: pen.clientX,
      clientY: pen.clientY,
      timeStamp: e.timeStamp,
      preventDefault() {},
    } as unknown as PointerEvent;
    if (this.busyWith(RESCUED)) {
      if (ends) this.onUp(like, e.type === "touchcancel");
      else this.onMove(like);
    } else if (!ends && this.canTakeUp(this.local(pen))) {
      this.note("weiter", like);
      this.onDown(like);
    }
    // stays "lost" for the pointer events until the pencil really comes down again
    this.penLost = !ends;
  }

  /**
   * With the hand on the screen Safari sometimes doesn't report the pencil as a pointer at all, only
   * as a touch. Then the letter is written from that; without this nothing appears until the hand is lifted.
   */
  private missedPen(e: TouchEvent) {
    const pen = [...e.changedTouches].find((t) => (t as Touch & { touchType?: string }).touchType === "stylus");
    if (!pen) return;
    const ends = e.type === "touchend" || e.type === "touchcancel";
    if (e.type === "touchstart") {
      // the pointer event, if there is one, has come just before this
      this.penSeen = (this.penDown || this.penLost) && performance.now() - this.penDownAt < 300;
      if (!this.penSeen) this.note("nur Berührung", { pointerType: "pen", pointerId: pen.identifier });
      this.penTouch = { clientX: pen.clientX, clientY: pen.clientY, timeStamp: e.timeStamp };
    } else if (this.penTouch && !this.penSeen && e.type !== "touchcancel" && !this.reading && DRAWING.has(this.tools.tool)) {
      const like = { pointerId: RESCUED, pointerType: "pen", button: 0, buttons: 1, pressure: pen.force || 0.4, width: 1, height: 1, ...this.penTouch, preventDefault() {} } as unknown as PointerEvent;
      this.note("verpasst", like);
      this.onDown(like);
    }
    if (ends) this.penTouch = null;
  }

  /** A pencil already on the screen may start here (it slid onto the page, or was cancelled). */
  private canTakeUp(p: { x: number; y: number }) {
    return !this.active && !this.reading && DRAWING.has(this.tools.tool) && !!this.hitPage(p.x, p.y);
  }

  /** The pencil is on the screen right now (and we did not just miss that it left). */
  private get writing() {
    return this.penDown && performance.now() - this.penAt < 3000;
  }

  /** pointers that are drawing, erasing, dragging … */
  private get busy() {
    return [this.live, this.erasing, this.lasso, this.dragSel, this.taping, this.ephLive, this.shaping?.drag].flatMap((x) => (x ? [x.pointerId] : [])).concat(...(this.guideGrab?.start.keys() ?? []));
  }
  private busyWith(id: number) {
    return this.busy.includes(id);
  }

  private onDown(e: PointerEvent) {
    e.preventDefault();
    cancelAnimationFrame(this.inertiaRaf);
    cancelAnimationFrame(this.zoomAnim);
    this.note("ab", e);
    const p = this.local(e);
    const now = performance.now();
    if (e.pointerType === "pen") {
      // The pencil always wins. If something is still open (its end never arrived, or a finger
      // is dragging), finish that first and keep what was written.
      for (const id of this.busy) this.onUp({ pointerId: id, pointerType: this.touches.has(id) ? "touch" : "pen", clientX: e.clientX, clientY: e.clientY } as PointerEvent, true);
      this.cb.onPenDetected();
      this.penAt = now;
      this.penPos = p;
      this.penDown = this.penSeen = true;
      this.penDownAt = now;
      NoteEngine.penIn = this;
      this.penLost = false;
      // a palm that was already resting must not move the page while writing
      this.touches.clear();
      this.gesture = this.multi = null;
      this.interacting = false;
    }
    let hand = false;
    if (e.pointerType === "touch") {
      // the hand: pencil in use, or a contact much larger than a fingertip
      if (this.writing || NoteEngine.penIn?.writing || (this.active && !this.guideGrab && !this.tools.fingerDraw)) return;
      if (now - this.penAt < PEN_BUSY || Math.max(e.width, e.height) > PALM) return;
      // a second finger turns the set square
      if (this.guideGrab) {
        if (this.guideGrab.part === "body" && this.guideGrab.now.size < 2) this.capture(e.pointerId), this.regrabGuide(e.pointerId, p);
        return;
      }
      hand = now - this.penAt < PEN_RECENT && nearHand(this.penPos, p.x, p.y);
      if (!this.touches.size || !this.multi) this.multi = { fingers: 1, t: now };
      else this.multi.fingers = Math.max(this.multi.fingers, this.touches.size + 1);
      // right after writing, beside the pencil: only a big movement counts, and nothing is grabbed
      if (hand) return this.startGesture(e, p, true);
    }

    if (this.reading || (e.pointerType === "mouse" && e.button !== 0)) {
      this.startGesture(e, p);
      return;
    }

    if (this.guide && !(e.pointerType === "touch" && this.touches.size > 0) && this.grabGuide(e, p)) return;

    if (this.shaping && !(e.pointerType === "touch" && this.touches.size > 0)) {
      if (this.grabHandle(e, p)) return;
      // a finger may scroll on, writing somewhere else ends it
      if (e.pointerType !== "touch" || this.tools.fingerDraw) this.hideHandles();
    }

    // … and the line with which room is made
    const line = e.pointerType === "touch" && this.touches.size === 0 && this.spacing && this.toScreen(this.spacing.pageId, { x: 0, y: this.spacing.y, w: 1, h: 0 });
    if (line && Math.abs(line.y - p.y) < 24 && !this.tools.fingerDraw) {
      this.capture(e.pointerId);
      this.startSpace(e, p);
      return;
    }
    // with a pen, a finger can still grab the selection to move it
    if (e.pointerType === "touch" && this.selection && !this.tools.fingerDraw && this.touches.size === 0) {
      const mode = this.selectionHit(p.x, p.y);
      if (mode) {
        this.capture(e.pointerId);
        this.startDrag(e.pointerId, mode, p);
        return;
      }
    }

    if (this.isDrawPointer(e) && !(e.pointerType === "touch" && this.touches.size > 0)) {
      this.capture(e.pointerId);
      this.tap = { pointerId: e.pointerId, x: p.x, y: p.y, t: performance.now() };
      this.startTool(e, p);
      if (e.pointerType === "touch") this.touches.set(e.pointerId, { ...p, slop: SLOP, hand });
      return;
    }
    this.startGesture(e, p);
  }

  private startGesture(e: PointerEvent, p: { x: number; y: number }, hand = false) {
    // a second finger arrived while finger-drawing: abandon the stroke, start pinch
    if (this.live && e.pointerType === "touch") {
      clearTimeout(this.live.holdTimer);
      this.live = null;
      this.requestOverlay();
    }
    this.capture(e.pointerId);
    this.touches.set(e.pointerId, { ...p, slop: e.pointerType === "mouse" ? 3 : hand ? HAND_SLOP : SLOP, hand });
    this.tap = this.touches.size === 1 && !(hand && performance.now() - this.penAt < HAND_TAPS) ? { pointerId: e.pointerId, x: p.x, y: p.y, t: performance.now() } : null;
    this.beginGesture();
  }

  private beginGesture() {
    const pts = [...this.touches.values()];
    if (!pts.length) {
      this.gesture = null;
      return;
    }
    const m = pts.length > 1 ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } : { x: pts[0].x, y: pts[0].y };
    const d = pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 1;
    if (!this.gesture?.panning) this.turnedFrom = this.currentIndex();
    this.gesture = {
      kind: pts.length > 1 ? "pinch" : "pan",
      panning: false,
      zooming: false,
      slop: Math.max(...pts.slice(0, 2).map((t) => t.slop)),
      axis: null,
      zoom0: this.zoom,
      offX0: this.offX,
      offY0: this.offY,
      d0: d,
      m0: m,
      samples: [],
      moved: this.gesture?.moved ?? 0,
    };
  }

  /** Two fingers or one: move the page, but only for movements that are meant. */
  private moveGesture() {
    const pts = [...this.touches.values()];
    const g = this.gesture!;
    const two = g.kind === "pinch" && pts.length > 1;
    const m = two ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } : { x: pts[0].x, y: pts[0].y };
    const d = two ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 1;
    const dx = m.x - g.m0.x;
    const dy = m.y - g.m0.y;
    if (!g.panning) g.moved = Math.max(g.moved, Math.hypot(dx, dy), two ? Math.abs(d - g.d0) : 0);
    // whichever starts, starts from here: no jump by the distance it took to notice
    const restart = () => Object.assign(g, { zoom0: this.zoom, offX0: this.offX, offY0: this.offY, m0: m });
    if (two && !g.zooming && !this.zoomLocked) {
      // someone who is already scrolling with two fingers has to spread them further
      const need = Math.max(PINCH_SLOP, g.slop) * (g.panning ? 1.8 : 1);
      if (Math.abs(d - g.d0) > need) {
        restart();
        g.d0 = d;
        g.zooming = g.panning = true;
        g.axis = null;
        return;
      }
    }
    if (!g.panning) {
      if (Math.hypot(dx, dy) <= g.slop) return;
      if (!two) g.axis = Math.abs(dx) < Math.abs(dy) * 0.45 ? "y" : Math.abs(dy) < Math.abs(dx) * 0.3 ? "x" : null;
      restart();
      g.panning = true;
      g.moved = Math.max(g.moved, 20);
      return;
    }
    if (g.zooming) {
      const { zoom, at } = this.calmZoom((g.zoom0 * d) / g.d0);
      const px = (g.m0.x - g.offX0) / g.zoom0;
      const py = (g.m0.y - g.offY0) / g.zoom0;
      this.zoom = zoom;
      this.offX = m.x - px * zoom;
      this.offY = m.y - py * zoom;
      this.showZoom(at);
    } else {
      if (g.axis !== "y") this.offX = g.offX0 + dx;
      if (g.axis !== "x") this.offY = g.offY0 + dy;
    }
    g.samples.push({ x: m.x, y: m.y, t: performance.now() });
    if (g.samples.length > 40) g.samples.splice(0, 20);
    this.clampView();
    this.interacting = true;
    this.requestRender();
    this.requestOverlay();
  }

  /** Is the screen point on the selection ("move") or on its scale handle ("scale")? */
  private selectionHit(x: number, y: number): "move" | "scale" | "rotate" | null {
    const sr = this.selectionScreenRect();
    if (!sr) return null;
    if ((x - (sr.x + sr.w)) ** 2 + (y - (sr.y + sr.h)) ** 2 < (HANDLE + 6) ** 2) return "scale";
    if ((x - sr.x) ** 2 + (y - (sr.y + sr.h)) ** 2 < (HANDLE + 6) ** 2) return "rotate";
    const pad = 14;
    if (x >= sr.x - pad && x <= sr.x + sr.w + pad && y >= sr.y - pad && y <= sr.y + sr.h + pad) return "move";
    return null;
  }

  /** The selection was dropped on another page. */
  private moveTo(from: Page, to: Page, ids: Set<string>, t: Transform) {
    const [a, b] = [from, to].map((p) => this.layout[this.sheets.findIndex((s) => s.id === p.id)]);
    const by = { ...t, dx: t.dx + a.x - b.x, dy: t.dy + a.y - b.y };
    const strokes = from.strokes.filter((s) => ids.has(s.id)).map((s) => transformStroke(s, by));
    const items = (from.items ?? []).filter((i) => ids.has(i.id)).map((i) => transformItem(i, by));
    const before = [snap(from), snap(to)];
    // first there, then away here: if only one of the two gets saved, nothing is lost
    this.change(to.id, { strokes: [...to.strokes, ...strokes], items: [...(to.items ?? []), ...items] }, { record: false });
    this.change(from.id, { strokes: from.strokes.filter((s) => !ids.has(s.id)), items: (from.items ?? []).filter((i) => !ids.has(i.id)) }, { record: false });
    this.pushOp({ pageId: from.id, before: before[0], after: snap(this.page(from.id)!), also: { pageId: to.id, before: before[1], after: snap(this.page(to.id)!) } });
    this.bump(from.id);
    this.setSelection(this.page(to.id)!, ids);
  }

  /** While something is dragged to the upper or lower edge, the pages move on. */
  private edgeScroll() {
    cancelAnimationFrame(this.edgeRaf);
    let last = performance.now();
    const step = () => {
      const d = this.dragSel;
      this.edgeRaf = 0;
      if (!d || d.mode !== "move" || this.sideways) return;
      const now = performance.now();
      const push = d.py < EDGE ? EDGE - d.py : d.py > this.vh - EDGE ? this.vh - EDGE - d.py : 0;
      const y0 = this.offY;
      this.offY += Math.sign(push) * Math.min(1, Math.abs(push) / EDGE) * 0.9 * Math.min(32, now - last);
      last = now;
      this.clampView();
      const went = this.offY - y0;
      if (went) {
        d.sy += went; // it stays under the pencil
        d.t.dy = (d.py - d.sy) / this.zoom;
        this.interacting = true;
        this.requestRender();
        this.requestOverlay();
        this.scheduleIdle();
      }
      if (push) this.edgeRaf = requestAnimationFrame(step);
    };
    this.edgeRaf = requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------- making room between lines

  /** From a line on the page downwards everything is pushed down, or pulled up. */
  setSpacing(on: boolean) {
    const page = on ? this.currentPage() : null;
    const v = page && this.visibleRegion(page);
    this.spacing = page && v ? { pageId: page.id, y: v.y + v.h * 0.45 } : null;
    if (on) {
      this.clearSelection();
      this.hideHandles();
    }
    this.cb.onSpacing?.(!!this.spacing);
    this.requestOverlay();
  }

  private startSpace(e: PointerEvent, p: { x: number; y: number }) {
    const hit = this.hitPage(p.x, p.y);
    if (!hit) return;
    const page = hit.page;
    const all = [...page.strokes.map((s) => ({ id: s.id, b: strokeBBox(s) })), ...(page.items ?? []).map((i) => ({ id: i.id, b: itemBBox(i) }))];
    // between two lines rather than through one
    let y = hit.y,
      cost = Infinity;
    for (let d = -14; d <= 14; d++) {
      const c = Math.abs(d) + all.filter(({ b }) => b.y < hit.y + d && b.y + b.h > hit.y + d).length * 12;
      if (c < cost) [cost, y] = [c, hit.y + d];
    }
    const below = all.filter(({ b }) => b.y + b.h / 2 > y);
    const above = all.filter(({ b }) => b.y + b.h / 2 <= y);
    this.spacing = { pageId: page.id, y };
    this.requestOverlay();
    const bbox = unionBBox(below.map((x) => x.b));
    if (!bbox) return;
    const top = Math.max(0, ...above.map(({ b }) => b.y + b.h));
    this.selection = { pageId: page.id, ids: new Set(below.map((x) => x.id)), bbox };
    this.startDrag(e.pointerId, "space", p);
    // what no longer fits goes to the next page, if that is still empty
    const next = this.pageAfter(page.id);
    const free = !!next && !next.pdf && !next.strokes.length && !next.items?.length;
    const down = free ? Math.min(page.height * 0.7, page.height - 20 - bbox.y) : page.height - 6 - bbox.y - bbox.h;
    this.dragSel!.room = [Math.min(0, top + 4 - bbox.y), Math.max(0, down)];
  }

  private endSpace(page: Page, t: Transform | null) {
    const ids = this.selection?.ids ?? new Set<string>();
    this.selection = null;
    if (!t) {
      this.bump(page.id);
      this.requestRender();
      return;
    }
    const strokes = page.strokes.map((s) => (ids.has(s.id) ? transformStroke(s, t) : s));
    const items = (page.items ?? []).map((i) => (ids.has(i.id) ? transformItem(i, t) : i));
    const next = this.pageAfter(page.id);
    const moved = [...strokes.filter((s) => ids.has(s.id)).map((s) => ({ id: s.id, b: strokeBBox(s) })), ...items.filter((i) => ids.has(i.id)).map((i) => ({ id: i.id, b: itemBBox(i) }))];
    // whole lines: whatever begins beside something that sticks out goes along
    let cut = Infinity;
    for (const { b } of moved) if (t.dy > 0 && b.y + b.h > page.height - 4) cut = Math.min(cut, b.y);
    for (let grew = cut < Infinity; grew; ) {
      grew = false;
      for (const { b } of moved) if (b.y < cut && b.h < 60 && b.y + b.h > cut + b.h * 0.35) (cut = b.y), (grew = true);
    }
    const over = new Set(moved.filter(({ b }) => b.y >= cut).map((x) => x.id));
    if (!next || !over.size) this.change(page.id, { strokes, items });
    else {
      const up = { ...t, ax: 0, ay: 0, dx: 0, dy: Math.min(60, next.height / 10) - cut };
      const before = [snap(page), snap(next)];
      this.change(next.id, { strokes: [...next.strokes, ...strokes.filter((s) => over.has(s.id)).map((s) => transformStroke(s, up))], items: [...(next.items ?? []), ...items.filter((i) => over.has(i.id)).map((i) => transformItem(i, up))] }, { record: false });
      this.change(page.id, { strokes: strokes.filter((s) => !over.has(s.id)), items: items.filter((i) => !over.has(i.id)) }, { record: false });
      this.pushOp({ pageId: page.id, before: before[0], after: snap(this.page(page.id)!), also: { pageId: next.id, before: before[1], after: snap(this.page(next.id)!) } });
    }
    this.setSpacing(false);
  }

  private drawSpacing(ctx: CanvasRenderingContext2D, page: Page) {
    const { y } = this.spacing!;
    const dy = this.dragSel?.mode === "space" ? this.dragSel.t.dy : 0;
    const u = 1 / this.zoom;
    ctx.fillStyle = "rgba(52,120,246,0.1)";
    ctx.fillRect(0, Math.min(y, y + dy), page.width, Math.abs(dy));
    ctx.strokeStyle = "#3478f6";
    ctx.lineWidth = 1.5 * u;
    ctx.beginPath();
    for (const at of dy ? [y, y + dy] : [y]) {
      ctx.moveTo(0, at);
      ctx.lineTo(page.width, at);
    }
    ctx.stroke();
    // a knob with an arrow up and one down
    ctx.save();
    ctx.translate(page.width / 2, y + dy);
    ctx.scale(u, u);
    ctx.fillStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath();
    for (const s of [-1, 1]) {
      ctx.moveTo(-4.5, s * 4.5);
      ctx.lineTo(0, s * 9);
      ctx.lineTo(4.5, s * 4.5);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** Shows which printed words are chosen; null takes the mark away. */
  markText(m: { pageId: string; boxes: BBox[] } | null) {
    if (!m && !this.textMark) return;
    this.textMark = m;
    this.requestOverlay();
  }

  private startDrag(pointerId: number, mode: "move" | "scale" | "rotate" | "space", p: { x: number; y: number }) {
    const page = this.selectionPage()!;
    const b = this.selection!.bbox;
    this.dragSel = { pointerId, page, mode, sx: p.x, sy: p.y, py: p.y, t: { dx: 0, dy: 0, s: 1, ax: b.x, ay: b.y } };
    this.cb.onDragging?.(true);
    this.bump(page.id); // re-render cache without the selection
    this.requestRender();
    this.requestOverlay();
  }

  private startTool(e: PointerEvent, p: { x: number; y: number }): void {
    if (this.textMark) this.cb.onTextLeft?.();
    if (this.spacing) {
      this.tap = null;
      return this.startSpace(e, p);
    }
    const t = this.tools.tool;
    const hit = this.hitPage(p.x, p.y, t === "lasso" ? 40 : 0);
    if (t === "lasso" || (this.selection && t !== "text")) {
      const mode = this.selection ? this.selectionHit(p.x, p.y) : null;
      if (mode) {
        this.startDrag(e.pointerId, mode, p);
        return;
      }
      this.clearSelection();
      if (t !== "lasso") return this.startTool(e, p);
      if (!hit) return;
      this.lasso = { pointerId: e.pointerId, page: hit.page, poly: [[hit.x, hit.y]] };
      return;
    }
    if (!hit) {
      this.penLost = e.pointerType === "pen"; // begins as soon as it reaches the page
      return;
    }
    if (t === "text") return; // handled on pointer up (tap)
    if (t === "tape") {
      this.taping = { pointerId: e.pointerId, pageId: hit.page.id, x: hit.x, y: hit.y, x2: hit.x, y2: hit.y };
      return;
    }
    if (t === "laser" || t === "fade") {
      const item = {
        pageId: hit.page.id,
        kind: t,
        color: t === "laser" ? "#ff2d2d" : this.tools.penColor,
        size: t === "laser" ? 4 : this.tools.penSize,
        pts: [[hit.x, hit.y, performance.now()]] as [number, number, number][],
        end: Infinity,
      };
      this.ephemeral.push(item);
      this.ephLive = { pointerId: e.pointerId, item };
      this.animateEphemeral();
      return;
    }
    if (t === "eraser") {
      this.erasing = { pointerId: e.pointerId, page: hit.page, before: snap(hit.page), x: hit.x, y: hit.y, changed: false };
      this.eraseAt(hit.x, hit.y);
      this.cursor = { x: p.x, y: p.y, r: this.tools.eraserSize };
      this.requestOverlay();
      return;
    }
    const isHl = t === "highlighter";
    const pressure = e.pointerType === "pen" ? Math.max(0.2, e.pressure || 0.4) : 0.5;
    const rail = this.guide?.pageId === hit.page.id ? railAt(this.guide, hit.x, hit.y, REACH / this.zoom) : null;
    const start: Point[] = rail ? follow(rail, hit.x, hit.y) : [[hit.x, hit.y, pressure]];
    this.live = {
      pointerId: e.pointerId,
      page: hit.page,
      shaped: false,
      holdX: p.x,
      holdY: p.y,
      holdTimer: 0,
      time: e.timeStamp,
      rail,
      at: start[0],
      stroke: {
        id: uid(),
        kind: isHl ? "highlighter" : "pen",
        pen: isHl ? undefined : this.tools.penKind,
        color: isHl ? this.tools.hlColor : this.tools.penColor,
        size: isHl ? this.tools.hlSize : this.tools.penSize,
        sim: e.pointerType !== "pen",
        res: 1 / this.zoom,
        t: Date.now(),
        ...(!isHl && this.tools.penLine !== "solid" ? { dash: this.tools.penLine } : {}),
        ...(rail ? { shape: true } : {}),
        points: start,
      },
    };
    this.armHold();
    this.requestOverlay();
  }

  /** Append what the pencil reported since the last event, oldest first. */
  private addSamples(live: NonNullable<NoteEngine["live"]>, e: PointerEvent) {
    const list = e.getCoalescedEvents?.() ?? [];
    const events = list.length ? [...list].sort((a, b) => a.timeStamp - b.timeStamp) : [e];
    const pts = live.stroke.points;
    for (const ev of events) {
      if (ev.timeStamp < live.time) continue; // late sample from the previous packet
      live.time = ev.timeStamp;
      const q = this.local(ev);
      const lp = this.toPage(live.page, q.x, q.y);
      if (live.rail) {
        live.stroke.points = follow(live.rail, lp.x, lp.y);
        live.at = [lp.x, lp.y, 0.5];
        continue;
      }
      if (live.stroke.kind === "highlighter" && this.tools.hlStraight) {
        // straight marker: only start and end count, nearly level lines snap to level
        const [x0, y0] = pts[0];
        const level = Math.abs(lp.y - y0) < Math.abs(lp.x - x0) * 0.12;
        pts.length = 1;
        pts.push([lp.x, level ? y0 : lp.y, 0.5]);
        live.stroke.shape = true;
        continue;
      }
      const last = pts[pts.length - 1];
      if (Math.abs(last[0] - lp.x) + Math.abs(last[1] - lp.y) < 0.15 / this.zoom) continue;
      pts.push([lp.x, lp.y, ev.pointerType === "pen" ? ev.pressure || last[2] : 0.5]);
    }
  }

  /** "Draw and hold": if the pen rests for a moment, straighten the stroke into a shape. */
  private armHold() {
    const live = this.live;
    if (!live || live.shaped || live.stroke.shape || !this.tools.shapeHold) return;
    clearTimeout(live.holdTimer);
    live.holdTimer = window.setTimeout(() => {
      if (this.live !== live || live.shaped || live.stroke.points.length < 6) return;
      if (this.crossOut(live)) return;
      const shape = recognizeShape(live.stroke.points);
      if (!shape) return;
      live.shaped = true;
      const [gx, gy] = live.stroke.points[live.stroke.points.length - 1];
      live.snapped = { kind: shape.kind, points: shape.points, grab: [gx, gy], moving: false };
      live.stroke = { ...live.stroke, points: shape.points, sim: false, shape: true };
      this.requestOverlay();
    }, 550);
  }

  /** Scribbled over something and held: remove what is underneath. */
  private crossOut(live: NonNullable<NoteEngine["live"]>) {
    if (live.stroke.kind !== "pen" || !isScribble(live.stroke.points)) return false;
    const page = this.page(live.page.id);
    if (!page) return false; // deleted by a friend meanwhile
    const over: Stroke = { ...live.stroke, size: 9 };
    const hits = new Set(
      page.strokes
        .filter((s) => {
          // mostly covered; a long line that merely passes through stays
          const step = Math.max(1, Math.floor(s.points.length / 30));
          const pts = s.points.filter((_, i) => i % step === 0);
          return pts.filter(([x, y]) => hitStroke(over, x, y, 0)).length >= pts.length * 0.5;
        })
        .map((s) => s.id),
    );
    if (!hits.size) return false;
    this.live = null;
    this.change(page.id, { strokes: page.strokes.filter((s) => !hits.has(s.id)) });
    this.requestOverlay();
    this.cb.onScribbled?.(hits.size);
    return true;
  }

  private tapeRect() {
    const t = this.taping!;
    return { x: Math.min(t.x, t.x2), y: Math.min(t.y, t.y2), w: Math.abs(t.x2 - t.x), h: Math.abs(t.y2 - t.y) };
  }

  private tapeAt(sx: number, sy: number): { page: Page; tape: TapeItem } | null {
    const hit = this.hitPage(sx, sy);
    const tape = [...(hit?.page.items ?? [])].reverse().find((i): i is TapeItem => i.type === "tape" && hitItem(i, hit!.x, hit!.y));
    return hit && tape ? { page: hit.page, tape } : null;
  }

  private toggleTape({ page, tape }: { page: Page; tape: TapeItem }) {
    this.change(page.id, { items: page.items!.map((i) => (i.id === tape.id ? { ...tape, open: !tape.open } : i)) }, { record: false });
  }

  private onMove(e: PointerEvent) {
    const p = this.local(e);
    if (this.shaping?.drag?.pointerId === e.pointerId) return this.dragHandle(p);
    if (this.guideGrab?.now.has(e.pointerId)) return this.moveGuide(e.pointerId, p);
    if (e.pointerType === "pen") {
      // (also when it only hovers above the screen: the hand is about to land)
      this.penAt = performance.now();
      this.penPos = p;
      // Safari sometimes swallows the beginning, most of all while the hand lies there: then it starts here.
      // (a straggler of the stroke that just ended is none)
      const begins = !this.penDown && !(this.penEnd.id === e.pointerId && performance.now() - this.penEnd.t < 60);
      if (e.buttons && (this.penLost || begins) && this.canTakeUp(p)) {
        if (!this.penLost) this.note("ohne Anfang", e);
        return this.onDown(e);
      }
    }
    if (this.taping?.pointerId === e.pointerId) {
      const page = this.page(this.taping.pageId);
      if (page) {
        const q = this.toPage(page, p.x, p.y);
        this.taping.x2 = Math.max(0, Math.min(page.width, q.x));
        this.taping.y2 = Math.max(0, Math.min(page.height, q.y));
      }
      this.requestOverlay();
      return;
    }
    if (this.tap && this.tap.pointerId === e.pointerId && Math.hypot(p.x - this.tap.x, p.y - this.tap.y) > 8) {
      this.tap = null;
    }
    // eraser hover cursor (pencil hover / mouse)
    if (this.tools.tool === "eraser" && (e.pointerType === "mouse" || e.pointerType === "pen") && !this.erasing) {
      this.cursor = { x: p.x, y: p.y, r: this.tools.eraserSize };
      this.requestOverlay();
    }

    if (this.live && this.live.pointerId === e.pointerId) {
      const live = this.live;
      if (live.shaped) {
        const s = live.snapped!;
        const q = this.toPage(live.page, p.x, p.y);
        // a trembling hand shouldn't undo the clean shape
        if (!s.moving && Math.hypot(q.x - s.grab[0], q.y - s.grab[1]) * this.zoom < 5) return;
        s.moving = true;
        live.stroke = { ...live.stroke, points: adjustShape(s.kind, s.points, s.grab, [q.x, q.y]) };
        this.requestOverlay();
        return;
      }
      this.addSamples(live, e);
      if (Math.hypot(p.x - live.holdX, p.y - live.holdY) > 3) {
        live.holdX = p.x;
        live.holdY = p.y;
        this.armHold();
      }
      // draw right away instead of waiting for the next animation frame
      const now = performance.now();
      if (now - this.lastLiveDraw > 4) {
        this.lastLiveDraw = now;
        cancelAnimationFrame(this.overlayRaf);
        this.overlayRaf = 0;
        this.drawOverlay();
      } else this.requestOverlay();
      return;
    }
    if (this.ephLive && this.ephLive.pointerId === e.pointerId) {
      const it = this.ephLive.item;
      const page = this.page(it.pageId);
      if (page) {
        const events = (e.getCoalescedEvents?.() ?? []).length ? e.getCoalescedEvents() : [e];
        for (const ev of events) {
          const q = this.local(ev);
          const lp = this.toPage(page, q.x, q.y);
          it.pts.push([lp.x, lp.y, performance.now()]);
        }
      }
      return;
    }
    if (this.erasing && this.erasing.pointerId === e.pointerId) {
      const events = (e.getCoalescedEvents?.() ?? []).length ? e.getCoalescedEvents() : [e];
      for (const ev of events) {
        const q = this.local(ev);
        const lp = this.toPage(this.erasing.page, q.x, q.y);
        // interpolate so fast swipes don't skip strokes
        const steps = Math.ceil(Math.hypot(lp.x - this.erasing.x, lp.y - this.erasing.y) / 3);
        for (let i = 1; i <= steps; i++) {
          this.eraseAt(
            this.erasing.x + ((lp.x - this.erasing.x) * i) / steps,
            this.erasing.y + ((lp.y - this.erasing.y) * i) / steps,
          );
        }
        this.erasing.x = lp.x;
        this.erasing.y = lp.y;
      }
      this.cursor = { x: p.x, y: p.y, r: this.tools.eraserSize };
      this.requestOverlay();
      return;
    }
    if (this.lasso && this.lasso.pointerId === e.pointerId) {
      const lp = this.toPage(this.lasso.page, p.x, p.y);
      if (this.tools.lassoMode === "rect") {
        const [x, y] = this.lasso.poly[0];
        this.lasso.poly = [[x, y], [lp.x, y], [lp.x, lp.y], [x, lp.y]];
      } else this.lasso.poly.push([lp.x, lp.y]);
      this.requestOverlay();
      return;
    }
    if (this.dragSel && this.dragSel.pointerId === e.pointerId) {
      const d = this.dragSel;
      d.py = p.y;
      if (d.mode === "move") {
        d.t.dx = (p.x - d.sx) / this.zoom;
        d.t.dy = (p.y - d.sy) / this.zoom;
        if (!this.edgeRaf && (p.y < EDGE || p.y > this.vh - EDGE)) this.edgeScroll();
      } else if (d.mode === "space") {
        const [min, max] = d.room!;
        d.t.dy = Math.min(max, Math.max(min, (p.y - d.sy) / this.zoom));
      } else if (d.mode === "rotate") {
        const b = this.selection!.bbox;
        d.t.cx = b.x + b.w / 2;
        d.t.cy = b.y + b.h / 2;
        const c = this.toScreen(d.page.id, { x: d.t.cx, y: d.t.cy, w: 0, h: 0 })!;
        let r = Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(d.sy - c.y, d.sx - c.x);
        r = Math.atan2(Math.sin(r), Math.cos(r)); // -180° … 180°
        const step = Math.PI / 4;
        const near = Math.round(r / step) * step;
        d.t.r = Math.abs(r - near) < 0.06 ? near : r; // snaps to 45° steps
      } else {
        // scale by distance from the top-left corner (feels natural for flat selections too)
        const b = this.selection!.bbox;
        const a = this.toScreen(d.page.id, { x: b.x, y: b.y, w: 0, h: 0 })!;
        const d0 = Math.hypot(d.sx - a.x, d.sy - a.y) || 1;
        d.t.s = Math.max(0.1, Math.min(8, Math.hypot(p.x - a.x, p.y - a.y) / d0));
      }
      this.requestOverlay();
      return;
    }
    const touch = this.touches.get(e.pointerId);
    if (touch && this.gesture) {
      // a contact that grows is a hand being put down, not a finger
      if (e.pointerType === "touch" && Math.max(e.width, e.height) > PALM) {
        this.note("Hand", e);
        this.touches.delete(e.pointerId);
        this.tap = this.multi = null;
        this.beginGesture();
        if (!this.gesture) this.scheduleIdle();
        return;
      }
      Object.assign(touch, p);
      this.moveGesture();
    }
  }

  private onUp(e: PointerEvent, cancelled: boolean) {
    const p = this.local(e);
    const wasTap =
      !cancelled && !!this.tap && this.tap.pointerId === e.pointerId && performance.now() - this.tap.t < 400;
    this.tap = null;
    this.note(cancelled ? "ABBRUCH" : "auf", e);
    if (e.pointerType === "pen") {
      this.penAt = performance.now();
      this.penPos = p;
      this.penDown = false;
      this.penLost = cancelled;
      this.penEnd = { id: e.pointerId, t: performance.now() };
    }

    if (this.shaping?.drag?.pointerId === e.pointerId) return this.dropHandle(cancelled);
    if (this.guideGrab?.now.has(e.pointerId)) return this.regrabGuide(e.pointerId, null);
    if (this.taping?.pointerId === e.pointerId) {
      const { pageId } = this.taping;
      const r = this.tapeRect();
      this.taping = null;
      this.touches.delete(e.pointerId);
      const under = wasTap ? this.tapeAt(p.x, p.y) : null;
      if (under) this.toggleTape(under);
      else if (!cancelled && r.w > 6) {
        // a quick horizontal swipe covers one line
        const h = Math.max(r.h, 16);
        this.upsertItem(pageId, { id: uid(), type: "tape", x: r.x, y: r.y - (h - r.h) / 2, w: r.w, h, color: this.tools.tapeColor });
      }
      this.requestOverlay();
      return;
    }

    if (this.live && this.live.pointerId === e.pointerId) {
      if (!this.live.shaped && !cancelled) this.addSamples(this.live, e);
      const { page, stroke, shaped } = this.live;
      clearTimeout(this.live.holdTimer);
      this.live = null;
      const tapped = wasTap ? this.markAt(p.x, p.y) : null;
      const tape = wasTap && stroke.points.length < 4 ? this.tapeAt(p.x, p.y) : null;
      if (tape) this.toggleTape(tape);
      else if (tapped && stroke.points.length < 4) {
        this.cb.onMarkTap(tapped.page, tapped.mark);
      } else if (!cancelled || (e.pointerType === "pen" && stroke.points.length > 2)) {
        // (the system may cancel the pencil, e.g. for a palm: keep what was written)
        const cur = this.page(page.id)!;
        this.change(page.id, { strokes: [...cur.strokes, stroke] }, { incremental: stroke });
        this.cb.onStrokeDone?.(this.page(page.id)!, stroke);
        if (shaped) this.showHandles(page.id, stroke.id);
      }
      this.touches.delete(e.pointerId);
      this.requestOverlay();
      return;
    }
    if (this.ephLive && this.ephLive.pointerId === e.pointerId) {
      this.ephLive.item.end = performance.now();
      this.ephLive = null;
      this.touches.delete(e.pointerId);
      return;
    }
    if (this.tools.tool === "text" && wasTap && !this.selection) {
      this.touches.delete(e.pointerId);
      if (!this.touches.size) this.gesture = null;
      const m = this.markAt(p.x, p.y);
      if (m) return this.cb.onMarkTap(m.page, m.mark);
      const hit = this.hitPage(p.x, p.y);
      if (!hit) return;
      const existing = (hit.page.items ?? []).find((i): i is TextItem => i.type === "text" && hitItem(i, hit.x, hit.y, 4));
      if (existing) return this.cb.onEditText(hit.page, existing, false);
      const size = this.tools.textSize;
      const w = Math.min(320, Math.max(80, hit.page.width - hit.x - 24));
      this.cb.onEditText(
        hit.page,
        { id: uid(), type: "text", x: hit.x, y: hit.y - size * 0.8, w, text: "", size, color: this.tools.penColor },
        true,
      );
      return;
    }
    if (this.erasing && this.erasing.pointerId === e.pointerId) {
      const er = this.erasing;
      this.erasing = null;
      if (er.changed) {
        const cur = this.page(er.page.id)!;
        this.pushOp({ pageId: cur.id, before: er.before, after: snap(cur) });
        if (this.tools.eraserBack) this.cb.onEraserDone?.();
      }
      if (e.pointerType !== "mouse") this.cursor = null;
      this.touches.delete(e.pointerId);
      this.requestOverlay();
      return;
    }
    if (this.lasso && this.lasso.pointerId === e.pointerId) {
      const { page, poly } = this.lasso;
      this.lasso = null;
      const cur = this.page(page.id)!;
      if (wasTap) {
        const m = this.markAt(p.x, p.y);
        if (m) this.cb.onMarkTap(m.page, m.mark);
        else {
          // tap on a text box or image selects it
          const lp = this.toPage(cur, p.x, p.y);
          const it = [...(cur.items ?? [])].reverse().find((i) => hitItem(i, lp.x, lp.y, 4));
          const ink = [...cur.strokes].reverse().find((s) => hitStroke(s, lp.x, lp.y, 9 / this.zoom));
          if (it?.type === "image" && ink) this.setSelection(cur, new Set([ink.id]));
          else if (it) this.setSelection(cur, new Set([it.id]));
          // tap on handwriting: the whole word
          else if (!ink && cur.pdf) this.cb.onLassoMissed?.(cur, [[lp.x, lp.y]], false);
          else if (ink) this.setSelection(cur, ink.shape || ink.kind !== "pen" ? new Set([ink.id]) : connected(cur.strokes, new Set([ink.id]), 0.35));
        }
      } else if (poly.length > 3) {
        const ids = new Set(cur.strokes.filter((s) => strokeInLasso(s, poly)).map((s) => s.id));
        // a line drawn through the writing selects what it touches, no circle needed
        const [first, last] = [poly[0], poly[poly.length - 1]];
        const length = poly.reduce((n, q, i) => (i ? n + Math.hypot(q[0] - poly[i - 1][0], q[1] - poly[i - 1][1]) : 0), 0);
        if (this.tools.lassoMode === "free" && Math.hypot(first[0] - last[0], first[1] - last[1]) > length * 0.6)
          for (const s of cur.strokes) if (strokeCrossed(s, poly, 2)) ids.add(s.id);
        for (const it of cur.items ?? []) {
          const b = itemBBox(it);
          if (pointInPolygon(b.x + b.w / 2, b.y + b.h / 2, poly)) ids.add(it.id);
        }
        if (!ids.size && cur.pdf && !cancelled) this.cb.onLassoMissed?.(cur, poly, this.tools.lassoMode === "rect");
        this.setSelection(cur, ids);
      }
      this.touches.delete(e.pointerId);
      this.requestOverlay();
      return;
    }
    if (this.dragSel && this.dragSel.pointerId === e.pointerId) {
      const d = this.dragSel;
      this.dragSel = null;
      this.cb.onDragging?.(false);
      const cur = this.page(d.page.id)!;
      const ids = this.selection?.ids ?? new Set<string>();
      const moved = Math.abs(d.t.dx) + Math.abs(d.t.dy) > 0.5 || Math.abs(d.t.s - 1) > 0.01 || Math.abs(d.t.r ?? 0) > 0.005;
      const there = moved && !cancelled && d.mode === "move" ? this.hitPage(p.x, p.y)?.page : null;
      if (d.mode === "space") this.endSpace(cur, moved && !cancelled ? d.t : null);
      else if (there && there.id !== cur.id) this.moveTo(cur, there, ids, d.t);
      else if (moved && !cancelled) {
        this.change(cur.id, {
          strokes: cur.strokes.map((s) => (ids.has(s.id) ? transformStroke(s, d.t) : s)),
          items: (cur.items ?? []).map((i) => (ids.has(i.id) ? transformItem(i, d.t) : i)),
        });
        this.setSelection(this.page(cur.id)!, ids);
      } else {
        this.bump(cur.id);
        this.requestRender();
        // a tap on a selected text box opens it for editing
        if (wasTap) {
          const t = this.selectedText();
          if (t) this.cb.onEditText(cur, t, false);
          // a second tap on a word takes the whole line
          else if (cur.strokes.some((s) => ids.has(s.id) && !s.shape && s.kind === "pen")) this.setSelection(cur, new Set([...ids, ...connected(cur.strokes, new Set(cur.strokes.filter((s) => ids.has(s.id)).map((s) => s.id)), 2.5)]));
        }
      }
      this.touches.delete(e.pointerId);
      this.requestOverlay();
      return;
    }
    if (this.touches.has(e.pointerId)) {
      const g = this.gesture;
      const hand = [...this.touches.values()].some((t) => t.hand);
      this.touches.delete(e.pointerId);
      if (hand && this.multi && this.multi.t - this.penAt < HAND_TAPS) this.multi = null;
      if (wasTap && g && g.moved < 10) {
        const m = this.markAt(p.x, p.y);
        const tape = m ? null : this.tapeAt(p.x, p.y);
        if (m) this.cb.onMarkTap(m.page, m.mark);
        else if (tape) this.toggleTape(tape);
        else if (this.selection) this.clearSelection();
        else {
          const hit = this.hitPage(p.x, p.y);
          // while a recording plays, a tap on the ink jumps to when it was written
          const said = this.seekTo && hit?.page.strokes.find((s) => s.t && hitStroke(s, hit.x, hit.y, 6 / this.zoom));
          if (said && this.seekTo!(said.t!)) return void (this.gesture = null);
          // tapping a line or shape with the finger brings its handles back
          const shape = !this.reading && [...(hit?.page.strokes ?? [])].reverse().find((s) => s.shape && hitStroke(s, hit!.x, hit!.y, 10 / this.zoom) && shapeOf(s.points));
          if (shape) this.showHandles(hit!.page.id, shape.id);
          else {
            this.hideHandles();
            if (hit) this.cb.onTap?.(hit.page, hit.x, hit.y);
          }
        }
      }
      if (cancelled) this.multi = null;
      if (!this.touches.size && this.multi) {
        const { fingers, t } = this.multi;
        this.multi = null;
        if ((fingers === 2 || fingers === 3) && performance.now() - t < 320 && g && g.moved < 16) this.cb.onFingerTap?.(fingers);
      }
      if (this.touches.size > 0) {
        this.beginGesture();
        return;
      }
      this.gesture = null;
      if (g?.zooming || this.zoom < this.fitZoom() * 0.99) {
        // a little too small is never what someone wants: back to 100 %
        const fit = this.fitZoom();
        if (this.zoom < fit * 0.995 && this.zoom > fit * 0.8) return this.glideTo(fit, g?.m0.x ?? this.vw / 2, g?.m0.y ?? this.vh / 2);
      }
      const v = g?.panning && !g.zooming && !cancelled ? speed(g.samples, performance.now()) : { x: 0, y: 0 };
      if (g?.axis === "y") v.x = 0;
      if (g?.axis === "x") v.y = 0;
      if (this.sideways && g?.panning && this.settle(g.zooming ? this.currentIndex() : this.turnedFrom, v.x)) return;
      if (Math.hypot(v.x, v.y) > 0.3) this.inertia(v.x, v.y);
      else this.scheduleIdle();
    }
  }

  private inertia(vx: number, vy: number) {
    let last = performance.now();
    const step = () => {
      const now = performance.now();
      const dt = Math.min(32, now - last);
      last = now;
      this.offX += vx * dt;
      this.offY += vy * dt;
      const decay = Math.pow(0.995, dt);
      vx *= decay;
      vy *= decay;
      this.clampView();
      this.requestRender();
      this.requestOverlay();
      if (Math.hypot(vx, vy) > 0.02) this.inertiaRaf = requestAnimationFrame(step);
      else this.scheduleIdle();
    };
    this.interacting = true;
    this.inertiaRaf = requestAnimationFrame(step);
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    const p = this.local(e);
    this.interacting = true;
    if (e.ctrlKey || e.metaKey) {
      this.zoomBy(Math.exp(-e.deltaY * 0.01), p.x, p.y);
    } else {
      const i = this.currentIndex();
      this.offX -= e.deltaX;
      this.offY -= e.deltaY;
      if (this.sideways && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        // on a trackpad: against the edge it turns, once per swipe
        const [min, max] = this.range(i);
        const w = this.wheeled,
          now = performance.now();
        if (now - w.t > 200) w.x = 0;
        w.t = now;
        const next = i + Math.sign(e.deltaX);
        if ((this.offX < min || this.offX > max) && w.x !== Infinity && Math.abs((w.x += e.deltaX)) > 60 && this.sheets[next]) {
          w.x = Infinity;
          this.turnedFrom = i;
          this.offX = Math.min(max, Math.max(min, this.offX));
          return this.turnTo(next, e.deltaX < 0);
        }
        if (w.x === Infinity) return;
      }
      this.clampView();
      this.requestRender();
    }
    this.requestOverlay();
    this.scheduleIdle();
  }

  private eraseAt(x: number, y: number) {
    const er = this.erasing!;
    const page = this.page(er.page.id)!;
    const r = this.tools.eraserSize / this.zoom;
    const hits = page.strokes.filter((s) => (!this.tools.eraserHl || s.kind === "highlighter") && hitStroke(s, x, y, r));
    if (!hits.length) return;
    let strokes: Stroke[];
    if (this.tools.eraserMode === "partial") {
      const map = new Map<string, Stroke[]>();
      for (const s of hits) map.set(s.id, splitStroke(s, x, y, r));
      strokes = page.strokes.flatMap((s) => map.get(s.id) ?? [s]);
    } else {
      const ids = new Set(hits.map((s) => s.id));
      strokes = page.strokes.filter((s) => !ids.has(s.id));
    }
    er.changed = true;
    this.change(page.id, { strokes }, { record: false });
    er.page = this.page(page.id)!;
  }

  // ---------------------------------------------------------------- teacher mode

  private animateEphemeral() {
    if (this.ephRaf) return;
    const step = () => {
      this.ephRaf = 0;
      const now = performance.now();
      // laser: points fade after 0.8 s; disappearing ink: 2.5 s after lifting the pen
      this.ephemeral = this.ephemeral.filter((it) =>
        it.kind === "laser" ? it.end === Infinity || now - it.end < 800 : it.end === Infinity || now - it.end < 3300,
      );
      this.drawOverlay();
      if (this.ephemeral.length) this.ephRaf = requestAnimationFrame(step);
    };
    this.ephRaf = requestAnimationFrame(step);
  }

  private drawEphemeral(ctx: CanvasRenderingContext2D) {
    const now = performance.now();
    const dpr = this.dpr;
    for (const it of this.ephemeral) {
      const r = this.pageScreenRect(it.pageId);
      if (!r) continue;
      ctx.setTransform(dpr * this.zoom, 0, 0, dpr * this.zoom, r.x * dpr, r.y * dpr);
      if (it.kind === "laser") {
        const pts = it.pts.filter((p) => now - p[2] < 800);
        if (!pts.length) continue;
        ctx.save();
        ctx.lineCap = "butt"; // round caps would show as dots where segments overlap
        ctx.shadowColor = "rgba(255,40,40,0.9)";
        ctx.shadowBlur = 12 * dpr;
        for (let i = 1; i < pts.length; i++) {
          const age = (now - pts[i][2]) / 800;
          ctx.globalAlpha = Math.max(0, 1 - age);
          ctx.strokeStyle = it.color;
          ctx.lineWidth = it.size / this.zoom + 2 * (1 - age);
          ctx.beginPath();
          ctx.moveTo(pts[i - 1][0], pts[i - 1][1]);
          ctx.lineTo(pts[i][0], pts[i][1]);
          ctx.stroke();
        }
        if (it.end === Infinity) {
          const h = pts[pts.length - 1];
          ctx.globalAlpha = 1;
          ctx.fillStyle = "#ff4d4d";
          ctx.beginPath();
          ctx.arc(h[0], h[1], 6 / this.zoom, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else {
        const t = it.end === Infinity ? 0 : now - it.end;
        const alpha = t < 2300 ? 1 : Math.max(0, 1 - (t - 2300) / 1000);
        ctx.save();
        ctx.globalAlpha = alpha;
        drawLiveStroke(ctx, {
          id: "",
          kind: "pen",
          pen: "ballpoint",
          color: it.color,
          size: it.size,
          sim: true,
          points: it.pts.map(([x, y]) => [x, y, 0.5] as Point),
        });
        ctx.restore();
      }
    }
  }
}

/** Partial eraser: cut the part of a stroke inside the eraser circle. */
function splitStroke(s: Stroke, x: number, y: number, r: number): Stroke[] {
  const rr = (r + s.size / 2) ** 2;
  // make sure long straight segments get cut too
  const dense: Point[] = [];
  const step = Math.max(0.5, r / 3);
  for (let i = 0; i < s.points.length; i++) {
    const p = s.points[i];
    if (i > 0) {
      const q = s.points[i - 1];
      const n = Math.floor(Math.hypot(p[0] - q[0], p[1] - q[1]) / step);
      for (let k = 1; k < n; k++) {
        const t = k / n;
        dense.push([q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t, q[2] + (p[2] - q[2]) * t]);
      }
    }
    dense.push(p);
  }
  const out: Stroke[] = [];
  let cur: Point[] = [];
  const flush = () => {
    if (cur.length > 1) out.push({ ...s, id: uid(), points: cur });
    cur = [];
  };
  for (const p of dense) {
    if ((p[0] - x) ** 2 + (p[1] - y) ** 2 <= rr) flush();
    else cur.push(p);
  }
  flush();
  return out;
}
