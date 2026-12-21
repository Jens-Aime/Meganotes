// The drawing surface: viewport (pan/zoom), page rendering, pen input,
// eraser, lasso selection and undo/redo. Framework-free on purpose so the
// hot path (Apple Pencil input) never waits for React.

import type { Page, PenKind, Point, Stroke, TutorMark } from "../model/types";
import { uid } from "../model/ids";
import { drawLiveStroke, drawStrokes, drawTemplate, isDark, strokePath } from "../ink/render";
import { renderBase, renderInk } from "../ink/pageRender";
import { hitStroke, strokeBBox, strokeInLasso, translateStroke, unionBBox, type BBox } from "../ink/geometry";

export type Tool = "pen" | "highlighter" | "eraser" | "lasso";

export interface ToolState {
  tool: Tool;
  penKind: PenKind;
  penColor: string;
  penSize: number;
  hlColor: string;
  hlSize: number;
  eraserSize: number;
  fingerDraw: boolean;
}

type Op =
  | { type: "add"; pageId: string; strokes: Stroke[] }
  | { type: "remove"; pageId: string; strokes: Stroke[]; indices: number[] }
  | { type: "replace"; pageId: string; before: Stroke[]; after: Stroke[] };

export interface Selection {
  pageId: string;
  ids: Set<string>;
  bbox: BBox;
}

export interface EngineCallbacks {
  onPageChanged(page: Page): void;
  onHistory(canUndo: boolean, canRedo: boolean): void;
  onView(currentIndex: number, zoom: number): void;
  onSelection(sel: Selection | null): void;
  onMarkTap(page: Page, mark: TutorMark): void;
  onPenDetected(): void;
}

interface CacheEntry {
  scale: number;
  version: number;
  base: HTMLCanvasElement | null; // only kept for PDF pages (slow to render)
  ink: HTMLCanvasElement;
  lastUsed: number;
}

const GAP = 22; // pt between pages
const PAD = 28; // px around the document
const MAX_CACHE = 6;
const DESK = "#e8e6e1";
const DESK_DARK = "#1c1d20";

export class NoteEngine {
  pages: Page[] = [];
  zoom = 1;
  offX = 0;
  offY = 0;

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

