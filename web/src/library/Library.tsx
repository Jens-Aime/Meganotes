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
import { NewFolderDialog } from "./NewFolderDialog";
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
  const [creatingFolder, setCreatingFolder] = useState<null | "folder" | "module">(null);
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

  // breadcrumb: Dokumente › Semester › Modul
  const path: Folder[] = [];
  for (let f = folder; f; f = folders.find((x) => x.id === f!.parentId) ?? null) {
    path.unshift(f);
    if (path.length > 20) break;
  }

  const onPdf = async (file: File | undefined) => {
    if (!file) return;
    setBusy("PDF wird importiert …");
    try {
      const { pages } = await importPdf(file);
      const nb = await createNotebook({
        title: file.name.replace(/\.pdf$/i, ""),
        cover: folder?.color ?? "#3a3a3a",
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

  const q = query.trim().toLowerCase();
  const all = (notebooks ?? []).filter((n) => !n.trashedAt);
  // inside a folder keep the order the notebooks were created in (Vorlesung, Übungen, …);
  // at the top level the most recently used come first
  const items = q
    ? all.filter((n) => n.title.toLowerCase().includes(q))
    : all
        .filter((n) => (n.folderId ?? null) === folderId)
        .sort((a, b) => (folderId ? a.createdAt - b.createdAt : b.updatedAt - a.updatedAt));
  const shownFolders = q
    ? folders.filter((f) => f.name.toLowerCase().includes(q))
    : folders.filter((f) => (f.parentId ?? null) === folderId);
  const recent =
    !q && !folderId
      ? all
          .filter((n) => n.openedAt)
          .sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0))
          .slice(0, 6)
      : [];
  const favorites = !q && !folderId ? all.filter((n) => n.favorite) : [];

  /** folder ids that a folder may NOT be moved into (itself and its descendants) */
  const descendants = (id: string): Set<string> => {
    const out = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) (out.add(f.id), (grew = true));
    }
    return out;
  };

  const folderLabel = (f: Folder) => {
    const names: string[] = [];
    for (let x: Folder | undefined = f; x; x = folders.find((y) => y.id === x!.parentId)) names.unshift(x.name);
    return names.join(" › ");
  };

  const moveTargets = (current: string | null, exclude: Set<string>, onPick: (to: string | null) => void): MenuItem[] => [
    ...(current !== null ? [{ label: "Dokumente (oberste Ebene)", onClick: () => onPick(null) }] : []),
    ...folders
      .filter((f) => !exclude.has(f.id) && f.id !== current)
      .sort((a, b) => folderLabel(a).localeCompare(folderLabel(b), "de"))
      .map((f) => ({ label: folderLabel(f), icon: <Icon.folder />, onClick: () => onPick(f.id) })),
  ];

  const newItems: MenuItem[] = [
    { label: "Notizbuch", icon: <Icon.plus />, onClick: () => setCreating(true) },
    { label: "Modul (Uni-Fach mit Heften)", icon: <Icon.pages />, onClick: () => setCreatingFolder("module") },
    { label: "Ordner", icon: <Icon.folder />, onClick: () => setCreatingFolder("folder") },
    { label: "PDF importieren", icon: <Icon.file />, onClick: () => fileRef.current?.click() },
  ];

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
            label: "Verschieben nach …",
            icon: <Icon.folder />,
            onClick: () =>
              setTimeout(
                () =>
                  setMenu({
                    rect,
                    items: moveTargets(nb.folderId ?? null, new Set(), async (to) => {
                      await saveNotebook({ ...nb, folderId: to });
                      void reload();
                    }),
                  }),
                0,
              ),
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

  const folderItems = (f: Folder, rect: DOMRect): MenuItem[] => [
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
      label: "Verschieben nach …",
      icon: <Icon.folder />,
      onClick: () =>
        setTimeout(
          () =>
            setMenu({
              rect,
              items: moveTargets(f.parentId ?? null, descendants(f.id), async (to) => {
                await saveFolder({ ...f, parentId: to });
                void reload();
              }),
            }),
          0,
        ),
    },
    {
      label: f.kind === "module" ? "Modul löschen" : "Ordner löschen",
      danger: true,
      icon: <Icon.trash />,
      onClick: async () => {
        if (confirm(`„${f.name}“ löschen? Die Hefte darin bleiben erhalten und rutschen eine Ebene nach oben.`)) {
          await deleteFolder(f.id);
          void reload();
        }
      },
    },
  ];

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
        {nb.folderId && nb.folderId !== folderId ? (
          <span className="nb-folder">{folders.find((f) => f.id === nb.folderId)?.name ?? ""}</span>
        ) : (
          <>
            {new Date(nb.updatedAt).toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" })} ·{" "}
            {nb.pageIds.length} {nb.pageIds.length === 1 ? "Seite" : "Seiten"}
          </>
        )}
      </div>
    </div>
  );

  const folderCard = (f: Folder) => {
    const nbs = all.filter((x) => x.folderId === f.id);
    const subs = folders.filter((x) => x.parentId === f.id).length;
    const color = f.color ?? "#8fa3d8";
    const parts = [
      nbs.length ? `${nbs.length} ${nbs.length === 1 ? "Heft" : "Hefte"}` : "",
      subs ? `${subs} ${subs === 1 ? "Ordner" : "Ordner"}` : "",
    ].filter(Boolean);
    return (
      <div key={f.id} className="nb-card">
        <button className="folder-btn" onClick={() => (setQuery(""), setFolderId(f.id))} aria-label={`${f.name} öffnen`}>
          <span className="folder-tab" style={{ background: color, filter: "brightness(0.9)" }} />
          <span className="folder-body" style={{ background: color }}>
            {f.kind === "module" ? (
              <span className="folder-books">
                {nbs.slice(0, 3).map((n) => (
                  <span key={n.id} className="folder-book" style={{ background: n.cover }} />
                ))}
              </span>
            ) : (
              <Icon.folder />
            )}
          </span>
          {f.kind === "module" && <span className="module-badge">Modul</span>}
        </button>
        <div className="nb-meta">
          <div className="nb-title">{f.name}</div>
          <button
            className="icon-btn small"
            aria-label="Ordner-Optionen"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setMenu({ rect, items: folderItems(f, rect) });
            }}
          >
            <Icon.more />
          </button>
        </div>
        <div className="nb-date">{parts.join(" · ") || "leer"}</div>
      </div>
    );
  };

  const grid = (children: ReactNode) => <div className="nb-grid">{children}</div>;
  const empty = notebooks !== null && all.length === 0 && folders.length === 0;
  const title = q ? "Suche" : (folder?.name ?? "Dokumente");

  return (
    <div className="library">
      <header className="lib-header">
        <div className="lib-title">
          {!q && path.length > 0 && (
            <nav className="crumbs" aria-label="Pfad">
              <button className="crumb" onClick={() => setFolderId(path.length > 1 ? path[path.length - 2].id : null)}>
                <Icon.back />
              </button>
              <button className="crumb-link" onClick={() => setFolderId(null)}>
                Dokumente
              </button>
              {path.slice(0, -1).map((f) => (
                <span key={f.id}>
                  <span className="crumb-sep">›</span>
                  <button className="crumb-link" onClick={() => setFolderId(f.id)}>
                    {f.name}
                  </button>
                </span>
              ))}
            </nav>
          )}
          <h1>
            {title}
            {folder?.kind === "module" && !q && <span className="module-badge inline">Modul</span>}
          </h1>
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

      {!empty && !q && (
        <div className="lib-quick">
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Icon.plus /> Notizbuch
          </button>
          <button className="btn" onClick={() => setCreatingFolder("module")}>
            <Icon.pages /> Modul
          </button>
          <button className="btn" onClick={() => setCreatingFolder("folder")}>
            <Icon.folder /> Ordner
          </button>
          <button className="btn" onClick={() => fileRef.current?.click()}>
            <Icon.file /> PDF
          </button>
        </div>
      )}

      <main className="lib-main">
        {notebooks === null ? null : empty ? (
          <div className="empty">
            <div className="empty-art" />
            <h2>Willkommen bei Meganotes</h2>
            <p>
              Leg für jedes Fach ein <b>Modul</b> an. Darin liegen deine Hefte, z. B. Vorlesung, Übungen und Zusammenfassung.
              Oder starte einfach mit einem Notizbuch.
            </p>
            <div className="row">
              <button className="btn primary" onClick={() => setCreatingFolder("module")}>
                Erstes Modul anlegen
              </button>
              <button className="btn" onClick={() => setCreating(true)}>
                Neues Notizbuch
              </button>
              <button className="btn" onClick={() => fileRef.current?.click()}>
                PDF importieren
              </button>
            </div>
          </div>
        ) : (
          <>
            {recent.length > 0 && (
              <>
                <h3 className="section">Zuletzt benutzt</h3>
                <div className="nb-grid recent">{recent.map(card)}</div>
              </>
            )}
            {favorites.length > 0 && (
              <>
                <h3 className="section">Favoriten</h3>
                {grid(favorites.map(card))}
              </>
            )}
            {(recent.length > 0 || favorites.length > 0) && <h3 className="section">Alle Dokumente</h3>}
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
                {items.map(card)}
              </>,
            )}
            {q && items.length === 0 && shownFolders.length === 0 && <p className="hint">Nichts gefunden.</p>}
            {!q && folder && items.length === 0 && shownFolders.length === 0 && (
              <p className="hint">Dieser Ordner ist noch leer. Leg oben ein Notizbuch an oder importiere ein PDF (z. B. Vorlesungsfolien).</p>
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
      {menu && <Menu anchor={menu.rect} items={menu.items} onClose={() => setMenu(null)} />}
      {creating && (
        <NewNotebookDialog
          initialCover={folder?.color}
          onClose={() => setCreating(false)}
          onCreate={async (o) => {
            const nb = await createNotebook({ ...o, folderId });
            setCreating(false);
            onOpen(nb.id);
          }}
        />
      )}
      {creatingFolder && (
        <NewFolderDialog
          kind={creatingFolder}
          onClose={() => setCreatingFolder(null)}
          onCreate={async (o) => {
            const id = uid();
            await saveFolder({ id, name: o.name, color: o.color, kind: o.kind, parentId: folderId, createdAt: Date.now() });
            const t0 = Date.now() - o.notebooks.length;
            for (const [i, b] of o.notebooks.entries()) {
              await createNotebook({
                title: b.title,
                cover: o.color,
                template: b.template,
                paper: "#ffffff",
                folderId: id,
                createdAt: t0 + i,
              });
            }
            setCreatingFolder(null);
            await reload();
            setFolderId(id);
          }}
        />
      )}
      {busy && <div className="toast">{busy}</div>}
    </div>
  );
}
