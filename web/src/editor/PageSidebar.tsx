import { useEffect, useRef, useState } from "react";
import type { Page } from "../model/types";
import { Thumb } from "../ui/Thumb";
import { Icon } from "../ui/icons";
import { Menu, type MenuItem } from "../ui/Menu";
import { pdfOutline } from "../pdf/pdf";
import { askText } from "../ui/ask";

export interface PageActions {
  add: (after: number) => void;
  duplicate: (i: number) => void;
  remove: (i: number) => void;
  move: (from: number, to: number) => void;
  bookmark: (i: number, name: string | undefined) => void;
}

export function PageSidebar({
  pages,
  spare,
  current,
  onSelect,
  onOverview,
  actions,
}: {
  pages: Page[];
  /** the empty page that waits at the end */
  spare: Page | null;
  current: number;
  onSelect: (i: number) => void;
  onOverview: () => void;
  actions: PageActions;
}) {
  const activeRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ rect: DOMRect; i: number } | null>(null);
  const [view, setView] = useState<"all" | "marked" | "outline">("all");
  const marked = pages.filter((p) => p.bookmark !== undefined).length;
  const filtered = view === "marked" && marked > 0;
  const [outline, setOutline] = useState<{ title: string; depth: number; pageId: string }[]>([]);
  const files = [...new Set(pages.flatMap((p) => (p.pdf ? [p.pdf.fileId] : [])))].join();
  useEffect(() => {
    let alive = true;
    void (async () => {
      const out: typeof outline = [];
      for (const id of files ? files.split(",") : []) {
        for (const e of await pdfOutline(id)) {
          const p = pages.find((x) => x.pdf?.fileId === id && x.pdf.pageIndex === e.pageIndex);
          if (p) out.push({ title: e.title, depth: e.depth, pageId: p.id });
        }
      }
      if (alive) setOutline(out);
    })();
    return () => {
      alive = false;
    };
    // the outline only changes with the PDFs, not with every stroke
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, pages.length]);
  const toc = view === "outline" && outline.length > 0;
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const items = (i: number): MenuItem[] => [
    { label: "Seite danach einfügen", icon: <Icon.plus />, onClick: () => actions.add(i) },
    { label: "Duplizieren", icon: <Icon.copy />, onClick: () => actions.duplicate(i) },
    {
      label: pages[i].bookmark === undefined ? "Lesezeichen setzen" : "Lesezeichen umbenennen",
      icon: <Icon.bookmark />,
      onClick: async () => {
        const name = await askText("Lesezeichen", pages[i].bookmark ?? "", { placeholder: "Name" });
        if (name !== null) actions.bookmark(i, name.trim());
      },
    },
    ...(pages[i].bookmark !== undefined ? [{ label: "Lesezeichen entfernen", icon: <Icon.close />, onClick: () => actions.bookmark(i, undefined) }] : []),
    ...(i > 0 ? [{ label: "Nach oben", icon: <i className="menu-up"><Icon.back /></i>, onClick: () => actions.move(i, i - 1) }] : []),
    ...(i < pages.length - 1 ? [{ label: "Nach unten", icon: <i className="menu-down"><Icon.back /></i>, onClick: () => actions.move(i, i + 1) }] : []),
    ...(pages.length > 2
      ? [
          {
            label: "Verschieben zu Seite …",
            icon: <Icon.sort />,
            onClick: async () => {
              const to = parseInt((await askText("An welche Stelle?", String(i + 1), { text: `1 bis ${pages.length}`, yes: "Verschieben", numeric: true })) ?? "", 10);
              if (to >= 1) actions.move(i, Math.min(pages.length, to) - 1);
            },
          },
        ]
      : []),
    { label: "Löschen", icon: <Icon.trash />, danger: true, onClick: () => actions.remove(i) },
  ];

  return (
    <aside className="page-sidebar">
      <div className="side-head">
        {(marked > 0 || outline.length > 0) && (
          <div className="seg side-tabs">
            <button className={"seg-btn" + (filtered || toc ? "" : " active")} onClick={() => setView("all")} aria-label="Alle Seiten">
              <Icon.file />
            </button>
            {marked > 0 && (
              <button className={"seg-btn" + (filtered ? " active" : "")} onClick={() => setView("marked")} aria-label="Nur Lesezeichen">
                <Icon.bookmark />
              </button>
            )}
            {outline.length > 0 && (
              <button className={"seg-btn" + (toc ? " active" : "")} onClick={() => setView("outline")} aria-label="Gliederung">
                <Icon.list />
              </button>
            )}
          </div>
        )}
        <button className="side-grid" onClick={onOverview} aria-label="Alle Seiten im Überblick" title="Alle Seiten im Überblick, mehrere auswählen">
          <Icon.pages />
          {marked === 0 && outline.length === 0 && <span>Übersicht</span>}
        </button>
      </div>
      {toc && (
        <div className="page-list outline">
          {outline.map((o, k) => {
            const i = pages.findIndex((p) => p.id === o.pageId);
            return i < 0 ? null : (
              <button key={k} className={"outline-item" + (i === current ? " active" : "")} style={{ paddingLeft: 8 + o.depth * 12 }} onClick={() => onSelect(i)}>
                <span>{o.title}</span>
                <i>{i + 1}</i>
              </button>
            );
          })}
        </div>
      )}
      <div className="page-list" hidden={toc}>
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
        {spare && !filtered && (
          <div ref={current >= pages.length ? activeRef : undefined} className={"page-item spare" + (current >= pages.length ? " active" : "")}>
            <button className="page-item-btn" onClick={() => onSelect(pages.length)} aria-label="Nächste leere Seite">
              <Thumb page={spare} width={112} className="page-thumb" />
            </button>
            <span className="page-num">{pages.length + 1}</span>
          </div>
        )}
      </div>
      <button className="btn sidebar-add" onClick={() => actions.add(pages.length - 1)}>
        <Icon.plus /> Seite
      </button>
      {menu && <Menu anchor={menu.rect} items={items(menu.i)} onClose={() => setMenu(null)} />}
    </aside>
  );
}
