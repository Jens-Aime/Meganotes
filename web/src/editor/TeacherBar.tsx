import type { Tool } from "./engine";
import { Icon } from "../ui/icons";
import { PEN_COLORS } from "./Toolbar";

const TOOLS: { id: Tool; name: string; icon: () => React.JSX.Element }[] = [
  { id: "laser", name: "Laserpointer", icon: Icon.laser },
  { id: "fade", name: "Verschwindender Stift", icon: Icon.fade },
  { id: "pen", name: "Stift", icon: Icon.pen },
  { id: "highlighter", name: "Textmarker", icon: Icon.highlighter },
  { id: "eraser", name: "Radierer", icon: Icon.eraser },
];

/** Compact floating toolbar for teaching / screen sharing. */
export function TeacherBar({
  tool,
  color,
  page,
  pages,
  onTool,
  onColor,
  onPage,
  onAddPage,
  onExit,
}: {
  tool: Tool;
  color: string;
  page: number;
  pages: number;
  onTool: (t: Tool) => void;
  onColor: (c: string) => void;
  onPage: (i: number) => void;
  onAddPage: () => void;
  onExit: () => void;
}) {
  return (
    <div className="teacher-bar" role="toolbar" aria-label="Lehrermodus">
      {TOOLS.map((t) => (
        <button
          key={t.id}
          className={"tool" + (tool === t.id ? " active" : "")}
          onClick={() => onTool(t.id)}
          aria-label={t.name}
          title={t.name}
        >
          <t.icon />
        </button>
      ))}
      {(tool === "pen" || tool === "fade") && (
        <span className="teacher-colors">
          {PEN_COLORS.map((c) => (
            <button
              key={c}
              className={"color-dot tiny" + (c === color ? " active" : "")}
              style={{ ["--c" as string]: c }}
              onClick={() => onColor(c)}
              aria-label={`Farbe ${c}`}
            />
          ))}
        </span>
      )}
      <span className="teacher-sep" />
      <button className="tool" disabled={page <= 0} onClick={() => onPage(page - 1)} aria-label="Vorherige Seite">
        <Icon.chevronLeft />
      </button>
      <span className="teacher-page">
        {page + 1}/{pages}
      </span>
      <button className="tool" onClick={() => (page >= pages - 1 ? onAddPage() : onPage(page + 1))} aria-label="Nächste Seite">
        {page >= pages - 1 ? <Icon.plus /> : <Icon.chevronRight />}
      </button>
      <span className="teacher-sep" />
      <button className="teacher-exit" onClick={onExit}>
        Beenden
      </button>
    </div>
  );
}
