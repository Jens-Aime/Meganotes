import { useEffect, useMemo, useRef, useState } from "react";
import { changeCard, review } from "../model/cards";
import { look, type Quiz } from "../model/feed";
import type { Post } from "../model/friends";
import { logSession } from "../model/log";
import { shuffle } from "../model/quiz";
import { useClock } from "../model/timer";
import type { Card, Notebook } from "../model/types";
import { Side } from "./CardSide";
import { Ring } from "./Clock";
import { Avatar } from "./Friends";
import { Icon } from "./icons";
import { Hint } from "./SignPicker";

export type FriendCard = Quiz & { from: string; address: string; title: string };
interface Reel {
  key: string;
  card: Card;
  /** one's own card moves in its box, a friend's is only for trying */
  own: boolean;
  title: string;
  color: string;
  friend?: { name: string; address: string };
}
const COLORS = ["#4a5bd4", "#3f8f6b", "#c0504d", "#7a4f9a", "#d0721f", "#2f7f9e"];
/** One sitting: enough to get somewhere, and then it is over. */
const SITTING = 20;

/** Own cards that are due (or some to refresh) with a few questions of friends in between. */
export async function reelsOf(cards: Card[], posts: Post[]): Promise<{ own: Card[]; quizzes: FriendCard[] }> {
  const now = Date.now();
  const due = cards.filter((c) => c.due <= now).sort((a, b) => a.due - b.due);
  const own = [...due, ...shuffle(cards.filter((c) => c.due > now))].slice(0, due.length ? Math.max(12, Math.min(SITTING, due.length)) : 12);
  // nobody waits for a slow connection
  const soon = <T,>(work: Promise<T>, otherwise: T) => Promise.race([work, new Promise<T>((ok) => setTimeout(() => ok(otherwise), 2500))]);
  const theirs = await Promise.all(
    posts
      .filter((p) => p.from && p.cards)
      .slice(0, 6)
      .map((p) => soon(look(p).then((x) => (x?.cards ?? []).map((c): FriendCard => ({ ...c, from: p.name, address: p.from!, title: p.title })), () => []), [])),
  );
  return { own, quizzes: shuffle(theirs.flat()).slice(0, own.length ? Math.max(3, Math.ceil(own.length / 4)) : 12) };
}

