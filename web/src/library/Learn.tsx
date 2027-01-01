import { useEffect, useMemo, useState } from "react";
import { listCards } from "../model/cards";
import { onRemoteChanges } from "../model/db";
import { useAll } from "../model/log";
import { addDays, byDay, byFolder, dayOf, duration, level, MIN, parseDay, streak } from "../model/study";
import { elapsed, planned, setGoal, start, underWay, useClock } from "../model/timer";
import type { Folder, Notebook } from "../model/types";
import { CardsDialog } from "../ui/Cards";
import { ClockButton, Ring, StartClock } from "../ui/Clock";
import { useFriends } from "../model/friends";
import { Icon } from "../ui/icons";
import { Reels, reelsOf } from "../ui/Reels";
import { Exams } from "./Exams";
import { Garden } from "./Garden";
import { Grades } from "./Grades";
import { Timetable } from "./Timetable";
import { Todos } from "./Todos";
import { askText, errorOf, tell } from "../ui/ask";
import { shareFiles } from "../pdf/export";
import { weekPicture } from "../ui/weekPicture";

/** Everything around learning: today, the clock, what is due and what has grown so far. */
export function Learn({ folders, notebooks, onOpen, onFriends }: { folders: Folder[]; notebooks: Notebook[]; onOpen: (id: string, page?: number) => void; onFriends: () => void }) {
  const sessions = useAll("sessions");
  const { timer, goal } = useClock();
  const [, tick] = useState(0);
  // the running time counts at once, not only when the round is over
  useEffect(() => {
    if (!timer) return;
    const t = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, [timer]);
  const [due, setDue] = useState<{ all: number; due: number } | null>(null);
  const [cards, setCards] = useState(false);
  const { posts } = useFriends();
  const [reels, setReels] = useState<Awaited<ReturnType<typeof reelsOf>> | null>(null);
  const [week, setWeek] = useState(0);
  const count = () => void listCards().then((c) => setDue({ all: c.length, due: c.filter((x) => x.due <= Date.now()).length }));
  useEffect(() => {
    count();
    return onRemoteChanges((c) => c.some((x) => x.store === "cards") && count());
  }, []);

  const today = dayOf(Date.now());
  const days = useMemo(() => byDay(sessions ?? []), [sessions]);
  const lvl = useMemo(() => level(sessions ?? []), [sessions]);
  if (!sessions) return null;

  const now = underWay(timer);
  const done = (days.get(today)?.ms ?? 0) + now;
  const on = (d: string) => (days.get(d)?.ms ?? 0) + (d === today ? now : 0);
  const row = streak(days, today);
  const monday = addDays(today, -((parseDay(today).getDay() + 6) % 7) + week * 7);
  const list = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const inWeek = sessions.filter((s) => list.includes(dayOf(s.at)));
  const total = list.reduce((n, d) => n + on(d), 0);
  const top = Math.max(goal * MIN * 1.25, ...list.map(on));
  const subjects = byFolder(inWeek);
  const month = today.slice(0, 7);
  const grown = sessions.filter((s) => s.kind === "focus" && s.full && dayOf(s.at).startsWith(month)).sort((a, b) => a.at - b.at);

  const share = async () => {
    const f = await weekPicture({
      when: `${short(list[0])} – ${short(list[6])}`,
      days: list.map(on),
      goal: goal * MIN,
      streak: week === 0 ? row : 0,
      plants: inWeek.filter((s) => s.kind === "focus" && s.full).sort((a, b) => a.at - b.at).map((s) => s.ms / MIN),
    }).catch((e) => void tell("Das hat nicht geklappt", errorOf(e)));
    if (f) shareFiles([f]);
  };
  const long = timer ? planned(timer) || 15 * MIN : 0;
  const growing = timer?.phase === "work" ? { ms: planned(timer) || Math.max(15 * MIN, elapsed(timer)), share: Math.min(1, elapsed(timer) / long) } : null;

  return (
    <div className="learn-hub">
      <section className="panel today" aria-label="Heute">
        <Ring value={done / (goal * MIN)} size={148} width={11}>
          <span className="today-face">
            <b>{Math.round(done / MIN)}</b>
            <button
              className="goal"
              aria-label={`Tagesziel ${goal} Minuten ändern`}
              onClick={async () => {
                const n = parseInt((await askText("Tagesziel in Minuten", String(goal), { text: "5 bis 600", numeric: true })) ?? "", 10);
                if (n > 0) setGoal(n);
              }}
            >
              / {goal} Min.
            </button>
          </span>
        </Ring>
        <div className="today-side">
          <div className={"streak" + (row ? " on" : "")} aria-label={`${row} ${row === 1 ? "Tag" : "Tage"} in Folge`}>
            <Icon.flame />
            <b>{row}</b>
            <span>{row === 1 ? "Tag" : "Tage"}</span>
          </div>
          <div className="level" aria-label={`Level ${lvl.level}`}>
            <span>
              <b>{lvl.name}</b> {lvl.level}
            </span>
            <span className="bar">
              <i style={{ width: `${(100 * (lvl.points - lvl.from)) / (lvl.to - lvl.from)}%` }} />
            </span>
          </div>
        </div>
      </section>

      <section className="panel" aria-label="Lernuhr">
        {timer ? (
          <div className="running">
            <ClockButton />
          </div>
        ) : (
          <StartClock />
        )}
      </section>


      <Timetable folders={folders} notebooks={notebooks} onOpen={onOpen} />

      {!!due?.all && (
        <div className="cards-row">
          <button className="panel cards-tile" onClick={() => setCards(true)}>
            <Icon.cards />
            <b>{due.due || due.all}</b>
            <span>{due.due ? (due.due === 1 ? "Karte fällig" : "Karten fällig") : "Karteikarten"}</span>
            <Icon.chevronRight />
          </button>
          <button className="panel reels-tile" onClick={() => void listCards().then((c) => reelsOf(c, posts)).then(setReels)}>
            <Icon.play /> Lern-Feed
          </button>
        </div>
      )}

      <Exams folders={folders} notebooks={notebooks} onOpen={onOpen} onFriends={onFriends} />

      <Todos folders={folders} />

      <Grades folders={folders} />

      <section className="panel" aria-label="Woche">
        <header>
          <button className="icon-btn small" aria-label="Woche davor" onClick={() => setWeek(week - 1)}>
            <Icon.chevronLeft />
          </button>
          <h3>{week === 0 ? "Diese Woche" : week === -1 ? "Letzte Woche" : `${short(list[0])} – ${short(list[6])}`}</h3>
          <button className="icon-btn small" aria-label="Woche danach" disabled={week === 0} onClick={() => setWeek(week + 1)}>
            <Icon.chevronRight />
          </button>
          <span className="spacer" />
          {total >= MIN && (
            <button className="icon-btn small" aria-label="Woche als Bild teilen" onClick={() => void share()}>
              <Icon.share />
            </button>
          )}
        </header>
        <b className="week-sum">{duration(total)}</b>
        <div className="week">
          <i className="goal-line" style={{ bottom: 26 + (120 * goal * MIN) / top }} aria-hidden="true" />
          {list.map((d) => {
            const ms = on(d);
            return (
              <div key={d} className={"week-day" + (d === today ? " today" : "") + (ms >= goal * MIN ? " full" : "")}>
                <span className="week-bar" title={`${parseDay(d).toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" })}: ${duration(ms)}`}>
                  <i style={{ height: `${(100 * ms) / top}%` }}>{ms >= MIN && <em>{Math.round(ms / MIN)}</em>}</i>
                </span>
                <span>{parseDay(d).toLocaleDateString("de-DE", { weekday: "short" })}</span>
              </div>
            );
          })}
        </div>
        {subjects.some(([id]) => id && folders.some((f) => f.id === id)) && (
          <ul className="subjects">
            {subjects.slice(0, 5).map(([id, ms]) => {
              const f = folders.find((x) => x.id === id);
              return (
                <li key={id ?? "-"}>
                  <span>{f?.name ?? "Ohne Ordner"}</span>
                  <span className="bar">
                    <i style={{ width: `${(100 * ms) / subjects[0][1]}%`, background: f?.color ?? "var(--text-2)" }} />
                  </span>
                  <span>{duration(ms)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="panel wide garden-panel" aria-label="Garten">
        <header>
          <h3>Garten</h3>
          <small>{parseDay(today).toLocaleDateString("de-DE", { month: "long" })}</small>
          <span className="spacer" />
          <span className="grown">
            <Icon.leaf /> {grown.length} {grown.length === 1 ? "Pflanze" : "Pflanzen"}
          </span>
        </header>
        <div className="garden-view">
          <Garden sessions={grown} growing={growing} />
          {!grown.length && !timer && (
            <button className="btn primary" onClick={() => start({ id: "pomodoro", work: 25, rest: 5 })}>
              <Icon.play /> 25 Min. für die erste Pflanze
            </button>
          )}
        </div>
      </section>

      {reels && <Reels {...reels} notebooks={notebooks} onClose={() => (setReels(null), count())} />}
      {cards && (
        <CardsDialog
          title="Karteikarten"
          onClose={() => {
            setCards(false);
            count();
          }}
        />
      )}
    </div>
  );
}

const short = (d: string) => parseDay(d).toLocaleDateString("de-DE", { day: "numeric", month: "short" });
