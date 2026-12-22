import { Rich } from "./Formula";
import { useEffect, useMemo, useRef, useState } from "react";
import { intervalText, review, changeCard, type Grade } from "../model/cards";
import { logSession } from "../model/log";
import { askable, check, choices, pairable, shuffle, unique } from "../model/quiz";
import { useClock } from "../model/timer";
import type { Card } from "../model/types";
import { Side } from "./CardSide";
import { Ring } from "./Clock";
import { Icon } from "./icons";
import { Dialog } from "./Menu";
import { Hint, SignPicker } from "./SignPicker";

export type Way = "flip" | "choose" | "type" | "pairs";

const GRADES: { g: Grade; label: string }[] = [
  { g: "again", label: "Nochmal" },
  { g: "hard", label: "Schwer" },
  { g: "good", label: "Gut" },
  { g: "easy", label: "Leicht" },
];

export const suits = (way: Way, cards: Card[]) =>
  way === "flip" ? cards : way === "pairs" ? unique(unique(cards.filter(pairable), "front"), "back") : cards.filter(askable);
export const enough = (way: Way, cards: Card[]) => {
  const n = suits(way, cards);
  return way === "flip" || way === "type" ? n.length > 0 : unique(n, "back").length >= (way === "pairs" ? 3 : 4);
};

/** Turned around for vocabulary: only cards that work both ways. */
export const flipped = (c: Card): Card & { swapped?: boolean } => (c.image || c.cover || !c.front || !c.back ? c : { ...c, front: c.back, back: c.front, swapped: true });

