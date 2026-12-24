import { useMemo, useState } from "react";
import { formulaItem } from "../ink/items";
import { formulaBox } from "../ink/formula";
import { makeTasks, mixTasks, TOPICS, type Level, type Task } from "../model/drill";
import { A4 } from "../model/types";
import { newPage } from "../model/db";
import { uid } from "../model/ids";
import type { Page, TextItem } from "../model/types";
import { Formula } from "./Formula";
import { Dialog } from "./Menu";

const KEY = "meganotes.drill.v1";
const LEVELS = ["Leicht", "Mittel", "Schwer"];
const COUNTS = [6, 10, 16];
/** 5 mm, the squares of the paper */
const G = 14.17;
const INK = "#1d1d1f";
const GREY = "#7b7d84";

/** Two columns; `room` is the height for each task. */
function fill(title: string, list: string[], room: number, size: number, bookmark?: string): Page {
  const page = newPage("", "grid");
  const text = (t: Partial<TextItem> & { text: string }): TextItem => ({ id: uid(), type: "text", x: 0, y: 0, w: 200, size, color: INK, ...t });
  page.items = [text({ text: title, x: 2 * G, y: 2 * G, w: A4.width - 4 * G, size: 22, bold: true })];
  // solutions that are too wide for half a page get the whole width
  const wide = list.some((s) => formulaBox(s).w * size > A4.width / 2 - 5 * G);
  const rows = wide ? list.length : Math.ceil(list.length / 2);
  list.forEach((s, i) => {
    const [c, r] = [wide ? 0 : Math.floor(i / rows), wide ? i : i % rows];
    const [x, base] = [2 * G + c * (A4.width / 2 - G), 7 * G + r * room];
    const top = Math.min(formulaBox(s.split("\n")[0]).up, 2);
    page.items!.push(text({ text: `${i + 1})`, x, y: base - size * 1.1, w: 34, size: size * 0.85, color: GREY }));
    const f = formulaItem(text({ text: s, x: x + 2 * G, y: base - top * size }));
    page.items!.push(f);
  });
  return bookmark === undefined ? page : { ...page, bookmark };
}

/** A sheet with room to work on, and one with the solutions. */
export function drillPages(name: string, tasks: Task[]): Page[] {
  const rows = Math.ceil(tasks.length / 2);
  const room = Math.floor((A4.height - 9 * G) / rows / G) * G;
  return [fill(name, tasks.map((t) => (t.q.includes("=") || t.q.startsWith('"') || t.q.startsWith("P(") || t.q.includes("\n") ? t.q : `${t.q} =`)), room, 15), fill(`${name}: Lösungen`, tasks.map((t) => t.a), Math.min(room, 4 * G), 15, "Lösungen")];
}

interface Choice {
  topic: string;
  /** several topics in turn, so one has to see which way of solving fits */
  mix?: string[];
  level: Level;
  count: number;
}
function load(): Choice {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (TOPICS.some((t) => t.id === v?.topic) && [0, 1, 2].includes(v.level) && COUNTS.includes(v.count)) return { ...v, mix: Array.isArray(v.mix) && TOPICS.some((t) => v.mix.includes(t.id)) ? v.mix : undefined };
  } catch {
    /* ignore */
  }
  return { topic: "fractions", level: 0, count: 10 };
}

export function DrillDialog({ onDone, onClose }: { onDone: (pages: Page[], name: string) => void; onClose: () => void }) {
  const [v, set] = useState(load);
  const topic = TOPICS.find((t) => t.id === v.topic)!;
  const mix = v.mix && TOPICS.filter((t) => v.mix!.includes(t.id));
  const name = mix ? "Gemischte Aufgaben" : topic.name;
  const which = v.mix?.join();
  const tasks = useMemo(
    () => (mix ? mixTasks(mix, v.level, v.count) : makeTasks(topic, v.level, v.count)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [topic, which, v.level, v.count],
  );
  const pick = (id: string) => {
    if (!mix) return set({ ...v, topic: id });
    const next = v.mix!.includes(id) ? v.mix!.filter((x) => x !== id) : [...v.mix!, id];
    if (next.length) set({ ...v, mix: next });
  };
  const seg = <T,>(label: string, list: [T, string][], now: T, pick: (x: T) => void) => (
    <div className="seg" role="group" aria-label={label}>
      {list.map(([x, name]) => (
        <button key={name} className={"seg-btn" + (x === now ? " active" : "")} aria-pressed={x === now} onClick={() => pick(x)}>
          {name}
        </button>
      ))}
    </div>
  );
  return (
    <Dialog
      title="Rechenaufgaben"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          onClick={() => {
            try {
              localStorage.setItem(KEY, JSON.stringify(v));
            } catch {
              /* ignore */
            }
            onDone(drillPages(name, tasks), name);
          }}
        >
          Fertig
        </button>
      }
    >
      <div className="drill">
        <div className="drill-topics">
          {TOPICS.map((t) => (
            <button key={t.id} className={(mix ? mix.includes(t) : t.id === v.topic) ? "active" : ""} aria-pressed={mix ? mix.includes(t) : t.id === v.topic} onClick={() => pick(t.id)}>
              <span>
                <Formula src={t.sign} size={t.sign.includes("\n") ? 12 : 15} max={118} />
              </span>
              <b>{t.name}</b>
            </button>
          ))}
        </div>
        <div className="row drill-how">
          {seg("Reihenfolge", [[false, "Ein Thema"], [true, "Gemischt"]], !!mix, (on) => set({ ...v, mix: on ? [...new Set([v.topic, ...TOPICS.slice(0, 3).map((t) => t.id)])].slice(0, 3) : undefined }))}
          {seg("Schwierigkeit", LEVELS.map((n, i) => [i as Level, n]), v.level, (level) => set({ ...v, level }))}
          {seg("Anzahl", COUNTS.map((n) => [n, `${n}`]), v.count, (count) => set({ ...v, count }))}
        </div>
        <div className="drill-shown" aria-label="Beispiele">
          {tasks.slice(0, 3).map((t) => (
            <Formula key={t.q} src={t.q} size={16} max={260} />
          ))}
        </div>
      </div>
    </Dialog>
  );
}
