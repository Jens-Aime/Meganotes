import { useState } from "react";
import type { ToolState, Tool } from "./engine";
import type { PenKind } from "../model/types";
import { Icon } from "../ui/icons";
import { Popover } from "../ui/Menu";

export const PEN_COLORS = ["#1d1d1f", "#1f5fbf", "#d23a3a", "#2a8a55"];
export const PEN_SIZES = [1.1, 1.9, 3.2];
export const HL_COLORS = ["#ffd84d", "#8be08b", "#ff9ad5", "#8ccfff"];
export const HL_SIZES = [9, 15, 24];
export const ERASER_SIZES = [7, 14, 28];
export const TEXT_SIZES = [12, 16, 24];
export const TAPE_COLORS = ["#f2a65a", "#7fb7e6", "#8fcf9f", "#d79bd8"];

/** The person's own colours and widths; tap an active one again to change it. */
export interface Presets {
  penColors: string[];
  hlColors: string[];
  tapeColors: string[];
  penSizes: number[];
  hlSizes: number[];
}

const PRESET_KEY = "meganotes.presets.v1";

export function loadPresets(): Presets {
  const base: Presets = { penColors: PEN_COLORS, hlColors: HL_COLORS, tapeColors: TAPE_COLORS, penSizes: PEN_SIZES, hlSizes: HL_SIZES };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(PRESET_KEY) ?? "{}") };
  } catch {
    return base;
  }
}

