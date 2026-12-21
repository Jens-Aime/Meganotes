import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Folder, Notebook, Page } from "../model/types";
import {
  createNotebook,
  deleteFolder,
  deleteNotebook,
  getPage,
  listFolders,
  listNotebooks,
  saveFolder,
  saveNotebook,
} from "../model/db";
import { uid } from "../model/ids";
import { importPdf } from "../pdf/pdf";
import { Icon } from "../ui/icons";
import { Thumb } from "../ui/Thumb";
import { NewNotebookDialog } from "./NewNotebookDialog";
import { Menu, type MenuItem } from "../ui/Menu";

const FOLDER_KEY = "meganotes.folder";

export function Library({ onOpen, onOpenSettings }: { onOpen: (id: string) => void; onOpenSettings: () => void }) {
  const [notebooks, setNotebooks] = useState<Notebook[] | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folderId, setFolderIdState] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(FOLDER_KEY);
    } catch {
      return null;
    }
  });
  const [firstPages, setFirstPages] = useState<Record<string, Page | undefined>>({});
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState<{ rect: DOMRect; items: MenuItem[] } | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const setFolderId = (id: string | null) => {
    setFolderIdState(id);
    try {
      if (id) sessionStorage.setItem(FOLDER_KEY, id);
      else sessionStorage.removeItem(FOLDER_KEY);
    } catch {
      /* ignore */
    }
  };

  const reload = async () => {
    const [list, fl] = await Promise.all([listNotebooks(), listFolders()]);
    setNotebooks(list);
    setFolders(fl);
    const fp: Record<string, Page | undefined> = {};
    await Promise.all(list.map(async (nb) => (fp[nb.id] = nb.pageIds[0] ? await getPage(nb.pageIds[0]) : undefined)));
    setFirstPages(fp);
  };

  useEffect(() => {
    void reload();
  }, []);

  const folder = folders.find((f) => f.id === folderId) ?? null;
  useEffect(() => {
    if (folderId && notebooks && !folders.find((f) => f.id === folderId)) setFolderId(null);
  }, [folders, folderId, notebooks]);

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
        folderId,
      });
      onOpen(nb.id);
    } catch (e) {
      alert("Die PDF konnte nicht importiert werden: " + (e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  };

  const newFolder = async () => {
    const name = prompt("Name des Ordners", "Neuer Ordner");
    if (!name?.trim()) return;
    await saveFolder({ id: uid(), name: name.trim(), createdAt: Date.now() });
    void reload();
  };

  const q = query.trim().toLowerCase();
  const all = (notebooks ?? []).filter((n) => !n.trashedAt);
  // searching looks through everything, otherwise show the current folder
  const items = q ? all.filter((n) => n.title.toLowerCase().includes(q)) : all.filter((n) => (n.folderId ?? null) === folderId);
  const shownFolders = !q && !folderId ? folders : [];

  const newItems: MenuItem[] = [
    { label: "Notizbuch", icon: <Icon.plus />, onClick: () => setCreating(true) },
    { label: "PDF importieren", icon: <Icon.file />, onClick: () => fileRef.current?.click() },
    ...(!folderId ? [{ label: "Ordner", icon: <Icon.folder />, onClick: () => void newFolder() }] : []),
  ];

  const moveItems = (nb: Notebook): MenuItem[] => [
    ...(nb.folderId ? [{ label: "Dokumente (oberste Ebene)", onClick: () => void move(nb, null) }] : []),
    ...folders.filter((f) => f.id !== nb.folderId).map((f) => ({ label: f.name, icon: <Icon.folder />, onClick: () => void move(nb, f.id) })),
  ];

  const move = async (nb: Notebook, to: string | null) => {
    await saveNotebook({ ...nb, folderId: to });
    void reload();
  };

  const cardItems = (nb: Notebook, rect: DOMRect): MenuItem[] => [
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
    ...(folders.length || nb.folderId
      ? [
          {
            label: "In Ordner verschieben …",
            icon: <Icon.folder />,
            onClick: () => setTimeout(() => setMenu({ rect, items: moveItems(nb) }), 0),
          },
        ]
      : []),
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

  const folderItems = (f: Folder): MenuItem[] => [
    {
      label: "Umbenennen",
      onClick: async () => {
        const t = prompt("Neuer Name", f.name);
        if (t?.trim()) {
          await saveFolder({ ...f, name: t.trim() });
          void reload();
        }
      },
    },
    {
      label: "Ordner löschen",
      danger: true,
      icon: <Icon.trash />,
      onClick: async () => {
        if (confirm(`Ordner „${f.name}“ löschen? Die Notizbücher darin bleiben erhalten.`)) {
          await deleteFolder(f.id);
          void reload();
        }
      },
    },
  ];

  const favorites = !q && !folderId ? all.filter((n) => n.favorite) : [];
  const rest = items;

  const card = (nb: Notebook) => (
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
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setMenu({ rect, items: cardItems(nb, rect) });
          }}
        >
          <Icon.more />
        </button>
      </div>
      <div className="nb-date">
        {new Date(nb.updatedAt).toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" })} ·{" "}
        {nb.pageIds.length} {nb.pageIds.length === 1 ? "Seite" : "Seiten"}
      </div>
    </div>
  );

  const folderCard = (f: Folder) => {
    const n = all.filter((x) => x.folderId === f.id).length;
    return (
      <div key={f.id} className="nb-card">
        <button className="folder-btn" onClick={() => setFolderId(f.id)} aria-label={`Ordner ${f.name} öffnen`}>
          <span className="folder-tab" />
          <span className="folder-body">
            <Icon.folder />
          </span>
        </button>
        <div className="nb-meta">
          <div className="nb-title">{f.name}</div>
          <button
            className="icon-btn small"
            aria-label="Ordner-Optionen"
            onClick={(e) => setMenu({ rect: e.currentTarget.getBoundingClientRect(), items: folderItems(f) })}
          >
            <Icon.more />
          </button>
        </div>
        <div className="nb-date">
          {n} {n === 1 ? "Notizbuch" : "Notizbücher"}
        </div>
      </div>
    );
  };

  const grid = (children: ReactNode) => <div className="nb-grid">{children}</div>;

  const empty = notebooks !== null && all.length === 0 && folders.length === 0;

  return (
    <div className="library">
      <header className="lib-header">
        <div className="lib-title">
          {folder && !q ? (
            <>
              <button className="crumb" onClick={() => setFolderId(null)}>
                <Icon.back /> Dokumente
              </button>
              <h1>{folder.name}</h1>
            </>
          ) : (
            <h1>{q ? "Suche" : "Dokumente"}</h1>
          )}
        </div>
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
        {notebooks === null ? null : empty ? (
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
                {grid(favorites.map(card))}
                <h3 className="section">Alle</h3>
              </>
            )}
            {grid(
              <>
                {!q && (
                  <div className="nb-card">
                    <button
                      className="nb-new"
                      onClick={(e) => setMenu({ rect: e.currentTarget.getBoundingClientRect(), items: newItems })}
                    >
                      <span className="nb-new-plus">
                        <Icon.plus />
                      </span>
                      <span>Neu</span>
                    </button>
                  </div>
                )}
                {shownFolders.map(folderCard)}
                {rest.map(card)}
              </>,
            )}
            {q && rest.length === 0 && <p className="hint">Kein Notizbuch gefunden.</p>}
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
      {menu && <Menu anchor={menu.rect} items={menu.items} onClose={() => setMenu(null)} />}
      {creating && (
        <NewNotebookDialog
          onClose={() => setCreating(false)}
          onCreate={async (o) => {
            const nb = await createNotebook({ ...o, folderId });
            setCreating(false);
            onOpen(nb.id);
          }}
        />
      )}
      {busy && <div className="toast">{busy}</div>}
    </div>
  );
}
