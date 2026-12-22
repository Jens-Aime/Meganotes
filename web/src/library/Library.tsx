import { useEffect, useRef, useState, type ReactNode } from "react";
import { FOLDER_COLORS, type Folder, type Notebook, type Page } from "../model/types";
import {
  createNotebook,
  deleteFolder,
  deleteNotebook,
  getPage,
  listFolders,
  listNotebooks,
  saveFolder,
  changeNotebook,
} from "../model/db";
import { uid } from "../model/ids";
import { importPdf, pdfTexts } from "../pdf/pdf";
import { copyPaper } from "../model/papers";
import { readZip } from "../model/zip";
import { newPage, onRemoteChanges, purgeTrash, reachable, TRASH_DAYS } from "../model/db";
import { problemText, useSync } from "../sync/sync";
import { readPages, searchPages, unreadPages, type Hit } from "../model/search";
import { getSettings } from "../model/settings";
import { errorText, hasKey } from "../tutor/ai";
import { dismiss, useFriends } from "../model/friends";
import { readHeft } from "../model/heft";
import { useAccount } from "../tutor/account";
import type { Arrival } from "../ui/ReceiveDialog";
import { Avatar } from "../ui/Friends";
import { Faces, isWriting, others, TogetherDialog } from "../ui/Together";
import { useRooms } from "../model/rooms";
import { StudyDialog } from "../ui/Study";
import type { Scope } from "../model/gather";
import { ScanDialog } from "../ui/Scan";
import { SendDialog } from "../ui/SendDialog";
import { listCards } from "../model/cards";
import { CardsDialog } from "../ui/Cards";
import { lastBackup } from "../model/backup";
import { useSaveError } from "../model/saver";
import { closeTab } from "../model/tabs";
import { ClockButton } from "../ui/Clock";
import { setPlace } from "../model/timer";
import { Learn } from "./Learn";
import { Icon } from "../ui/icons";
import { Thumb } from "../ui/Thumb";
import { NewNotebookDialog } from "./NewNotebookDialog";
import { NewFolderDialog } from "./NewFolderDialog";
import { Menu, type MenuItem } from "../ui/Menu";
import { askText, sure, tell } from "../ui/ask";

const FOLDER_KEY = "meganotes.folder";

const VIEW_KEY = "meganotes.view";

const SORT_KEY = "meganotes.sort";
const SORTS = { auto: "Automatisch", name: "Name", changed: "Zuletzt geändert", created: "Erstellt" } as const;
type Sort = keyof typeof SORTS;

const SNOOZE_KEY = "meganotes.backupSnooze";
const DAY = 86400000;
const natural = new Intl.Collator("de", { numeric: true });

