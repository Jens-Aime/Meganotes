import { useEffect, useRef, useState } from "react";
import { deletePaper, listPapers, paperFromFile } from "../model/papers";
import type { OwnPaper, PdfBackground, Template } from "../model/types";
import { drawTemplate } from "../ink/render";
import { calendarName, isCalendar } from "../ink/calendar";
import { renderPdfPage } from "../pdf/pdf";
import { Icon } from "./icons";
import { PAPER_SIZES, TEMPLATES, TEMPLATE_GROUPS } from "../ink/templates";
import { errorOf, sure, tell } from "./ask";

export interface Paper {
  template: Template;
  paper: string;
  width: number;
  height: number;
  /** a template of one's own lies on it */
  pdf?: PdfBackground;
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

export function rememberPaper({ template, paper, width, height, pdf }: Paper) {
  if (isCalendar(template) || pdf) return; // that is a notebook, not paper
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ template, paper, width, height }));
  } catch {
    /* ignore */
  }
}

const BOX = 92;

export function Preview({ value, template }: { value: Paper; template: Template }) {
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
    const part = template === "millimeter" ? 0.25 : /Planen|Lernen/.test(TEMPLATES.find((t) => t.id === template)?.group ?? "") || isCalendar(template) ? 1 : 0.5;
    ctx.scale(1 / part, 1 / part);
    const size = { width: width * part, height: height * part };
    drawTemplate(ctx, { id: "", notebookId: "", ...size, template, paper, strokes: [], updatedAt: 0 }, template === "millimeter" ? 0.1 : 1.5 * part);
  }, [template, paper, width, height, s]);
  return <canvas ref={ref} className="tpl-canvas" style={{ width: width * s, height: height * s }} />;
}

function OwnPreview({ paper }: { paper: OwnPaper }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { fileId, width, height } = paper.sheet;
  const s = BOX / Math.max(width, height);
  useEffect(() => {
    let alive = true;
    renderPdfPage(fileId, 0, s * 3)
      .then((page) => {
        const c = ref.current;
        if (!alive || !c) return;
        c.width = page.width;
        c.height = page.height;
        c.getContext("2d")!.drawImage(page, 0, 0);
      })
      .catch(() => {}); // not here yet
    return () => void (alive = false);
  }, [fileId, s]);
  return <canvas ref={ref} className="tpl-canvas" style={{ width: width * s, height: height * s }} />;
}

export interface Own {
  /** the one in use, if it is known */
  chosen?: string;
  onPick: (p: OwnPaper) => void;
  /** make the page in view a template */
  onSave?: () => Promise<unknown>;
}

const OWN = "Eigene";

/** The person's templates, and how to get more of them. */
function OwnRow({ own }: { own: Own }) {
  const [all, setAll] = useState<OwnPaper[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const load = () => listPapers().then(setAll);
  useEffect(() => void load(), []);
  const add = async (make: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await make();
      await load();
    } catch (e) {
      void tell("Das hat nicht geklappt", errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (p: OwnPaper) => {
    if (!(await sure(`Vorlage „${p.name}“ löschen?`, "Löschen", "Hefte behalten ihre Seiten."))) return;
    await deletePaper(p);
    const left = await listPapers();
    setAll(left);
    if (!left.length) setEditing(false);
  };
  return (
    <>
      <div className="tpl-row" aria-busy={busy}>
        <button className="tpl tpl-add" disabled={busy} onClick={() => file.current?.click()}>
          <span className="tpl-box">
            <i>
              <Icon.file />
            </i>
          </span>
          <span>PDF oder Bild</span>
        </button>
        {own.onSave && (
          <button className="tpl tpl-add" disabled={busy} onClick={() => void add(own.onSave!)}>
            <span className="tpl-box">
              <i>
                <Icon.plus />
              </i>
            </span>
            <span>Diese Seite</span>
          </button>
        )}
        {all?.map((p) => (
          <button key={p.id} className={"tpl" + (p.id === own.chosen ? " active" : "")} onClick={() => (editing ? void remove(p) : own.onPick(p))}>
            <span className="tpl-box">
              <OwnPreview paper={p} />
            </span>
            <span>{p.name}</span>
            {editing && (
              <i className="el-del">
                <Icon.trash />
              </i>
            )}
          </button>
        ))}
        <input
          ref={file}
          type="file"
          accept="application/pdf,image/*"
          multiple
          hidden
          aria-label="Vorlage aus Datei"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void add(async () => {
              for (const f of files) await paperFromFile(f);
            });
          }}
        />
      </div>
      {!!all?.length && (
        <button className="link tpl-edit" onClick={() => setEditing(!editing)}>
          {editing ? "Fertig" : "Bearbeiten"}
        </button>
      )}
    </>
  );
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
export function TemplatePicker({ value: { pdf, ...value }, onChange, calendar, own }: { value: Paper; onChange: (p: Paper) => void; calendar?: boolean; own: Own }) {
  const chosen = isCalendar(value.template) ? value.template.slice(6) : "";
  const [group, setGroup] = useState(() => (pdf ? OWN : undefined) ?? TEMPLATES.find((t) => t.id === value.template)?.group ?? (chosen ? "Planen" : TEMPLATE_GROUPS[0]));
  return (
    <div>
      <div className="seg tpl-groups">
        {[...TEMPLATE_GROUPS, OWN].map((g) => (
          <button key={g} className={"seg-btn" + (g === group ? " active" : "")} onClick={() => setGroup(g)}>
            {g}
          </button>
        ))}
      </div>
      {group === OWN && <OwnRow own={own} />}
      {group !== OWN && <div className="tpl-row">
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
            className={"tpl" + (!pdf && !own.chosen && t.id === value.template ? " active" : "")}
            onClick={() => onChange({ ...value, template: t.id })}
          >
            <span className="tpl-box">
              <Preview value={value} template={t.id} />
            </span>
            <span>{t.name}</span>
          </button>
        ))}
      </div>}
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
