import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Notebook, Page } from "../model/types";
import { createNotebook, deleteNotebook, getPage, listNotebooks, saveNotebook } from "../model/db";
import { importPdf } from "../pdf/pdf";
import { Icon } from "../ui/icons";
import { Thumb } from "../ui/Thumb";
import { NewNotebookDialog } from "./NewNotebookDialog";
import { Menu, type MenuItem } from "../ui/Menu";

export function Library({ onOpen, onOpenSettings }: { onOpen: (id: string) => void; onOpenSettings: () => void }) {
  const [notebooks, setNotebooks] = useState<Notebook[] | null>(null);
  const [firstPages, setFirstPages] = useState<Record<string, Page | undefined>>({});
  const [creating, setCreating] = useState(false);
  const [newMenu, setNewMenu] = useState<DOMRect | null>(null);
  const [cardMenu, setCardMenu] = useState<{ nb: Notebook; rect: DOMRect } | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const reload = async () => {
    const list = await listNotebooks();
    setNotebooks(list);
    const fp: Record<string, Page | undefined> = {};
    await Promise.all(list.map(async (nb) => (fp[nb.id] = nb.pageIds[0] ? await getPage(nb.pageIds[0]) : undefined)));
    setFirstPages(fp);
  };

  useEffect(() => {
    void reload();
  }, []);

  const onPdf = async (file: File | undefined) => {
    if (!file) return;
    setBusy("PDF wird importiert …");
    try {
      const { pages } = await importPdf(file);
      const nb = await createNotebook({
        title: file.name.replace(/\.pdf$/i, ""),
        cover: "#3a3a3a",
        template: "blank",
        paper: "#ffffff",
        pages,
      });
      onOpen(nb.id);
    } catch (e) {
      alert("Die PDF konnte nicht importiert werden: " + (e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  };

  const items = (notebooks ?? []).filter((n) => !n.trashedAt && n.title.toLowerCase().includes(query.toLowerCase()));

  const newItems: MenuItem[] = [
    { label: "Notizbuch", icon: <Icon.plus />, onClick: () => setCreating(true) },
    { label: "PDF importieren", icon: <Icon.file />, onClick: () => fileRef.current?.click() },
  ];

  const cardItems = (nb: Notebook): MenuItem[] => [
    {
      label: "Umbenennen",
      onClick: async () => {
        const t = prompt("Neuer Name", nb.title);
        if (t && t.trim()) {
          await saveNotebook({ ...nb, title: t.trim(), updatedAt: Date.now() });
          void reload();
        }
      },
    },
    {
      label: nb.favorite ? "Nicht mehr Favorit" : "Als Favorit markieren",
      onClick: async () => {
        await saveNotebook({ ...nb, favorite: !nb.favorite });
        void reload();
      },
    },
    {
      label: "Löschen",
      danger: true,
      icon: <Icon.trash />,
      onClick: async () => {
        if (confirm(`„${nb.title}“ wirklich löschen? Das kann nicht rückgängig gemacht werden.`)) {
          await deleteNotebook(nb);
          void reload();
        }
      },
    },
  ];

  const favorites = items.filter((n) => n.favorite);
  const rest = items.filter((n) => !n.favorite);

  const grid = (list: Notebook[], lead?: ReactNode) => (
    <div className="nb-grid">
      {lead}
      {list.map((nb) => (
        <div key={nb.id} className="nb-card">
          <button className="nb-cover-btn" onClick={() => onOpen(nb.id)} aria-label={`${nb.title} öffnen`}>
            {firstPages[nb.id]?.pdf ? (
              <Thumb page={firstPages[nb.id]!} width={150} className="nb-thumb" />
            ) : (
              <div className="nb-cover" style={{ background: nb.cover }}>
                <div className="nb-spine" />
                <div className="nb-label">{nb.title}</div>
              </div>
            )}
          </button>
          <div className="nb-meta">
            <div className="nb-title">{nb.title}</div>
            <button
              className="icon-btn small"
              aria-label="Optionen"
              onClick={(e) => setCardMenu({ nb, rect: e.currentTarget.getBoundingClientRect() })}
            >
              <Icon.more />
            </button>
          </div>
          <div className="nb-date">
            {new Date(nb.updatedAt).toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" })} ·{" "}
            {nb.pageIds.length} {nb.pageIds.length === 1 ? "Seite" : "Seiten"}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="library">
      <header className="lib-header">
        <h1>Dokumente</h1>
        <div className="lib-actions">
          <label className="search">
            <Icon.search />
            <input placeholder="Suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <button className="icon-btn" aria-label="Einstellungen" onClick={onOpenSettings}>
            <Icon.settings />
          </button>
        </div>
      </header>

      <main className="lib-main">
        {notebooks === null ? null : notebooks.length === 0 ? (
          <div className="empty">
            <div className="empty-art" />
            <h2>Willkommen bei Meganotes</h2>
            <p>Leg dein erstes Notizbuch an oder importiere ein PDF, um darauf zu schreiben.</p>
            <div className="row">
              <button className="btn primary" onClick={() => setCreating(true)}>
                Neues Notizbuch
              </button>
              <button className="btn" onClick={() => fileRef.current?.click()}>
                PDF importieren
              </button>
            </div>
          </div>
        ) : (
          <>
            {favorites.length > 0 && (
              <>
                <h3 className="section">Favoriten</h3>
                {grid(favorites)}
                <h3 className="section">Alle</h3>
              </>
            )}
            {grid(
              rest,
              <div className="nb-card">
                <button className="nb-new" onClick={(e) => setNewMenu(e.currentTarget.getBoundingClientRect())}>
                  <span className="nb-new-plus">
                    <Icon.plus />
                  </span>
                  <span>Neu</span>
                </button>
              </div>,
            )}
          </>
        )}
      </main>

      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          void onPdf(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {newMenu && <Menu anchor={newMenu} items={newItems} onClose={() => setNewMenu(null)} />}
      {cardMenu && <Menu anchor={cardMenu.rect} items={cardItems(cardMenu.nb)} onClose={() => setCardMenu(null)} />}
      {creating && (
        <NewNotebookDialog
          onClose={() => setCreating(false)}
          onCreate={async (o) => {
            const nb = await createNotebook(o);
            setCreating(false);
            onOpen(nb.id);
          }}
        />
      )}
      {busy && <div className="toast">{busy}</div>}
    </div>
  );
}
