import { useEffect, useRef, useState } from "react";
import type { Template } from "../model/types";
import { drawTemplate } from "../ink/render";
import { calendarName, isCalendar } from "../ink/calendar";
import { PAPER_SIZES, TEMPLATES, TEMPLATE_GROUPS } from "../ink/templates";

export interface Paper {
  template: Template;
  paper: string;
  width: number;
  height: number;
}

const LAST_KEY = "meganotes.paper.v1";

/** What was used last; the starting point for new notebooks and pages. */
export function lastPaper(): Paper {
  const base = { template: "lined", paper: "#ffffff", width: PAPER_SIZES[0].width, height: PAPER_SIZES[0].height };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}") };
  } catch {
    return base;
  }
}

export function rememberPaper({ template, paper, width, height }: Paper) {
  if (isCalendar(template)) return; // that is a notebook, not paper
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ template, paper, width, height }));
  } catch {
    /* ignore */
  }
}

const BOX = 92;

function Preview({ value, template }: { value: Paper; template: Template }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { paper, width, height } = value;
  const s = BOX / Math.max(width, height);
  useEffect(() => {
    const c = ref.current!;
    const k = s * 2;
    c.width = Math.round(width * k);
    c.height = Math.round(height * k);
    const ctx = c.getContext("2d")!;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    // fine patterns are drawn as if the page were smaller, otherwise squares blur into grey
    const part = template === "millimeter" ? 0.25 : TEMPLATES.find((t) => t.id === template)?.group === "Planen" || isCalendar(template) ? 1 : 0.5;
    ctx.scale(1 / part, 1 / part);
    const size = { width: width * part, height: height * part };
    drawTemplate(ctx, { id: "", notebookId: "", ...size, template, paper, strokes: [], updatedAt: 0 }, template === "millimeter" ? 0.1 : 1.5 * part);
  }, [template, paper, width, height, s]);
  return <canvas ref={ref} className="tpl-canvas" style={{ width: width * s, height: height * s }} />;
}

/** Twelve months from January or August, whatever is of use now. */
function calendars() {
  const now = new Date();
  const [y, m] = [now.getFullYear(), now.getMonth()];
  const school = `${m >= 5 ? y : y - 1}-08`;
  const years = m >= 9 ? [`${y + 1}-01`, school, `${y}-01`] : m >= 5 ? [school, `${y}-01`, `${y + 1}-01`] : [`${y}-01`, school, `${y}-08`];
  return years;
}

/** `calendar`: whether a whole calendar can be chosen, too (for a new notebook). */
export function TemplatePicker({ value, onChange, calendar }: { value: Paper; onChange: (p: Paper) => void; calendar?: boolean }) {
  const chosen = isCalendar(value.template) ? value.template.slice(6) : "";
  const [group, setGroup] = useState(() => TEMPLATES.find((t) => t.id === value.template)?.group ?? (chosen ? "Planen" : TEMPLATE_GROUPS[0]));
  return (
    <div>
      <div className="seg tpl-groups">
        {TEMPLATE_GROUPS.map((g) => (
          <button key={g} className={"seg-btn" + (g === group ? " active" : "")} onClick={() => setGroup(g)}>
            {g}
          </button>
        ))}
      </div>
      <div className="tpl-row">
        {calendar && group === "Planen" && (
          <button className={"tpl" + (chosen ? " active" : "")} onClick={() => onChange({ ...value, template: "cal-y-" + (chosen || calendars()[0]) })}>
            <span className="tpl-box">
              <Preview value={value} template={"cal-m-" + (chosen || calendars()[0])} />
            </span>
            <span>Kalender</span>
          </button>
        )}
        {TEMPLATES.filter((t) => t.group === group).map((t) => (
          <button
            key={t.id}
            className={"tpl" + (t.id === value.template ? " active" : "")}
            onClick={() => onChange({ ...value, template: t.id })}
          >
            <span className="tpl-box">
              <Preview value={value} template={t.id} />
            </span>
            <span>{t.name}</span>
          </button>
        ))}
      </div>
      {calendar && group === "Planen" && chosen && (
        <div className="seg tpl-years">
          {calendars().map((c) => (
            <button key={c} className={"seg-btn" + (c === chosen ? " active" : "")} aria-pressed={c === chosen} onClick={() => onChange({ ...value, template: "cal-y-" + c })}>
              {calendarName(c)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Paper size and orientation. */
export function SizePicker({ value, onChange }: { value: Paper; onChange: (p: Paper) => void }) {
  const short = Math.min(value.width, value.height),
    long = Math.max(value.width, value.height);
  const wide = value.width > value.height;
  const same = (a: number, b: number) => Math.abs(a - b) < 1;
  return (
    <div className="row">
      <div className="seg">
        {PAPER_SIZES.map((s) => (
          <button
            key={s.id}
            className={"seg-btn" + (same(s.width, short) && same(s.height, long) ? " active" : "")}
            onClick={() => onChange({ ...value, width: wide ? s.height : s.width, height: wide ? s.width : s.height })}
          >
            {s.name}
          </button>
        ))}
      </div>
      <div className="seg">
        {[false, true].map((w) => (
          <button
            key={String(w)}
            className={"seg-btn" + (w === wide ? " active" : "")}
            onClick={() => onChange({ ...value, width: w ? long : short, height: w ? short : long })}
          >
            {w ? "Quer" : "Hoch"}
          </button>
        ))}
      </div>
    </div>
  );
}
