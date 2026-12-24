import { useEffect, useMemo, useRef, useState } from "react";
import type { PageItem, Stroke, TextItem } from "../model/types";
import { uid } from "../model/ids";
import { drawStrokes } from "../ink/render";
import { drawItems, textHeight } from "../ink/items";
import type { Clip } from "./clipboard";
import { contentBox } from "./elements";
import { layoutPlot, parseFormula, readNumber, type Plot } from "./plot";

const KEY = "meganotes.graph.v1";
const COLORS = ["#1f5fbf", "#d43a3a", "#2a8a55"];
const NUM = 9; // pt

interface Input {
  f: string[];
  x: [string, string];
  y: [string, string];
}
const start: Input = { f: ["x^2 - 3"], x: ["-5", "5"], y: ["", ""] };

function load(): Input {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    const pair = (p: unknown): p is [string, string] => Array.isArray(p) && p.length === 2 && p.every((s) => typeof s === "string");
    if (v && Array.isArray(v.f) && v.f.length && v.f.every((s: unknown) => typeof s === "string") && pair(v.x) && pair(v.y)) return { f: v.f.slice(0, 3), x: v.x, y: v.y };
  } catch {
    /* ignore */
  }
  return start;
}

/** Ink and text boxes, so the graph can be erased, recoloured and written on like anything else. */
function toClip(p: Plot, ink: string): Clip {
  const stroke = (pts: [number, number][], color: string, size: number): Stroke => ({ id: uid(), kind: "pen", pen: "ballpoint", color, size, shape: true, points: pts.map(([x, y]) => [x, y, 0.5]) });
  const strokes = [...p.axes.map((l) => stroke(l, ink, 1.1)), ...p.ticks.map((l) => stroke(l, ink, 0.8)), ...p.curves.flatMap((c, i) => c.map((l) => stroke(l, COLORS[i], 1.9)))];
  const items: PageItem[] = p.labels.map((l): TextItem => {
    const w = l.text.length * NUM * 0.6 + 10;
    const t: TextItem = { id: uid(), type: "text", x: 0, y: 0, w, text: l.text, size: NUM, color: ink };
    return l.align === "x" ? { ...t, x: l.x - w / 2, y: l.y - 2 } : { ...t, x: l.x - w + 3, y: l.y - textHeight(t) / 2 };
  });
  return { strokes, items, bbox: contentBox(strokes, items) };
}

export function GraphForm({ ink, onPick }: { ink: string; onPick: (c: Clip) => void }) {
  const [v, setV] = useState(load);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { plot, error } = useMemo(() => {
    try {
      const fs = v.f.filter((s, i) => i === 0 || s.trim()).map((s) => parseFormula(s));
      const y = v.y.some((s) => s.trim()) ? (v.y.map(readNumber) as [number, number]) : undefined;
      const plot = layoutPlot(fs, readNumber(v.x[0]), readNumber(v.x[1]), y);
      return plot.curves.some((c) => c.length) ? { plot, error: null } : { plot: null, error: "In diesem Bereich gibt es nichts zu zeichnen." };
    } catch (e) {
      return { plot: null, error: (e as Error).message };
    }
  }, [v]);

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    if (!plot) return;
    const clip = toClip(plot, "#1d1d1f");
    const b = clip.bbox;
    const s = Math.min((c.width - 24) / b.w, (c.height - 24) / b.h, 3);
    ctx.setTransform(s, 0, 0, s, c.width / 2 - (b.x + b.w / 2) * s, c.height / 2 - (b.y + b.h / 2) * s);
    drawStrokes(ctx, clip.strokes);
    drawItems(ctx, clip.items);
  }, [plot]);

  const field = (value: string, label: string, set: (s: string) => void, placeholder?: string) => (
    <input
      className="text-input mono"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      autoCapitalize="none"
      autoCorrect="off"
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => set(e.target.value)}
    />
  );
  const at = <T,>(a: T[], i: number, x: T) => a.map((o, k) => (k === i ? x : o));
  return (
    <form
      className="graph-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!plot) return;
        try {
          localStorage.setItem(KEY, JSON.stringify(v));
        } catch {
          /* ignore */
        }
        onPick(toClip(plot, ink));
      }}
    >
      <canvas ref={canvas} width={840} height={520} className="graph-canvas" />
      {v.f.map((s, i) => (
        <div className="row" key={i}>
          <i className="graph-dot" style={{ background: COLORS[i] }} />
          <span className="graph-name">{"fgh"[i]}(x) =</span>
          {field(s, `Formel ${i + 1}`, (n) => setV({ ...v, f: at(v.f, i, n) }), "x^2 - 3")}
          {i > 0 && (
            <button type="button" className="btn" aria-label="Formel entfernen" onClick={() => setV({ ...v, f: v.f.filter((_, k) => k !== i) })}>
              –
            </button>
          )}
        </div>
      ))}
      {v.f.length < 3 && (
        <button type="button" className="link" onClick={() => setV({ ...v, f: [...v.f, ""] })}>
          + weitere Funktion
        </button>
      )}
      <div className="graph-range">
        <span>x von</span>
        {field(v.x[0], "x von", (n) => setV({ ...v, x: [n, v.x[1]] }))}
        <span>bis</span>
        {field(v.x[1], "x bis", (n) => setV({ ...v, x: [v.x[0], n] }))}
        <span>y von</span>
        {field(v.y[0], "y von", (n) => setV({ ...v, y: [n, v.y[1]] }), "auto")}
        <span>bis</span>
        {field(v.y[1], "y bis", (n) => setV({ ...v, y: [v.y[0], n] }), "auto")}
      </div>
      <p className={"hint" + (error ? " error" : "")} role={error ? "alert" : undefined}>
        {error ?? "Geht: + − * / ^, sqrt, sin, cos, tan, ln, log, e^x, |x|, pi"}
      </p>
      <button className="btn primary" disabled={!plot}>
        Einfügen
      </button>
    </form>
  );
}
