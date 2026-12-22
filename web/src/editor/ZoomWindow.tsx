import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Page, Stroke } from "../model/types";
import { itemBBox } from "../ink/items";
import { strokeBBox, type BBox } from "../ink/geometry";
import { templateShapes } from "../ink/templates";
import { Icon } from "../ui/icons";
import { NoteEngine, type ToolState } from "./engine";

const SIZE = "meganotes.zoomwindow.v1";
/** the last part of the window: whoever writes in here goes on further left */
const ZONE = 0.24;
const LINE = 28;

/** Where the lines of the paper are, and how far apart one writes. */
function linesOf(page: Page) {
  if (page.pdf) return { ys: [] as number[], pitch: LINE, margin: 24 };
  const { lines } = templateShapes(page.template, page.width, page.height, false);
  const ys = [...new Set(lines.filter((l) => l.y1 === l.y2 && Math.abs(l.x2 - l.x1) > page.width * 0.6).map((l) => Math.round(l.y1 * 10) / 10))].sort((a, b) => a - b);
  const gaps = ys.slice(1).map((y, i) => y - ys[i]).sort((a, b) => a - b);
  let pitch = gaps[gaps.length >> 1] ?? LINE;
  if (pitch > 60) return { ys: [], pitch: LINE, margin: 24 };
  while (pitch < 20) pitch *= 2; // squares: every other one
  const upright = lines.filter((l) => l.x1 === l.x2 && Math.abs(l.y2 - l.y1) > page.height * 0.6);
  return { ys, pitch, margin: upright.length === 1 && upright[0].x1 < page.width * 0.3 ? upright[0].x1 + 4 : 24 };
}

const WRITING = new Set(["pen", "highlighter", "eraser"]);
const forWindow = (t: ToolState): ToolState => (WRITING.has(t.tool) ? t : { ...t, tool: "pen" });

