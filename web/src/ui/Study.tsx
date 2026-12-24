import { useEffect, useRef, useState, type ReactNode } from "react";
import { addCards, listCards } from "../model/cards";
import { booksOf, findSpots, keepSheet, makeCards, makeSheet, type Found, type Scope } from "../model/gather";
import { useSettings } from "../model/settings";
import type { Notebook } from "../model/types";
import { errorText, hasKey } from "../tutor/ai";
import { useAccount } from "../tutor/account";
import { SignIn } from "../tutor/SignIn";
import { keepMade } from "../model/gather";
import { CardsDialog } from "./Cards";
import { MethodsDialog } from "./Methods";
import { Icon } from "./icons";
import { Dialog } from "./Menu";

type AiKind = "sheet" | "cards" | "tasks" | "test";
const AI: { kind: AiKind; label: string; icon: () => ReactNode }[] = [
  { kind: "sheet", label: "Lernzettel", icon: Icon.file },
  { kind: "cards", label: "Karteikarten", icon: Icon.cards },
  { kind: "tasks", label: "Übungen", icon: Icon.pen },
  { kind: "test", label: "Probeklausur", icon: Icon.clock },
];

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Everything that can be made out of notebooks before an exam. */
export function StudyTools({ scope, title, topics = "", folderId = null, onOpen }: { scope: Scope; title: string; topics?: string; folderId?: string | null; onOpen: (id: string) => void }) {
  const s = useSettings();
  useAccount(); // signing in unlocks the AI
  const [books, setBooks] = useState<Notebook[]>([]);
  const [found, setFound] = useState<Found[] | null>(null);
  const [cards, setCards] = useState<{ all: number; due: number } | null>(null);
  const [learning, setLearning] = useState(false);
  const [methods, setMethods] = useState(false);
  const [busy, setBusy] = useState<{ what: string; done?: number } | null>(null);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [unlock, setUnlock] = useState<AiKind | null>(null);
  const abort = useRef<AbortController | null>(null);
  const key = [...scope.folderIds, "|", ...scope.notebookIds].join();
  const refresh = async () => {
    const b = await booksOf(scope);
    const ids = new Set(b.map((x) => x.id));
    const c = (await listCards()).filter((x) => ids.has(x.notebookId));
    setBooks(b);
    setCards({ all: c.length, due: c.filter((x) => x.due <= Date.now()).length });
    return b;
  };
  useEffect(() => {
    let on = true;
    void refresh().then(async (b) => {
      const f = await findSpots(b);
      if (on) setFound(f);
    });
    return () => {
      on = false;
      abort.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const run = async (what: string, work: () => Promise<void>) => {
    setBusy({ what });
    setNote(null);
    try {
      await work();
    } catch (e) {
      if (!abort.current?.signal.aborted) setNote({ text: errorText(e, s), error: true });
    }
    setBusy(null);
    abort.current = null;
  };
  const marked = (found ?? []).reduce((n, f) => n + f.spots.length, 0);
  const cloze = () =>
    run("cloze", async () => {
      const n = await makeCards(found!);
      await refresh();
      setNote({ text: n ? `${count(n, "neue Karte", "neue Karten")}` : "Zu allem Markierten gibt es schon Karten" });
    });
  const withAi = (kind: AiKind) => {
    if (!hasKey(s)) return setUnlock(kind);
    setUnlock(null);
    const ctl = (abort.current = new AbortController());
    void run(kind, async () => {
      // the AI library is only loaded when it is needed
      const m = await import("../tutor/make");
      const made = await m.make(s, kind, books, topics, (done) => setBusy({ what: kind, done }), ctl.signal);
      if (ctl.signal.aborted) return;
      if (kind === "cards") {
        await addCards(books[0].id, made.cards);
        await refresh();
        return setNote({ text: count(made.cards.length, "neue Karte", "neue Karten") });
      }
      const name = kind === "sheet" ? `Lernzettel ${title}` : kind === "tasks" ? `Übungen ${title}` : `Probeklausur ${title}`;
      onOpen(await keepSheet(kind === "sheet" ? m.summarySheet(made, name) : m.taskSheet(made, name, kind === "test"), name, kind === "sheet" ? "sheet" : "tasks", folderId));
    });
  };
  // unlocked just now: go on
  const open = hasKey(s);
  useEffect(() => {
    if (unlock && open) withAi(unlock);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (learning) return <CardsDialog title={title} notebookIds={books.map((b) => b.id)} onClose={() => (setLearning(false), void refresh())} />;
  if (methods)
    return (
      <MethodsDialog
        topics={topics}
        title={title}
        notebookId={books.length === 1 ? books[0].id : undefined}
        onClose={() => setMethods(false)}
        onDone={async (made) => {
          const id = await keepMade(made, folderId ?? books[0]?.folderId ?? null);
          setMethods(false);
          onOpen(id);
        }}
      />
    );
  const from = found === null ? " " : marked ? count(marked, "Markierung", "Markierungen") : "nichts markiert";
  return (
    <div className="study">
      <div className="study-ways">
        <button className="send-way" disabled={!cards?.all || !!busy} onClick={() => setLearning(true)}>
          <Icon.cards />
          <b>Karten lernen</b>
          <small>{cards ? (cards.due ? `${cards.due} fällig` : count(cards.all, "Karte", "Karten")) : " "}</small>
        </button>
        <button className="send-way" disabled={!marked || !!busy} onClick={() => void run("sheet0", async () => onOpen(await makeSheet(found!, `Lernzettel ${title}`, folderId)))}>
          <Icon.highlighter />
          <b>Lernzettel</b>
          <small>{from}</small>
        </button>
        <button className="send-way" disabled={!marked || !!busy} onClick={() => void cloze()}>
          <Icon.shapes />
          <b>Lückenkarten</b>
          <small>{from}</small>
        </button>
        <button className="send-way" disabled={!!busy} onClick={() => setMethods(true)}>
          <Icon.bulb />
          <b>Methoden</b>
          <small> </small>
        </button>
      </div>
      <div className="study-ai" role="group" aria-label="Mit KI erstellen">
        <span>
          <Icon.tutor /> KI
        </span>
        {AI.map(({ kind, label, icon: I }) => (
          <button key={kind} className={"btn" + (busy?.what === kind ? " busy" : "")} disabled={!!busy || !books.length} onClick={() => withAi(kind)}>
            <I /> {label}
          </button>
        ))}
      </div>
      {busy && (
        <div className="study-busy" role="status">
          <span className="bar">
            <i className={busy.done ? "" : "wait"} style={busy.done ? { width: `${100 * busy.done}%` } : undefined} />
          </span>
          {abort.current && (
            <button className="link" onClick={() => abort.current?.abort()}>
              Abbrechen
            </button>
          )}
        </div>
      )}
      {unlock && !open && (s.provider === "builtin" && s && <Unlock />)}
      {unlock && !open && s.provider !== "builtin" && <p className="hint error">In den Einstellungen fehlt noch dein Schlüssel.</p>}
      {note && (
        <p className={"hint" + (note.error ? " error" : "")} role={note.error ? "alert" : "status"}>
          {note.text}
        </p>
      )}
    </div>
  );
}

function Unlock() {
  const account = useAccount();
  return account.available ? <SignIn /> : <p className="hint error">Die KI ist auf dem Server noch nicht eingerichtet.</p>;
}

export function StudyDialog({ scope, title, folderId, onOpen, onClose }: { scope: Scope; title: string; folderId: string | null; onOpen: (id: string) => void; onClose: () => void }) {
  return (
    <Dialog
      title={title}
      onClose={onClose}
      cancel={false}
      footer={
        <button className="link strong" onClick={onClose}>
          Fertig
        </button>
      }
    >
      <StudyTools scope={scope} title={title} folderId={folderId} onOpen={onOpen} />
    </Dialog>
  );
}
