import { useEffect, useState } from "react";
import { uid } from "../model/ids";
import { clock, inWeek, lanes, minutes, nextSlot, nowOrNext, onDate, onDay, weekday, weekNumber } from "../model/lessons";
import { remove, save, useAll } from "../model/log";
import type { Folder, Lesson, Notebook } from "../model/types";
import { Icon } from "../ui/icons";
import { Dialog } from "../ui/Menu";

const DAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const LONG = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const PLAIN = "#8fa3d8";

/** Today's lessons; a tap opens the notebook of the subject. */
export function Timetable({ folders, notebooks, onOpen }: { folders: Folder[]; notebooks: Notebook[]; onOpen: (id: string) => void }) {
  const all = useAll("lessons");
  const [week, setWeek] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!all) return null;
  const day = weekday(now);
  const list = onDate(all, now);
  const { on, next } = nowOrNext(all, now);
  const time = clock(now.getHours() * 60 + now.getMinutes());
  const open = (l: Lesson) => {
    // also what is in the folders below
    const inside = new Set([l.folderId]);
    for (let n = 0; n !== inside.size; ) {
      n = inside.size;
      for (const f of folders) if (f.parentId && inside.has(f.parentId)) inside.add(f.id);
    }
    const nb = l.folderId && notebooks.filter((x) => !x.made && inside.has(x.folderId ?? null)).sort((a, b) => (b.openedAt ?? b.updatedAt) - (a.openedAt ?? a.updatedAt))[0];
    if (nb) onOpen(nb.id);
    else setWeek(true);
  };
  return (
    <section className="panel timetable" aria-label="Stundenplan">
      <header>
        <h3>{all.length ? LONG[day - 1] : "Stundenplan"}</h3>
        <span className="spacer" />
        <button className="icon-btn small" aria-label="Stundenplan bearbeiten" onClick={() => setWeek(true)}>
          <Icon.calendar />
        </button>
      </header>
      {!all.length ? (
        <button className="exam-new" onClick={() => setWeek(true)}>
          <Icon.plus /> Stundenplan anlegen
        </button>
      ) : !list.length ? (
        <p className="free-day">Frei</p>
      ) : (
        <ol>
          {list.map((l) => (
            <li key={l.id}>
              <button className={"lesson" + (l === on ? " on" : l === next ? " next" : l.to <= time ? " past" : "")} aria-current={l === on ? "time" : undefined} onClick={() => open(l)}>
                <i style={{ background: colorOf(l, folders) }} />
                <time>{l.from}</time>
                <b>{l.title}</b>
                {l.room && <small>{l.room}</small>}
              </button>
            </li>
          ))}
        </ol>
      )}
      {week && <Week all={all} folders={folders} now={now} onClose={() => setWeek(false)} />}
    </section>
  );
}

const colorOf = (l: Lesson, folders: Folder[]) => folders.find((f) => f.id === l.folderId)?.color ?? l.color ?? PLAIN;

