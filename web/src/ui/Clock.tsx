import { useEffect, useState, type ReactNode } from "react";
import { clockText, elapsed, finish, nextRound, planned, remaining, RHYTHMS, setAmbient, setSound, start, takeBreak, togglePause, useClock, type RhythmId, type Timer } from "../model/timer";
import { AMBIENTS } from "../model/ambient";
import { Popover } from "./Menu";
import { Icon } from "./icons";

function useSeconds(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [on]);
}

/** What the clock shows: time left, or time worked if the end is open or passed. */
function face(t: Timer) {
  if (!planned(t)) return clockText(elapsed(t));
  const left = remaining(t);
  return left > 0 ? clockText(Math.ceil(left / 1000) * 1000) : `+${clockText(left)}`;
}
const share = (t: Timer) => (planned(t) ? Math.min(1, elapsed(t) / planned(t)) : (elapsed(t) / 60000 / 60) % 1);
const over = (t: Timer) => !!planned(t) && remaining(t) <= 0;

export function Ring({ value, size, width = 3, children }: { value: number; size: number; width?: number; children?: ReactNode }) {
  const r = (size - width) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={width} className="ring-back" />
        {value > 0 && <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={width} className="ring-front" strokeDasharray={`${c * Math.min(1, value)} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      </svg>
      {children}
    </span>
  );
}

/** The clock in the top bar: a symbol while it is off, the time while it is running. */
export function ClockButton() {
  const { timer: t } = useClock();
  const [at, setAt] = useState<DOMRect | null>(null);
  useSeconds(!!t && !t.held);
  const cls = t ? "clock-btn on " + t.phase + (t.held ? " held" : "") + (over(t) ? " over" : "") : "icon-btn";
  return (
    <>
      <button className={cls} aria-label={t ? `Lernuhr ${face(t)}` : "Lernuhr"} title="Lernuhr" onClick={(e) => setAt(e.currentTarget.getBoundingClientRect())}>
        {t ? (
          <>
            {t.held ? <Icon.pause /> : <Ring value={share(t)} size={18} width={3} />}
            <span>{face(t)}</span>
          </>
        ) : (
          <Icon.clock />
        )}
      </button>
      {at && (
        <Popover anchor={at} onClose={() => setAt(null)} width={Math.min(360, window.innerWidth - 16)}>
          <div className="clock-pop">{t ? <Controls t={t} onDone={() => setAt(null)} /> : <StartClock onStart={() => setAt(null)} />}</div>
        </Popover>
      )}
    </>
  );
}

function Controls({ t, onDone }: { t: Timer; onDone: () => void }) {
  const [, setBig] = useBig();
  return (
    <div className="clock-controls">
      <Ring value={share(t)} size={150} width={9}>
        <b className="clock-face">{face(t)}</b>
      </Ring>
      <div className="row">
        <button className="btn" onClick={togglePause}>
          {t.held ? <Icon.play /> : <Icon.pause />} {t.held ? "Weiter" : "Anhalten"}
        </button>
        {(t.rest > 0 || t.work === 0) && t.phase === "work" && (
          <button className="btn" onClick={() => (takeBreak(), setBig(true), onDone())}>
            <Icon.cup /> Pause
          </button>
        )}
        {t.phase === "rest" && (
          <button className="btn primary" onClick={() => (nextRound(), onDone())}>
            <Icon.play /> Lernen
          </button>
        )}
      </div>
      <Sounds />
      <div className="row clock-foot">
        <button className="link" onClick={() => (setBig(true), onDone())}>
          Vollbild
        </button>
        <SoundButton />
        <button className="link danger" onClick={() => (finish(), onDone())}>
          Beenden
        </button>
      </div>
    </div>
  );
}

function SoundButton() {
  const { sound } = useClock();
  return (
    <button className="icon-btn" aria-label={sound ? "Ton ausschalten" : "Ton einschalten"} aria-pressed={sound} onClick={() => setSound(!sound)}>
      {sound ? <Icon.bell /> : <Icon.bellOff />}
    </button>
  );
}

const LOOK = { regen: Icon.rain, meer: Icon.wave, feuer: Icon.flame, rauschen: Icon.wind };
/** Background sound while learning; tapping the chosen one again turns it off. */
function Sounds() {
  const { ambient } = useClock();
  return (
    <div className="sounds" role="group" aria-label="Hintergrundklang">
      {AMBIENTS.map(({ id, name }) => {
        const Look = LOOK[id];
        return (
          <button key={id} className={ambient === id ? "active" : ""} aria-pressed={ambient === id} onClick={() => setAmbient(ambient === id ? null : id)}>
            <Look />
            <span>{name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Up to five in ones, then in steps. */
export function Minutes({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (n: number) => void }) {
  return (
    <div className="stepper">
      <span>{label}</span>
      <button className="icon-btn small" aria-label={`${label} kürzer`} disabled={value <= min} onClick={() => onChange(Math.max(min, value <= 5 && min < 5 ? value - 1 : Math.ceil(value / step) * step - step))}>
        <Icon.minus />
      </button>
      <b>{value}</b>
      <button className="icon-btn small" aria-label={`${label} länger`} disabled={value >= max} onClick={() => onChange(Math.min(max, value < 5 && min < 5 ? value + 1 : Math.floor(value / step) * step + step))}>
        <Icon.plus />
      </button>
    </div>
  );
}

/** Pick a rhythm and go. */
export function StartClock({ onStart }: { onStart?: () => void }) {
  const { last } = useClock();
  const [id, setId] = useState<RhythmId>(last.id);
  const [work, setWork] = useState(last.work);
  const [rest, setRest] = useState(last.rest);
  const [count, setCount] = useState(last.count);
  const go = () => {
    const r = RHYTHMS.find((x) => x.id === id);
    start(id === "stoppuhr" ? { id, work: 0, rest: 0 } : id === "timer" ? { id, work: count, rest: 0 } : id === "eigen" ? { id, work, rest } : { id, work: r!.work, rest: r!.rest });
    onStart?.();
  };
  return (
    <div className="clock-start">
      <div className="rhythms" role="radiogroup" aria-label="Lernrhythmus">
        {RHYTHMS.map((r) => (
          <button key={r.id} role="radio" aria-checked={id === r.id} className={"rhythm" + (id === r.id ? " active" : "")} onClick={() => setId(r.id)}>
            <b>
              {r.id === "eigen" ? work : r.work}
              <i>{r.id === "eigen" ? rest : r.rest}</i>
            </b>
            <span>{r.name}</span>
          </button>
        ))}
        <button role="radio" aria-checked={id === "stoppuhr"} className={"rhythm half" + (id === "stoppuhr" ? " active" : "")} onClick={() => setId("stoppuhr")}>
          <Icon.clock />
          <span>Stoppuhr</span>
        </button>
        <button role="radio" aria-checked={id === "timer"} className={"rhythm half" + (id === "timer" ? " active" : "")} onClick={() => setId("timer")}>
          <Icon.hourglass />
          <span>Timer</span>
        </button>
      </div>
      {id === "eigen" && (
        <div className="steppers">
          <Minutes label="Lernen" value={work} min={5} max={180} step={5} onChange={setWork} />
          <Minutes label="Pause" value={rest} min={1} max={60} step={5} onChange={setRest} />
        </div>
      )}
      {id === "timer" && (
        <div className="steppers">
          <Minutes label="Minuten" value={count} min={1} max={360} step={5} onChange={setCount} />
        </div>
      )}
      <Sounds />
      <button className="btn primary wide" onClick={go}>
        <Icon.play /> Start
      </button>
    </div>
  );
}

// the big clock can be opened from several places
let big = false;
const bigListeners = new Set<(b: boolean) => void>();
function useBig(): [boolean, (b: boolean) => void] {
  const [b, set] = useState(big);
  useEffect(() => {
    bigListeners.add(set);
    return () => void bigListeners.delete(set);
  }, []);
  return [b, (v) => ((big = v), bigListeners.forEach((l) => l(v)))];
}

/** Big clock for breaks or beside the books, and the note at the end of a phase. */
export function ClockOverlay() {
  const { timer: t } = useClock();
  const [open, setOpen] = useBig();
  const [later, setLater] = useState<number | null>(null);
  useSeconds(!!t && !t.held);
  useEffect(() => {
    if (!t && open) setOpen(false);
  });
  if (!t) return null;
  if (open)
    return (
      <div className={"big-clock " + t.phase} role="dialog" aria-label={t.phase === "rest" ? "Pause" : "Lernuhr"}>
        <button className="icon-btn big-close" aria-label="Verkleinern" onClick={() => setOpen(false)}>
          <Icon.close />
        </button>
        <div className={"breath" + (t.phase === "rest" && !t.held ? " on" : "")}>
          <Ring value={share(t)} size={Math.min(340, window.innerWidth - 60, window.innerHeight - 230)} width={12}>
            <span className="big-face">
              <b>{face(t)}</b>
              {t.phase === "rest" ? <Icon.cup /> : null}
            </span>
          </Ring>
        </div>
        <div className="row">
          <button className="btn big" onClick={togglePause}>
            {t.held ? <Icon.play /> : <Icon.pause />} {t.held ? "Weiter" : "Anhalten"}
          </button>
          {t.phase === "rest" ? (
            <button className="btn big primary" onClick={() => (nextRound(), setOpen(false))}>
              Weiterlernen
            </button>
          ) : (
            (t.rest > 0 || t.work === 0) && (
              <button className="btn big primary" onClick={takeBreak}>
                <Icon.cup /> Pause
              </button>
            )
          )}
        </div>
      </div>
    );
  if (!t.rung || later === t.from) return null;
  return (
    <div className="toast action clock-toast" role="status">
      {t.phase === "work" ? <Icon.check /> : <Icon.cup />}
      {t.phase === "work" ? "Geschafft!" : "Pause vorbei"}
      {t.phase === "work" && t.rest > 0 && <button onClick={() => (takeBreak(), setOpen(true))}>Pause machen</button>}
      {t.phase === "rest" && <button onClick={nextRound}>Weiterlernen</button>}
      {t.phase === "work" && t.rest > 0 ? <button onClick={() => setLater(t.from)}>Noch kurz</button> : <button onClick={finish}>Beenden</button>}
    </div>
  );
}
