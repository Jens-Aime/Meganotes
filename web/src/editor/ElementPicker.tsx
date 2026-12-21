import { useEffect, useRef, useState } from "react";
import type { PageItem, SavedElement, Stroke } from "../model/types";
import { drawStrokes } from "../ink/render";
import { drawItems, drawTapes } from "../ink/items";
import { strokeBBox, unionBBox, type BBox } from "../ink/geometry";
import { Icon } from "../ui/icons";
import { deleteElement, listElements, PRESETS, presetClip, presetStrokes } from "./elements";
import { ownImages, type Clip } from "./clipboard";

function Preview({ strokes, items = [], bbox, note }: { strokes: Stroke[]; items?: PageItem[]; bbox: BBox; note?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const draw = () => {
      const c = ref.current;
      if (!c) return;
      const ctx = c.getContext("2d")!;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      if (note) {
        ctx.fillStyle = note;
        ctx.fillRect(34, 26, 92, 92);
        return;
      }
      const s = Math.min(136 / bbox.w, 120 / bbox.h, 3);
      ctx.setTransform(s, 0, 0, s, c.width / 2 - (bbox.x + bbox.w / 2) * s, c.height / 2 - (bbox.y + bbox.h / 2) * s);
      drawItems(ctx, items, { onImage: draw });
      drawStrokes(ctx, strokes);
      drawTapes(ctx, items);
    };
    draw();
  }, [strokes, items, bbox, note]);
  return <canvas ref={ref} width={160} height={144} className="el-canvas" />;
}

const INK = "#1d1d1f";
const previews = PRESETS.map((p) => {
  const strokes = presetStrokes(p, INK);
  return { strokes, bbox: unionBBox(strokes.map(strokeBBox)) ?? { x: 0, y: 0, w: 1, h: 1 } };
});

export function ElementPicker({ color, onPick }: { color: string; onPick: (c: Clip) => void }) {
  const [own, setOwn] = useState<SavedElement[]>([]);
  const [editing, setEditing] = useState(false);
  useEffect(() => void listElements().then(setOwn), []);
  return (
    <div className="elements">
      <div className="el-head">
        <b>Deine Elemente</b>
        {own.length > 0 && (
          <button className="link" onClick={() => setEditing(!editing)}>
            {editing ? "Fertig" : "Bearbeiten"}
          </button>
        )}
      </div>
      {own.length === 0 ? (
        <p className="hint">Umkreise etwas mit dem Lasso und wähle „…“ → „Als Element speichern“.</p>
      ) : (
        <div className="el-grid">
          {own.map((e) => (
            <button
              key={e.id}
              className="el-item"
              onClick={async () => {
                if (!editing) return onPick(await ownImages(e));
                if (!confirm(`„${e.name}“ löschen?`)) return;
                await deleteElement(e);
                setOwn(await listElements());
              }}
            >
              <Preview strokes={e.strokes} items={e.items} bbox={e.bbox} />
              <span>{e.name}</span>
              {editing && (
                <i className="el-del">
                  <Icon.trash />
                </i>
              )}
            </button>
          ))}
        </div>
      )}
      <div className="el-head">
        <b>Vorlagen</b>
      </div>
      <div className="el-grid">
        {PRESETS.map((p, i) => (
          <button key={p.name} className="el-item" onClick={async () => onPick(await presetClip(p, color))}>
            <Preview {...previews[i]} note={p.note} />
            <span>{p.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