/** Flashcards one below the other, a full screen each: swipe up for the next, tap for the answer. */
export function Reels({ own, quizzes, notebooks = [], onClose }: { own: Card[]; quizzes: FriendCard[]; notebooks?: Notebook[]; onClose: () => void }) {
  const first = useMemo(() => {
    const books = new Map(notebooks.map((n) => [n.id, n]));
    const mine = own.map((card): Reel => ({ key: card.id, card, own: true, title: books.get(card.notebookId)?.title ?? "", color: books.get(card.notebookId)?.cover ?? COLORS[0] }));
    const theirs = quizzes.map((q, i): Reel => ({ key: `q${i}`, own: false, title: q.title, color: COLORS[i % COLORS.length], friend: { name: q.from, address: q.address }, card: { id: `q${i}`, notebookId: "", front: q.front, back: q.back, hint: q.hint, createdAt: 0, due: 0, interval: 0, ease: 2.5, reps: 0 } }));
    if (!mine.length) return theirs;
    const step = Math.max(2, Math.ceil(mine.length / (theirs.length + 1)));
    return mine.flatMap((m, i) => [m, ...((i + 1) % step === 0 && theirs.length ? [theirs.shift()!] : [])]).concat(theirs);
    // one sitting stays as it began
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [reels, setReels] = useState(first);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [answers, setAnswers] = useState<Map<string, boolean>>(new Map());
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // the button that opened this must not hear the keys any more
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  const { timer } = useClock();
  const clock = useRef(!!timer);
  clock.current ||= !!timer;
  const began = useRef({ at: Date.now(), last: Date.now(), ms: 0, n: 0 });

  const to = (i: number) => box.current?.children[i]?.scrollIntoView({ behavior: "smooth" });
  const show = (r: Reel) => setOpen((s) => new Set(s).add(r.key));
  const answer = (r: Reel, i: number, known: boolean) => {
    if (answers.has(r.key)) return;
    const b = began.current;
    b.ms += Math.min(60_000, Date.now() - b.last);
    b.last = Date.now();
    b.n++;
    setAnswers((m) => new Map(m).set(r.key, known));
    // forgotten: once more at the end
    if (!known) setReels((l) => [...l, { ...r, key: r.key + "+" }]);
    // a card that isn't due yet only moves if it was forgotten
    if (r.own && (!known || r.card.due <= Date.now()) && !r.key.endsWith("+")) {
      const { due, interval, ease, reps } = review(r.card, known ? "good" : "again");
      void changeCard(r.card.id, { due, interval, ease, reps });
    }
    setTimeout(() => to(i + 1), 260);
  };
  useEffect(
    () => () => {
      const b = began.current;
      if (b.n) void logSession({ kind: "cards", at: b.at, ms: clock.current ? 0 : b.ms, n: b.n });
      b.n = 0;
    },
    [],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const r = reels[at];
      if (e.key === "Escape") return onClose();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") return void (e.preventDefault(), to(at + (e.key === "ArrowDown" ? 1 : -1)));
      if (!r || (e.target as HTMLElement).closest("button")) return;
      if (e.key === " " || e.key === "Enter") (e.preventDefault(), show(r));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const right = [...answers].filter(([k, ok]) => ok && !k.endsWith("+")).length;
  const asked = [...answers.keys()].filter((k) => !k.endsWith("+")).length;
  return (
    <div className="reels" role="dialog" aria-label="Lern-Feed" tabIndex={-1} ref={root}>
      <div className="reels-top">
        <button className="icon-btn" aria-label="Schließen" onClick={onClose}>
          <Icon.close />
        </button>
        <span className="reels-bar" aria-hidden="true">
          <i style={{ width: `${(100 * Math.min(at, reels.length)) / reels.length}%` }} />
        </span>
        <small>{Math.min(at + 1, reels.length)} / {reels.length}</small>
      </div>
      <div className="reels-list" ref={box} onScroll={(e) => setAt(Math.round(e.currentTarget.scrollTop / e.currentTarget.clientHeight))}>
        {reels.map((r, i) => {
          const isOpen = open.has(r.key);
          const known = answers.get(r.key);
          return (
            <section key={r.key} className="reel" style={{ "--tint": r.color } as React.CSSProperties} aria-label={`Karte ${i + 1}`} inert={Math.abs(i - at) > 1}>
              <header>
                {r.friend && <Avatar {...r.friend} />}
                <span>
                  {r.friend && <b>{r.friend.name}</b>}
                  <small>{r.title}</small>
                </span>
              </header>
              <div className={"reel-card" + (isOpen ? " open" : "")} onClick={() => show(r)}>
                <Side card={r.card} side="front" open={isOpen} />
                {isOpen && (r.card.back || r.card.imageSide === "back") && (
                  <div className="card-back">
                    <Side card={r.card} side="back" />
                  </div>
                )}
                {isOpen && r.card.hint && <Hint hint={r.card.hint} />}
              </div>
              <footer>
                {!isOpen ? (
                  <button className="btn big" onClick={() => show(r)}>
                    <Icon.eye /> Antwort
                  </button>
                ) : (
                  <>
                    <button className={"btn big no" + (known === false ? " on" : "")} disabled={known !== undefined} onClick={() => answer(r, i, false)}>
                      <Icon.undo /> Nochmal
                    </button>
                    <button className={"btn big yes" + (known ? " on" : "")} disabled={known !== undefined} onClick={() => answer(r, i, true)}>
                      <Icon.check /> Gewusst
                    </button>
                  </>
                )}
              </footer>
            </section>
          );
        })}
        <section className="reel end" aria-label="Geschafft">
          <Ring value={asked ? right / asked : 0} size={170} width={13}>
            <span className="today-face">
              <b>{right}</b>
              <span>/ {asked}</span>
            </span>
          </Ring>
          <button className="btn big primary" onClick={onClose}>
            Fertig
          </button>
        </section>
      </div>
    </div>
  );
}
