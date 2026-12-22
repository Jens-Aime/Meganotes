import { useEffect, useMemo, useState } from "react";
import type { Card } from "../model/types";
import { addCards, deleteCard, intervalText, listCards, review, saveCard, type Grade } from "../model/cards";
import { onRemoteChanges } from "../model/db";
import { Dialog } from "./Menu";
import { Icon } from "./icons";

const GRADES: { g: Grade; label: string }[] = [
  { g: "again", label: "Nochmal" },
  { g: "hard", label: "Schwer" },
  { g: "good", label: "Gut" },
  { g: "easy", label: "Leicht" },
];

function Picture({ blob, cover, open }: { blob: Blob; cover?: Card["cover"]; open?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  if (!url) return null;
  return (
    <span className={"picture" + (open ? " open" : "")}>
      <img src={url} alt="Ausschnitt aus dem Heft" />
      {cover?.map(([x, y, w, h], i) => <i key={i} style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }} />)}
    </span>
  );
}

function Side({ card, side, open }: { card: Pick<Card, "front" | "back" | "image" | "imageSide" | "cover">; side: "front" | "back"; open?: boolean }) {
  return (
    <>
      {card.image && (card.imageSide ?? "front") === side && <Picture blob={card.image} cover={card.cover} open={open} />}
      {card[side] && <p>{card[side]}</p>}
    </>
  );
}

/** Learn and manage flashcards of one notebook (or of all). */
export function CardsDialog({ notebookId, notebookIds, title, onClose }: { notebookId?: string; notebookIds?: string[]; title: string; onClose: () => void }) {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [queue, setQueue] = useState<string[] | null>(null);
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Card | "new" | null>(null);
  const reload = () => listCards(notebookId).then((c) => setCards(notebookIds ? c.filter((x) => notebookIds.includes(x.notebookId)) : c));
  useEffect(() => {
    void reload();
    return onRemoteChanges((c) => c.some((x) => x.store === "cards") && void reload());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebookId]);

  const due = useMemo(() => (cards ?? []).filter((c) => c.due <= Date.now()), [cards]);
  const card = queue?.length ? cards?.find((c) => c.id === queue[0]) : undefined;

  const grade = async (g: Grade) => {
    const next = review(card!, g);
    await saveCard(next);
    setCards((cs) => cs!.map((c) => (c.id === next.id ? next : c)));
    setOpen(false);
    setQueue((q) => (g === "again" ? [...q!.slice(1), q![0]] : q!.slice(1)));
  };

  if (edit) {
    return (
      <CardEditor
        initial={edit === "new" ? undefined : edit}
        onClose={() => setEdit(null)}
        onSave={async (v) => {
          if (edit === "new") await addCards(notebookId!, [v]);
          else await saveCard({ ...edit, ...v });
          setEdit(null);
          await reload();
        }}
      />
    );
  }

  if (queue) {
    return (
      <Dialog title={queue.length ? `Noch ${queue.length}` : "Geschafft"} onClose={() => setQueue(null)}>
        {card ? (
          <div className="learn">
            <div className="card-face">
              <Side card={card} side="front" open={open} />
              {open && !!(card.back || card.imageSide === "back") && (
                <div className="card-back">
                  <Side card={card} side="back" />
                </div>
              )}
            </div>
            {open ? (
              <div className="grades">
                {GRADES.map(({ g, label }) => (
                  <button key={g} className={`grade ${g}`} onClick={() => void grade(g)}>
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
        ) : (
          <div className="learn">
            <p className="hint">Für heute alles gelernt.</p>
            <button className="btn primary wide" onClick={() => setQueue(null)}>
              Fertig
            </button>
          </div>
        )}
      </Dialog>
    );
  }

  return (
    <Dialog title={title} onClose={onClose} cancel={false} footer={<button className="link" onClick={onClose}>Fertig</button>}>
      {cards && (
        <>
          <div className="row cards-top">
            <button
              className="btn primary"
              disabled={!cards.length}
              onClick={() => {
                const pick = due.length ? due : cards;
                setOpen(false);
                setQueue([...pick].sort((a, b) => a.due - b.due).map((c) => c.id));
              }}
            >
              <Icon.cards /> {due.length ? `${due.length} lernen` : "Trotzdem wiederholen"}
            </button>
            {notebookId && (
              <button className="btn" onClick={() => setEdit("new")}>
                <Icon.plus /> Neue Karte
              </button>
            )}
          </div>
          {cards.length === 0 ? (
            <p className="hint">
              Noch keine Karten.
            </p>
          ) : (
            <ul className="card-list">
              {cards.map((c) => (
                <li key={c.id}>
                  <button onClick={() => setEdit(c)}>
                    <b>{c.front || (c.cover ? "Lückenkarte" : "Bild aus dem Heft")}</b>
                    {!c.cover && <span>{c.back || "Bild aus dem Heft"}</span>}
                  </button>
                  <i>{c.due <= Date.now() ? "fällig" : new Date(c.due).toLocaleDateString("de-DE", { day: "numeric", month: "short" })}</i>
                  <button
                    className="icon-btn small"
                    aria-label="Karte löschen"
                    onClick={async () => {
                      if (!confirm("Diese Karte löschen?")) return;
                      await deleteCard(c.id);
                      await reload();
                    }}
                  >
                    <Icon.trash />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Dialog>
  );
}

type Draft = Pick<Card, "front" | "back" | "image" | "imageSide" | "cover">;

export function CardEditor({ initial, onSave, onClose }: { initial?: Draft; onSave: (d: Draft) => Promise<void>; onClose: () => void }) {
  const [front, setFront] = useState(initial?.front ?? "");
  const [back, setBack] = useState(initial?.back ?? "");
  const [side, setSide] = useState(initial?.imageSide ?? "front");
  const image = initial?.image;
  const cover = initial?.cover;
  const ready = !!cover || !!(front.trim() || (image && side === "front")) && !!(back.trim() || (image && side === "back"));
  return (
    <Dialog
      title="Karteikarte"
      onClose={onClose}
      footer={
        <button
          className="link strong"
          disabled={!ready}
          onClick={() => void onSave({ front: front.trim(), back: back.trim(), ...(image ? { image, imageSide: side } : {}) })}
        >
          Sichern
        </button>
      }
    >
      <div className="card-edit">
        {image && (
          <>
            <div className="card-face">
              <Picture blob={image} cover={cover} open />
            </div>
            {!cover && <div className="seg">
              <button className={"seg-btn" + (side === "front" ? " active" : "")} onClick={() => setSide("front")}>
                Bild ist die Frage
              </button>
              <button className={"seg-btn" + (side === "back" ? " active" : "")} onClick={() => setSide("back")}>
                Bild ist die Antwort
              </button>
            </div>}
          </>
        )}
        <label>
          Vorderseite
          <textarea rows={3} value={front} onChange={(e) => setFront(e.target.value)} placeholder="Frage oder Begriff" />
        </label>
        <label>
          Rückseite
          <textarea rows={3} value={back} onChange={(e) => setBack(e.target.value)} placeholder="Antwort" />
        </label>
      </div>
    </Dialog>
  );
}