/** Write big down here, and it appears small on the page. */
export function ZoomWindow({ main, tools, dark, onStroke, onEraserDone, onClose }: { main: NoteEngine; tools: ToolState; dark: boolean; onStroke: (p: Page, s: Stroke) => void; onEraserDone: () => void; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const engine = useRef<NoteEngine | null>(null);
  const [zoom, setZoom] = useState(() => {
    const z = Number(localStorage.getItem(SIZE));
    return z >= 1.5 && z <= 6 ? z : 3;
  });
  const act = useRef({ step: (_d: 1 | -1) => {}, newLine: () => {}, scale: (_z: number) => {}, moveBy: (_dx: number, _dy: number) => {} });
  const cb = useRef({ onStroke, onEraserDone });
  cb.current = { onStroke, onEraserDone };

  useEffect(() => {
    let page: Page | undefined;
    let mirroring = false;
    let timer = 0,
      settling = 0,
      glide = 0;
    /** where lines begin, and where the window was put last */
    let start = 0,
      placed = 0;
    let factor = zoom;

    const z = new NoteEngine(host.current!, forWindow(tools), {
      onPageChanged: (p) => {
        const there = main.page(p.id);
        if (!there) return;
        const added = p.strokes.length === there.strokes.length + 1 && there.strokes.every((s, i) => s === p.strokes[i]) ? p.strokes.at(-1) : undefined;
        const items = p.items ?? [];
        mirroring = true;
        if (!z.active && !main.unfinished) main.change(p.id, { strokes: p.strokes, items }, { incremental: added });
        else {
          // rubbing out is many changes, but one step to undo
          const now = { strokes: there.strokes, items: there.items ?? [] };
          main.unfinished ??= { pageId: p.id, before: now, after: now };
          z.holding = true;
          main.change(p.id, { strokes: p.strokes, items }, { record: false });
          clearTimeout(settling);
          settling = window.setTimeout(settle, 60);
        }
        mirroring = false;
      },
      onHistory: () => {},
      onView: () => {},
      onSelection: () => {},
      onMarkTap: () => {},
      onPenDetected: () => {},
      onEditText: () => {},
      onEraserDone: () => cb.current.onEraserDone(),
      onFingerTap: (n) => (n === 2 ? main.undo() : main.redo()),
      onStrokeDone: (p, s) => {
        cb.current.onStroke(main.page(p.id) ?? p, s);
        z.resetHistory(); // undoing happens on the page
        follow(s);
      },
    });
    engine.current = main.helper = z;
    (window as unknown as { __zoom?: NoteEngine }).__zoom = z; // for tests
    z.spareFor = () => null;

    function settle() {
      if (z.active) return void (settling = window.setTimeout(settle, 60));
      z.holding = false;
      const step = main.unfinished;
      main.unfinished = null;
      if (!step) return;
      main.change(step.pageId, {}, { before: step.before });
      z.resetHistory();
    }

    const region = (): BBox => (page ? z.visibleRegion(page) : { x: 0, y: 0, w: 1, h: 1 });
    /** Shows the place; `soft` glides there unless the pencil comes down. */
    const go = (x: number, y: number, soft = false) => {
      if (!page) return;
      const r = region();
      x = Math.max(0, Math.min(page.width - r.w, x));
      y = Math.max(0, Math.min(page.height - r.h, y));
      cancelAnimationFrame(glide);
      const t0 = performance.now();
      const id = page.id;
      const move = () => {
        // nothing moves under the pencil
        if (soft && z.active) return;
        const k = soft ? Math.min(1, (performance.now() - t0) / 170) : 1;
        const e = 1 - (1 - k) ** 3;
        z.lookAt(id, r.x + (x - r.x) * e, r.y + (y - r.y) * e, factor);
        placed = region().x;
        if (k < 1) glide = requestAnimationFrame(move);
      };
      move();
      main.revealRegion(id, { x, y, w: r.w, h: r.h });
    };
    const show = (p: Page, from?: number) => {
      page = p;
      z.setPages([p]);
      z.lookAt(p.id, 0, 0, factor);
      const { ys, margin } = linesOf(p);
      const h = region().h;
      const seen = main.visibleRegion(p);
      // below what is there already, as far as it can be seen
      const boxes = [...p.strokes.map(strokeBBox), ...(p.items ?? []).map(itemBBox)].filter((b) => b.y + b.h > seen.y && b.y < seen.y + seen.h);
      const low = boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) : 0;
      const y = from ?? Math.max(seen.y, Math.min(low, seen.y + seen.h * 0.8));
      const line = ys.find((l) => l > y + 12) ?? y + LINE;
      start = Math.max(0, margin - 8);
      go(start, line - h * 0.62);
    };
    const newLine = () => {
      if (!page) return;
      clearTimeout(timer);
      const r = region();
      const { pitch } = linesOf(page);
      if (r.y + r.h + pitch * 0.5 < page.height) return go(start, r.y + pitch, true);
      const next = main.pageAfter(page.id);
      if (next) show(next, 0);
    };
    const follow = (s: Stroke) => {
      const r = region();
      if (Math.abs(r.x - placed) > 2) start = placed = r.x; // moved by hand: lines begin here now
      clearTimeout(timer);
      if (s.kind !== "pen" || !page) return;
      const end = strokeBBox(s).x + strokeBBox(s).w;
      if (end < r.x + r.w * (1 - ZONE)) return;
      const go2 = () => {
        if (z.active || !page) return void (timer = window.setTimeout(go2, 250));
        if (r.x + r.w > page.width - 6) newLine();
        else go(end - r.w * 0.14, r.y, true);
      };
      timer = window.setTimeout(go2, 550);
    };
    act.current = {
      step: (d) => (clearTimeout(timer), go(region().x + d * region().w * 0.6, region().y, true)),
      newLine,
      scale: (f) => {
        const r = region();
        factor = f;
        if (page) z.lookAt(page.id, r.x, r.y, f);
        go(region().x, region().y);
      },
      moveBy: (dx, dy) => {
        const r = region();
        clearTimeout(timer);
        if (page) z.lookAt(page.id, Math.max(0, r.x + dx), Math.max(0, r.y + dy), factor);
        start = placed = region().x;
      },
    };

    const draw = () => {
      const f = frame.current;
      const at = page && main.toScreen(page.id, region());
      if (!f) return;
      f.hidden = !at;
      if (at) Object.assign(f.style, { transform: `translate(${at.x}px, ${at.y}px)`, width: `${at.w}px`, height: `${at.h}px` });
    };
    const onPage = (p: Page) => {
      if (mirroring || p.id !== page?.id) return;
      page = p;
      z.pageFromElsewhere(p);
    };
    /** Whoever turns the page wants to write there. */
    const onMain = () => {
      const now = page && main.page(page.id);
      const at = now && main.pageScreenRect(now);
      const h = main.height;
      if (!at || at.y + at.h < 0 || at.y > h) {
        const p = main.currentPage();
        if (p && p.id !== page?.id && !z.active) show(p);
      }
      draw();
    };
    z.frameListeners.add(draw);
    main.frameListeners.add(onMain);
    main.pageListeners.add(onPage);
    const first = main.currentPage();
    const wait = requestAnimationFrame(() => first && show(first));
    return () => {
      settle();
      cancelAnimationFrame(wait);
      cancelAnimationFrame(glide);
      clearTimeout(timer);
      clearTimeout(settling);
      main.frameListeners.delete(onMain);
      main.pageListeners.delete(onPage);
      z.destroy();
      engine.current = main.helper = null;
      delete (window as unknown as { __zoom?: NoteEngine }).__zoom;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [main]);

  useEffect(() => {
    if (engine.current) engine.current.tools = forWindow(tools);
  }, [tools]);
  useEffect(() => engine.current?.setDarkDesk(dark), [dark]);

  const scale = (f: number) => {
    const v = Math.max(1.5, Math.min(6, zoom * f));
    setZoom(v);
    act.current.scale(v);
    try {
      localStorage.setItem(SIZE, String(v));
    } catch {
      /* ignore */
    }
  };

  const grab = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let [x, y] = [e.clientX, e.clientY];
    const move = (m: PointerEvent) => {
      const k = main.scale;
      act.current.moveBy((m.clientX - x) / k, (m.clientY - y) / k);
      [x, y] = [m.clientX, m.clientY];
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", () => el.removeEventListener("pointermove", move), { once: true });
  };

  return (
    <section className="zoomwin" aria-label="Zoomfenster">
      <div className="zoomwin-bar">
        <button className="icon-btn" onClick={() => scale(1 / 1.25)} aria-label="Kleiner">
          <Icon.minus />
        </button>
        <button className="icon-btn" onClick={() => scale(1.25)} aria-label="Größer">
          <Icon.plus />
        </button>
        <span className="spacer" />
        <button className="icon-btn" onClick={() => act.current.step(-1)} aria-label="Nach links">
          <Icon.back />
        </button>
        <button className="icon-btn flip" onClick={() => act.current.step(1)} aria-label="Nach rechts">
          <Icon.back />
        </button>
        <button className="icon-btn" onClick={() => act.current.newLine()} aria-label="Nächste Zeile">
          <Icon.enter />
        </button>
        <span className="spacer" />
        <button className="icon-btn" onClick={onClose} aria-label="Zoomfenster schließen">
          <Icon.close />
        </button>
      </div>
      <div className="zoomwin-view">
        <div ref={host} className="canvas-host" />
        <i className="zoomwin-zone" style={{ width: `${ZONE * 100}%` }} />
      </div>
      {createPortal(
        <div ref={frame} className="zoom-frame" hidden>
          <button aria-label="Ausschnitt verschieben" onPointerDown={grab} />
        </div>,
        main.frameHost,
      )}
    </section>
  );
}
