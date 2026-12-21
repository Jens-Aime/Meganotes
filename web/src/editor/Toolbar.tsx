import type { ToolState, Tool } from "./engine";
import type { PenKind } from "../model/types";
import { Icon } from "../ui/icons";

export const PEN_COLORS = ["#1d1d1f", "#1f5fbf", "#d23a3a", "#2a8a55"];
export const PEN_SIZES = [1.1, 1.9, 3.2];
export const HL_COLORS = ["#ffd84d", "#8be08b", "#ff9ad5", "#8ccfff"];
export const HL_SIZES = [9, 15, 24];
export const ERASER_SIZES = [7, 14, 28];

const PENS: { id: PenKind; name: string }[] = [
  { id: "fountain", name: "Füller" },
  { id: "ballpoint", name: "Kuli" },
  { id: "brush", name: "Pinsel" },
];

const TOOLS: { id: Tool; name: string; icon: () => React.JSX.Element }[] = [
  { id: "pen", name: "Stift", icon: Icon.pen },
  { id: "highlighter", name: "Textmarker", icon: Icon.highlighter },
  { id: "eraser", name: "Radierer", icon: Icon.eraser },
  { id: "lasso", name: "Lasso", icon: Icon.lasso },
];

export function Toolbar({ tools, onChange }: { tools: ToolState; onChange: (t: Partial<ToolState>) => void }) {
  const t = tools.tool;
  const colors = t === "highlighter" ? HL_COLORS : PEN_COLORS;
  const color = t === "highlighter" ? tools.hlColor : tools.penColor;
  const sizes = t === "highlighter" ? HL_SIZES : t === "eraser" ? ERASER_SIZES : PEN_SIZES;
  const size = t === "highlighter" ? tools.hlSize : t === "eraser" ? tools.eraserSize : tools.penSize;

  const setColor = (c: string) => onChange(t === "highlighter" ? { hlColor: c } : { penColor: c });
  const setSize = (s: number) =>
    onChange(t === "highlighter" ? { hlSize: s } : t === "eraser" ? { eraserSize: s } : { penSize: s });

  return (
    <div className="toolbar">
      <div className="tool-group">
        {TOOLS.map((x) => (
          <button
            key={x.id}
            className={"tool" + (t === x.id ? " active" : "")}
            onClick={() => onChange({ tool: x.id })}
            aria-label={x.name}
            title={x.name}
          >
            <x.icon />
          </button>
        ))}
      </div>

      {t === "pen" && (
        <div className="tool-group seg">
          {PENS.map((p) => (
            <button
              key={p.id}
              className={"seg-btn" + (tools.penKind === p.id ? " active" : "")}
              onClick={() => onChange({ penKind: p.id })}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      {(t === "pen" || t === "highlighter") && (
        <div className="tool-group">
          {colors.map((c) => (
            <button
              key={c}
              className={"color-dot" + (c === color ? " active" : "")}
              style={{ ["--c" as string]: c }}
              onClick={() => setColor(c)}
              aria-label={`Farbe ${c}`}
            />
          ))}
          <label className={"color-dot custom" + (!colors.includes(color) ? " active" : "")} aria-label="Eigene Farbe">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
          </label>
        </div>
      )}

      {t !== "lasso" && (
        <div className="tool-group">
          {sizes.map((s, i) => (
            <button
              key={s}
              className={"size-dot" + (s === size ? " active" : "")}
              onClick={() => setSize(s)}
              aria-label={`Stärke ${i + 1}`}
            >
              <span style={{ width: 4 + i * 5, height: 4 + i * 5 }} />
            </button>
          ))}
        </div>
      )}
      {t === "lasso" && <div className="tool-hint">Umkreise Striche, um sie zu verschieben, zu färben oder den Tutor zu fragen.</div>}
      <div className="spacer" />
      <button
        className={"tool" + (tools.fingerDraw ? " active" : "")}
        onClick={() => onChange({ fingerDraw: !tools.fingerDraw })}
        aria-label="Mit dem Finger zeichnen"
        title={tools.fingerDraw ? "Finger zeichnet" : "Nur Stift zeichnet, Finger scrollt"}
      >
        <Icon.finger />
      </button>
    </div>
  );
}