function Week({ all, folders, now, onClose }: { all: Lesson[]; folders: Folder[]; now: Date; onClose: () => void }) {
  const today = weekday(now);
  const number = weekNumber(now);
  const [edit, setEdit] = useState<Lesson | null>(null);
  const [weekend, setWeekend] = useState(false);
  if (edit) return <LessonEditor lesson={edit} isNew={!all.some((l) => l.id === edit.id)} folders={folders} onClose={() => setEdit(null)} />;
  const days = weekend || all.some((l) => l.day > 5) ? 7 : 5;
  const first = Math.floor(Math.min(8 * 60, ...all.map((l) => minutes(l.from))) / 60) * 60;
  const last = Math.ceil(Math.max(14 * 60, ...all.map((l) => minutes(l.to))) / 60) * 60;
  const pct = (m: number) => `${(100 * (m - first)) / (last - first)}%`;
  const hours = Array.from({ length: (last - first) / 60 }, (_, i) => first / 60 + i);
  const add = (day: number) => setEdit({ id: uid(), day, title: "", room: "", folderId: null, ...nextSlot(all, day) });
  return (
    <Dialog
      title={`Stundenplan · KW ${number}`}
      onClose={onClose}
      cancel={false}
      wide
      footer={
        <button className="link strong" onClick={onClose}>
          Fertig
        </button>
      }
    >
      <div className="plan-week" style={{ gridTemplateColumns: `34px repeat(${days}, minmax(0, 1fr))` }}>
        <span />
        {DAYS.slice(0, days).map((d, i) => (
          <b key={d} className={i + 1 === today ? "today" : ""}>
            {d}
          </b>
        ))}
        <div className="plan-hours" style={{ height: hours.length * 52 }}>
          {hours.map((h) => (
            <span key={h} style={{ top: pct(h * 60) }}>
              {h}
            </span>
          ))}
        </div>
        {DAYS.slice(0, days).map((d, i) => {
          const list = onDay(all, i + 1);
          const side = lanes(list);
          return (
            <div key={d} className="plan-day" style={{ backgroundSize: `100% ${100 / hours.length}%` }}>
              <button className="plan-add" aria-label={`Stunde am ${LONG[i]} hinzufügen`} onClick={() => add(i + 1)} />
              {list.map((l) => {
                const { lane, of } = side.get(l.id)!;
                return (
                  <button
                    key={l.id}
                    className={"plan-lesson" + (inWeek(l, number) ? "" : " other")}
                    aria-label={`${l.title}, ${LONG[i]} ${l.from} bis ${l.to}${l.odd === undefined ? "" : l.odd ? ", ungerade Wochen" : ", gerade Wochen"}`}
                    style={{ top: pct(minutes(l.from)), height: `calc(${(100 * (minutes(l.to) - minutes(l.from))) / (last - first)}% - 2px)`, left: `${(100 * lane) / of}%`, width: `calc(${100 / of}% - 2px)`, background: colorOf(l, folders) }}
                    onClick={() => setEdit(l)}
                  >
                    <b>{l.title}</b>
                    {l.room && <small>{l.room}</small>}
                  </button>
                );
              })}
            </div>
          );
        })}
        <span />
        {DAYS.slice(0, days).map((d, i) => (
          <button key={d} className="icon-btn small" aria-label={`Neue Stunde am ${LONG[i]}`} onClick={() => add(i + 1)}>
            <Icon.plus />
          </button>
        ))}
      </div>
      {days === 5 && (
        <button className="link" onClick={() => setWeekend(true)}>
          Wochenende zeigen
        </button>
      )}
    </Dialog>
  );
}

function LessonEditor({ lesson, isNew, folders, onClose }: { lesson: Lesson; isNew: boolean; folders: Folder[]; onClose: () => void }) {
  const [l, setL] = useState(lesson);
  const ready = !!l.title.trim() && !!l.from && !!l.to && l.from < l.to;
  const start = (from: string) => {
    if (!from) return setL({ ...l, from });
    // the lesson stays as long as it was
    const long = l.from && l.to > l.from ? minutes(l.to) - minutes(l.from) : 45;
    setL({ ...l, from, to: clock(Math.min(minutes(from) + long, 23 * 60 + 59)) });
  };
  return (
    <Dialog
      title={LONG[l.day - 1]}
      onClose={onClose}
      footer={
        <button className="link strong" disabled={!ready} onClick={() => void save("lessons", { ...l, title: l.title.trim(), room: l.room.trim() }).then(onClose)}>
          Sichern
        </button>
      }
    >
      <div className="exam-edit">
        {folders.length > 0 && (
          <div className="lesson-folders" role="group" aria-label="Fach">
            {folders.map((f) => (
              <button key={f.id} aria-pressed={l.folderId === f.id} onClick={() => setL(l.folderId === f.id ? { ...l, folderId: null } : { ...l, folderId: f.id, title: !l.title || folders.some((x) => x.name === l.title) ? f.name : l.title })}>
                <i style={{ background: f.color ?? PLAIN }} />
                {f.name}
              </button>
            ))}
          </div>
        )}
        <input className="text-input" placeholder="Fach" aria-label="Name der Stunde" autoFocus={isNew && !folders.length} maxLength={60} value={l.title} onChange={(e) => setL({ ...l, title: e.target.value })} />
        <div className="lesson-times">
          <input className="text-input" type="time" aria-label="Beginn" value={l.from} onChange={(e) => start(e.target.value)} />
          –
          <input className="text-input" type="time" aria-label="Ende" value={l.to} onChange={(e) => setL({ ...l, to: e.target.value })} />
          <input className="text-input" placeholder="Raum" aria-label="Raum" maxLength={30} value={l.room} onChange={(e) => setL({ ...l, room: e.target.value })} />
        </div>
        <div className="seg lesson-weeks" role="group" aria-label="Wochen">
          {(
            [
              ["Jede Woche", undefined],
              ["Gerade KW", false],
              ["Ungerade KW", true],
            ] as const
          ).map(([label, odd]) => (
            <button key={label} className={"seg-btn" + (l.odd === odd ? " active" : "")} aria-pressed={l.odd === odd} onClick={() => setL(({ odd: _o, ...rest }) => (odd === undefined ? rest : { ...rest, odd }))}>
              {label}
            </button>
          ))}
        </div>
        {!isNew && (
          <button className="link danger" onClick={() => void remove("lessons", l.id).then(onClose)}>
            Löschen
          </button>
        )}
      </div>
    </Dialog>
  );
}
