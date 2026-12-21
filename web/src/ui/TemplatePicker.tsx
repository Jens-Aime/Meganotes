import { useEffect, useRef } from "react";
import type { Template } from "../model/types";
import { A4 } from "../model/types";
import { drawTemplate } from "../ink/render";

export const TEMPLATES: { id: Template; name: string }[] = [
  { id: "blank", name: "Leer" },
  { id: "lined", name: "Liniert" },
  { id: "grid", name: "Kariert" },
  { id: "dotted", name: "Gepunktet" },
  { id: "cornell", name: "Cornell" },
];

function Preview({ template, paper }: { template: Template; paper: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const w = 72;
    const s = (w * 2) / A4.width;
    c.width = Math.round(A4.width * s);
    c.height = Math.round(A4.height * s);
    const ctx = c.getContext("2d")!;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    drawTemplate(ctx, { id: "", notebookId: "", width: A4.width, height: A4.height, template, paper, strokes: [], updatedAt: 0 });
  }, [template, paper]);
  return <canvas ref={ref} className="tpl-canvas" />;
}

export function TemplatePicker({
  template,
  paper,
  onTemplate,
}: {
  template: Template;
  paper: string;
  onTemplate: (t: Template) => void;
}) {
  return (
    <div className="tpl-row">
      {TEMPLATES.map((t) => (
        <button key={t.id} className={"tpl" + (t.id === template ? " active" : "")} onClick={() => onTemplate(t.id)}>
          <Preview template={t.id} paper={paper} />
          <span>{t.name}</span>
        </button>
      ))}
    </div>
  );
}