export function Library({
  onOpen,
  onOpenSettings,
  onReceive,
}: {
  onOpen: (id: string, page?: number) => void;
  onOpenSettings: () => void;
  onReceive: (a: Arrival) => void;
}) {
  const account = useAccount();
  const { inbox } = useFriends();
  const rooms = useRooms();
  const [study, setStudy] = useState<{ scope: Scope; title: string; folderId: string | null } | null>(null);
  const [together, setTogether] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [notebooks, setNotebooks] = useState<Notebook[] | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const sync = useSync();
  const [folderId, setFolderIdState] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(FOLDER_KEY);
    } catch {
      return null;
    }
  });
  const [firstPages, setFirstPages] = useState<Record<string, Page | undefined>>({});
  const [creating, setCreating] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [menu, setMenu] = useState<{ rect: DOMRect; items: MenuItem[] } | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [trash, setTrash] = useState(false);
  const [hits, setHits] = useState<{ q: string; list: Hit[]; done: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [cards, setCards] = useState<{ all: number; due: number } | null>(null);
  const [learning, setLearning] = useState(false);
  const [unread, setUnread] = useState<Page[]>([]);
  const [searchRound, setSearchRound] = useState(0);
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => reading.current?.abort(), []);
  const countCards = () => listCards().then((c) => setCards({ all: c.length, due: c.filter((x) => x.due <= Date.now()).length }));
  const saveError = useSaveError();
  const [snoozed, setSnoozed] = useState(() => {
    try {
      return Number(localStorage.getItem(SNOOZE_KEY)) || 0;
    } catch {
      return 0;
    }
  });
  const [sort, setSortState] = useState<Sort>(() => {
    try {
      const s = localStorage.getItem(SORT_KEY) as Sort;
      return s in SORTS ? s : "auto";
    } catch {
      return "auto";
    }
  });
  const setSort = (s: Sort) => {
    setSortState(s);
    try {
      localStorage.setItem(SORT_KEY, s);
    } catch {
      /* ignore */
    }
  };
  const fileRef = useRef<HTMLInputElement>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const [scans, setScans] = useState<File[] | null>(null);
  const [learnView, setLearnView] = useState(() => {
    try {
      return sessionStorage.getItem(VIEW_KEY) === "lernen";
    } catch {
      return false;
    }
  });
  const show = (learn: boolean) => {
    setLearnView(learn);
    setQuery("");
    try {
      sessionStorage.setItem(VIEW_KEY, learn ? "lernen" : "");
    } catch {
      /* ignore */
    }
  };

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
    void countCards();
    const [all, found] = await Promise.all([listNotebooks(), listFolders()]);
    const { notebooks: list, folders: fl } = reachable(all, found);
    setNotebooks(list);
    setFolders(fl);
    const fp: Record<string, Page | undefined> = {};
    await Promise.all(list.map(async (nb) => (fp[nb.id] = nb.pageIds[0] ? await getPage(nb.pageIds[0]) : undefined)));
    setFirstPages(fp);
  };

  useEffect(() => {
    void reload();
    void purgeTrash()
      .then(reload)
      .catch(() => {});
    // something arrived from another device
    let t = 0;
    const off = onRemoteChanges(() => {
      clearTimeout(t);
      t = window.setTimeout(() => void reload(), 250);
    });
    return () => (off(), clearTimeout(t));
  }, []);

  const folder = folders.find((f) => f.id === folderId) ?? null;
  useEffect(() => setPlace({ folderId, notebookId: null }), [folderId]);
  useEffect(() => {
    if (folderId && notebooks && !folders.find((f) => f.id === folderId)) setFolderId(null);
  }, [folders, folderId, notebooks]);

  // breadcrumb: Dokumente › Semester › Analysis
  const path: Folder[] = [];
  for (let f = folder; f; f = folders.find((x) => x.id === f!.parentId) ?? null) {
    path.unshift(f);
    if (path.length > 20) break;
  }

  /** If the notebook inside a PDF can't be read, its pages still can. */
  const tryHeft = (bytes: Uint8Array<ArrayBuffer>) => {
    try {
      return readHeft(bytes);
    } catch {
      return null;
    }
  };

  /** Folders named like this below the current one; what is there already is used again. */
  const folderMaker = () => {
    const known = [...folders];
    return async (path: string[]) => {
      let parentId = folderId;
      for (const name of path) {
        let f = known.find((x) => (x.parentId ?? null) === parentId && x.name === name);
        if (!f) {
          f = { id: uid(), name, parentId, color: FOLDER_COLORS[known.length % FOLDER_COLORS.length], createdAt: Date.now() };
          await saveFolder(f);
          known.push(f);
        }
        parentId = f.id;
      }
      return parentId;
    };
  };

  /** Import one or many PDFs, or ZIPs full of them, into the current folder; a broken file doesn't stop the rest. */
  const onPdfs = async (list: File[]) => {
    const isPdf = (name: string) => /\.pdf$/i.test(name);
    const failed: string[] = [];
    const files: { name: string; path: string[]; get: () => Promise<File> }[] = [];
    for (const f of list) {
      if (f.type === "application/pdf" || isPdf(f.name)) files.push({ name: f.name, path: [], get: async () => f });
      else if (/zip/.test(f.type) || /\.zip$/i.test(f.name)) {
        try {
          for (const e of await readZip(f)) {
            const name = e.path.at(-1)!;
            if (isPdf(name)) files.push({ name, path: e.path.slice(0, -1), get: async () => new File([await e.read()], name, { type: "application/pdf" }) });
          }
        } catch (e) {
          failed.push(`${f.name}: ${e instanceof Error ? e.message : e}`);
        }
      }
    }
    files.sort((a, b) => natural.compare([...a.path, a.name].join("/"), [...b.path, b.name].join("/")));
    if (!files.length) {
      if (failed.length) void tell("Das hat nicht geklappt", failed.join("\n"));
      else if (list.length) setNotice("Darin sind keine PDF-Dateien.");
      return;
    }
    const place = folderMaker();
    const created: { id: string; fileId: string }[] = [];
    const t0 = Date.now() - files.length;
    for (const [i, f] of files.entries()) {
      setBusy(files.length > 1 ? `PDF ${i + 1} von ${files.length} wird importiert …` : "PDF wird importiert …");
      try {
        const { file, pages, heft } = await importPdf(await f.get());
        const sent = heft && files.length === 1 ? tryHeft(heft) : null;
        if (sent) {
          setBusy(null);
          return onReceive({ heft: sent, folderId });
        }
        const nb = await createNotebook({
          title: f.name.replace(/\.pdf$/i, "") || "PDF",
          cover: folder?.color ?? "#3a3a3a",
          template: "blank",
          paper: "#ffffff",
          pages,
          file,
          folderId: await place(f.path),
          createdAt: t0 + i,
        });
        created.push({ id: nb.id, fileId: file.id });
      } catch (e) {
        const full = (e as DOMException)?.name === "QuotaExceededError";
        failed.push(`${f.name}: ${full ? "Der Speicher ist voll." : e instanceof Error ? e.message : e}`);
        if (full) break;
      }
    }
    setBusy(null);
    if (failed.length) void tell(`${created.length} von ${files.length} PDFs importiert`, `Nicht importiert:\n${failed.join("\n")}`);
    else if (files.length > 1) setNotice(`${created.length} PDFs importiert.`);
    // read the text in the background so the search finds it later
    void (async () => {
      for (const c of created) await pdfTexts(c.fileId);
    })();
    if (files.length === 1 && created.length) onOpen(created[0].id);
    else void reload();
    return !failed.length;
  };

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const q = query.trim().toLowerCase();
  const all = (notebooks ?? []).filter((n) => !n.trashedAt);
  const trashed = (notebooks ?? []).filter((n) => n.trashedAt).sort((a, b) => b.trashedAt! - a.trashedAt!);

  // search inside PDFs and typed text, once the query is specific enough
  useEffect(() => {
    if (q.length < 3 || trash) return setHits(null);
    let stop = false;
    const t = setTimeout(async () => {
      setHits({ q, list: [], done: false });
      const active = (notebooks ?? []).filter((n) => !n.trashedAt);
      await searchPages(active, q, (list) => !stop && setHits({ q, list, done: false }), () => stop).catch(() => {});
      if (!stop) setHits((h) => h && { ...h, done: true });
      const todo = hasKey(getSettings()) ? await unreadPages(active).catch(() => []) : [];
      if (!stop) setUnread(todo);
    }, 350);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [q, notebooks, trash, searchRound]);

  const readHandwriting = async () => {
    const ctl = new AbortController();
    reading.current = ctl;
    const n = unread.length;
    setBusy(`Handschrift wird gelesen: 0 von ${n}`);
    try {
      await readPages(unread, (k) => setBusy(`Handschrift wird gelesen: ${k} von ${n}`), ctl.signal);
    } catch (e) {
      ctl.abort();
      setNotice(errorText(e, getSettings()));
    }
    setBusy(null);
    setSearchRound((r) => r + 1);
  };

  const oldest = Math.min(Infinity, ...all.map((n) => n.createdAt));
  const askBackup =
    !q && !trash && !folderId && all.length > 0 && Date.now() - Math.max(lastBackup(), oldest) > 7 * DAY && Date.now() > snoozed;

  const order = (a: Notebook, b: Notebook) => {
    if (sort === "name") return natural.compare(a.title, b.title);
    if (sort === "created" || (sort === "auto" && folderId)) return a.createdAt - b.createdAt;
    return b.updatedAt - a.updatedAt;
  };
  // automatic: inside a folder keep the order the notebooks were created in (Vorlesung, Übungen, …);
  // at the top level the most recently used come first
  const items = q
    ? all.filter((n) => n.title.toLowerCase().includes(q))
    : all
        .filter((n) => (n.folderId ?? null) === folderId)
        .sort(order);
  const shownFolders = q
    ? folders.filter((f) => f.name.toLowerCase().includes(q))
    : folders.filter((f) => (f.parentId ?? null) === folderId);
  const recent =
    !q && !folderId && all.length + folders.length > 5 // with only a few it would show everything twice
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
    { label: "Ordner", icon: <Icon.folder />, onClick: () => setCreatingFolder(true) },
    { label: "PDF oder ZIP importieren", icon: <Icon.file />, onClick: () => fileRef.current?.click() },
    { label: "Blatt scannen", icon: <Icon.scan />, onClick: () => scanRef.current?.click() },
    ...(account.share ? [{ label: "Heft empfangen", icon: <Icon.inbox />, onClick: () => onReceive({ folderId }) }] : []),
  ];

  const cardItems = (nb: Notebook, rect: DOMRect): MenuItem[] => [
    ...(nb.made ? [] : [{ label: "Lernen", icon: <Icon.cards />, onClick: () => setStudy({ scope: { folderIds: [], notebookIds: [nb.id] }, title: nb.title, folderId: nb.folderId ?? null }) }]),
    ...(account.share ? [{ label: "Gemeinsam schreiben", icon: <Icon.people />, onClick: () => setTogether(nb.id) }] : []),
    { label: "Senden", icon: <Icon.plane />, onClick: () => setSending(nb.id) },
    {
      label: "Umbenennen",
      onClick: async () => {
        const t = await askText("Umbenennen", nb.title);
        if (t && t.trim()) {
          await changeNotebook(nb.id, { title: t.trim(), updatedAt: Date.now() });
          void reload();
        }
      },
    },
    {
      label: nb.favorite ? "Nicht mehr Favorit" : "Als Favorit markieren",
      onClick: async () => {
        await changeNotebook(nb.id, { favorite: !nb.favorite });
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
                      await changeNotebook(nb.id, { folderId: to });
                      void reload();
                    }),
                  }),
                0,
              ),
          },
        ]
      : []),
    {
      label: "In den Papierkorb",
      danger: true,
      icon: <Icon.trash />,
      onClick: async () => {
        await changeNotebook(nb.id, { trashedAt: Date.now() });
        closeTab(nb.id);
        setNotice(`„${nb.title}“ liegt jetzt im Papierkorb.`);
        void reload();
      },
    },
  ];

  const trashItems = (nb: Notebook): MenuItem[] => [
    {
      label: "Wiederherstellen",
      icon: <Icon.undo />,
      onClick: async () => {
        const home = folders.some((f) => f.id === nb.folderId) ? nb.folderId : null;
        await changeNotebook(nb.id, { trashedAt: null, folderId: home });
        void reload();
      },
    },
    {
      label: "Endgültig löschen",
      danger: true,
      icon: <Icon.trash />,
      onClick: async () => {
        if (!(await sure(`„${nb.title}“ endgültig löschen?`, "Löschen", "Das kann nicht rückgängig gemacht werden."))) return;
        await deleteNotebook(nb);
        void reload();
      },
    },
  ];

  const folderItems = (f: Folder, rect: DOMRect): MenuItem[] => [
    { label: "Lernen", icon: <Icon.cards />, onClick: () => setStudy({ scope: { folderIds: [f.id], notebookIds: [] }, title: f.name, folderId: f.id }) },
    {
      label: "Umbenennen",
      onClick: async () => {
        const t = await askText("Umbenennen", f.name);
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
      label: "Ordner löschen",
      danger: true,
      icon: <Icon.trash />,
      onClick: async () => {
        if (await sure(`„${f.name}“ löschen?`, "Löschen", "Die Hefte darin bleiben erhalten und rutschen eine Ebene nach oben.")) {
          await deleteFolder(f.id);
          void reload();
        }
      },
    },
  ];

  const badge = (nb: Notebook) => {
    const room = nb.trashedAt ? undefined : rooms.get(nb.id);
    if (!room) return null;
    const there = others(room);
    return (
      <span className={"room-badge" + (there.length ? " live" : "")} title={there.map((h) => `${h.name} ${isWriting(h) ? "schreibt gerade" : "ist da"}`).join(", ") || "Gemeinsames Heft"}>
        {there.length ? <Faces people={there} max={2} /> : <Icon.people />}
        {room.news > 0 && <i aria-label={`${room.news} ${room.news === 1 ? "Seite" : "Seiten"} geändert`}>{room.news}</i>}
      </span>
    );
  };
  const card = (nb: Notebook) => (
    <div key={nb.id} className="nb-card">
      {badge(nb)}
      <button
        className="nb-cover-btn"
        onClick={(e) =>
          nb.trashedAt ? setMenu({ rect: e.currentTarget.getBoundingClientRect(), items: trashItems(nb) }) : onOpen(nb.id)
        } aria-label={`${nb.title} öffnen`}
      >
        {firstPages[nb.id]?.pdf && !firstPages[nb.id]?.pdf?.repeat ? (
          <Thumb page={firstPages[nb.id]!} width={150} className="nb-thumb" persist />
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
            setMenu({ rect, items: nb.trashedAt ? trashItems(nb) : cardItems(nb, rect) });
          }}
        >
          <Icon.more />
        </button>
      </div>
      <div className="nb-date">
        {nb.trashedAt ? (
          `wird in ${Math.max(1, Math.ceil(TRASH_DAYS - (Date.now() - nb.trashedAt) / DAY))} Tagen gelöscht`
        ) : nb.folderId && nb.folderId !== folderId ? (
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
            {nbs.length ? (
              <span className="folder-books">
                {nbs.slice(0, 3).map((n) => (
                  <span key={n.id} className="folder-book" style={{ background: n.cover }} />
                ))}
              </span>
            ) : (
              <Icon.folder />
            )}
          </span>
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
  const empty = notebooks !== null && all.length === 0 && folders.length === 0 && !trash;
  const top = !trash && !q && !folder;
  const studying = top && learnView;
  const title = trash ? "Papierkorb" : q ? "Suche" : (folder?.name ?? "Dokumente");

  return (
    <div
      className={"library" + (dragging ? " dragging" : "")}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void onPdfs([...e.dataTransfer.files]);
      }}
    >
      <header className="lib-header">
        <div className="lib-title">
          {trash && (
            <nav className="crumbs">
              <button className="crumb" onClick={() => setTrash(false)}>
                <Icon.back /> Dokumente
              </button>
            </nav>
          )}
          {!q && !trash && path.length > 0 && (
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
          {top ? (
            <nav className="views">
              <h1>
                <button aria-pressed={!learnView} onClick={() => show(false)}>
                  Dokumente
                </button>
              </h1>
              <h1>
                <button aria-pressed={learnView} onClick={() => show(true)}>
                  Lernen
                </button>
              </h1>
            </nav>
          ) : (
            <h1>{title}</h1>
          )}
        </div>
        <div className="lib-actions">
          <label className="search">
            <Icon.search />
            <input placeholder="Suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <ClockButton />
          {sync.code && (
            <button
              className={"icon-btn sync-state" + (sync.busy ? " busy" : sync.problem ? " problem" : "")}
              aria-label="Geräte-Abgleich"
              title={sync.busy ? "Wird abgeglichen …" : sync.problem ? problemText(sync.problem) : "Alles abgeglichen"}
              onClick={onOpenSettings}
            >
              {sync.problem && !sync.busy ? <Icon.cloudOff /> : <Icon.cloud />}
            </button>
          )}
          <button className="icon-btn" aria-label="Einstellungen" onClick={onOpenSettings}>
            <Icon.settings />
          </button>
        </div>
      </header>

      {!empty && !q && !trash && !studying && (
        <div className="lib-quick">
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Icon.plus /> Notizbuch
          </button>
          <button className="btn" onClick={() => setCreatingFolder(true)}>
            <Icon.folder /> Ordner
          </button>
          <button className="btn" onClick={() => fileRef.current?.click()}>
            <Icon.file /> PDF oder ZIP importieren
          </button>
          {account.share && (
            <button className="btn" onClick={() => onReceive({ folderId })}>
              <Icon.inbox /> Empfangen
            </button>
          )}
          <button
            className="btn"
            onClick={(e) =>
              setMenu({
                rect: e.currentTarget.getBoundingClientRect(),
                items: (Object.keys(SORTS) as Sort[]).map((s) => ({ label: SORTS[s], checked: s === sort, onClick: () => setSort(s) })),
              })
            }
          >
            <Icon.sort /> {sort === "auto" ? "Sortieren" : SORTS[sort]}
          </button>
          {!!cards?.all && (
            <button className="btn" onClick={() => setLearning(true)}>
              <Icon.cards /> Karteikarten{cards.due ? ` (${cards.due} fällig)` : ""}
            </button>
          )}
          {!folderId && trashed.length > 0 && (
            <button className="btn" onClick={() => setTrash(true)}>
              <Icon.trash /> Papierkorb ({trashed.length})
            </button>
          )}
        </div>
      )}

      <main className="lib-main">
        {!trash &&
          inbox.map((x) => (
            <div key={x.n} className="post">
              <Avatar {...x} />
              <span>
                <b>{x.name}</b>
                {x.kind === "heft" ? `${x.title} · ${x.pages} ${x.pages === 1 ? "Seite" : "Seiten"}` : x.kind === "room" ? `lädt dich ein: ${x.title}` : "möchte dir Hefte schicken"}
              </span>
              <button className="btn primary" onClick={() => (x.kind === "heft" ? onReceive({ code: x.code, note: x, folderId }) : x.kind === "room" ? onReceive({ room: x.code, note: x, folderId }) : dismiss(x, true))}>
                {x.kind === "hello" ? "Annehmen" : "Ansehen"}
              </button>
              <button className="icon-btn" aria-label="Ablehnen" onClick={async () => (x.kind === "hello" || (await sure(`„${x.title}“ nicht annehmen?`, "Ablehnen"))) && dismiss(x)}>
                <Icon.close />
              </button>
            </div>
          ))}
        {askBackup && !studying && (
          <div className="backup-hint">
            <span>
              <b>Zeit für eine Sicherung.</b> {sync.code ? "So ist auch versehentlich Gelöschtes nicht verloren." : "Deine Hefte liegen nur auf diesem Gerät."}
            </span>
            <button className="btn primary" onClick={onOpenSettings}>
              Jetzt sichern
            </button>
            <button
              className="btn"
              onClick={() => {
                const until = Date.now() + 3 * DAY;
                setSnoozed(until);
                try {
                  localStorage.setItem(SNOOZE_KEY, String(until));
                } catch {
                  /* ignore */
                }
              }}
            >
              Später
            </button>
          </div>
        )}
        {notebooks === null ? null : studying ? (
          <Learn folders={folders} notebooks={all} onOpen={onOpen} onFriends={() => onReceive({ tab: "me" })} />
        ) : trash ? (
          trashed.length ? (
            grid(trashed.map(card))
          ) : (
            <p className="hint">Der Papierkorb ist leer.</p>
          )
        ) : empty ? (
          <div className="empty">
            <div className="empty-art" />
            <h2>Willkommen bei Meganotes</h2>
            <p>
              Ein <b>Ordner</b> für jedes Fach, darin deine Hefte.
            </p>
            <div className="row">
              <button className="btn primary" onClick={() => setCreatingFolder(true)}>
                Ersten Ordner anlegen
              </button>
              <button className="btn" onClick={() => setCreating(true)}>
                Neues Notizbuch
              </button>
              <button className="btn" onClick={() => fileRef.current?.click()}>
                PDF oder ZIP importieren
              </button>
              {account.share && (
                <button className="btn" onClick={() => onReceive({})}>
                  Heft empfangen
                </button>
              )}
              {trashed.length > 0 && (
                <button className="btn" onClick={() => setTrash(true)}>
                  <Icon.trash /> Papierkorb ({trashed.length})
                </button>
              )}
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
            {hits && hits.list.length > 0 && (
              <>
                <h3 className="section">In den Seiten gefunden</h3>
                <div className="hits">
                  {hits.list.map((h) => (
                    <button key={h.notebook.id + h.pageIndex} className="hit" onClick={() => onOpen(h.notebook.id, h.pageIndex)}>
                      <b>
                        {h.notebook.title} · Seite {h.pageIndex + 1}
                      </b>
                      <span>
                        {h.before}
                        <mark>{h.match}</mark>
                        {h.after}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
            {hits && !hits.done && <p className="hint">Seiten werden durchsucht …</p>}
            {q && items.length === 0 && shownFolders.length === 0 && (!hits || (hits.done && !hits.list.length)) && (
              <p className="hint">
                Nichts gefunden.
              </p>
            )}
            {q && hits?.done && unread.length > 0 && !busy && (
              <div className="backup-hint read-hint">
                <span>
                  <b>Auch in der Handschrift suchen?</b> Die KI liest dafür einmal {unread.length} {unread.length === 1 ? "Seite" : "Seiten"}. Die Bilder
                  dieser Seiten werden an {getSettings().provider === "openrouter" ? "OpenRouter" : "Claude"} geschickt.
                </span>
                <button className="btn primary" onClick={() => void readHandwriting()}>
                  Handschrift lesen
                </button>
              </div>
            )}
            {!q && folder && items.length === 0 && shownFolders.length === 0 && (
              <p className="hint">Dieser Ordner ist noch leer.</p>
            )}
          </>
        )}
      </main>

      <input
        ref={scanRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) setScans([...e.target.files]);
          e.target.value = "";
        }}
      />
      {scans && <ScanDialog files={scans} onDone={(pdf) => onPdfs([pdf])} onClose={() => setScans(null)} />}
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf,application/zip,.zip"
        multiple
        hidden
        onChange={(e) => {
          void onPdfs([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      {menu && <Menu anchor={menu.rect} items={menu.items} onClose={() => setMenu(null)} />}
      {learning && (
        <CardsDialog
          title="Karteikarten"
          onClose={() => {
            setLearning(false);
            void countCards();
          }}
        />
      )}
      {study && <StudyDialog {...study} onOpen={(id) => onOpen(id)} onClose={() => (setStudy(null), void reload())} />}
      {together && <TogetherDialog notebookId={together} onClose={() => setTogether(null)} onFriends={() => (setTogether(null), onReceive({ tab: "me" }))} />}
      {sending && <SendDialog notebookId={sending} onClose={() => setSending(null)} onFriends={() => (setSending(null), onReceive({ tab: "me" }))} />}
      {creating && (
        <NewNotebookDialog
          initialCover={folder?.color}
          onClose={() => setCreating(false)}
          onCreate={async (o) => {
            const { own, ...rest } = o;
            const base = own && (await copyPaper(own));
            const nb = await createNotebook({ ...rest, folderId, ...(base ? { file: base.file, pages: [{ ...newPage("", "blank", "#ffffff", own.sheet), pdf: base.pdf }] } : {}) });
            setCreating(false);
            onOpen(nb.id);
          }}
        />
      )}
      {creatingFolder && (
        <NewFolderDialog
          onClose={() => setCreatingFolder(false)}
          onCreate={async (o) => {
            const id = uid();
            await saveFolder({ id, ...o, parentId: folderId, createdAt: Date.now() });
            setCreatingFolder(false);
            await reload();
            setFolderId(id);
          }}
        />
      )}
      {saveError && (
        <div className="save-error" role="alert">
          <Icon.warn /> {saveError}
        </div>
      )}
      {(busy ?? notice) && <div className="toast">{busy ?? notice}</div>}
    </div>
  );
}