/** One round of learning, in one of several ways. `all` provides wrong answers to choose from. */
export function Round({ way, cards, all, turned, onClose }: { way: Way; cards: Card[]; all: Card[]; turned: boolean; onClose: () => void }) {
  const face = (c: Card) => (turned ? flipped(c) : c);
  const list = useMemo(() => {
    const s = suits(way, cards.map((c) => c));
    return way === "flip" ? s : shuffle(s);
    // the round stays as it began
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [queue, setQueue] = useState(() => list.map((c) => c.id));
  /** number of answers, so the same card can be asked again */
  const [turn, setTurn] = useState(0);
  const now = useRef(new Map(list.map((c) => [c.id, c])));
  const first = useRef(new Map<string, boolean>());
  const { timer } = useClock();
  const clock = useRef(!!timer);
  clock.current ||= !!timer;
  const began = useRef({ at: Date.now(), last: Date.now(), ms: 0 });

  const note = async (id: string, g: Grade) => {
    const c = now.current.get(id)!;
    const b = began.current;
    // someone who goes for a walk isn't learning
    b.ms += Math.min(60_000, Date.now() - b.last);
    b.last = Date.now();
    if (!first.current.has(id)) first.current.set(id, g !== "again");
    // a card that isn't due yet only moves if it was forgotten
    if (way === "flip" || g === "again" || c.due <= Date.now()) {
      const next = review(c, g);
      now.current.set(id, next);
      const { due, interval, ease, reps } = next;
      await changeCard(id, { due, interval, ease, reps });
    }
  };
  const busy = useRef(false);
  const answered = async (id: string, g: Grade) => {
    if (busy.current) return; // tapped twice
    busy.current = true;
    await note(id, g).finally(() => (busy.current = false));
    setQueue((q) => (g === "again" ? [...q.slice(1), q[0]] : q.slice(1)));
    setTurn((t) => t + 1);
  };
  const matched = async (r: [string, boolean][]) => {
    for (const [id, ok] of r) await note(id, ok ? "good" : "again");
    setQueue((q) => q.slice(r.length));
    setTurn((t) => t + 1);
  };
  // closed half way counts, too
  useEffect(
    () => () => {
      const n = first.current.size;
      if (n) void logSession({ kind: "cards", at: began.current.at, ms: clock.current ? 0 : began.current.ms, n });
      first.current = new Map();
    },
    [],
  );

  /** something familiar to hold on to, found while learning */
  const tie = (id: string, hint: string) => {
    now.current.set(id, { ...now.current.get(id)!, hint });
    void changeCard(id, { hint });
  };

  const card = queue.length ? now.current.get(queue[0]) : undefined;
  const right = [...first.current.values()].filter(Boolean).length;
  return (
    <Dialog title={queue.length ? `Noch ${queue.length}` : "Geschafft"} onClose={onClose} cancel={!!queue.length}>
      {!card ? (
        <div className="learn round-end">
          <Ring value={list.length ? right / list.length : 1} size={150} width={12}>
            <span className="today-face">
              <b>{right}</b>
              <span>/ {list.length}</span>
            </span>
          </Ring>
          <button className="btn primary wide" onClick={onClose}>
            Fertig
          </button>
        </div>
      ) : way === "pairs" ? (
        <Pairs key={turn} cards={queue.slice(0, queue.length < 9 && queue.length > 6 ? queue.length - 3 : 6).map((id) => face(now.current.get(id)!))} onDone={matched} />
      ) : way === "flip" ? (
        <Flip key={turn} card={face(card)} onGrade={(g) => void answered(card.id, g)} onHint={(hint) => tie(card.id, hint)} />
      ) : way === "choose" ? (
        <Choose key={turn} card={face(card)} all={all.map(face)} onDone={(ok) => void answered(card.id, ok ? "good" : "again")} />
      ) : (
        <Type key={turn} card={face(card)} onDone={(ok) => void answered(card.id, ok ? "good" : "again")} />
      )}
    </Dialog>
  );
}

/** Help before the answer: only when asked for. */
function Help({ card }: { card: Card }) {
  const [open, setOpen] = useState(false);
  if (!card.hint) return null;
  return open ? (
    <Hint hint={card.hint} />
  ) : (
    <button
      type="button"
      className="icon-btn help"
      aria-label="Merkhilfe zeigen"
      onClick={(e) => {
        e.stopPropagation();
        setOpen(true);
      }}
    >
      <Icon.bulb />
    </button>
  );
}

function Flip({ card, onGrade, onHint }: { card: Card; onGrade: (g: Grade) => void; onHint: (h: string) => void }) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [hint, setHint] = useState(card.hint);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (picking) return;
      if (!open && (e.key === " " || e.key === "Enter")) (e.preventDefault(), setOpen(true));
      else if (open && "1234".includes(e.key)) onGrade(GRADES[+e.key - 1].g);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });
  if (picking)
    return (
      <SignPicker
        term={card.front}
        onClose={() => setPicking(false)}
        onPick={(x) => {
          setHint(`${x.s}\n${x.name}`);
          onHint(`${x.s}\n${x.name}`);
          setPicking(false);
        }}
      />
    );
  return (
    <div className="learn">
      <div className="card-face" onClick={() => setOpen(true)}>
        <Side card={card} side="front" open={open} />
        {!open && <Help card={card} />}
        {open && !!(card.back || card.imageSide === "back") && (
          <div className="card-back">
            <Side card={card} side="back" />
          </div>
        )}
        {open &&
          (hint ? (
            <Hint hint={hint} />
          ) : (
            <button type="button" className="icon-btn help" aria-label="Merkbild wählen" onClick={() => setPicking(true)}>
              <Icon.bulb />
            </button>
          ))}
      </div>
      {open ? (
        <div className="grades">
          {GRADES.map(({ g, label }) => (
            <button key={g} className={`grade ${g}`} onClick={() => onGrade(g)}>
              <b>{label}</b>
              <span>{intervalText(card, g)}</span>
            </button>
          ))}
        </div>
      ) : (
        <button className="btn primary wide" onClick={() => setOpen(true)}>
          Antwort zeigen
        </button>
      )}
    </div>
  );
}

