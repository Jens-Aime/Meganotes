import { useEffect, useState } from "react";
import { listCards } from "../model/cards";
import { createNotebook, deleteNotebook, getNotebook, onRemoteChanges } from "../model/db";
import { booksOf } from "../model/gather";
import { uid } from "../model/ids";
import { change, remove, save, useAll } from "../model/log";
import { progress, refreshPlan } from "../model/plan";
import { sharedRoom, useRooms } from "../model/rooms";
import { addDays, dayName, daysBetween, isoDay, parseDay } from "../model/study";
import type { Exam, Folder, Notebook, PlanStep } from "../model/types";
import { ExamGrade } from "./Grades";
import { CardsDialog } from "../ui/Cards";
import { Avatar } from "../ui/Friends";
import { Icon } from "../ui/icons";
import { Dialog } from "../ui/Menu";
import { StudyTools } from "../ui/Study";
import { TogetherDialog } from "../ui/Together";
import { sure } from "../ui/ask";

type Open = (id: string, page?: number) => void;

const blank = (): Exam => ({ id: uid(), title: "", day: addDays(isoDay(new Date()), 14), folderIds: [], notebookIds: [], topics: "", plan: [], createdAt: Date.now() });

/** Exams with the days left and what is to be done today. */
export function Exams({ folders, notebooks, onOpen, onFriends }: { folders: Folder[]; notebooks: Notebook[]; onOpen: Open; onFriends: () => void }) {
  const all = useAll("exams");
  const [grade, setGrade] = useState(false);
  const [edit, setEdit] = useState<Exam | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [cards, setCards] = useState<{ title: string; ids: string[] } | null>(null);
  const [inviting, setInviting] = useState<{ exam: Exam; notebookId: string; fresh: Notebook | null } | null>(null);
  const rooms = useRooms();
  const today = isoDay(new Date());

  // keep the plans in step with the notebooks and the calendar
  const pages = notebooks.map((n) => n.id + n.pageIds.length).join();
  useEffect(() => {
    let on = true;
    const look = async () => {
      if (!all?.some((e) => e.day > today)) return;
      const withCards = new Set((await listCards()).map((c) => c.notebookId));
      for (const e of all) {
        if (e.day <= today) continue;
        // a group's notebook in which nothing has happened yet is no material
        const books = (await booksOf(e)).filter((b) => b.id !== e.group || b.pageIds.length > 1);
        const material = books.map((b) => ({ id: b.id, pages: b.pageIds.length, cards: withCards.has(b.id) }));
        // (the day may have been moved while the notebooks were looked up: then this runs again anyway)
        if (on) await change("exams", e.id, (x) => (x.day === e.day ? { ...x, plan: refreshPlan(x.plan, today, x.day, material) } : x));
      }
    };
    void look();
    const off = onRemoteChanges((c) => c.some((x) => x.store === "cards") && void look());
    return () => {
      on = false;
      off();
    };
  }, [all, pages, today]);

  if (!all) return null;
  /** Everyone in a group shares a notebook; the exam goes along with it. */
  const together = async (e: Exam) => {
    const have = e.group ? await getNotebook(e.group) : null;
    const nb = have && !have.trashedAt ? have : await createNotebook({ title: e.title, cover: "#3f8f6b", template: "lined", paper: "#ffffff", folderId: e.folderIds[0] ?? null });
    setInviting({ exam: e, notebookId: nb.id, fresh: have === nb ? null : nb });
  };
  const invited = async () => {
    const { exam, notebookId, fresh } = inviting!;
    setInviting(null);
    if (sharedRoom(notebookId)) {
      await change("exams", exam.id, (e) => ({ ...e, group: notebookId, notebookIds: [...new Set([...e.notebookIds, notebookId])] }));
    } else if (fresh) await deleteNotebook(fresh); // changed their mind
  };
  const next = all.filter((e) => e.day >= today).sort((a, b) => a.day.localeCompare(b.day));
  const past = all.filter((e) => e.day < today && daysBetween(e.day, today) < 60).sort((a, b) => b.day.localeCompare(a.day));
  const current = all.find((e) => e.id === shown);

  const tick = (e: Exam, s: PlanStep) => void change("exams", e.id, (now) => ({ ...now, plan: now.plan.map((x) => (x.id === s.id ? { ...x, done: !s.done } : x)) }));
  const go = async (e: Exam, s: PlanStep) => {
    if (s.kind === "cards") return setCards({ title: e.title, ids: (await booksOf(e)).map((b) => b.id) });
    if (s.notebookId) return onOpen(s.notebookId, s.from ? s.from - 1 : undefined);
    setShown(e.id);
  };
  const steps = (e: Exam, list: PlanStep[]) => (
    <ul>
      {list.map((s) => (
        <li key={s.id} className={s.done ? "done" : ""}>
          <button className="tick" role="checkbox" aria-checked={!!s.done} aria-label={label(s, notebooks)} onClick={() => tick(e, s)}>
            {s.done && <Icon.check />}
          </button>
          <button className="todo-title" onClick={() => void go(e, s)}>
            {label(s, notebooks)}
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <section className="panel todos exams" aria-label="Prüfungen">
      <header>
        <h3>Prüfungen</h3>
        <span className="spacer" />
        <button className="icon-btn small" aria-label="Neue Prüfung" onClick={() => setEdit(blank())}>
          <Icon.plus />
        </button>
      </header>
      {next.map((e) => {
        const n = daysBetween(today, e.day);
        const now = e.plan.filter((s) => s.day === today);
        return (
          <div key={e.id} className={"exam" + (n <= 3 ? " soon" : "")}>
            <button className="exam-head" onClick={() => setShown(e.id)}>
              <span className="exam-days">
                <b>{n}</b>
                <small>{n === 1 ? "Tag" : "Tage"}</small>
              </span>
              <span className="exam-title">
                <b>{e.title}</b>
                {e.plan.length > 0 && (
                  <span className="bar">
                    <i style={{ width: `${100 * progress(e.plan)}%` }} />
                  </span>
                )}
              </span>
              <Icon.chevronRight />
            </button>
            {now.length > 0 && steps(e, now)}
          </div>
        );
      })}
      {past.length > 0 && (
        <div className="exams-past">
          {past.slice(0, 4).map((e) => (
            <button key={e.id} onClick={() => setShown(e.id)}>
              <Icon.check /> {e.title} <small>{dayName(e.day, today)}</small>
            </button>
          ))}
        </div>
      )}
      {!next.length && (
        <button className="exam-new" onClick={() => setEdit(blank())}>
          <Icon.calendar /> Prüfung eintragen
        </button>
      )}
      {inviting && <TogetherDialog notebookId={inviting.notebookId} onClose={() => void invited()} onFriends={() => void invited().then(onFriends)} />}
      {current && grade && <ExamGrade folders={folders} exam={current} onClose={() => setGrade(false)} />}
      {current && !edit && !cards && !inviting && !grade && (
        <Dialog
          title={current.title}
          onClose={() => setShown(null)}
          cancel={false}
          footer={
            <button className="link strong" onClick={() => setShown(null)}>
              Fertig
            </button>
          }
        >
          <div className="exam-view">
            <div className="exam-date">
              <Icon.calendar />
              <span>{parseDay(current.day).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" })}</span>
              {current.day <= today && (
                <button className="btn" onClick={() => setGrade(true)}>
                  <Icon.star /> Note
                </button>
              )}
              <button className="btn" onClick={() => setEdit(current)}>
                Ändern
              </button>
            </div>
            <StudyTools scope={current} title={current.title} topics={[current.topics, ...[...(rooms.get(current.group ?? "")?.parts ?? [])].filter(([id]) => id !== rooms.get(current.group!)!.me).map(([, p]) => p.topics)].filter(Boolean).join("\n")} folderId={current.folderIds[0] ?? null} onOpen={onOpen} />
            <Topics key={current.id} exam={current} past={current.day < today} />
            <Group exam={current} onOpen={onOpen} onInvite={() => void together(current)} />
            {current.day > today && (
              <div className="todos plan">
                {[...new Set(current.plan.map((s) => s.day))].map((d) => (
                  <section key={d} className={d < today ? "over" : ""}>
                    <h4>{dayName(d, today, true)}</h4>
                    {steps(current, current.plan.filter((s) => s.day === d))}
                  </section>
                ))}
              </div>
            )}
          </div>
        </Dialog>
      )}
      {edit && (
        <ExamEditor
          exam={edit}
          isNew={!all.some((e) => e.id === edit.id)}
          folders={folders}
          notebooks={notebooks}
          onClose={() => setEdit(null)}
          onSave={(e) => {
            const { title, day, folderIds, notebookIds } = e;
            const isNew = !all.some((x) => x.id === e.id);
            const done = isNew ? save("exams", e) : change("exams", e.id, (now) => ({ ...now, title, day, folderIds, notebookIds, plan: day === now.day ? now.plan : now.plan.filter((s) => s.done) }));
            void done.then(() => setShown(e.id));
            setEdit(null);
          }}
          onDelete={() => {
            setShown(null);
            setEdit(null);
            void remove("exams", edit.id);
          }}
        />
      )}
      {cards && <CardsDialog title={cards.title} notebookIds={cards.ids} onClose={() => setCards(null)} />}
    </section>
  );
}

function label(s: PlanStep, notebooks: Notebook[]) {
  const nb = notebooks.find((n) => n.id === s.notebookId)?.title ?? "Heft";
  if (s.kind === "pages") return `${nb} · Seite ${s.from}${s.to !== s.from ? `–${s.to}` : ""}`;
  if (s.kind === "cards") return "Karteikarten";
  if (s.kind === "test") return "Probeklausur";
  return s.notebookId ? `${nb} wiederholen` : "Alles wiederholen";
}

/** What will be asked; afterwards, what was asked. */
function Topics({ exam, past }: { exam: Exam; past: boolean }) {
  const key = past ? "asked" : "topics";
  const [text, setText] = useState(exam[key] ?? "");
  return (
    <label className="exam-topics">
      {past ? "Das kam dran" : "Das kommt dran"}
      <textarea rows={3} value={text} maxLength={5000} onChange={(e) => setText(e.target.value)} onBlur={() => text !== (exam[key] ?? "") && void change("exams", exam.id, (now) => ({ ...now, [key]: text }))} />
    </label>
  );
}

/** Those who learn for the same exam: what they know about it and how far they are. */
function Group({ exam, onOpen, onInvite }: { exam: Exam; onOpen: Open; onInvite: () => void }) {
  const room = useRooms().get(exam.group ?? "");
  if (!room)
    return (
      <button className="btn wide" onClick={onInvite}>
        <Icon.people /> Zusammen lernen
      </button>
    );
  const members = [...room.members].sort((a, b) => Number(b.id === room.me) - Number(a.id === room.me) || a.name.localeCompare(b.name));
  return (
    <section className="exam-group" aria-label="Lerngruppe">
      <header>
        <h4>Lerngruppe</h4>
        <span className="spacer" />
        <button className="btn" onClick={() => onOpen(room.id)}>
          <Icon.book /> Heft
        </button>
        <button className="btn" onClick={onInvite}>
          <Icon.plus /> Einladen
        </button>
      </header>
      <ul>
        {members.map((m) => {
          const p = room.parts.get(m.id);
          const mine = m.id === room.me;
          return (
            <li key={m.id}>
              <Avatar name={m.name} address={m.id} />
              <span className="exam-title">
                <b>{mine ? `${m.name} (du)` : m.name}</b>
                <span className="bar" role="progressbar" aria-label={`Fortschritt von ${m.name}`} aria-valuenow={Math.round(100 * (p?.done ?? 0))}>
                  <i style={{ width: `${100 * (p?.done ?? 0)}%` }} />
                </span>
                {!mine && p?.topics && (
                  <span className="exam-note">
                    <small>Kommt dran</small>
                    {p.topics}
                  </span>
                )}
                {!mine && p?.asked && (
                  <span className="exam-note asked">
                    <small>Kam dran</small>
                    {p.asked}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ExamEditor({ exam, isNew, folders, notebooks, onSave, onClose, onDelete }: { exam: Exam; isNew: boolean; folders: Folder[]; notebooks: Notebook[]; onSave: (e: Exam) => void; onClose: () => void; onDelete: () => void }) {
  const [e, setE] = useState(exam);
  const ready = !!e.title.trim() && !!e.day;
  const flip = (key: "folderIds" | "notebookIds", id: string) => setE({ ...e, [key]: e[key].includes(id) ? e[key].filter((x) => x !== id) : [...e[key], id] });
  const parent = new Map(folders.map((f) => [f.id, f.parentId ?? null]));
  const covered = (folder: string | null | undefined): boolean => !!folder && (e.folderIds.includes(folder) || covered(parent.get(folder)));
  const rows = (up: string | null, depth: number): { f: Folder; depth: number }[] => (depth > 8 ? [] : folders.filter((f) => (f.parentId ?? null) === up).flatMap((f) => [{ f, depth }, ...rows(f.id, depth + 1)]));
  return (
    <Dialog
      title={isNew ? "Neue Prüfung" : "Prüfung"}
      onClose={onClose}
      footer={
        <button className="link strong" disabled={!ready} onClick={() => onSave({ ...e, title: e.title.trim(), plan: e.day === exam.day ? e.plan : e.plan.filter((s) => s.done) })}>
          Sichern
        </button>
      }
    >
      <div className="exam-edit">
        <input className="text-input" placeholder="Mathe-Klausur" aria-label="Name der Prüfung" autoFocus={isNew} maxLength={200} value={e.title} onChange={(x) => setE({ ...e, title: x.target.value })} />
        <input className="text-input" type="date" aria-label="Datum" value={e.day} onChange={(x) => setE({ ...e, day: x.target.value })} />
        <ul className="exam-scope" aria-label="Hefte und Ordner">
          {rows(null, 0).map(({ f, depth }) => (
            <li key={f.id} style={{ paddingLeft: depth * 22 }}>
              <label>
                <input type="checkbox" checked={covered(f.id)} disabled={covered(f.parentId)} onChange={() => flip("folderIds", f.id)} />
                <i style={{ background: f.color ?? "#8fa3d8" }}>
                  <Icon.folder />
                </i>
                {f.name}
              </label>
            </li>
          ))}
          {notebooks
            .filter((n) => !n.made)
            .map((n) => (
              <li key={n.id}>
                <label>
                  <input type="checkbox" checked={covered(n.folderId) || e.notebookIds.includes(n.id)} disabled={covered(n.folderId)} onChange={() => flip("notebookIds", n.id)} />
                  <i style={{ background: n.cover }} />
                  {n.title}
                </label>
              </li>
            ))}
        </ul>
        {!isNew && (
          <button className="link danger" onClick={async () => (await sure(`„${exam.title}“ löschen?`, "Löschen")) && onDelete()}>
            Löschen
          </button>
        )}
      </div>
    </Dialog>
  );
}
