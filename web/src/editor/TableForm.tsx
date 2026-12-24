import { useRef, useState } from "react";
import type { Point, Stroke } from "../model/types";
import { uid } from "../model/ids";
import { Icon } from "../ui/icons";
import { contentBox } from "./elements";
import type { Clip } from "./clipboard";

const ROWS = 10;
const COLUMNS = 8;
/** 5 mm, fits squared paper */
const G = 14.17;

/** A table as ordinary strokes: every line can be moved, erased or coloured by itself. */
export function tableClip(columns: number, rows: number, head: boolean, color: string): Clip {
  const w = Math.min(8, Math.floor(34 / columns)) * G;
  const h = 2 * G;
  const line = (x0: number, y0: number, x1: number, y1: number, size: number): Stroke => {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 6));
    const points = Array.from({ length: n + 1 }, (_, i): Point => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, 0.5]);
    return { id: uid(), kind: "pen", pen: "ballpoint", color, size, points, shape: true };
  };
  const thick = (i: number, last: number) => (i === 0 || i === last ? 1.6 : 0.9);
  const strokes = [
    ...Array.from({ length: rows + 1 }, (_, r) => line(0, r * h, columns * w, r * h, head && r === 1 && rows > 1 ? 2.2 : thick(r, rows))),
    ...Array.from({ length: columns + 1 }, (_, c) => line(c * w, 0, c * w, rows * h, thick(c, columns))),
  ];
  return { strokes, items: [], bbox: contentBox(strokes, []) };
}

/** Pull over the squares to choose the size. */
export function TableForm({ color, onPick }: { color: string; onPick: (c: Clip) => void }) {
  const [size, setSize] = useState({ columns: 3, rows: 4 });
  const [head, setHead] = useState(true);
  const grid = useRef<HTMLDivElement>(null);
  const at = (e: React.PointerEvent) => {
    const r = grid.current!.getBoundingClientRect();
    const n = (v: number, max: number) => Math.max(1, Math.min(max, Math.ceil(v * max)));
    setSize({ columns: n((e.clientX - r.left) / r.width, COLUMNS), rows: n((e.clientY - r.top) / r.height, ROWS) });
  };
  const key = (e: React.KeyboardEvent) => {
    const [c, r] = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key] ?? [0, 0];
    if (!c && !r) return;
    e.preventDefault();
    setSize((s) => ({ columns: Math.max(1, Math.min(COLUMNS, s.columns + c)), rows: Math.max(1, Math.min(ROWS, s.rows + r)) }));
  };
  return (
    <div className="table-form">
      <div
        ref={grid}
        className="table-grid"
        role="application"
        tabIndex={0}
        aria-label={`Tabelle mit ${size.columns} Spalten und ${size.rows} Zeilen`}
        onKeyDown={key}
        onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), at(e))}
        onPointerMove={(e) => e.buttons > 0 && at(e)}
      >
        {Array.from({ length: ROWS * COLUMNS }, (_, i) => {
          const [c, r] = [i % COLUMNS, Math.floor(i / COLUMNS)];
          const on = c < size.columns && r < size.rows;
          return <i key={i} className={on ? (head && r === 0 && size.rows > 1 ? "on head" : "on") : ""} />;
        })}
      </div>
      <label className="table-head">
        Kopfzeile <input type="checkbox" className="switch" checked={head} onChange={(e) => setHead(e.target.checked)} />
      </label>
      <button className="btn primary wide" onClick={() => onPick(tableClip(size.columns, size.rows, head, color))}>
        <Icon.table /> {size.columns} × {size.rows}
      </button>
    </div>
  );
}
