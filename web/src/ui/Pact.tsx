import { useEffect, useRef, useState } from "react";
import { onRemoteChanges } from "../model/db";
import { nudge, ownDays, promise, thisWeek } from "../model/feed";
import { NUDGE_EVENT, useFriends } from "../model/friends";
import { onSaved } from "../model/log";
import { addDays, dayOf } from "../model/study";
import { getTimer, start } from "../model/timer";
import { errorOf, tell } from "./ask";
import { Minutes } from "./Clock";
import { Avatar } from "./Friends";
import { Icon } from "./icons";
import { Dialog } from "./Menu";

const DAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const todayAt = () => {
  const week = thisWeek();
  const day = dayOf(Date.now());
  return DAYS.findIndex((_, i) => addDays(week, i) === day);
};

/** Seven circles: kept, begun, missed, still to come. */
function Week({ min, days, done }: { min: number; days: number[]; done: number[] }) {
  const now = todayAt();
  return (
    <span className="pact-days">
      {DAYS.map((d, i) => {
        const planned = days.includes(i);
        const share = Math.min(1, (done[i] ?? 0) / min);
        const what = share >= 1 ? "geschafft" : !planned ? "frei" : i < now ? "verpasst" : i === now ? "heute dran" : "kommt noch";
        const cls = share >= 1 ? "kept" : !planned ? "free" : i < now ? "missed" : "open";
        return (
          <i key={d} className={`${cls}${i === now ? " now" : ""}`} style={{ "--share": share } as React.CSSProperties} aria-label={`${d}: ${what}`}>
            {share >= 1 ? <Icon.check /> : d[0]}
          </i>
        );
      })}
    </span>
  );
}

const kept = (p: { min: number; days: number[]; done: number[] }) => p.days.filter((i) => (p.done[i] ?? 0) >= p.min).length;

