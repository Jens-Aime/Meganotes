import { useEffect, useRef, useState } from "react";
import type { Page } from "../model/types";
import { Thumb } from "../ui/Thumb";
import { Icon } from "../ui/icons";
import { Menu, type MenuItem } from "../ui/Menu";

export interface PageActions {
  add: (after: number) => void;
  duplicate: (i: number) => void;
  remove: (i: number) => void;
  move: (from: number, to: number) => void;
  bookmark: (i: number, name: string | undefined) => void;
}

export function PageSidebar({
  pages,
  current,
  onSelect,
  actions,
}: {
  pages: Page[];
  current: number;
  onSelect: (i: number) => void;
  actions: PageActions;
}) {
  const activeRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ rect: DOMRect; i: number } | null>(null);
  const [onlyMarked, setOnlyMarked] = useState(false);
  const marked = pages.filter((p) => p.bookmark !== undefined).length;
  const filtered = onlyMarked && marked > 0;
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const items = (i: number): MenuItem[] => [
    { label: "Seite danach einfügen", icon: <Icon.plus />, onClick: () => actions.add(i) },
    { label: "Duplizieren", icon: <Icon.copy />, onClick: () => actions.duplicate(i) },
    {
      label: pages[i].bookmark === undefined ? "Lesezeichen setzen" : "Lesezeichen umbenennen",
      icon: <Icon.bookmark />,
      onClick: () => {
        const name = prompt("Name des Lesezeichens (darf leer bleiben)", pages[i].bookmark ?? "");
        if (name !== null) actions.bookmark(i, name.trim());
      },
    },
    ...(pages[i].bookmark !== undefined ? [{ label: "Lesezeichen entfernen", onClick: () => actions.bookmark(i, undefined) }] : []),
    ...(i > 0 ? [{ label: "Nach oben", onClick: () => actions.move(i, i - 1) }] : []),
    ...(i < pages.length - 1 ? [{ label: "Nach unten", onClick: () => actions.move(i, i + 1) }] : []),
    ...(pages.length > 2
      ? [
          {
            label: "Verschieben zu Seite …",
            onClick: () => {
              const to = parseInt(prompt(`An welche Stelle? (1 bis ${pages.length})`, String(i + 1)) ?? "", 10);
              if (to >= 1) actions.move(i, Math.min(pages.length, to) - 1);
            },
          },
        ]
      : []),
    { label: "Löschen", icon: <Icon.trash />, danger: true, onClick: () => actions.remove(i) },
  ];

  return (
    <aside className="page-sidebar">
      {marked > 0 && (
        <div className="seg side-tabs">
          <button className={"seg-btn" + (filtered ? "" : " active")} onClick={() => setOnlyMarked(false)}>
            Alle
          </button>
          <button className={"seg-btn" + (filtered ? " active" : "")} onClick={() => setOnlyMarked(true)} aria-label="Nur Lesezeichen">
            <Icon.bookmark /> {marked}
          </button>
        </div>
      )}
      <div className="page-list">
        {pages.map((p, i) => filtered && p.bookmark === undefined ? null : (
          <div key={p.id} ref={i === current ? activeRef : undefined} className={"page-item" + (i === current ? " active" : "")}>
            <button className="page-item-btn" onClick={() => onSelect(i)} aria-label={`Seite ${i + 1}`}>
              <Thumb page={p} width={112} className="page-thumb" />
            </button>
            {p.bookmark !== undefined && (
              <span className="page-flag">
                <Icon.bookmark />
              </span>
            )}
            <span className="page-num">
              {i + 1}
              {p.bookmark && <b className="page-mark-name">{p.bookmark}</b>}
            </span>
            {i === current && (
              <button
                className="page-more"
                aria-label={`Optionen für Seite ${i + 1}`}
                onClick={(e) => setMenu({ rect: e.currentTarget.getBoundingClientRect(), i })}
              >
                <Icon.more />
              </button>
            )}
          </div>
        ))}
      </div>
      <button className="btn sidebar-add" onClick={() => actions.add(pages.length - 1)}>
        <Icon.plus /> Seite
      </button>
      {menu && <Menu anchor={menu.rect} items={items(menu.i)} onClose={() => setMenu(null)} />}
    </aside>
  );
}
