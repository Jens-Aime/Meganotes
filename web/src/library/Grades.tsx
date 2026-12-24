import { useState } from "react";
import { average2, labelOf, newest, outlook, overall, SCALES, subjects, type Subject } from "../model/grades";
import { uid } from "../model/ids";
import { remove, save, useAll } from "../model/log";
import { dayName, isoDay } from "../model/study";
import type { Exam, Folder, Grade, Scale } from "../model/types";
import { Icon } from "../ui/icons";
import { Dialog } from "../ui/Menu";

const PLAIN = "#8fa3d8";

function blankGrade(all: Grade[], from: Partial<Grade> = {}): Grade {
  const { title = "", folderId = null, name = "", day = isoDay(new Date()) } = from;
  const scale = from.scale ?? [...all].sort(newest)[0]?.scale ?? "schule";
  return { id: uid(), title, folderId, scale, value: -1, weight: scale === "uni" ? 5 : 1, name, day, createdAt: Date.now() };
}

/** For an exam that is over. */
export function ExamGrade({ folders, exam, onClose }: { folders: Folder[]; exam: Exam; onClose: () => void }) {
  const all = useAll("grades");
  if (!all) return null;
  const have = all.find((g) => g.name === exam.title && g.day === exam.day);
  return <GradeEditor grade={have ?? blankGrade(all, { name: exam.title.slice(0, 80), day: exam.day, folderId: exam.folderIds[0] ?? null })} isNew={!have} folders={folders} names={[...new Set(all.filter((g) => !g.folderId).map((g) => g.title))]} onClose={onClose} />;
}

/** Marks and averages. */
export function Grades({ folders }: { folders: Folder[] }) {
  const all = useAll("grades");
  const [edit, setEdit] = useState<Grade | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  if (!all) return null;
  const list = subjects(all).map((s) => ({ ...s, title: folders.find((f) => f.id === s.folderId)?.name ?? s.title }));
  const total = overall(all);
  const current = list.find((s) => s.key === shown);
  const blank = (s?: Subject) => blankGrade(all, s);
  const color = (s: Subject) => folders.find((f) => f.id === s.folderId)?.color ?? PLAIN;
  return (
    <section className="panel grade-list" aria-label="Noten">
      <header>
        <h3>Noten</h3>
        <span className="spacer" />
        {total && list.length > 1 && (
          <b className="grade-total" aria-label={`Schnitt ${average2(total.average)}`}>
            ⌀ {average2(total.average)}
          </b>
        )}
        <button className="icon-btn small" aria-label="Neue Note" onClick={() => setEdit(blank())}>
          <Icon.plus />
        </button>
      </header>
      {!all.length && (
        <button className="exam-new" onClick={() => setEdit(blank())}>
          <Icon.star /> Note eintragen
        </button>
      )}
      {list.length > 0 && (
        <ul>
          {list.map((s) => (
            <li key={s.key}>
              <button onClick={() => setShown(s.key)} aria-label={`${s.title}, Schnitt ${average2(s.average)}`}>
                <i style={{ background: color(s) }} />
                <b>{s.title}</b>
                <span className="grade-row">
                  {s.grades.slice(0, 5).map((g) => (
                    <em key={g.id}>{labelOf(g)}</em>
                  ))}
                </span>
                <strong>{average2(s.average)}</strong>
              </button>
            </li>
          ))}
        </ul>
      )}
      {current && !edit && <SubjectDialog subject={current} onClose={() => setShown(null)} onEdit={setEdit} onNew={() => setEdit(blank(current))} />}
      {edit && <GradeEditor grade={edit} isNew={!all.some((g) => g.id === edit.id)} folders={folders} names={[...new Set(list.filter((s) => !s.folderId).map((s) => s.title))]} onClose={() => setEdit(null)} />}
    </section>
  );
}

