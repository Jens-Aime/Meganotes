import { useEffect, useRef, useState } from "react";
import type { Page } from "../model/types";
import { Thumb } from "../ui/Thumb";
import { Icon } from "../ui/icons";
import { Menu, type MenuItem } from "../ui/Menu";

export interface PageActions {
  add: (after: number) => void;
  duplicate: (i: number) => void;
  remove: (i: number) => void;
  move: (i: number, dir: -1 | 1) => void;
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
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const items = (i: number): MenuItem[] => [
    { label: "Seite danach einfügen", icon: <Icon.plus />, onClick: () => actions.add(i) },
    { label: "Duplizieren", icon: <Icon.copy />, onClick: () => actions.duplicate(i) },
    ...(i > 0 ? [{ label: "Nach oben", onClick: () => actions.move(i, -1) }] : []),
    ...(i < pages.length - 1 ? [{ label: "Nach unten", onClick: () => actions.move(i, 1) }] : []),
    { label: "Löschen", icon: <Icon.trash />, danger: true, onClick: () => actions.remove(i) },
  ];

  return (
    <aside className="page-sidebar">
      <div className="page-list">
        {pages.map((p, i) => (
          <div key={p.id} ref={i === current ? activeRef : undefined} className={"page-item" + (i === current ? " active" : "")}>
            <button className="page-item-btn" onClick={() => onSelect(i)} aria-label={`Seite ${i + 1}`}>
              <Thumb page={p} width={112} className="page-thumb" />
            </button>
            <span className="page-num">{i + 1}</span>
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