  // input state
  private touches = new Map<number, { x: number; y: number }>();
  private gesture: null | {
    kind: "pan" | "pinch";
    zoom0: number;
    offX0: number;
    offY0: number;
    d0: number;
    m0: { x: number; y: number };
    last: { x: number; y: number; t: number };
    vx: number;
    vy: number;
    moved: number;
  } = null;
  private inertiaRaf = 0;
  private live: null | { pointerId: number; page: Page; stroke: Stroke } = null;
  private erasing: null | {
    pointerId: number;
    page: Page;
    removed: Stroke[];
    indices: number[];
    order: string[];
    x: number;
    y: number;
  } = null;
  private lasso: null | { pointerId: number; page: Page; poly: [number, number][] } = null;
  private dragSel: null | { pointerId: number; page: Page; sx: number; sy: number; dx: number; dy: number } = null;
  private tap: null | { pointerId: number; x: number; y: number; t: number } = null;
  selection: Selection | null = null;
  private cursor: null | { x: number; y: number; r: number } = null;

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
    this.mctx = this.main.getContext("2d")!;
    this.octx = this.over.getContext("2d")!;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.bindInput();
    this.resize();
  }

  destroy() {
    this.ro.disconnect();
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.overlayRaf);
    cancelAnimationFrame(this.inertiaRaf);
    this.unbind?.();
    this.main.remove();
    this.over.remove();
    this.cache.clear();
  }

  // ---------------------------------------------------------------- pages

  setPages(pages: Page[], keepView = true) {
    this.pages = pages;
    for (const p of pages) if (!this.versions.has(p.id)) this.versions.set(p.id, 0);
    for (const id of [...this.cache.keys()]) if (!pages.find((p) => p.id === id)) this.cache.delete(id);
    this.computeLayout();
    if (!keepView || !this.fitted) this.fitWidth();
    this.clampView();
    this.requestRender();
  }

  /** Call after a page's content changed outside the engine (e.g. tutor marks, template). */
  pageUpdated(page: Page, contentChanged = true) {
    const i = this.pages.findIndex((p) => p.id === page.id);
    if (i >= 0) this.pages[i] = page;
    if (contentChanged) {
      this.bump(page.id);
      const e = this.cache.get(page.id);
      if (e) e.base = null;
    }
    this.computeLayout();
    this.requestRender();
  }

  private bump(id: string) {
    this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
  }

  setDarkDesk(dark: boolean) {
    this.darkDesk = dark;
    this.requestRender();
  }

  private computeLayout() {
    this.docW = Math.max(1, ...this.pages.map((p) => p.width));
    let y = 0;
    this.layout = this.pages.map((p) => {
      const l = { x: (this.docW - p.width) / 2, y };
      y += p.height + GAP;
      return l;
    });
    this.docH = Math.max(1, y - GAP);
  }

  // ---------------------------------------------------------------- view

  private resize() {
    const r = this.host.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.vw = r.width;
    this.vh = r.height;
    for (const c of [this.main, this.over]) {
      c.width = Math.max(1, Math.round(r.width * this.dpr));
      c.height = Math.max(1, Math.round(r.height * this.dpr));
    }
    if (!this.fitted && this.pages.length) this.fitWidth();
    this.clampView();
    this.requestRender();
    this.drawOverlay();
  }

  fitWidth() {
    if (!this.vw) return;
    const z = (this.vw - PAD * 2) / this.docW;
    this.zoom = Math.max(0.2, Math.min(z, 2.2));
    this.offY = PAD;
    this.fitted = true;
    this.clampView();
    this.requestRender();
    this.scheduleIdle();
  }

  private clampView() {
    const cw = this.docW * this.zoom;
    const ch = this.docH * this.zoom;
    if (cw + PAD * 2 <= this.vw) this.offX = (this.vw - cw) / 2;
    else this.offX = Math.min(PAD, Math.max(this.vw - cw - PAD, this.offX));
    const minY = Math.min(PAD, this.vh - ch - PAD * 3);
    this.offY = Math.min(PAD, Math.max(minY, this.offY));
  }

  scrollToPage(index: number) {
    const l = this.layout[index];
    if (!l) return;
    this.offY = PAD - l.y * this.zoom;
    this.clampView();
    this.requestRender();
    this.scheduleIdle();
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
    const cy = (this.vh * 0.4 - this.offY) / this.zoom;
    let best = 0;
    for (let i = 0; i < this.layout.length; i++) {
      if (this.layout[i].y <= cy) best = i;
    }
    return best;
  }

  /** screen (css px) -> page coordinates; returns null if not over a page */
  private hitPage(sx: number, sy: number, slack = 0): { page: Page; x: number; y: number } | null {
    const dx = (sx - this.offX) / this.zoom;
    const dy = (sy - this.offY) / this.zoom;
    for (let i = 0; i < this.pages.length; i++) {
      const p = this.pages[i];
      const l = this.layout[i];
      if (dx >= l.x - slack && dx <= l.x + p.width + slack && dy >= l.y - slack && dy <= l.y + p.height + slack) {
        return { page: p, x: dx - l.x, y: dy - l.y };
      }
    }
    return null;
  }

  private toPage(page: Page, sx: number, sy: number) {
    const i = this.pages.indexOf(page);
    const l = this.layout[i];
    return { x: (sx - this.offX) / this.zoom - l.x, y: (sy - this.offY) / this.zoom - l.y };
  }

  pageScreenRect(page: Page) {
    const i = this.pages.indexOf(page);
    const l = this.layout[i];
    if (!l) return null;
    return {
      x: this.offX + l.x * this.zoom,
      y: this.offY + l.y * this.zoom,
      w: page.width * this.zoom,
      h: page.height * this.zoom,
    };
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
      const cur = this.pages.find((p) => p.id === key) ?? page;
      renderInk(ink, base, cur, scale, this.dragSel?.page.id === key ? this.selection?.ids : undefined);
      // the page might have changed while the PDF rendered; then just retry
      if ((this.versions.get(key) ?? 0) === version) {
        this.cache.set(key, { scale, version, base, ink, lastUsed: performance.now() });
        this.evict();
      }
    } finally {
      this.building.delete(key);
      this.requestRender();
    }
  }

  private evict() {
    if (this.cache.size <= MAX_CACHE) return;
    const entries = [...this.cache.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    while (entries.length > MAX_CACHE) {
      const [k] = entries.shift()!;
      this.cache.delete(k);
    }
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
    for (let i = 0; i < this.pages.length; i++) {
      const page = this.pages[i];
      const l = this.layout[i];
      const sx = this.offX + l.x * this.zoom;
      const sy = this.offY + l.y * this.zoom;
      const sw = page.width * this.zoom;
      const sh = page.height * this.zoom;
      if (sy > this.vh + 200 || sy + sh < -200 || sx > this.vw || sx + sw < 0) continue;
      const visible = sy < this.vh && sy + sh > 0;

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
      const entry = this.cache.get(page.id);
      const version = this.versions.get(page.id) ?? 0;
      const stale = !entry || entry.version !== version || (!this.interacting && Math.abs(entry.scale - want) > 0.01);
      if (stale && !this.building.has(page.id) && (!this.interacting || !entry)) {
        void this.build(page, want);
      }
      const highZoom = this.zoom * dpr > want * 1.15;
      if (visible && highZoom && !this.interacting && !page.pdf) {
        // zoomed in beyond the cache: draw vectors directly for crisp ink
        ctx.save();
        ctx.beginPath();
        ctx.rect(sx, sy, sw, sh);
        ctx.clip();
        ctx.setTransform(dpr * this.zoom, 0, 0, dpr * this.zoom, sx * dpr, sy * dpr);
        drawTemplate(ctx, page);
        const ex = this.dragSel?.page.id === page.id ? this.selection?.ids : undefined;
        drawStrokes(ctx, ex ? page.strokes.filter((s) => !ex.has(s.id)) : page.strokes, isDark(page.paper));
        ctx.restore();
      } else if (entry) {
        entry.lastUsed = now;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(entry.ink, sx, sy, sw, sh);
      }
      if (page.marks?.length) this.drawMarks(ctx, page, sx, sy);
    }
  }

  private drawMarks(ctx: CanvasRenderingContext2D, page: Page, sx: number, sy: number) {
    const z = this.zoom;
    ctx.save();
    page.marks!.forEach((m, i) => {
      const color = m.kind === "error" ? "#e0464e" : m.kind === "good" ? "#2f9e6b" : "#e8a33d";
      const x = sx + m.x * page.width * z;
      const y = sy + m.y * page.height * z;
      const w = m.w * page.width * z;
      const h = m.h * page.height * z;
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
      ctx.fillText(String(i + 1), bx, by + 0.5);
    });
    ctx.restore();
  }

  private markAt(sx: number, sy: number): { page: Page; mark: TutorMark } | null {
    for (let i = 0; i < this.pages.length; i++) {
      const page = this.pages[i];
      if (!page.marks?.length) continue;
      const r = this.pageScreenRect(page)!;
      for (const m of page.marks) {
        const x = r.x + m.x * r.w,
          y = r.y + m.y * r.h,
          w = m.w * r.w,
          h = m.h * r.h;
        const nearBadge = (sx - (x + w)) ** 2 + (sy - y) ** 2 < 22 ** 2;
        if (nearBadge || (sx >= x && sx <= x + w && sy >= y && sy <= y + h)) return { page, mark: m };
      }
    }
    return null;
  }

  private requestOverlay() {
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
    if (this.selection) {
      const page = this.pages.find((p) => p.id === this.selection!.pageId);
      if (page) {
        pageTransform(page);
        const d = this.dragSel;
        if (d) {
          ctx.save();
          ctx.translate(d.dx, d.dy);
          const strokes = page.strokes.filter((s) => this.selection!.ids.has(s.id));
          drawStrokes(ctx, strokes, isDark(page.paper));
          ctx.restore();
        }
        const b = this.selection.bbox;
        const dx = d?.dx ?? 0,
          dy = d?.dy ?? 0;
        ctx.lineWidth = 1.5 / this.zoom;
        ctx.setLineDash([6 / this.zoom, 4 / this.zoom]);
        ctx.strokeStyle = "#3478f6";
        ctx.strokeRect(b.x + dx, b.y + dy, b.w, b.h);
        ctx.setLineDash([]);
      }
    }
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

  // ---------------------------------------------------------------- history

  private push(op: Op) {
    this.undoStack.push(op);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.cb.onHistory(true, false);
  }

  private apply(op: Op, reverse: boolean) {
    const page = this.pages.find((p) => p.id === op.pageId);
    if (!page) return;
    let strokes = page.strokes.slice();
    if (op.type === "add") {
      if (!reverse) strokes.push(...op.strokes);
      else {
        const ids = new Set(op.strokes.map((s) => s.id));
        strokes = strokes.filter((s) => !ids.has(s.id));
      }
    } else if (op.type === "remove") {
      if (!reverse) {
        const ids = new Set(op.strokes.map((s) => s.id));
        strokes = strokes.filter((s) => !ids.has(s.id));
      } else {
        const pairs = op.indices.map((idx, i) => [idx, op.strokes[i]] as const).sort((a, b) => a[0] - b[0]);
        for (const [idx, s] of pairs) strokes.splice(Math.min(idx, strokes.length), 0, s);
      }
    } else {
      const from = reverse ? op.after : op.before;
      const to = reverse ? op.before : op.after;
      const map = new Map(to.map((s) => [s.id, s]));
      const fromIds = new Set(from.map((s) => s.id));
      strokes = strokes.map((s) => (fromIds.has(s.id) ? (map.get(s.id) ?? s) : s));
    }
    this.commitStrokes(page, strokes);
  }

  undo() {
    const op = this.undoStack.pop();
    if (!op) return;
    this.clearSelection();
    this.apply(op, true);
    this.redoStack.push(op);
    this.cb.onHistory(this.undoStack.length > 0, true);
  }

  redo() {
    const op = this.redoStack.pop();
    if (!op) return;
    this.clearSelection();
    this.apply(op, false);
    this.undoStack.push(op);
    this.cb.onHistory(true, this.redoStack.length > 0);
  }

  resetHistory() {
    this.undoStack = [];
    this.redoStack = [];
    this.cb.onHistory(false, false);
  }

  private commitStrokes(page: Page, strokes: Stroke[], incremental?: Stroke) {
    const np: Page = { ...page, strokes, updatedAt: Date.now() };
    const i = this.pages.indexOf(page);
    if (i >= 0) this.pages[i] = np;
    const e = this.cache.get(page.id);
    const prev = this.versions.get(page.id) ?? 0;
    this.versions.set(page.id, prev + 1);
    if (incremental && e && e.version === prev) {
      // fast path: paint the new stroke onto the cached bitmap
      const ctx = e.ink.getContext("2d")!;
      ctx.setTransform(e.scale, 0, 0, e.scale, 0, 0);
      if (incremental.kind === "highlighter") {
        ctx.save();
        ctx.globalAlpha = 0.38;
        if (!isDark(np.paper)) ctx.globalCompositeOperation = "multiply";
        ctx.fillStyle = incremental.color;
        ctx.fill(strokePath(incremental));
        ctx.restore();
      } else {
        ctx.fillStyle = incremental.color;
        ctx.fill(strokePath(incremental));
      }
      e.version = prev + 1;
    }
    this.cb.onPageChanged(np);
    this.requestRender();
  }

  // ---------------------------------------------------------------- selection

  clearSelection() {
    if (!this.selection) return;
    this.selection = null;
    this.cb.onSelection(null);
    this.requestOverlay();
  }

  private setSelection(page: Page, ids: Set<string>) {
    const strokes = page.strokes.filter((s) => ids.has(s.id));
    const bbox = unionBBox(strokes.map(strokeBBox));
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
    const page = this.pages.find((p) => p.id === this.selection!.pageId);
    if (!page) return null;
    const r = this.pageScreenRect(page)!;
    const b = this.selection.bbox;
    return { x: r.x + b.x * this.zoom, y: r.y + b.y * this.zoom, w: b.w * this.zoom, h: b.h * this.zoom };
  }

  selectionPage(): Page | null {
    return this.selection ? (this.pages.find((p) => p.id === this.selection!.pageId) ?? null) : null;
  }

  deleteSelection() {
    const page = this.selectionPage();
    if (!page || !this.selection) return;
    const ids = this.selection.ids;
    const indices: number[] = [];
    const removed: Stroke[] = [];
    page.strokes.forEach((s, i) => {
      if (ids.has(s.id)) {
        indices.push(i);
        removed.push(s);
      }
    });
    this.push({ type: "remove", pageId: page.id, strokes: removed, indices });
    this.clearSelection();
    this.commitStrokes(
      page,
      page.strokes.filter((s) => !ids.has(s.id)),
    );
  }

  recolorSelection(color: string) {
    const page = this.selectionPage();
    if (!page || !this.selection) return;
    const ids = this.selection.ids;
    const before = page.strokes.filter((s) => ids.has(s.id));
    const after = before.map((s) => ({ ...s, color }));
    this.push({ type: "replace", pageId: page.id, before, after });
    const map = new Map(after.map((s) => [s.id, s]));
    this.commitStrokes(
      page,
      page.strokes.map((s) => map.get(s.id) ?? s),
    );
    this.requestOverlay();
  }

  duplicateSelection() {
    const page = this.selectionPage();
    if (!page || !this.selection) return;
    const ids = this.selection.ids;
    const copies = page.strokes.filter((s) => ids.has(s.id)).map((s) => ({ ...translateStroke(s, 16, 16), id: uid() }));
    this.push({ type: "add", pageId: page.id, strokes: copies });
    this.commitStrokes(page, [...page.strokes, ...copies]);
    const np = this.pages.find((p) => p.id === page.id)!;
    this.setSelection(np, new Set(copies.map((s) => s.id)));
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
    el.addEventListener("pointerdown", down, opts);
    el.addEventListener("pointermove", move, opts);
    el.addEventListener("pointerup", up, opts);
    el.addEventListener("pointercancel", cancel, opts);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("wheel", wheel, opts);
    el.addEventListener("touchstart", prevent, opts);
    el.addEventListener("touchmove", prevent, opts);
    el.addEventListener("gesturestart", prevent, opts);
    el.addEventListener("contextmenu", prevent, opts);
    this.unbind = () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchstart", prevent);
      el.removeEventListener("touchmove", prevent);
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
    return this.tools.fingerDraw && this.touches.size === 0 && !this.gesture;
  }

  private onDown(e: PointerEvent) {
    e.preventDefault();
    cancelAnimationFrame(this.inertiaRaf);
    const p = this.local(e);
    if (e.pointerType === "pen") this.cb.onPenDetected();

    // palm rejection: while the pen is down, ignore touches
    if (e.pointerType === "touch" && (this.live?.stroke && this.live.pointerId !== e.pointerId)) return;

    if (e.pointerType === "mouse" && e.button !== 0) {
      this.startGesture(e, p);
      return;
    }

    if (this.isDrawPointer(e) && !(e.pointerType === "touch" && this.touches.size > 0)) {
      this.capture(e.pointerId);
      this.tap = { pointerId: e.pointerId, x: p.x, y: p.y, t: performance.now() };
      this.startTool(e, p);
      if (e.pointerType === "touch") this.touches.set(e.pointerId, p);
      return;
    }
    this.startGesture(e, p);
  }

  private startGesture(e: PointerEvent, p: { x: number; y: number }) {
    // a second finger arrived while finger-drawing: abandon the stroke, start pinch
    if (this.live && e.pointerType === "touch") {
      this.live = null;
      this.requestOverlay();
    }
    this.capture(e.pointerId);
    this.touches.set(e.pointerId, p);
    this.tap = this.touches.size === 1 ? { pointerId: e.pointerId, x: p.x, y: p.y, t: performance.now() } : null;
    this.beginGesture();
  }

  private beginGesture() {
    const pts = [...this.touches.values()];
    if (!pts.length) {
      this.gesture = null;
      return;
    }
    const m = pts.length > 1 ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } : pts[0];
    const d = pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 1;
    this.gesture = {
      kind: pts.length > 1 ? "pinch" : "pan",
      zoom0: this.zoom,
      offX0: this.offX,
      offY0: this.offY,
      d0: d,
      m0: m,
      last: { x: m.x, y: m.y, t: performance.now() },
      vx: 0,
      vy: 0,
      moved: this.gesture?.moved ?? 0,
    };
    this.interacting = true;
  }

  private startTool(e: PointerEvent, p: { x: number; y: number }) {
    const t = this.tools.tool;
    const hit = this.hitPage(p.x, p.y, t === "lasso" ? 40 : 0);
    if (t === "lasso") {
      if (this.selection) {
        const sr = this.selectionScreenRect()!;
        const pad = 14;
        if (p.x >= sr.x - pad && p.x <= sr.x + sr.w + pad && p.y >= sr.y - pad && p.y <= sr.y + sr.h + pad) {
          const page = this.selectionPage()!;
          this.dragSel = { pointerId: e.pointerId, page, sx: p.x, sy: p.y, dx: 0, dy: 0 };
          this.bump(page.id); // re-render cache without the selection
          this.requestRender();
          this.requestOverlay();
          return;
        }
      }
      this.clearSelection();
      if (!hit) return;
      this.lasso = { pointerId: e.pointerId, page: hit.page, poly: [[hit.x, hit.y]] };
      return;
    }
    if (!hit) return;
    this.clearSelection();
    if (t === "eraser") {
      this.erasing = {
        pointerId: e.pointerId,
        page: hit.page,
        removed: [],
        indices: [],
        order: hit.page.strokes.map((s) => s.id),
        x: hit.x,
        y: hit.y,
      };
      this.eraseAt(hit.x, hit.y);
      this.cursor = { x: p.x, y: p.y, r: this.tools.eraserSize };
      this.requestOverlay();
      return;
    }
    const isHl = t === "highlighter";
    const pressure = e.pointerType === "pen" ? e.pressure || 0.5 : 0.5;
    this.live = {
      pointerId: e.pointerId,
      page: hit.page,
      stroke: {
        id: uid(),
        kind: isHl ? "highlighter" : "pen",
        pen: isHl ? undefined : this.tools.penKind,
        color: isHl ? this.tools.hlColor : this.tools.penColor,
        size: isHl ? this.tools.hlSize : this.tools.penSize,
        sim: e.pointerType !== "pen",
        points: [[hit.x, hit.y, pressure]],
      },
    };
    this.requestOverlay();
  }

  private onMove(e: PointerEvent) {
    const p = this.local(e);
    if (this.tap && this.tap.pointerId === e.pointerId && Math.hypot(p.x - this.tap.x, p.y - this.tap.y) > 8) {
      this.tap = null;
    }
    // eraser hover cursor (pencil hover / mouse)
    if (this.tools.tool === "eraser" && (e.pointerType === "mouse" || e.pointerType === "pen") && !this.erasing) {
      this.cursor = { x: p.x, y: p.y, r: this.tools.eraserSize };
      this.requestOverlay();
    }

    if (this.live && this.live.pointerId === e.pointerId) {
      const events = (e.getCoalescedEvents?.() ?? []).length ? e.getCoalescedEvents() : [e];
      const pts = this.live.stroke.points;
      for (const ev of events) {
        const q = this.local(ev);
        const lp = this.toPage(this.live.page, q.x, q.y);
        const pressure = ev.pointerType === "pen" ? ev.pressure || pts[pts.length - 1][2] : 0.5;
        const last = pts[pts.length - 1];
        if (Math.abs(last[0] - lp.x) + Math.abs(last[1] - lp.y) < 0.15 / this.zoom) continue;
        pts.push([lp.x, lp.y, pressure] as Point);
      }
      this.requestOverlay();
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
      this.lasso.poly.push([lp.x, lp.y]);
      this.requestOverlay();
      return;
    }
    if (this.dragSel && this.dragSel.pointerId === e.pointerId) {
      this.dragSel.dx = (p.x - this.dragSel.sx) / this.zoom;
      this.dragSel.dy = (p.y - this.dragSel.sy) / this.zoom;
      this.requestOverlay();
      return;
    }
    if (this.touches.has(e.pointerId) && this.gesture) {
      this.touches.set(e.pointerId, p);
      const pts = [...this.touches.values()];
      const g = this.gesture;
      const m = pts.length > 1 ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } : pts[0];
      if (g.kind === "pinch" && pts.length > 1) {
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        const z = Math.max(0.25, Math.min(6, (g.zoom0 * d) / g.d0));
        const px = (g.m0.x - g.offX0) / g.zoom0;
        const py = (g.m0.y - g.offY0) / g.zoom0;
        this.zoom = z;
        this.offX = m.x - px * z;
        this.offY = m.y - py * z;
      } else {
        this.offX = g.offX0 + (m.x - g.m0.x);
        this.offY = g.offY0 + (m.y - g.m0.y);
      }
      const now = performance.now();
      const dt = Math.max(1, now - g.last.t);
      g.vx = 0.8 * ((m.x - g.last.x) / dt) + 0.2 * g.vx;
      g.vy = 0.8 * ((m.y - g.last.y) / dt) + 0.2 * g.vy;
      g.moved += Math.abs(m.x - g.last.x) + Math.abs(m.y - g.last.y);
      g.last = { x: m.x, y: m.y, t: now };
      this.clampView();
      this.interacting = true;
      this.requestRender();
      this.requestOverlay();
      this.cb.onView(this.currentIndex(), this.zoom);
    }
  }

  private onUp(e: PointerEvent, cancelled: boolean) {
    const p = this.local(e);
    const wasTap =
      !cancelled && this.tap && this.tap.pointerId === e.pointerId && performance.now() - this.tap.t < 350;
    this.tap = null;

    if (this.live && this.live.pointerId === e.pointerId) {
      const { page, stroke } = this.live;
      this.live = null;
      const tapped = wasTap ? this.markAt(p.x, p.y) : null;
      if (tapped && stroke.points.length < 4) {
        this.cb.onMarkTap(tapped.page, tapped.mark);
      } else if (!cancelled && stroke.points.length) {
        const cur = this.pages.find((x) => x.id === page.id)!;
        this.push({ type: "add", pageId: page.id, strokes: [stroke] });
        this.commitStrokes(cur, [...cur.strokes, stroke], stroke);
      }
      this.touches.delete(e.pointerId);
      this.requestOverlay();
      return;
    }
    if (this.erasing && this.erasing.pointerId === e.pointerId) {
      const er = this.erasing;
      this.erasing = null;
      if (er.removed.length) this.push({ type: "remove", pageId: er.page.id, strokes: er.removed, indices: er.indices });
      if (e.pointerType !== "mouse") this.cursor = null;
      this.touches.delete(e.pointerId);
      this.requestOverlay();
      return;
    }
    if (this.lasso && this.lasso.pointerId === e.pointerId) {
      const { page, poly } = this.lasso;
      this.lasso = null;
      const cur = this.pages.find((x) => x.id === page.id)!;
      if (wasTap) {
        const m = this.markAt(p.x, p.y);
        if (m) this.cb.onMarkTap(m.page, m.mark);
      }
      if (poly.length > 4) {
        const ids = new Set(cur.strokes.filter((s) => strokeInLasso(s, poly)).map((s) => s.id));
        this.setSelection(cur, ids);
      }
      this.touches.delete(e.pointerId);
      this.requestOverlay();
      return;
    }
    if (this.dragSel && this.dragSel.pointerId === e.pointerId) {
      const d = this.dragSel;
      this.dragSel = null;
      const cur = this.pages.find((x) => x.id === d.page.id)!;
      const ids = this.selection?.ids ?? new Set<string>();
      if (Math.abs(d.dx) + Math.abs(d.dy) > 0.5) {
        const before = cur.strokes.filter((s) => ids.has(s.id));
        const after = before.map((s) => translateStroke(s, d.dx, d.dy));
        this.push({ type: "replace", pageId: cur.id, before, after });
        const map = new Map(after.map((s) => [s.id, s]));
        this.commitStrokes(
          cur,
          cur.strokes.map((s) => map.get(s.id) ?? s),
        );
        this.setSelection(this.pages.find((x) => x.id === cur.id)!, ids);
      } else {
        this.bump(cur.id);
        this.requestRender();
      }
      this.touches.delete(e.pointerId);
      this.requestOverlay();
      return;
    }
    if (this.touches.has(e.pointerId)) {
      const g = this.gesture;
      this.touches.delete(e.pointerId);
      if (wasTap && g && g.moved < 10) {
        const m = this.markAt(p.x, p.y);
        if (m) this.cb.onMarkTap(m.page, m.mark);
        else if (this.selection) this.clearSelection();
      }
      if (this.touches.size > 0) {
        this.beginGesture();
        return;
      }
      this.gesture = null;
      if (g && g.kind === "pan" && Math.hypot(g.vx, g.vy) > 0.15 && performance.now() - g.last.t < 80) {
        this.inertia(g.vx, g.vy);
      } else {
        this.scheduleIdle();
      }
      this.cb.onView(this.currentIndex(), this.zoom);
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
      this.cb.onView(this.currentIndex(), this.zoom);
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
      this.offX -= e.deltaX;
      this.offY -= e.deltaY;
      this.clampView();
      this.requestRender();
    }
    this.requestOverlay();
    this.scheduleIdle();
    this.cb.onView(this.currentIndex(), this.zoom);
  }

  private eraseAt(x: number, y: number) {
    const er = this.erasing!;
    const page = this.pages.find((p) => p.id === er.page.id)!;
    const r = this.tools.eraserSize / this.zoom;
    const hits = page.strokes.filter((s) => hitStroke(s, x, y, r));
    if (!hits.length) return;
    const ids = new Set(hits.map((s) => s.id));
    er.removed.push(...hits);
    // indices refer to the order at the start of the gesture (for undo)
    er.indices = er.removed.map((s) => Math.max(0, er.order.indexOf(s.id)));
    this.commitStrokes(
      page,
      page.strokes.filter((s) => !ids.has(s.id)),
    );
    er.page = this.pages.find((p) => p.id === page.id)!;
  }
}
