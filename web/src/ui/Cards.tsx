import { FormulaDialog } from "../editor/FormulaDialog";
import { hasMath, Rich } from "./Formula";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Card } from "../model/types";
import { addCards, deleteCard, listCards, changeCard } from "../model/cards";
import { onRemoteChanges } from "../model/db";
import { listText, parseList } from "../model/quiz";
import { languageOf, setLanguage } from "../model/voice";
import { Picture } from "./CardSide";
import { Dialog, Menu } from "./Menu";
import { enough, Round, type Way } from "./Round";
import { Icon } from "./icons";
import { SignPicker } from "./SignPicker";
import { sure } from "./ask";

/** Learn and manage flashcards of one notebook (or of all). */
export function CardsDialog({ notebookId, notebookIds, title, onClose }: { notebookId?: string; notebookIds?: string[]; title: string; onClose: () => void }) {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [round, setRound] = useState<{ way: Way; cards: Card[] } | null>(null);
  const [turned, setTurned] = useState(false);
  const [list, setList] = useState<string | null>(null);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const [edit, setEdit] = useState<Card | "new" | null>(null);
  const reload = () => listCards(notebookId).then((c) => setCards(notebookIds ? c.filter((x) => notebookIds.includes(x.notebookId)) : c));
  useEffect(() => {
    void reload();
    return onRemoteChanges((c) => c.some((x) => x.store === "cards") && void reload());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebookId]);

  const due = useMemo(() => (cards ?? []).filter((c) => c.due <= Date.now()), [cards]);
  if (edit) {
    return (
      <CardEditor
        initial={edit === "new" ? undefined : edit}
        onClose={() => setEdit(null)}
        onSave={async (v) => {
          if (edit === "new") await addCards(notebookId!, [v]);
          else await changeCard(edit.id, v);
          setEdit(null);
          await reload();
        }}
      />
    );
  }

  if (round && cards) {
    return <Round {...round} all={cards} turned={turned} onClose={() => (setRound(null), void reload())} />;
  }

  if (list !== null) {
    const found = parseList(list);
    return (
      <Dialog
        title="Liste einfügen"
        onClose={() => setList(null)}
        footer={
          <button className="link strong" disabled={!found.length} onClick={() => void addCards(notebookId!, found).then(reload).then(() => setList(null))}>
            {found.length ? `${found.length} sichern` : "Sichern"}
          </button>
        }
      >
        <textarea className="read-text" rows={10} autoFocus aria-label="Liste" placeholder={"dog; Hund\ncat; Katze"} value={list} onChange={(e) => setList(e.target.value)} />
        {found.length > 0 && (
          <ul className="card-list">
            {found.slice(0, 3).map((c, i) => (
              <li key={i}>
                <span className="list-pair">
                  <b><Rich text={c.front} size={16} max={240} /></b>
                  <span><Rich text={c.back} size={15} max={240} /></span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    );
  }

  // what is due; if nothing is, everything
  const pick = [...(due.length ? due : (cards ?? []))].sort((a, b) => a.due - b.due);
  const ways: { way: Way; label: string; icon: () => ReactNode }[] = [
    { way: "choose", label: "Auswählen", icon: Icon.check },
    { way: "type", label: "Schreiben", icon: Icon.pen },
    { way: "pairs", label: "Zuordnen", icon: Icon.link },
  ];
  /** too few due ones for a game: take all */
  const cardsFor = (way: Way) => (enough(way, pick) ? pick : (cards ?? []));
  const both = cards?.some((c) => c.front && c.back && !c.image && !c.cover);

  const spoken = [...new Set((cards ?? []).map((c) => c.notebookId))].flatMap((d) => (["front", "back"] as const).filter((s) => languageOf(d, s)).map((s) => [d, s] as const));

  return (
    <Dialog title={title} onClose={onClose} cancel={false} footer={<button className="link" onClick={onClose}>Fertig</button>}>
      {cards && (
        <>
          <div className="row cards-top">
            {cards.length > 0 && (
              <button className="btn primary" onClick={() => setRound({ way: "flip", cards: pick })}>
                <Icon.cards /> {due.length ? `${due.length} lernen` : "Trotzdem wiederholen"}
              </button>
            )}
            {notebookId && (
              <button className="btn" onClick={() => setEdit("new")}>
                <Icon.plus /> Neue Karte
              </button>
            )}
            <button className="icon-btn" aria-label="Mehr zu den Karten" onClick={(e) => setMenu(e.currentTarget.getBoundingClientRect())}>
              <Icon.more />
            </button>
          </div>
          {ways.some((w) => enough(w.way, cards)) && (
            <div className="card-ways">
              {ways.map(({ way, label, icon: I }) => (
                <button key={way} className="btn" disabled={!enough(way, cards)} onClick={() => setRound({ way, cards: cardsFor(way) })}>
                  <I /> {label}
                </button>
              ))}
            </div>
          )}
          {menu && (
            <Menu
              anchor={menu}
              onClose={() => setMenu(null)}
              items={[
                ...(both ? [{ label: "Rückseite zuerst", checked: turned, onClick: () => setTurned(!turned) }] : []),
                ...(spoken.length ? [{ label: "Sprache beim Vorlesen ändern", icon: <Icon.speaker />, onClick: () => spoken.forEach(([d, s]) => setLanguage(d, s, null)) }] : []),
                ...(notebookId ? [{ label: "Liste einfügen", icon: <Icon.paste />, onClick: () => setList("") }] : []),
                ...(both ? [{ label: "Als Liste kopieren", icon: <Icon.copy />, onClick: () => void navigator.clipboard?.writeText(listText(cards)) }] : []),
              ]}
            />
          )}
          {cards.length === 0 ? (
            <p className="hint">
              Noch keine Karten.
            </p>
          ) : (
            <ul className="card-list">
              {cards.map((c) => (
                <li key={c.id}>
                  <button onClick={() => setEdit(c)}>
                    <b><Rich text={c.front || (c.cover ? "Lückenkarte" : "Bild aus dem Heft")} size={16} max={300} /></b>
                    {!c.cover && <span><Rich text={c.back || "Bild aus dem Heft"} size={15} max={300} /></span>}
                  </button>
                  <i>{c.due <= Date.now() ? "fällig" : new Date(c.due).toLocaleDateString("de-DE", { day: "numeric", month: "short" })}</i>
                  <button
                    className="icon-btn small"
                    aria-label="Karte löschen"
                    onClick={async () => {
                      if (!(await sure("Diese Karte löschen?", "Löschen"))) return;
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

function SideText({ name, value, set, placeholder, busy }: { name: string; value: string; set: (s: string) => void; placeholder: string; busy: (b: boolean) => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const close = () => {
    setAt(null);
    setTimeout(() => busy(false));
  };
  return (
    <div className="side-text">
      <label>
        {name}
        <textarea ref={field} rows={3} value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} />
      </label>
      <button
        type="button"
        className="icon-btn small"
        aria-label={`Formel auf die ${name}`}
        onClick={() => {
          busy(true);
          setAt(field.current!.selectionStart);
        }}
      >
        <Icon.formula />
      </button>
      {hasMath(value) && (
        <div className="side-shown">
          <Rich text={value} />
        </div>
      )}
      {at !== null && (
        <FormulaDialog
          value=""
          onClose={close}
          onDone={(f) => {
            close();
            const [a, b] = [value.slice(0, at), value.slice(at)];
            const [gap, space] = [a && !/\s$/.test(a) ? " " : "", b && !/^[\s.,;:!?]/.test(b) ? " " : ""];
            set(a + gap + "$" + f + "$" + space + b);
          }}
        />
      )}
    </div>
  );
}

type Draft = Pick<Card, "front" | "back" | "image" | "imageSide" | "cover" | "hint">;

/** Signs and words of a hint, which are edited apart. */
export const readHint = (h = ""): [string, string] => {
  const [first, ...rest] = h.split("\n");
  return /[\p{L}\d]/u.test(first) ? ["", h] : [first, rest.join("\n")];
};
export const writeHint = (s: string, words: string) => [s, words.trim()].filter(Boolean).join("\n");

export function CardEditor({ initial, onSave, onClose }: { initial?: Draft; onSave: (d: Draft) => Promise<void>; onClose: () => void }) {
  const [front, setFront] = useState(initial?.front ?? "");
  const [back, setBack] = useState(initial?.back ?? "");
  const [side, setSide] = useState(initial?.imageSide ?? "front");
  /** a formula is being written on top: Escape closes only that */
  const [writing, setWriting] = useState(false);
  const [[sign, words], setHint] = useState(() => readHint(initial?.hint));
  const [picking, setPicking] = useState(false);
  const image = initial?.image;
  const cover = initial?.cover;
  const ready = !!cover || !!(front.trim() || (image && side === "front")) && !!(back.trim() || (image && side === "back"));
  if (picking)
    return (
      <SignPicker
        term={front.trim()}
        onClose={() => setPicking(false)}
        onPick={(x) => (setHint([x.s, words.trim() ? words : x.name]), setPicking(false))}
        onRemove={sign ? () => (setHint(["", words]), setPicking(false)) : undefined}
      />
    );
  return (
    <Dialog
      title="Karteikarte"
      onClose={() => !writing && onClose()}
      footer={
        <button
          className="link strong"
          disabled={!ready}
          onClick={() => void onSave({ front: front.trim(), back: back.trim(), hint: writeHint(sign, words), ...(image ? { image, imageSide: side } : {}) })}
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
        <SideText name="Vorderseite" value={front} set={setFront} placeholder="Frage oder Begriff" busy={setWriting} />
        <SideText name="Rückseite" value={back} set={setBack} placeholder="Antwort" busy={setWriting} />
        <div className="hint-edit">
          <button type="button" className={"tie-sign" + (sign ? "" : " none")} aria-label="Merkbild" onClick={() => setPicking(true)}>
            {sign || <Icon.plus />}
          </button>
          <label>
            Merkhilfe
            <input className="text-input" maxLength={400} value={words} placeholder="ist wie …" onChange={(e) => setHint([sign, e.target.value])} />
          </label>
        </div>
      </div>
    </Dialog>
  );
}