export function savePresets(p: Presets) {
  try {
    localStorage.setItem(PRESET_KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

const MAX_COLORS = 8;
// prettier-ignore
const PALETTE = [
  "#1d1d1f", "#6b6f76", "#a5a9b0", "#ffffff", "#7a4a2b", "#c98a4b",
  "#b3261e", "#e5484d", "#f2751a", "#f5a623", "#ffd84d", "#fff3a3",
  "#1b6e3c", "#2a8a55", "#5bbf72", "#8be08b", "#0f7c80", "#4ec5c1",
  "#173f8a", "#1f5fbf", "#5a9bf0", "#8ccfff", "#5b3fb5", "#9a7bea",
  "#a03a8f", "#e060b0", "#ff9ad5", "#ffc9e6", "#c9c2f5", "#d7efc8",
];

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
  { id: "text", name: "Text", icon: Icon.text },
];

const mmOf = (pt: number) => (pt / 2.835).toFixed(1).replace(".", ",") + " mm";

export function Toolbar({
  tools,
  presets,
  onChange,
  onPresets,
  onInsert,
  onPaste,
}: {
  tools: ToolState;
  presets: Presets;
  onChange: (t: Partial<ToolState>) => void;
  onPresets: (p: Presets) => void;
  onInsert: (anchor: DOMRect) => void;
  onPaste?: () => void;
}) {
  const [edit, setEdit] = useState<null | { what: "color" | "size"; index: number; anchor: DOMRect }>(null);
  const t = tools.tool;
  const marker = t === "highlighter";
  const colorKey = marker ? "hlColors" : t === "tape" ? "tapeColors" : "penColors";
  const colors = presets[colorKey];
  const color = marker ? tools.hlColor : t === "tape" ? tools.tapeColor : tools.penColor;
  const own = t === "pen" || marker;
  const sizes = own ? presets[marker ? "hlSizes" : "penSizes"] : t === "eraser" ? ERASER_SIZES : TEXT_SIZES;
  const size = marker ? tools.hlSize : t === "eraser" ? tools.eraserSize : t === "text" ? tools.textSize : tools.penSize;

  const setColor = (c: string) => onChange(marker ? { hlColor: c } : t === "tape" ? { tapeColor: c } : { penColor: c });
  const setSize = (s: number) =>
    onChange(marker ? { hlSize: s } : t === "eraser" ? { eraserSize: s } : t === "text" ? { textSize: s } : { penSize: s });

  const replaceColor = (c: string, index: number) => {
    const list = colors.slice();
    list[index] = c;
    onPresets({ ...presets, [colorKey]: list });
    setColor(c);
  };
  const replaceSize = (s: number, index: number) => {
    const key = marker ? "hlSizes" : "penSizes";
    const list = presets[key].slice();
    list[index] = s;
    onPresets({ ...presets, [key]: list });
    setSize(s);
  };
  const [lo, hi] = marker ? [4, 40] : [0.4, 8];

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
        <button
          className={"tool" + (t === "tape" ? " active" : "")}
          onClick={(e) => onInsert(e.currentTarget.getBoundingClientRect())}
          aria-label="Einfügen"
          title="Bild, Foto, Element oder Abdeckband einfügen"
        >
          {t === "tape" ? <Icon.tape /> : <Icon.plus />}
        </button>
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

      {t === "lasso" && (
        <div className="tool-group seg">
          {(["rect", "free"] as const).map((m) => (
            <button key={m} className={"seg-btn" + (tools.lassoMode === m ? " active" : "")} onClick={() => onChange({ lassoMode: m })}>
              {m === "rect" ? "Rechteck" : "Frei"}
            </button>
          ))}
        </div>
      )}

      {t === "eraser" && (
        <>
          <div className="tool-group seg">
            {(["stroke", "partial"] as const).map((m) => (
              <button key={m} className={"seg-btn" + (tools.eraserMode === m ? " active" : "")} onClick={() => onChange({ eraserMode: m })}>
                {m === "stroke" ? "Ganzer Strich" : "Teilweise"}
              </button>
            ))}
          </div>
        </>
      )}

      {(own || t === "text" || t === "tape") && (
        <div className="tool-group">
          {colors.map((c, i) => (
            <button
              key={i}
              className={"color-dot" + (c === color ? " active" : "")}
              style={{ ["--c" as string]: c }}
              onClick={(e) =>
                c === color ? setEdit({ what: "color", index: i, anchor: e.currentTarget.getBoundingClientRect() }) : setColor(c)
              }
              aria-label={`Farbe ${c}`}
              title={c === color ? "Nochmal tippen, um die Farbe zu ändern" : undefined}
            />
          ))}
          {colors.length < MAX_COLORS && (
            <button
              className="color-dot custom"
              onClick={(e) => setEdit({ what: "color", index: colors.length, anchor: e.currentTarget.getBoundingClientRect() })}
              aria-label="Farbe hinzufügen"
            />
          )}
        </div>
      )}

      {t !== "lasso" && t !== "tape" && (
        <div className="tool-group">
          {sizes.map((s, i) =>
            t === "text" ? (
              <button
                key={i}
                className={"size-dot text-size" + (s === size ? " active" : "")}
                onClick={() => setSize(s)}
                aria-label={`Schriftgröße ${i + 1}`}
              >
                <span style={{ fontSize: 11 + i * 4 }}>A</span>
              </button>
            ) : (
              <button
                key={i}
                className={"size-dot" + (s === size ? " active" : "")}
                onClick={(e) =>
                  own && s === size ? setEdit({ what: "size", index: i, anchor: e.currentTarget.getBoundingClientRect() }) : setSize(s)
                }
                aria-label={own ? `Stärke ${mmOf(s)}` : `Stärke ${i + 1}`}
                title={own && s === size ? "Nochmal tippen, um die Stärke zu ändern" : undefined}
              >
                {(() => {
                  const d = own ? Math.max(3, Math.min(22, marker ? s * 0.75 : 2 + s * 3)) : 4 + i * 5;
                  return <span style={{ width: d, height: d }} />;
                })()}
              </button>
            ),
          )}
        </div>
      )}

      {marker && (
        <button className={"chip" + (tools.hlStraight ? " on" : "")} onClick={() => onChange({ hlStraight: !tools.hlStraight })}>
          Gerade
        </button>
      )}
      {t === "eraser" && (
        <>
          <button className={"chip" + (tools.eraserHl ? " on" : "")} onClick={() => onChange({ eraserHl: !tools.eraserHl })}>
            Nur Marker
          </button>
          <button className={"chip" + (tools.eraserBack ? " on" : "")} onClick={() => onChange({ eraserBack: !tools.eraserBack })}>
            Danach zurück zum Stift
          </button>
        </>
      )}
      {t === "lasso" && onPaste && (
        <button className="chip on" onClick={onPaste}>
          <Icon.paste /> Einsetzen
        </button>
      )}
      {t === "lasso" && !onPaste && <div className="tool-hint">{tools.lassoMode === "rect" ? "Rahmen aufziehen" : "Umkreisen oder durchstreichen"} · Wort antippen · nochmal antippen: ganze Zeile</div>}
      {t === "text" && <div className="tool-hint">Tippe auf die Seite, um zu schreiben</div>}
      {t === "tape" && <div className="tool-hint">Über das ziehen, was du abfragen willst · antippen deckt auf</div>}
      <div className="spacer" />
      <button
        className={"tool" + (tools.fingerDraw ? " active" : "")}
        onClick={() => onChange({ fingerDraw: !tools.fingerDraw })}
        aria-label="Mit dem Finger zeichnen"
        title={tools.fingerDraw ? "Finger zeichnet" : "Nur Stift zeichnet, Finger scrollt"}
      >
        <Icon.finger />
      </button>

      {edit?.what === "color" && (
        <Popover anchor={edit.anchor} onClose={() => setEdit(null)} width={284}>
          <div className="palette">
            {PALETTE.map((c) => (
              <button
                key={c}
                className={"color-dot" + (c === colors[edit.index] ? " active" : "")}
                style={{ ["--c" as string]: c }}
                onClick={() => {
                  replaceColor(c, edit.index);
                  setEdit(null);
                }}
                aria-label={`Farbe ${c}`}
              />
            ))}
          </div>
          <div className="palette-foot">
            <label className="btn">
              Eigene Farbe
              <input
                type="color"
                value={colors[edit.index] ?? color}
                onChange={(e) => replaceColor(e.target.value, edit.index)}
              />
            </label>
            {edit.index < colors.length && colors.length > 1 && (
              <button
                className="btn"
                onClick={() => {
                  const list = colors.filter((_, i) => i !== edit.index);
                  onPresets({ ...presets, [colorKey]: list });
                  setColor(list[0]);
                  setEdit(null);
                }}
              >
                Entfernen
              </button>
            )}
          </div>
        </Popover>
      )}
      {edit?.what === "size" && (
        <Popover anchor={edit.anchor} onClose={() => setEdit(null)} width={330}>
          <div className="size-edit">
            <div className="size-line">
              <span style={{ height: size * 1.6, background: color, opacity: marker ? 0.5 : 1 }} />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              // fine steps for thin pens, coarse ones for thick
              value={Math.round((Math.log(size / lo) / Math.log(hi / lo)) * 100)}
              onChange={(e) => replaceSize(+(lo * (hi / lo) ** (+e.target.value / 100)).toFixed(2), edit.index)}
              aria-label="Strichstärke"
            />
            <b>{mmOf(size)}</b>
            {!marker && (
              <div className="seg">
                {(["solid", "dash", "dot"] as const).map((l) => (
                  <button key={l} className={"seg-btn" + (tools.penLine === l ? " active" : "")} onClick={() => onChange({ penLine: l })}>
                    {l === "solid" ? "Durchgezogen" : l === "dash" ? "Gestrichelt" : "Gepunktet"}
                  </button>
                ))}
              </div>
            )}
          </div>
        </Popover>
      )}
    </div>
  );
}