function SubjectDialog({ subject: s, onClose, onEdit, onNew }: { subject: Subject; onClose: () => void; onEdit: (g: Grade) => void; onNew: () => void }) {
  const { flat, weights, weightName } = SCALES[s.scale];
  const [weight, setWeight] = useState(1);
  const today = isoDay(new Date());
  return (
    <Dialog
      title={s.title}
      onClose={onClose}
      cancel={false}
      footer={
        <button className="link strong" onClick={onClose}>
          Fertig
        </button>
      }
    >
      <div className="grade-subject">
        <div className="grade-big">
          <strong>{average2(s.average)}</strong>
          <button className="btn" onClick={onNew}>
            <Icon.plus /> Note
          </button>
        </div>
        <ul>
          {s.grades.map((g) => (
            <li key={g.id}>
              <button onClick={() => onEdit(g)}>
                <em>{labelOf(g)}</em>
                <span>{g.name || dayName(g.day, today)}</span>
                <small>
                  {g.name && `${dayName(g.day, today)} · `}
                  {weightName(g.weight)}
                </small>
              </button>
            </li>
          ))}
        </ul>
        {!flat && (
          <section className="grade-next" aria-label="Nächste Note">
            <header>
              <h4>Nächste Note</h4>
              <Weights scale={s.scale} list={weights} value={weight} onChange={setWeight} />
            </header>
            <ol>
              {outlook(s, weight).map((o) => (
                <li key={o.label} className={(SCALES[s.scale].up ? o.average >= s.average : o.average <= s.average) ? "good" : ""}>
                  <em>{o.label}</em>
                  <span>{average2(o.average)}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </Dialog>
  );
}

function Weights({ scale, list, value, onChange }: { scale: Scale; list: number[]; value: number; onChange: (n: number) => void }) {
  const all = list.includes(value) ? list : [...list, value].sort((a, b) => a - b);
  return (
    <div className="grade-weights" role="group" aria-label={scale === "uni" ? "Leistungspunkte" : "Gewicht"}>
      {all.map((w) => (
        <button key={w} aria-pressed={w === value} onClick={() => onChange(w)}>
          {SCALES[scale].weightName(w)}
        </button>
      ))}
    </div>
  );
}

function GradeEditor({ grade, isNew, folders, names, onClose }: { grade: Grade; isNew: boolean; folders: Folder[]; names: string[]; onClose: () => void }) {
  const [g, setG] = useState(grade);
  const { steps, row, weights } = SCALES[g.scale];
  const folder = folders.find((f) => f.id === g.folderId);
  const title = folder?.name ?? g.title.trim();
  const ready = !!title && g.value >= 0 && !!g.day;
  return (
    <Dialog
      title={isNew ? "Neue Note" : "Note"}
      onClose={onClose}
      footer={
        <button className="link strong" disabled={!ready} onClick={() => void save("grades", { ...g, title: title.slice(0, 60), folderId: folder ? g.folderId : null, name: g.name.trim() }).then(onClose)}>
          Sichern
        </button>
      }
    >
      <div className="exam-edit">
        {folders.length > 0 && (
          <div className="lesson-folders" role="group" aria-label="Fach">
            {folders.map((f) => (
              <button key={f.id} aria-pressed={g.folderId === f.id} onClick={() => setG({ ...g, folderId: g.folderId === f.id ? null : f.id })}>
                <i style={{ background: f.color ?? PLAIN }} />
                {f.name}
              </button>
            ))}
          </div>
        )}
        {!folder && (
          <>
            <input className="text-input" placeholder="Fach" aria-label="Name des Fachs" list="grade-subjects" maxLength={60} value={g.title} onChange={(e) => setG({ ...g, title: e.target.value })} />
            <datalist id="grade-subjects">
              {names.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </>
        )}
        <div className="seg lesson-weeks" role="group" aria-label="Notensystem">
          {(Object.keys(SCALES) as Scale[]).map((k) => (
            <button key={k} className={"seg-btn" + (g.scale === k ? " active" : "")} aria-pressed={g.scale === k} onClick={() => g.scale !== k && setG({ ...g, scale: k, value: -1, weight: k === "uni" ? 5 : g.scale === "uni" ? 1 : g.weight })}>
              {SCALES[k].name}
            </button>
          ))}
        </div>
        <div className="grade-steps" role="group" aria-label="Note" style={{ gridTemplateColumns: `repeat(${g.scale === "schule" ? 6 : row * 2}, minmax(0, 1fr))` }}>
          {(g.scale === "schule" ? byColumn(steps, row) : steps).map((s) => (
            <button key={s.label} aria-pressed={Math.abs(s.value - g.value) < 0.001} onClick={() => setG({ ...g, value: s.value })}>
              {s.label}
            </button>
          ))}
        </div>
        <Weights scale={g.scale} list={weights} value={g.weight} onChange={(weight) => setG({ ...g, weight })} />
        <div className="grade-what">
          <input className="text-input" placeholder="Wofür?" aria-label="Wofür" maxLength={80} value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} />
          <input className="text-input" type="date" aria-label="Datum" value={g.day} onChange={(e) => setG({ ...g, day: e.target.value })} />
        </div>
        {!isNew && (
          <button className="link danger" onClick={() => void remove("grades", g.id).then(onClose)}>
            Löschen
          </button>
        )}
      </div>
    </Dialog>
  );
}

/** 1+ 2+ 3+ … in the first row, 1 2 3 … in the second */
function byColumn<T>(list: T[], rows: number): T[] {
  const columns = Math.ceil(list.length / rows);
  return Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => list[c * rows + r]).filter((x) => x !== undefined)).flat();
}