function Choose({ card, all, onDone }: { card: Card; all: Card[]; onDone: (right: boolean) => void }) {
  const list = useMemo(() => choices(card, all), [card, all]);
  const [picked, setPicked] = useState<string | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const right = picked === card.back;
  useEffect(() => {
    if (picked === null || !right) return;
    const t = setTimeout(() => done.current(true), 650);
    return () => clearTimeout(t);
  }, [picked, right]);
  return (
    <div className="learn">
      <div className="card-face">
        <Side card={card} side="front" />
        {picked === null ? <Help card={card} /> : !right && card.hint && <Hint hint={card.hint} />}
      </div>
      <div className="choices">
        {list.map((x) => (
          <button key={x} disabled={picked !== null} className={picked === null ? "" : x === card.back ? "right" : x === picked ? "wrong" : ""} onClick={() => setPicked(x)}>
            <Rich text={x} size={17} max={240} />
          </button>
        ))}
      </div>
      {picked !== null && !right && (
        <button className="btn primary wide" onClick={() => onDone(false)}>
          Weiter
        </button>
      )}
    </div>
  );
}

function Type({ card, onDone }: { card: Card; onDone: (right: boolean) => void }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<ReturnType<typeof check> | null>(null);
  return (
    <form
      className="learn"
      onSubmit={(e) => {
        e.preventDefault();
        if (result) onDone(result !== "wrong");
        else setResult(check(text, card.back));
      }}
    >
      <div className="card-face">
        <Side card={card} side="front" />
        {!result ? <Help card={card} /> : result === "wrong" && card.hint && <Hint hint={card.hint} />}
      </div>
      <input className={"text-input answer" + (result ? ` ${result}` : "")} aria-label="Antwort" placeholder="Antwort" autoFocus autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} readOnly={!!result} value={text} onChange={(e) => setText(e.target.value)} />
      {result && result !== "right" && (
        <p className="solution">
          <Icon.check /> <Rich text={card.back} />
        </p>
      )}
      <div className="row">
        {result === "wrong" && !!text.trim() && (
          <button type="button" className="btn" onClick={() => onDone(true)}>
            War richtig
          </button>
        )}
        <button className="btn primary wide">{result ? "Weiter" : text.trim() ? "Prüfen" : "Weiß ich nicht"}</button>
      </div>
    </form>
  );
}

/** Tiles to match. A card counts as known if it was matched without a mistake. */
function Pairs({ cards, onDone }: { cards: Card[]; onDone: (r: [string, boolean][]) => Promise<void> }) {
  const tiles = useMemo(
    () => shuffle(cards.flatMap((c) => [{ id: c.id, side: "front" as const, text: c.front }, { id: c.id, side: "back" as const, text: c.back }])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [picked, setPicked] = useState<number | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [bad, setBad] = useState<number[]>([]);
  const missed = useRef(new Set<string>());
  const pick = (i: number) => {
    if (bad.length) return;
    if (picked === null || picked === i) return setPicked(picked === i ? null : i);
    const [a, b] = [tiles[picked], tiles[i]];
    if (a.side === b.side) return setPicked(i);
    setPicked(null);
    if (a.id !== b.id) {
      missed.current.add(a.id).add(b.id);
      setBad([picked, i]);
      return void setTimeout(() => setBad([]), 550);
    }
    const next = new Set(gone).add(a.id);
    setGone(next);
    if (next.size === cards.length) setTimeout(() => void onDone(cards.map((c) => [c.id, !missed.current.has(c.id)])), 450);
  };
  return (
    <div className="pairs">
      {tiles.map((t, i) => (
        <button key={t.id + t.side} className={(gone.has(t.id) ? "gone" : bad.includes(i) ? "bad" : picked === i ? "picked" : "") + (t.side === "back" ? " back" : "")} disabled={gone.has(t.id)} aria-pressed={picked === i} onClick={() => pick(i)}>
          <Rich text={t.text} size={16} max={130} />
        </button>
      ))}
    </div>
  );
}