/** What friends have promised each other for this week. */
export function PactPanel() {
  const { me, friends, pact, pacts } = useFriends();
  const [mine, setMine] = useState<number[]>([]);
  const [editing, setEditing] = useState(false);
  const [nudged, setNudged] = useState<string[]>([]);
  useEffect(() => {
    let on = true;
    const count = () => void ownDays().then((d) => on && setMine(d));
    count();
    const offs = [onSaved((s) => s === "sessions" && count()), onRemoteChanges((c) => c.some((x) => x.store === "sessions") && count())];
    return () => {
      on = false;
      offs.forEach((off) => off());
    };
  }, []);
  const active = pact?.with.length ? pact : null;
  const week = thisWeek();
  const now = todayAt();
  const poke = (address: string) => {
    setNudged((l) => [...l, address]);
    void nudge(address).catch((e) => {
      setNudged((l) => l.filter((x) => x !== address));
      void tell("Das hat nicht geklappt", errorOf(e));
    });
  };
  return (
    <section className="panel pact" aria-label="Lernpakt">
      <header>
        <h3>Lernpakt</h3>
        <span className="spacer" />
        {active && (
          <button className="link" onClick={() => setEditing(true)}>
            Ändern
          </button>
        )}
      </header>
      {(active || pacts.length > 0) && (
        <ul>
          {active && (
            <li aria-label={`Du: ${kept({ ...active, done: mine })} von ${active.days.length} Tagen`}>
              <Avatar name={me?.name || "Du"} address="ich" />
              <span>
                <b>Du</b>
                <small>
                  {active.min} Min. · {kept({ ...active, done: mine })} von {active.days.length}
                </small>
              </span>
              <Week min={active.min} days={active.days} done={mine} />
            </li>
          )}
          {pacts.map((p) => {
            const done = p.week === week ? p.done : [];
            const waiting = p.days.includes(now) && (done[now] ?? 0) < p.min;
            return (
              <li key={p.id} aria-label={`${p.name}: ${kept({ ...p, done })} von ${p.days.length} Tagen`}>
                <Avatar name={p.name} address={p.from} />
                <span>
                  <b>{p.name}</b>
                  <small>
                    {p.min} Min. · {kept({ ...p, done })} von {p.days.length}
                  </small>
                </span>
                <Week min={p.min} days={p.days} done={done} />
                {waiting && (
                  <button className="btn nudge" disabled={nudged.includes(p.from)} onClick={() => poke(p.from)} aria-label={`${p.name} anstupsen`}>
                    {nudged.includes(p.from) ? <Icon.check /> : "👋"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!active && (
        <button className="btn primary" onClick={() => setEditing(true)}>
          <Icon.people /> {pacts.length ? "Auch mitmachen" : "Lernpakt schließen"}
        </button>
      )}
      {editing && <PactDialog first={pacts.map((p) => p.from).filter((a) => friends.some((f) => f.address === a))} onClose={() => setEditing(false)} />}
    </section>
  );
}

function PactDialog({ first, onClose }: { first: string[]; onClose: () => void }) {
  const { friends, pact } = useFriends();
  const had = pact?.with.length ? pact : null;
  const [min, setMin] = useState(had?.min ?? 30);
  const [days, setDays] = useState(had?.days ?? [0, 1, 2, 3, 4]);
  const [partners, setPartners] = useState(had?.with.filter((a) => friends.some((f) => f.address === a)) ?? (first.length ? first : friends.length === 1 ? [friends[0].address] : []));
  const [busy, setBusy] = useState(false);
  const flip = <T,>(l: T[], x: T) => (l.includes(x) ? l.filter((y) => y !== x) : [...l, x]);
  const save = async (to: string[]) => {
    setBusy(true);
    await promise(min, days, to).then(onClose, (e) => tell("Das hat nicht geklappt", errorOf(e)));
    setBusy(false);
  };
  return (
    <Dialog
      title="Lernpakt"
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !days.length || !partners.length} onClick={() => void save(partners)}>
          Versprochen
        </button>
      }
    >
      <div className="pact-form">
        <Minutes label="Minuten am Tag" value={min} min={5} max={300} step={5} onChange={setMin} />
        <div className="pact-week" role="group" aria-label="An diesen Tagen">
          {DAYS.map((d, i) => (
            <button key={d} aria-label={d} aria-pressed={days.includes(i)} className={days.includes(i) ? "on" : ""} onClick={() => setDays(flip(days, i))}>
              {d.slice(0, 2)}
            </button>
          ))}
        </div>
        <div className="field-label">Mit wem?</div>
        <div className="send-friends">
          {friends.map((f) => (
            <button key={f.address} aria-pressed={partners.includes(f.address)} aria-label={f.name} onClick={() => setPartners(flip(partners, f.address))}>
              <Avatar {...f} />
              {partners.includes(f.address) && (
                <i>
                  <Icon.check />
                </i>
              )}
              <span>{f.name}</span>
            </button>
          ))}
        </div>
        {had && (
          <button className="link danger" disabled={busy} onClick={() => void save([])}>
            Lernpakt beenden
          </button>
        )}
      </div>
    </Dialog>
  );
}

/** "Mia stupst dich an": with one tap the clock is running. */
export function Nudges() {
  const [who, setWho] = useState<{ name: string; address: string } | null>(null);
  const timer = useRef(0);
  useEffect(() => {
    const on = (e: Event) => {
      setWho((e as CustomEvent).detail);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setWho(null), 30_000);
    };
    window.addEventListener(NUDGE_EVENT, on);
    return () => window.removeEventListener(NUDGE_EVENT, on);
  }, []);
  if (!who) return null;
  return (
    <div className="toast action nudged" role="status">
      <Avatar {...who} />
      <span>
        👋 <b>{who.name}</b> stupst dich an
      </span>
      {!getTimer() && <button onClick={() => (start({ id: "pomodoro", work: 25, rest: 5 }), setWho(null))}>25 Min. starten</button>}
      <button aria-label="Schließen" onClick={() => setWho(null)}>
        <Icon.close />
      </button>
    </div>
  );
}
