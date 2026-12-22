import { useEffect, useRef, useState } from "react";
import type { Notebook, Page } from "../model/types";
import { type Binned, emptyBin, listBin, listNotebooks, TRASH_DAYS } from "../model/db";
import { Thumb } from "../ui/Thumb";
import { Icon } from "../ui/icons";
import { Menu, type MenuItem } from "../ui/Menu";
import { sure } from "../ui/ask";

export interface PageGridActions {
  sharePdf: (idx: number[]) => void;
  shareImages: (idx: number[]) => void;
  duplicate: (idx: number[]) => Promise<void>;
  turn: (idx: number[]) => void;
  remove: (idx: number[]) => Promise<void>;
  /** put the pages in front of page `before` (pages.length = at the end) */
  move: (idx: number[], before: number) => void;
  copyTo: (idx: number[], nb: Notebook) => Promise<void>;
  /** brings a deleted page back and says where it is now */
  unbin: (b: Binned) => Promise<number>;
}

/** All pages at a glance, with actions for several at once. */
export function PageGrid({
  notebookId,
  pages,
  current,
  startSelecting,
  onOpen,
  onClose,
  actions,
}: {
  notebookId: string;
  pages: Page[];
  current: number;
  startSelecting: boolean;
  onOpen: (i: number) => void;
  onClose: () => void;
  actions: PageGridActions;
}) {
  const [selecting, setSelecting] = useState(startSelecting);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState(false);
  const [menu, setMenu] = useState<{ rect: DOMRect; items: MenuItem[] } | null>(null);
  const [bin, setBin] = useState<Binned[]>([]);
  useEffect(() => {
    let alive = true;
    void listBin(notebookId).then((b) => alive && setBin(b), () => {});
    return () => void (alive = false);
  }, [notebookId, pages]);
  const currentRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: "center" });
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const idx = pages.flatMap((p, i) => (picked.has(p.id) ? [i] : []));
  const none = !idx.length;
  const done = () => {
    setPicked(new Set());
    setMoving(false);
  };
  const tap = (i: number) => {
    if (moving) {
      actions.move(idx, i);
      return done();
    }
    if (!selecting) return onOpen(i);
    const s = new Set(picked);
    if (!s.delete(pages[i].id)) s.add(pages[i].id);
    setPicked(s);
  };
  const copyMenu = async (rect: DOMRect) => {
    const others = (await listNotebooks()).filter((n) => n.id !== notebookId && !n.trashedAt);
    setMenu({
      rect,
      items: others.length
        ? others.slice(0, 40).map((n) => ({ label: n.title, onClick: () => void actions.copyTo(idx, n).then(done) }))
        : [{ label: "Es gibt noch kein anderes Heft", onClick: () => {} }],
    });
  };

  return (
    <div className="grid-view" role="dialog" aria-label="Alle Seiten">
      <header className="grid-head">
        <button className="link" onClick={onClose}>
          Schließen
        </button>
        <h2>{moving ? "Vor welche Seite?" : selecting ? `${idx.length} ausgewählt` : `${pages.length} ${pages.length === 1 ? "Seite" : "Seiten"}`}</h2>
        <div>
          {selecting && !moving && (
            <button className="link" onClick={() => setPicked(idx.length === pages.length ? new Set() : new Set(pages.map((p) => p.id)))}>
              {idx.length === pages.length ? "Keine" : "Alle"}
            </button>
          )}
          <button
            className="link"
            onClick={() => {
              if (moving) return setMoving(false);
              setSelecting(!selecting);
              done();
            }}
          >
            {moving ? "Abbrechen" : selecting ? "Fertig" : "Auswählen"}
          </button>
        </div>
      </header>
      <div className="grid-pages">
        {pages.map((p, i) => (
          <button
            key={p.id}
            ref={i === current ? currentRef : undefined}
            className={"grid-page" + (picked.has(p.id) ? " picked" : "") + (i === current ? " active" : "") + (moving ? " target" : "")}
            onClick={() => tap(i)}
            aria-label={`Seite ${i + 1}`}
            aria-pressed={selecting ? picked.has(p.id) : undefined}
          >
            <Thumb page={p} width={150} className="page-thumb" />
            {selecting && !moving && <i className="grid-check">{picked.has(p.id) ? "✓" : ""}</i>}
            <span>
              {i + 1}
              {p.bookmark !== undefined && <Icon.bookmark />}
              {p.bookmark}
            </span>
          </button>
        ))}
        {moving && (
          <button className="grid-page grid-end" onClick={() => tap(pages.length)}>
            Ans Ende
          </button>
        )}
        {!moving && bin.length > 0 && <h3>Gelöscht</h3>}
        {!moving &&
          bin.map((b) => (
            <button
              key={b.id}
              className="grid-page binned"
              aria-label={`Gelöschte Seite ${b.index + 1}`}
              onClick={(e) =>
                setMenu({
                  rect: e.currentTarget.getBoundingClientRect(),
                  items: [
                    { label: "Wiederherstellen", icon: <Icon.undo />, onClick: () => void actions.unbin(b).then((at) => setTimeout(() => document.querySelectorAll(".grid-page")[at]?.scrollIntoView({ block: "center" }), 60)) },
                    { label: "Endgültig löschen", icon: <Icon.trash />, danger: true, onClick: async () => (await sure("Diese Seite endgültig löschen?", "Löschen")) && emptyBin([b.id]).then(() => setBin((l) => l.filter((x) => x.id !== b.id))) },
                  ],
                })
              }
            >
              <Thumb page={b.page} width={150} className="page-thumb" />
              <span>noch {Math.max(1, Math.ceil(TRASH_DAYS - (Date.now() - b.at) / 86400000))} Tage</span>
            </button>
          ))}
      </div>
      {selecting && !moving && (
        <footer className="grid-bar">
          <button
            disabled={none}
            onClick={(e) =>
              setMenu({
                rect: e.currentTarget.getBoundingClientRect(),
                items: [
                  { label: "Als PDF", icon: <Icon.file />, onClick: () => actions.sharePdf(idx) },
                  { label: idx.length === 1 ? "Als Bild" : "Als Bilder", icon: <Icon.image />, onClick: () => actions.shareImages(idx) },
                ],
              })
            }
          >
            <Icon.share /> Teilen
          </button>
          <button disabled={none || idx.length === pages.length} onClick={() => setMoving(true)}>
            <Icon.pages /> Verschieben
          </button>
          {pages.some((p) => p.pdf) && (
            <button disabled={!idx.some((i) => pages[i]?.pdf)} onClick={() => actions.turn(idx)}>
              <Icon.turn /> Drehen
            </button>
          )}
          <button disabled={none} onClick={() => void actions.duplicate(idx).then(done)}>
            <Icon.copy /> Duplizieren
          </button>
          <button disabled={none} onClick={(e) => void copyMenu(e.currentTarget.getBoundingClientRect())}>
            <Icon.folder /> In anderes Heft
          </button>
          <button className="danger" disabled={none || idx.length === pages.length} onClick={() => void actions.remove(idx).then(done)}>
            <Icon.trash /> Löschen
          </button>
        </footer>
      )}
      {menu && <Menu anchor={menu.rect} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}
