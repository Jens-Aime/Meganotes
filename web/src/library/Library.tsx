import { MethodsDialog } from "../ui/Methods";
import type { Made } from "../learn/pages";
import { keepMade } from "../model/gather";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { COVER_COLORS, FOLDER_COLORS, type Folder, type Notebook } from "../model/types";
import {
  copyNotebook,
  createNotebook,
  deleteFolder,
  deleteNotebook,
  getFaces,
  listFolders,
  listNotebooks,
  saveFolder,
  changeNotebook,
} from "../model/db";
import { uid } from "../model/ids";
import { importPdf, pdfTexts } from "../pdf/pdf";
import { copyPaper } from "../model/papers";
import { readZip } from "../model/zip";
import { bringBackStrays, getPages, newPage, onRemoteChanges, purgeTrash, reachable, TRASH_DAYS } from "../model/db";
import { problemText, useSync } from "../sync/sync";
import { readPages, searchPages, unreadPages, type Hit, type Unread } from "../model/search";
import { getSettings } from "../model/settings";
import { errorText, hasKey } from "../tutor/ai";
import { joinSpace } from "../model/spaces";
import { lastLook } from "../model/feed";
import { Social } from "../ui/Feed";
import { began } from "../model/partner";
import { Greeting, Welcome } from "../ui/Welcome";
import { syllables } from "../ui/syllables";
import { SpaceDialog } from "../ui/Spaces";
import { accept, dismiss, useFriends, type Note } from "../model/friends";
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
import { flushAll, useSaveError } from "../model/saver";
import { closeTab } from "../model/tabs";
import { takeout } from "../model/takeout";
import { ColorDialog } from "./ColorDialog";
import { ClockButton } from "../ui/Clock";
import { setPlace } from "../model/timer";
import { Learn } from "./Learn";
import { Icon } from "../ui/icons";
import { Cover } from "../ui/Thumb";
import { NewNotebookDialog } from "./NewNotebookDialog";
import { NewFolderDialog } from "./NewFolderDialog";
import { Menu, type MenuItem } from "../ui/Menu";
import { askText, sure, tell, errorOf } from "../ui/ask";

const FOLDER_KEY = "meganotes.folder";

const VIEW_KEY = "meganotes.view";

const SORT_KEY = "meganotes.sort";
type View = "" | "lernen" | "freunde";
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
  const { inbox, posts } = useFriends();
  const [space, setSpace] = useState<string | null>(null);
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
  /** notebooks that show their first page as cover */
  const [faces, setFaces] = useState<{ round: number; of: Awaited<ReturnType<typeof getFaces>> }>({ round: 0, of: new Map() });
  const [creating, setCreating] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [methods, setMethods] = useState(false);
  const [menu, setMenu] = useState<{ rect: DOMRect; items: MenuItem[] } | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [trash, setTrash] = useState(false);
  const [hits, setHits] = useState<{ q: string; list: Hit[]; done: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [cards, setCards] = useState<{ all: number; due: number } | null>(null);
  const [learning, setLearning] = useState(false);
  const [unread, setUnread] = useState<Unread[]>([]);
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
  const [view, setView] = useState<View>(() => {
    try {
      const v = sessionStorage.getItem(VIEW_KEY);
      return v === "lernen" || v === "freunde" ? v : "";
    } catch {
      return "";
    }
  });
  const show = (v: View) => {
    setPicked(null);
    setView(v);
    setQuery("");
    try {
      sessionStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignore */
    }
  };

  /** notebooks chosen to do something with all of them; null = not choosing */
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [coloring, setColoring] = useState<{ title: string; colors: string[]; value?: string; save: (c: string) => Promise<unknown> } | null>(null);

  const setFolderId = (id: string | null) => {
    setPicked(null);
    setFolderIdState(id);
    try {
      if (id) sessionStorage.setItem(FOLDER_KEY, id);
      else sessionStorage.removeItem(FOLDER_KEY);
    } catch {
      /* ignore */
    }
  };

  const round = useRef(0);
  const reload = async () => {
    const now = ++round.current;
    void countCards();
    const [all, found] = await Promise.all([listNotebooks(), listFolders()]);
    const { notebooks: list, folders: fl } = reachable(all, found);
    if (now !== round.current) return; // a later one is on its way
    setNotebooks(list);
    setFolders(fl);
    const of = await getFaces(list);
    if (now === round.current) setFaces({ round: now, of });
  };

  useEffect(() => {
    void reload();
    void purgeTrash()
      .then(bringBackStrays)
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
  const binned = trashed.filter((n) => n.title.toLowerCase().includes(q));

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
    !q && !picked && !folderId && all.length + folders.length > 5 // with only a few it would show everything twice
      ? all
          .filter((n) => n.openedAt)
          .sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0))
          .slice(0, 6)
      : [];
  const favorites = !q && !picked && !folderId ? all.filter((n) => n.favorite) : [];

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

  const onScreen = trash ? binned : items;
  /** only what can be seen */
  const chosen = picked ? onScreen.filter((n) => picked.has(n.id)) : [];
  const many = (n: number) => `${n} ${n === 1 ? "Heft" : "Hefte"}`;
  /** Changes all chosen notebooks and stops choosing. */
  const withChosen = async (change: (nb: Notebook) => Promise<unknown>, said?: string) => {
    for (const nb of chosen) await change(nb);
    setPicked(null);
    if (said) setNotice(said);
    await reload();
  };
  const moveChosen = (rect: DOMRect) => {
    const move = (to: string | null) => void withChosen((nb) => changeNotebook(nb.id, { folderId: to }));
    const same = chosen.every((n) => (n.folderId ?? null) === (chosen[0].folderId ?? null)) ? (chosen[0].folderId ?? null) : undefined;
    setMenu({
      rect,
      items: [
        {
          label: "Neuer Ordner",
          icon: <Icon.plus />,
          onClick: async () => {
            const name = (await askText("Neuer Ordner"))?.trim();
            if (!name) return;
            const id = uid();
            await saveFolder({ id, name, parentId: folderId, color: FOLDER_COLORS[folders.length % FOLDER_COLORS.length], createdAt: Date.now() });
            move(id);
          },
        },
        ...(same !== undefined ? moveTargets(same, new Set(), move) : [{ label: "Dokumente (oberste Ebene)", onClick: () => move(null) }, ...moveTargets(null, new Set(), move)]),
      ],
    });
  };
  const shareChosen = async () => {
    setBusy("PDF wird erstellt …");
    try {
      await flushAll();
      const { exportPdf, downloadBytes, downloadBlob } = await import("../pdf/export");
      if (chosen.length === 1) downloadBytes(await exportPdf(chosen[0], await getPages(chosen[0])), `${chosen[0].title}.pdf`);
      else {
        const { blob, count, failed } = await takeout((i, n) => setBusy(`Heft ${i + 1} von ${n} …`), new Set(chosen.map((n) => n.id)));
        if (failed.length) await tell("Diese Hefte fehlen", failed.join("\n"));
        if (count) downloadBlob(blob, "Meganotes.zip");
      }
      setPicked(null);
    } catch (e) {
      void tell("Das hat nicht geklappt", errorOf(e));
    } finally {
      setBusy(null);
    }
  };
  const restore = (nb: Notebook) => changeNotebook(nb.id, { trashedAt: null, folderId: folders.some((f) => f.id === nb.folderId) ? nb.folderId : null });
  const deleteForGood = async (list: Notebook[]) => {
    if (!list.length || !(await sure(`${many(list.length)} endgültig löschen?`, "Löschen", "Das kann nicht rückgängig gemacht werden."))) return;
    for (const nb of list) await deleteNotebook(nb);
    setPicked(null);
    await reload();
  };

  const newItems: MenuItem[] = [
    { label: "Notizbuch", icon: <Icon.plus />, onClick: () => setCreating(true) },
    { label: "Ordner", icon: <Icon.folder />, onClick: () => setCreatingFolder(true) },
    { label: "PDF oder ZIP importieren", icon: <Icon.file />, onClick: () => fileRef.current?.click() },
    { label: "Blatt scannen", icon: <Icon.scan />, onClick: () => scanRef.current?.click() },
    { label: "Lernmethoden", icon: <Icon.bulb />, onClick: () => setMethods(true) },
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
      label: "Duplizieren",
      icon: <Icon.copy />,
      onClick: async () => {
        const base = nb.title.replace(/ Kopie( \d+)?$/, "") + " Kopie";
        const taken = new Set(all.map((n) => n.title));
        let title = base;
        for (let i = 2; taken.has(title); i++) title = `${base} ${i}`;
        await flushAll();
        await copyNotebook(nb, title);
        await reload();
      },
    },
    ...(faces.of.has(nb.id)
      ? [] // shows its first page
      : [{ label: "Umschlag", icon: <i className="menu-color" style={{ background: nb.cover }} />, onClick: () => setColoring({ title: "Umschlag", colors: COVER_COLORS, value: nb.cover, save: (cover) => changeNotebook(nb.id, { cover }) }) }]),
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
        await restore(nb);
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
    { label: "Farbe", icon: <i className="menu-color" style={{ background: f.color ?? "#8fa3d8" }} />, onClick: () => setColoring({ title: "Farbe", colors: FOLDER_COLORS, value: f.color, save: (color) => saveFolder({ ...f, color }) }) },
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
  const pick = (id: string) => {
    const s = new Set(picked);
    if (!s.delete(id)) s.add(id);
    setPicked(s);
  };
  const card = (nb: Notebook) => (
    <div key={nb.id} className={"nb-card" + (picked?.has(nb.id) ? " picked" : "")}>
      {badge(nb)}
      <button
        className="nb-cover-btn"
        aria-pressed={picked ? picked.has(nb.id) : undefined}
        onClick={(e) =>
          picked ? pick(nb.id) : nb.trashedAt ? setMenu({ rect: e.currentTarget.getBoundingClientRect(), items: trashItems(nb) }) : onOpen(nb.id)
        } aria-label={`${nb.title} öffnen`}
      >
        {faces.of.has(nb.id) ? (
          <Cover pageId={nb.pageIds[0]} face={faces.of.get(nb.id)!} stamp={faces.round} className="nb-thumb" />
        ) : (
          <div className="nb-cover" style={{ background: nb.cover }}>
            <div className="nb-spine" />
          </div>
        )}
        {picked && <i className="grid-check">{picked.has(nb.id) ? "✓" : ""}</i>}
      </button>
      <div className="nb-title">{syllables(nb.title)}</div>
      <div className="nb-meta">
        <div className="nb-date">
          {nb.trashedAt ? (
            `wird in ${Math.max(1, Math.ceil(TRASH_DAYS - (Date.now() - nb.trashedAt) / DAY))} Tagen gelöscht`
          ) : nb.folderId && nb.folderId !== folderId ? (
            <span className="nb-folder">{folders.find((f) => f.id === nb.folderId)?.name ?? ""}</span>
          ) : (
            <>
              {new Date(nb.updatedAt).toLocaleDateString("de-DE", { day: "numeric", month: "short", ...(new Date(nb.updatedAt).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) })} ·{" "}
              {nb.pageIds.length} {nb.pageIds.length === 1 ? "Seite" : "Seiten"}
            </>
          )}
        </div>
        <button
          className="icon-btn small"
          disabled={!!picked}
          aria-label="Optionen"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setMenu({ rect, items: nb.trashedAt ? trashItems(nb) : cardItems(nb, rect) });
          }}
        >
          <Icon.more />
        </button>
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
        <button className="folder-btn" disabled={!!picked} onClick={() => (setQuery(""), setFolderId(f.id))} aria-label={`${f.name} öffnen`}>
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
        <div className="nb-title">{syllables(f.name)}</div>
        <div className="nb-meta">
          <div className="nb-date">{parts.join(" · ") || "leer"}</div>
          <button
            className="icon-btn small"
            disabled={!!picked}
            aria-label="Ordner-Optionen"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setMenu({ rect, items: folderItems(f, rect) });
            }}
          >
            <Icon.more />
          </button>
        </div>
      </div>
    );
  };

  const take = (x: Note) => {
    const failed = (e: unknown) => void tell("Das hat nicht geklappt", errorOf(e));
    if (x.kind === "hello") void accept(x).catch(failed);
    else if (x.kind === "space")
      void joinSpace(x.code).then((id) => {
        dismiss(x);
        setFolderId(null);
        show("freunde");
        setSpace(id);
      }, failed);
    else if (x.kind !== "ask") onReceive({ ...(x.kind === "heft" ? { code: x.code } : { room: x.code }), note: x, folderId });
  };

  const grid = (children: ReactNode) => <div className="nb-grid">{children}</div>;
  const empty = notebooks !== null && all.length === 0 && folders.length === 0 && !trash;
  const top = !trash && !q && !folder;
  const social = top && view === "freunde" && !!account.share;
  const studying = (top && view === "lernen") || social;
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
              <button className="crumb" onClick={() => (setPicked(null), setTrash(false))}>
                <Icon.back /> Dokumente
              </button>
            </nav>
          )}
          {!q && !trash && path.length > 0 && (
            <nav className="crumbs" aria-label="Pfad">
              <button className="crumb" aria-label="Zurück" onClick={() => setFolderId(path.length > 1 ? path[path.length - 2].id : null)}>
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
                <button aria-pressed={!studying} onClick={() => show("")}>
                  Dokumente
                </button>
              </h1>
              <h1>
                <button aria-pressed={studying && !social} onClick={() => show("lernen")}>
                  Lernen
                </button>
              </h1>
              {account.share && (
                <h1>
                  <button aria-pressed={social} onClick={() => show("freunde")}>
                    Freunde
                    {!social && posts.some((p) => p.from && (p.came ?? p.at) > lastLook()) && <i className="dot" aria-label="Neues" />}
                  </button>
                </h1>
              )}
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

      {picked && (
        <div className="lib-quick picking">
          <button className="btn primary" onClick={() => setPicked(null)}>
            Fertig
          </button>
          <button className="btn" onClick={() => setPicked(chosen.length === onScreen.length ? new Set() : new Set(onScreen.map((n) => n.id)))}>
            {chosen.length === onScreen.length ? "Keine" : "Alle"}
          </button>
          <b>{chosen.length} ausgewählt</b>
        </div>
      )}
      {trash && !picked && trashed.length > 0 && (
        <div className="lib-quick">
          <button className="btn" onClick={() => setPicked(new Set())}>
            <Icon.check /> Auswählen
          </button>
          <button className="btn danger" onClick={() => void deleteForGood(trashed)}>
            <Icon.trash /> Papierkorb leeren
          </button>
        </div>
      )}
      {!empty && !q && !trash && !studying && !picked && (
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
          {items.length > 1 && (
            <button className="btn" onClick={() => setPicked(new Set())}>
              <Icon.check /> Auswählen
            </button>
          )}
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
          inbox.map((x) => x.kind !== "ask" && (
            <div key={x.n} className="post">
              <Avatar {...x} />
              <span>
                <b>{x.name}</b>
                {x.kind === "hello" && x.handle && <small>@{x.handle}</small>}
                {x.kind === "heft" ? `${x.title} · ${x.pages} ${x.pages === 1 ? "Seite" : "Seiten"}` : x.kind !== "hello" ? `lädt dich ein: ${x.title}` : "möchte sich mit dir verbinden"}
              </span>
              <button className="btn primary" onClick={() => take(x)}>
                {x.kind === "hello" ? "Annehmen" : x.kind === "space" ? "Reingehen" : "Ansehen"}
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
        {notebooks !== null && !empty && <Greeting onTake={(code) => onReceive({ code, folderId: null })} />}
        {space && <SpaceDialog id={space} onClose={() => setSpace(null)} onFriends={() => onReceive({ tab: "scan" })} />}
        {notebooks === null ? null : social ? (
          <Social notebooks={all} space={space} onSpace={setSpace} onAdd={(tab) => onReceive({ tab })} onTake={(code, cards) => onReceive({ code, cards, folderId: null })} />
        ) : studying ? (
          <Learn folders={folders} notebooks={all} onOpen={onOpen} onFriends={() => onReceive({ tab: "me" })} />
        ) : trash ? (
          binned.length ? (
            grid(binned.map(card))
          ) : (
            <p className="hint">{trashed.length ? "Nichts gefunden." : "Der Papierkorb ist leer."}</p>
          )
        ) : empty ? (
          <Welcome onOpen={onOpen} onTake={(code) => onReceive({ code, folderId: null })}>
              <button className="btn" onClick={() => setCreating(true)}>
                Neues Notizbuch
              </button>
              <button className="btn" onClick={() => setCreatingFolder(true)}>
                Ersten Ordner anlegen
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
          </Welcome>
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
                {!q && !picked && (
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
      {picked && (
        <footer className="grid-bar lib-bar">
          {trash ? (
            <>
              <button disabled={!chosen.length} onClick={() => void withChosen(restore)}>
                <Icon.undo /> Wiederherstellen
              </button>
              <button className="danger" disabled={!chosen.length} onClick={() => void deleteForGood(chosen)}>
                <Icon.trash /> Endgültig löschen
              </button>
            </>
          ) : (
            <>
              <button disabled={!chosen.length} onClick={(e) => moveChosen(e.currentTarget.getBoundingClientRect())}>
                <Icon.folder /> Verschieben
              </button>
              <button disabled={!chosen.length || !!busy} onClick={() => void shareChosen()}>
                <Icon.share /> Als PDF
              </button>
              <button
                className="danger"
                disabled={!chosen.length}
                onClick={() => void withChosen((nb) => (closeTab(nb.id), changeNotebook(nb.id, { trashedAt: Date.now() })), `${many(chosen.length)} im Papierkorb.`)}
              >
                <Icon.trash /> Papierkorb
              </button>
            </>
          )}
        </footer>
      )}
      {coloring && (
        <ColorDialog
          {...coloring}
          onClose={() => setColoring(null)}
          onPick={async (c) => {
            setColoring(null);
            await coloring.save(c);
            void reload();
          }}
        />
      )}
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
            began();
            const { own, ...rest } = o;
            const base = own && (await copyPaper(own));
            const nb = await createNotebook({ ...rest, folderId, ...(base ? { file: base.file, pages: [{ ...newPage("", "blank", "#ffffff", own.sheet), pdf: base.pdf }] } : {}) });
            setCreating(false);
            onOpen(nb.id);
          }}
        />
      )}
      {methods && (
        <MethodsDialog
          onClose={() => setMethods(false)}
          onDone={async (made: Made) => {
            const id = await keepMade(made, folderId);
            setMethods(false);
            onOpen(id);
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
