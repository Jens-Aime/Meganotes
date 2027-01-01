import { useCallback, useEffect, useRef, useState } from "react";
import type { Notebook, Page, Recording, TextItem, TutorMark, Stroke } from "../model/types";
import { addPages, type Binned, changeNotebook, deletePage, emptyBin, getNotebook, getPage, getPages, newPage, onRemoteChanges, saveNotebook, savePage } from "../model/db";
import { merge, same, type Rec } from "../sync/merge";
import { discardPage, flushAll, guard, pencil, pendingPage, queuePage, useSaveError } from "../model/saver";
import { uid } from "../model/ids";
import { getSettings, updateSettings, useSettings } from "../model/settings";
import { NoteEngine, type Selection, type ToolState } from "./engine";
import type { GuideKind } from "./guide";
import { Toolbar, PEN_COLORS, PEN_SIZES, HL_COLORS, HL_SIZES, ERASER_SIZES, TAPE_COLORS, TEXT_SIZES, loadPresets, savePresets, type Presets } from "./Toolbar";
import { ownImages, setClip, useClip, type Clip, copyOutside, fromTransfer, isOurs, readOutside, type Outside } from "./clipboard";
import { TextEditor } from "./TextEditor";
import { Calculator } from "./Calculator";
import { ElementPicker } from "./ElementPicker";
import { findTarget, linkAt } from "./follow";
import { FormulaDialog } from "./FormulaDialog";
import { MethodsDialog } from "../ui/Methods";
import type { Made } from "../learn/pages";
import { cardsOfGaps } from "../model/gather";
import { GraphForm } from "./GraphForm";
import { PageHistory } from "./PageHistory";
import { LinkDialog } from "./LinkDialog";
import { linkBox } from "../ink/items";
import { targetOf, type Target } from "../model/jump";
import { TableForm } from "./TableForm";
import { Beside, saveBeside, savedBeside } from "./Beside";
import { contentBox, saveElement } from "./elements";
import { TeacherBar } from "./TeacherBar";
import { formulaItem, itemBBox, prepareImage, textHeight } from "../ink/items";
import { strokeBBox, unionBBox, type BBox } from "../ink/geometry";
import type { TutorHost } from "../tutor/tools";
import { getFile, saveFile } from "../model/db";
import { copyPaper, paperFromPage } from "../model/papers";
import { ZoomWindow } from "./ZoomWindow";
import { turnPage } from "../ink/turn";
import { PageSidebar } from "./PageSidebar";
import { PageGrid } from "./PageGrid";
import { closeTab, openTab, useTabs } from "../model/tabs";
import { TutorPanel, pushTutorMessage, type TutorRequest } from "../tutor/TutorPanel";
import { useAccount } from "../tutor/account";
import { errorText, hasKey, liveCheck, readHandwriting } from "../tutor/ai";
import { addCards, changeCard } from "../model/cards";
import { CardEditor, CardsDialog } from "../ui/Cards";
import { AudioPlayer, RecordingsDialog } from "./Audio";
import { canvasToBase64 } from "../tutor/claude";
import { renderPageImage } from "../ink/pageRender";
import { importPdf, pdfLinkAt, pdfPageText, pdfTexts, pdfWords } from "../pdf/pdf";
import { lineBoxes, pickWords, wordsText } from "../pdf/words";
import { exportPdf, exportImages, downloadBytes, fileName, shareFiles } from "../pdf/export";
import { Icon } from "../ui/icons";
import { ClockButton } from "../ui/Clock";
import { setPlace } from "../model/timer";
import { RoomButton, TogetherDialog } from "../ui/Together";
import { sharedRoom, useRooms } from "../model/rooms";
import { CropDialog, ScanDialog } from "../ui/Scan";
import { SendDialog } from "../ui/SendDialog";
import { Dialog, Menu, Popover, type MenuItem } from "../ui/Menu";
import { SizePicker, TemplatePicker, lastPaper, rememberPaper, type Own, type Paper } from "../ui/TemplatePicker";
import { paperAfter, templateLeft } from "../ink/templates";
import { isDark } from "../ink/render";
import { PAPER_COLORS, type ImageItem, type OwnPaper } from "../model/types";
import type { Quad } from "../model/scan";
import { askText, errorOf, tell } from "../ui/ask";

const TOOLS_KEY = "meganotes.tools.v1";
const LIVE_USAGE_KEY = "meganotes.live.usage";
const LIVE_DAILY_LIMIT = 200;

/** Cost brake for the live tutor: at most LIVE_DAILY_LIMIT checks per day. */
function liveBudget(): boolean {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const u = JSON.parse(localStorage.getItem(LIVE_USAGE_KEY) ?? "{}");
    const n = u.d === today ? u.n : 0;
    if (n >= LIVE_DAILY_LIMIT) return false;
    localStorage.setItem(LIVE_USAGE_KEY, JSON.stringify({ d: today, n: n + 1 }));
  } catch {
    /* ignore */
  }
  return true;
}

function loadTools(): ToolState {
  const base: ToolState = {
    tool: "pen",
    penKind: "fountain",
    penColor: PEN_COLORS[0],
    penSize: PEN_SIZES[1],
    penLine: "solid",
    hlColor: HL_COLORS[0],
    hlSize: HL_SIZES[1],
    eraserSize: ERASER_SIZES[1],
    eraserMode: "stroke",
    eraserHl: false,
    eraserBack: false,
    hlStraight: false,
    tapeColor: TAPE_COLORS[0],
    textSize: TEXT_SIZES[1],
    lassoMode: "rect",
    fingerDraw: getSettings().fingerDraw,
    shapeHold: getSettings().shapeHold,
  };
  try {
    const raw = localStorage.getItem(TOOLS_KEY);
    if (raw) {
      const t = { ...base, ...JSON.parse(raw), fingerDraw: getSettings().fingerDraw, shapeHold: getSettings().shapeHold };
      if (["laser", "fade", "tape"].includes(t.tool)) t.tool = "pen"; // special tools don't stick
      return t;
    }
  } catch {
    /* ignore */
  }
  return base;
}

const PHONE = "(max-width: 620px)";

/** Not a page of a PDF that was brought in, but something to write on. */
const isPaper = (p: Page) => !p.pdf || !!p.pdf.repeat;
const onPaper = (notebookId: string, p: Paper, size = { width: p.width, height: p.height }): Page => ({
  ...newPage(notebookId, paperAfter(p.template), p.paper, { width: size.width, height: size.height }),
  ...(p.pdf ? { pdf: p.pdf } : {}),
});

/** the first line of the chosen words, on the screen */
const boxOf = (e: NoteEngine, p: { pageId: string; boxes: BBox[] }) => (p.boxes[0] ? e.toScreen(p.pageId, unionBBox(p.boxes)!) : null);

export function Editor({
  notebookId,
  onClose,
  onSwitch,
  onOpenSettings,
  onFriends,
}: {
  notebookId: string;
  onClose: () => void;
  onSwitch: (notebookId: string, page?: number) => void;
  onOpenSettings: () => void;
  onFriends: () => void;
}) {
  const settings = useSettings();
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<NoteEngine | null>(null);
  const [nb, setNb] = useState<Notebook | null>(null);
  const nbRef = useRef<Notebook | null>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [missing, setMissing] = useState(false);
  const [tools, setTools] = useState<ToolState>(loadTools);
  const [hist, setHist] = useState({ undo: false, redo: false });
  const [current, setCurrent] = useState(0);
  const [showPages, setShowPages] = useState(() => window.innerWidth > 1000 && !savedBeside(notebookId)?.id);
  const [showTutor, setShowTutor] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [spacing, setSpacing] = useState(false);
  /** printed words of a PDF that were chosen with the lasso */
  const [printed, setPrinted] = useState<{ pageId: string; boxes: BBox[]; text: string } | null>(null);
  const [selRect, setSelRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [moreMenu, setMoreMenu] = useState<DOMRect | null>(null);
  const [shareMenu, setShareMenu] = useState<DOMRect | null>(null);
  const [tplPopover, setTplPopover] = useState<DOMRect | null>(null);
  const [focusMark, setFocusMark] = useState<string | null>(null);
  const [tutorReq, setTutorReq] = useState<TutorRequest | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [editingText, setEditingText] = useState<{ pageId: string; item: TextItem; isNew: boolean } | null>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const [scans, setScans] = useState<File[] | null>(null);
  const [cropping, setCropping] = useState<{ pageId: string; item: ImageItem; file: Blob } | null>(null);
  const [insertMenu, setInsertMenu] = useState<DOMRect | null>(null);
  const [presets, setPresetState] = useState<Presets>(loadPresets);
  const setPresets = (p: Presets) => {
    setPresetState(p);
    savePresets(p);
  };
  const [elements, setElements] = useState<DOMRect | null>(null);
  const [sending, setSending] = useState(false);
  const [calc, setCalc] = useState(false);
  // not everything fits next to the title on a phone
  const [phone, setPhone] = useState(() => matchMedia(PHONE).matches);
  useEffect(() => {
    const m = matchMedia(PHONE);
    const on = () => setPhone(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  const [graph, setGraph] = useState<DOMRect | null>(null);
  const [table, setTable] = useState<DOMRect | null>(null);
  /** a formula being written: a new one, or one that is on the page */
  const [formula, setFormula] = useState<{ pageId: string; item: TextItem } | "new" | null>(null);
  /** another notebook next to this one, to look things up */
  const [beside, setBeside] = useState(() => !!savedBeside(notebookId)?.id);
  /** the list of pages was open before the other notebook came */
  const listBefore = useRef(false);
  const [selMore, setSelMore] = useState<DOMRect | null>(null);
  const [reading, setReading] = useState(false);
  const [teaching, setTeaching] = useState(false);
  const clip = useClip();
  /** the pen to return to after erasing */
  const lastPen = useRef<ToolState["tool"]>("pen");
  const [liveState, setLiveState] = useState<"idle" | "checking">("idle");
  const live = useRef({ pending: new Map<string, Set<string>>(), timer: 0, busy: false });
  const runLiveRef = useRef<() => void>(() => {});
  /** page the tutor last worked on, so follow-up tool calls land there */
  const focusIdx = useRef<number | null>(null);
  const saveError = useSaveError();
  const [undoPages, setUndoPages] = useState<{ page: Page; index: number }[] | null>(null);
  const [grid, setGrid] = useState<null | "view" | "select">(null);
  const [linkMenu, setLinkMenu] = useState<{ rect: DOMRect; url: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dialog, setDialog] = useState<null | "cards" | "audio" | "history" | "methods">(null);
  /** a page written from memory: first without looking, then next to the original */
  const [recall, setRecall] = useState<null | { source: string; page: string; step: "write" | "compare"; before: Set<string>; pen: string; list: boolean }>(null);
  const [newCard, setNewCard] = useState<Blob | null>(null);
  const [cardText, setCardText] = useState<string | null>(null);
  const [playing, setPlaying] = useState<Recording | null>(null);
  /** handwriting turned into text, before it is used */
  const [readText, setReadText] = useState<{ text: string; pageId: string; ids: Set<string>; box: BBox } | null>(null);
  const [together, setTogether] = useState(false);
  const account = useAccount();
  const tabs = useTabs();
  const pdfRef = useRef<HTMLInputElement>(null);
  const thumbTimer = useRef(0);

  // ---------------------------------------------------------------- persistence

  /** pages that were the waiting one at the end when this notebook was opened */
  const adopted = useRef(new Set<string>());
  const queueSave = useCallback((p: Page) => {
    queuePage(p);
    sharedRoom(p.notebookId)?.undone(p);
    const n = nbRef.current;
    if (!n) return;
    const upd = { ...n, updatedAt: Date.now() };
    nbRef.current = upd;
    const e = engineRef.current;
    if (n.pageIds.includes(p.id) || !e?.page(p.id)) return guard(saveNotebook(upd));
    // first stroke on the spare page: from now on it belongs to the notebook
    upd.pageIds = [...n.pageIds, p.id];
    adopted.current.add(p.id);
    setNb(upd);
    setPages((ps) => (ps.some((x) => x.id === p.id) ? ps : [...ps, p]));
    const keep = (): Promise<void> => {
      const page = e.page(p.id);
      const book = nbRef.current;
      if (!page || book?.id !== n.id) return Promise.resolve();
      return addPages(book, [page]).catch((err) => {
        setTimeout(() => void keep(), 4000);
        guard(Promise.reject(err));
      });
    };
    void keep();
  }, []);

  // closing the editor: write the last strokes right away
  useEffect(() => () => void flushAll().catch(() => {}), []);

  const syncPagesState = useCallback(() => {
    // previews are expensive on full pages: refresh them once the pen has rested
    clearTimeout(thumbTimer.current);
    const refresh = () => {
      const e = engineRef.current;
      if (e?.active || e?.helper?.active) thumbTimer.current = window.setTimeout(refresh, 800);
      else if (e) setPages([...e.pages]);
    };
    thumbTimer.current = window.setTimeout(refresh, 2500);
  }, []);

  const printedRef = useRef(printed);
  printedRef.current = printed;
  useEffect(() => {
    const e = engineRef.current;
    e?.markText(printed);
    if (e && printed) setSelRect(boxOf(e, printed));
  }, [printed]);
  /** a marker over the chosen words, line by line */
  const highlightPrinted = () => {
    const e = engineRef.current;
    const page = printed && e?.pages.find((p) => p.id === printed.pageId);
    if (!page) return;
    const lines = printed.boxes.map((b): Stroke => {
      const y = b.y + b.h / 2;
      const r = Math.min(b.h, b.w) / 2; // the ends are round
      return { id: uid(), kind: "highlighter", color: tools.hlColor, size: b.h, shape: true, points: [[b.x + r * 0.5, y, 0.5], [b.x + b.w - r * 0.5, y, 0.5]] };
    });
    e!.change(page.id, { strokes: [...page.strokes, ...lines] });
    setPrinted(null);
  };

  // ---------------------------------------------------------------- engine

  useEffect(() => {
    let alive = true;
    const engine = new NoteEngine(hostRef.current!, tools, {
      onPageChanged: (p) => {
        queueSave(p);
        syncPagesState();
      },
      onHistory: (u, r) => setHist({ undo: u, redo: r }),
      onView: (i) => {
        setCurrent(i);
        if (engine.selection) setSelRect(engine.selectionScreenRect());
        else if (printedRef.current) setSelRect(boxOf(engine, printedRef.current));
      },
      onSelection: (sel) => {
        setSelection(sel);
        setSelRect(sel ? engine.selectionScreenRect() : null);
      },
      onMarkTap: (_page, mark) => {
        setShowTutor(true);
        setFocusMark(mark.id);
      },
      onEditText: (page, item, isNew) => {
        engine.clearSelection();
        if (item.math) return setFormula({ pageId: page.id, item });
        engine.setEditing(item.id);
        setEditingText({ pageId: page.id, item, isNew });
      },
      onEraserDone: () => setTools((t) => ({ ...t, tool: lastPen.current })),
      onFingerTap: (n) => {
        if (!getSettings().fingerTaps) return;
        if (n === 2) engine.undo();
        else engine.redo();
      },
      onDragging: setDragging,
      onTap: async (page, x, y) => {
        const own = linkAt(page, x, y);
        if (own) return void followRef.current(own, page, x, y);
        if (!page.pdf) return engine.followCalendar(page, x, y);
        const link = await pdfLinkAt(page.pdf.fileId, page.pdf.pageIndex, x, y, page.pdf.turn);
        if (!link || !alive) return;
        if ("url" in link) return void followRef.current(link, page, x, y);
        const to = engine.pages.find((p) => p.pdf?.fileId === page.pdf!.fileId && p.pdf.pageIndex === link.pageIndex);
        if (to) void followRef.current({ page: to.id }, page, x, y);
      },
      onSpacing: setSpacing,
      onTextLeft: () => setPrinted(null),
      onLassoMissed: async (page, path, frame) => {
        const words = await pdfWords(page.pdf!.fileId, page.pdf!.pageIndex, page.pdf!.turn).catch(() => []);
        if (!alive || engine.selection) return;
        const hit = pickWords(words, path, frame);
        const boxes = lineBoxes(hit);
        setPrinted(hit.length ? { pageId: page.id, boxes, text: wordsText(hit) } : null);
      },
      onScribbled: (n) => flash(n === 1 ? "Weggekritzelt." : `${n} Striche weggekritzelt.`),
      onStrokeDone: (page, stroke) => {
        sharedRoom(notebookId)?.drew(page, stroke);
        const st = getSettings();
        if (!st.liveTutor || !hasKey(st)) return;
        const L = live.current;
        if (!L.pending.has(page.id)) L.pending.set(page.id, new Set());
        L.pending.get(page.id)!.add(stroke.id);
        clearTimeout(L.timer);
        // wait for a writing pause before looking
        L.timer = window.setTimeout(() => runLiveRef.current(), 2500);
      },
      onPenDetected: () => {
        if (getSettings().fingerDraw && !localStorage.getItem("meganotes.penSeen")) {
          localStorage.setItem("meganotes.penSeen", "1");
          updateSettings({ fingerDraw: false });
          setTools((t) => ({ ...t, fingerDraw: false }));
        }
      },
    });
    engineRef.current = engine;
    pencil.down = () => engine.active || !!engine.helper?.active;
    pencil.busy = () => engine.occupied || !!engine.helper?.occupied;
    (window as unknown as { __engine?: NoteEngine }).__engine = engine; // for debugging/tests
    engine.setDarkDesk(getSettings().darkDesk);
    engine.setSideways(getSettings().sideways);
    // the next page is always there already, with the same paper (after a PDF: its size)
    engine.spareFor = (ps) => {
      const last = ps[ps.length - 1];
      if (!last || !nbRef.current) return null;
      const paper: Paper = isPaper(last) ? last : (ps.findLast((x) => !x.pdf) ?? lastPaper());
      return onPaper(nbRef.current.id, paper, last);
    };
    (async () => {
      const n = await getNotebook(notebookId);
      if (!alive) return;
      if (!n) {
        closeTab(notebookId);
        setMissing(true);
        return;
      }
      // closed a moment ago: what couldn't be saved yet is newer
      const ps = (await getPages(n)).map((p) => pendingPage(p.id) ?? p);
      if (!alive) return;
      n.openedAt = Date.now();
      guard(saveNotebook(n));
      openTab(n.id, n.title);
      nbRef.current = n;
      setNb(n);
      setPages(ps);
      engine.setPages(ps, false);
      if (n.lastPage && n.lastPage <= ps.length) {
        engine.scrollToPage(n.lastPage);
        setCurrent(n.lastPage);
      }
    })();
    return () => {
      alive = false;
      pencil.down = () => false;
      pencil.busy = () => false;
      clearTimeout(thumbTimer.current);
      engine.destroy();
      engineRef.current = null;
      delete (window as unknown as { __engine?: NoteEngine }).__engine;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebookId]);

  useEffect(() => {
    if (engineRef.current) engineRef.current.tools = tools;
    if (tools.tool === "pen" || tools.tool === "highlighter") lastPen.current = tools.tool;
    try {
      const { fingerDraw: _f, shapeHold: _s, ...rest } = tools;
      localStorage.setItem(TOOLS_KEY, JSON.stringify(rest));
    } catch {
      /* ignore */
    }
    if (tools.fingerDraw !== getSettings().fingerDraw) updateSettings({ fingerDraw: tools.fingerDraw });
    if (tools.tool !== "lasso") engineRef.current?.clearSelection();
    engineRef.current?.requestOverlay();
  }, [tools]);

  useEffect(() => {
    setTools((t) =>
      t.fingerDraw === settings.fingerDraw && t.shapeHold === settings.shapeHold
        ? t
        : { ...t, fingerDraw: settings.fingerDraw, shapeHold: settings.shapeHold },
    );
    engineRef.current?.setDarkDesk(settings.darkDesk);
    if (engineRef.current) engineRef.current.zoomLocked = settings.zoomLock;
    engineRef.current?.setSideways(settings.sideways);
  }, [settings.sideways, settings.fingerDraw, settings.darkDesk, settings.shapeHold, settings.zoomLock]);

  // changes from another device while the notebook is open
  useEffect(
    () =>
      onRemoteChanges((changes) => {
        const e = engineRef.current;
        const n = nbRef.current;
        if (!e || !n) return;
        let ps = e.pages;
        for (const c of changes) {
          const cur = c.store === "pages" && c.after && e.page(c.id);
          if (!cur) continue;
          const next = merge("pages", c.before ?? null, cur as unknown as Rec, c.after!) as unknown as Page;
          e.pageFromElsewhere(next);
          if (!same(next as unknown as Rec, c.after!)) queuePage(next, true);
          ps = e.pages;
        }
        const c = changes.find((x) => x.store === "notebooks" && x.id === n.id);
        if (c && !c.after) {
          nbRef.current = null; // deleted for good: nothing may write it back
          e.pages.forEach((p) => discardPage(p.id));
          setMissing(true);
          return;
        }
        if (!c) {
          if (changes.some((x) => x.store === "pages")) setPages([...ps]);
          return;
        }
        const next = merge("notebooks", c.before ?? null, n as unknown as Rec, c.after!) as unknown as Notebook;
        nbRef.current = next;
        setNb(next);
        openTab(next.id, next.title);
        const show = async (): Promise<void> => {
          const want = nbRef.current!.pageIds;
          const have = new Map(e.pages.map((p) => [p.id, p]));
          const missing = want.filter((id) => !have.has(id));
          for (const p of await Promise.all(missing.map(getPage))) if (p) have.set(p.id, p);
          if (engineRef.current !== e || !nbRef.current) return;
          if (nbRef.current.pageIds !== want) return show(); // a page was added or moved here meanwhile
          for (const p of e.pages) if (have.has(p.id)) have.set(p.id, p); // written on in the meantime
          const list = want.flatMap((id) => have.get(id) ?? []);
          if (list.map((p) => p.id).join() !== e.pages.map((p) => p.id).join()) {
            e.setPagesInPlace(list);
          }
          setPages([...e.pages]);
        };
        void show();
      }),
    [],
  );

  // remember the last page
  useEffect(() => {
    const n = nbRef.current;
    if (!n || n.lastPage === current) return;
    const t = setTimeout(() => {
      const upd = { ...nbRef.current!, lastPage: current };
      nbRef.current = upd;
      guard(saveNotebook(upd));
    }, 800);
    return () => clearTimeout(t);
  }, [current]);

  const clipKeys = useRef({ copy: (_cut?: boolean) => {}, paste: (_o?: Outside) => {}, ask: () => {} });
  const pasted = useRef(false);
  useEffect(() => {
    setPrinted(null);
    engineRef.current?.setSpacing(false);
  }, [tools.tool, reading, teaching]);
  // keyboard shortcuts (iPad keyboard / desktop)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input,textarea")) return;
      // a window or a menu lies on top: the page below doesn't hear the keys
      if (document.querySelector(".dialog-backdrop, .popover-backdrop, .grid-view")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) engineRef.current?.redo();
        else engineRef.current?.undo();
      } else if (mod && ["c", "x"].includes(e.key.toLowerCase()) && engineRef.current?.selection) {
        e.preventDefault();
        clipKeys.current.copy(e.key.toLowerCase() === "x");
      } else if (mod && e.key.toLowerCase() === "v") {
        // other apps' things come with a paste event; some browsers send none if nothing can be typed into
        pasted.current = false;
        setTimeout(() => !pasted.current && clipKeys.current.ask(), 120);
      } else if ((e.key === "Backspace" || e.key === "Delete") && engineRef.current?.selection) {
        engineRef.current.deleteSelection();
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        engineRef.current?.selectAll();
      } else if (["PageDown", "PageUp", "ArrowRight", "ArrowLeft"].includes(e.key) && !mod) {
        // also what a remote control for presentations sends
        e.preventDefault();
        const to = (engineRef.current?.currentIndex() ?? 0) + (e.key === "PageDown" || e.key === "ArrowRight" ? 1 : -1);
        engineRef.current?.scrollToPage(to); // also to the empty one at the end
      }
    };
    const paste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input,textarea") || document.querySelector(".dialog-backdrop")) return;
      pasted.current = true;
      e.preventDefault();
      clipKeys.current.paste(fromTransfer(e.clipboardData));
    };
    // without this Safari only pastes into text fields
    const before = (e: Event) => void ((e.target as HTMLElement)?.closest?.("input,textarea") || e.preventDefault());
    window.addEventListener("beforepaste", before);
    window.addEventListener("keydown", k);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("keydown", k);
      window.removeEventListener("paste", paste);
      window.removeEventListener("beforepaste", before);
    };
  }, []);

  const toastTimer = useRef(0);
  /** Goes where a link leads; `from` offers the way back. */
  const follow = async (to: Target, page: Page, x: number, y: number) => {
    const e = engineRef.current!;
    if ("url" in to) {
      const host = hostRef.current!.getBoundingClientRect();
      const r = e.toScreen(page.id, { x, y, w: 1, h: 1 });
      if (r) setLinkMenu({ url: to.url, rect: new DOMRect(host.x + r.x, host.y + r.y, 1, 8) });
      return;
    }
    const i = "page" in to ? e.pages.findIndex((p) => p.id === to.page) : -1;
    if (i >= 0) {
      if (e.pages[i].id === page.id) return;
      setWayBack(e.viewNow(page.id));
      clearTimeout(backTimer.current);
      backTimer.current = window.setTimeout(() => setWayBack(null), 12_000);
      e.scrollToPage(i);
      return;
    }
    const there = await findTarget(to);
    if (!there) return flash("notebook" in to ? "Dieses Heft gibt es hier nicht mehr." : "Diese Seite gibt es hier nicht mehr.");
    if (there.id !== notebookId) onSwitch(there.id, there.page);
  };
  const followRef = useRef(follow);
  followRef.current = follow;
  const [wayBack, setWayBack] = useState<ReturnType<NoteEngine["viewNow"]>>(null);
  const backTimer = useRef(0);
  useEffect(() => () => clearTimeout(backTimer.current), []);
  /** what is being linked: the selected text, or a new box */
  const [linking, setLinking] = useState<{ now?: string; selected: boolean } | null>(null);

  const flash = (t: string) => {
    setToast(t);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), Math.max(2200, t.length * 55));
  };

  // ---------------------------------------------------------------- page ops

  const setAllPages = (ps: Page[], n: Notebook) => {
    // it took a moment to get here, and someone may have gone on writing
    const e = engineRef.current;
    ps = ps.map((p) => e?.page(p.id) ?? p);
    for (const id of adopted.current) {
      const p = !ps.some((x) => x.id === id) && e?.page(id);
      if (!p) continue;
      ps = [...ps, p];
      n = { ...n, pageIds: [...n.pageIds, id] };
    }
    nbRef.current = n;
    setNb(n);
    setPages(ps);
    engineRef.current?.setPages(ps);
    guard(saveNotebook(n));
  };

  /** Returns where the new page is. */
  const addPage = async (after = current, paper?: Paper) => {
    const e = engineRef.current!;
    after = Math.min(after, e.pages.length - 1);
    // same paper as the page before; after a PDF page the nearest own page or the last choice
    const own = e.pages.slice(0, after + 1).reverse().find(isPaper);
    const ref: Paper = paper ?? own ?? lastPaper();
    const p = onPaper(nbRef.current!.id, ref);
    await savePage(p);
    const n = nbRef.current!; // others may have changed something meanwhile
    const ps = [...e.pages];
    ps.splice(after + 1, 0, p);
    setAllPages(ps, { ...n, pageIds: ps.map((x) => x.id), updatedAt: Date.now() });
    e.scrollToPage(after + 1);
    focusIdx.current = after + 1;
    return after + 1;
  };

  /** One page on. From the empty page at the end this makes it a real one, with a new one behind it. */
  const nextPage = () => {
    const e = engineRef.current!;
    const i = e.currentIndex();
    if (i >= e.pages.length && e.spare) {
      const p = e.spare;
      e.pageUpdated(p, false);
      queueSave(p);
    }
    e.scrollToPage(i + 1);
  };

  const clonePage = (src: Page, notebookId: string): Page => ({
    ...src,
    id: uid(),
    notebookId,
    strokes: src.strokes.map((s) => ({ ...s, id: uid() })),
    items: (src.items ?? []).map((it) => ({ ...it, id: uid() })),
    marks: [],
    updatedAt: Date.now(),
  });

  /** Copies of these pages, placed after the last of them. */
  const duplicatePages = async (idx: number[]) => {
    const e = engineRef.current!;
    const n = nbRef.current!;
    const copies = idx.flatMap((i) => (e.pages[i] ? [clonePage(e.pages[i], n.id)] : []));
    if (!copies.length) return;
    const at = Math.max(...idx) + 1;
    const ps = [...e.pages];
    ps.splice(at, 0, ...copies);
    const nn = { ...n, pageIds: ps.map((x) => x.id), updatedAt: Date.now() };
    await addPages(nn, copies);
    setAllPages(ps, nn);
    setTimeout(() => e.scrollToPage(at), 30);
  };
  /** Pages of a PDF that lie on their side; paper has portrait and landscape instead. */
  const turnPages = (idx: number[]) => {
    const e = engineRef.current!;
    for (const i of idx) {
      const p = e.pages[i];
      if (!p?.pdf) continue;
      const np = turnPage(p);
      e.pageUpdated(np);
      queueSave(np);
    }
    e.resetHistory(); // what is in there still lies the other way
    e.setPages([...e.pages]);
    setPages([...e.pages]);
  };
  const duplicatePage = (i = current) => duplicatePages([i]);

  const removePages = async (idx: number[]) => {
    const e = engineRef.current!;
    const n = nbRef.current!;
    if (e.pages.length <= idx.length) {
      flash("Ein Notizbuch braucht mindestens eine Seite.");
      return;
    }
    const gone = idx.map((index) => ({ page: e.pages[index], index }));
    const ids = new Set(gone.map((g) => g.page.id));
    const ps = e.pages.filter((x) => !ids.has(x.id));
    ids.forEach((id) => adopted.current.delete(id));
    const nn = { ...n, pageIds: ps.map((x) => x.id), updatedAt: Date.now() };
    await saveNotebook(nn); // first the list, so it never points to missing pages
    for (const { page, index } of gone) {
      discardPage(page.id);
      await deletePage(page, index);
    }
    e.resetHistory();
    setAllPages(ps, nn);
    // not on to the empty page at the end
    if (e.currentIndex() >= ps.length) e.scrollToPage(ps.length - 1);
    setUndoPages(gone);
  };
  const removePage = (i = current) => removePages([i]);

  // offer to bring deleted pages back for a while
  useEffect(() => {
    if (!undoPages) return;
    const t = setTimeout(() => setUndoPages(null), 12000);
    return () => clearTimeout(t);
  }, [undoPages]);

  const restorePages = async () => {
    const e = engineRef.current!;
    const n = nbRef.current!;
    const gone = undoPages!;
    setUndoPages(null);
    const ps = [...e.pages];
    for (const { page, index } of gone) ps.splice(index, 0, page); // ascending
    const nn = { ...n, pageIds: ps.map((x) => x.id), updatedAt: Date.now() };
    await addPages(nn, gone.map((g) => g.page));
    await emptyBin(gone.map((g) => g.page.id));
    setAllPages(ps, nn);
    e.scrollToPage(gone[0].index);
  };

  /** Back from the bin, as new pages: the old names are deleted on other devices for good. */
  const unbin = async (b: Binned) => {
    const e = engineRef.current!;
    const n = nbRef.current!;
    const page = clonePage(b.page, n.id);
    const at = Math.min(b.index, e.pages.length);
    const ps = [...e.pages];
    ps.splice(at, 0, page);
    const nn = { ...n, pageIds: ps.map((x) => x.id), updatedAt: Date.now() };
    await addPages(nn, [page]);
    await emptyBin([b.id]);
    setAllPages(ps, nn);
    setUndoPages(null);
    return at;
  };

  /** Put pages in front of page `before`, keeping their order. */
  const movePages = (idx: number[], before: number) => {
    const e = engineRef.current!;
    const n = nbRef.current!;
    const set = new Set(idx);
    const picked = idx.map((i) => e.pages[i]);
    const keep = (from: number, to: number) => e.pages.slice(from, to).filter((_, k) => !set.has(from + k));
    const ps = [...keep(0, before), ...picked, ...keep(before, e.pages.length)];
    setAllPages(ps, { ...n, pageIds: ps.map((x) => x.id), updatedAt: Date.now() });
  };

  const copyPagesTo = async (idx: number[], to: Notebook) => {
    const e = engineRef.current!;
    await flushAll().catch(() => {});
    const fresh = await getNotebook(to.id);
    if (!fresh) return;
    const copies = idx.map((i) => clonePage(e.pages[i], to.id));
    await addPages({ ...fresh, pageIds: [...fresh.pageIds, ...copies.map((c) => c.id)], updatedAt: Date.now() }, copies);
    flash(`${copies.length === 1 ? "Seite" : `${copies.length} Seiten`} ans Ende von „${to.title}“ kopiert.`);
  };

  /** Insert all pages of a PDF after the current page. */
  const insertPdf = async (file: File | undefined) => {
    const e = engineRef.current;
    if (!file || !e) return;
    flash("PDF wird eingefügt …");
    try {
      const { file: stored, pages: added } = await importPdf(file);
      const n = nbRef.current!;
      const at = Math.min(e.currentIndex() + 1, e.pages.length);
      const ps = [...e.pages];
      ps.splice(at, 0, ...added.map((p) => ({ ...p, notebookId: n.id })));
      const nn = { ...n, pageIds: ps.map((x) => x.id), updatedAt: Date.now() };
      await addPages(nn, ps.slice(at, at + added.length), stored);
      setAllPages(ps, nn);
      e.scrollToPage(at);
      flash(`${added.length} ${added.length === 1 ? "Seite" : "Seiten"} eingefügt.`);
      void pdfTexts(stored.id);
      return true;
    } catch (err) {
      void tell("Das PDF konnte nicht eingefügt werden", errorOf(err));
      return false;
    }
  };

  /** Pages made by the app: after this one, and what belongs to them at the end. */
  const insertMade = async ({ pages: made, after = [], cards = [], hints = [] }: Pick<Made, "pages" | "after" | "cards" | "hints">) => {
    const e = engineRef.current!;
    const n = nbRef.current!;
    const at = Math.min(e.currentIndex() + 1, e.pages.length);
    const [a, b] = [made, after].map((l) => l.map((p) => ({ ...p, notebookId: n.id })));
    const ps = [...e.pages.slice(0, at), ...a, ...e.pages.slice(at), ...b];
    const nn = { ...n, pageIds: ps.map((x) => x.id), updatedAt: Date.now() };
    await addPages(nn, [...a, ...b]);
    if (cards.length) await addCards(n.id, cards);
    for (const h of hints) await changeCard(h.id, { hint: h.hint });
    setAllPages(ps, nn);
    setTimeout(() => e.scrollToPage(at), 30);
    if (cards.length) flash(cards.length === 1 ? "1 neue Karte" : `${cards.length} neue Karten`);
  };

  const startRecall = async () => {
    const e = engineRef.current!;
    const source = e.pages[Math.min(e.currentIndex(), e.pages.length - 1)];
    const size = { width: source.width, height: source.height };
    const page = newPage("", "recall", "#ffffff", size);
    const day = new Date().toLocaleDateString("de-DE", { day: "numeric", month: "short" });
    page.items = [{ id: uid(), type: "text", x: size.width - 34 - (size.width - 68) / 3.4, y: 43, w: 120, text: day, size: 14, color: "#1d1d1f" }];
    if (source.bookmark) page.items.push({ id: uid(), type: "text", x: 30, y: 43, w: (size.width - 68) * 0.66, text: source.bookmark, size: 14, color: "#1d1d1f", bold: true });
    await insertMade({ pages: [page] });
    if (beside) toggleBeside();
    setRecall({ source: source.id, page: page.id, step: "write", before: new Set(), pen: tools.penColor, list: showPages });
  };
  const endRecall = () => {
    if (recall?.step === "compare") {
      setTools((x) => ({ ...x, penColor: recall.pen }));
      if (beside) toggleBeside();
      if (recall.list) setShowPages(true);
    }
    setRecall(null);
  };
  const goOnRecall = async () => {
    const e = engineRef.current!;
    const page = recall && e.page(recall.page);
    const at = recall ? e.pages.findIndex((p) => p.id === recall.source) : -1;
    if (!recall || !page || at < 0) return setRecall(null);
    if (recall.step === "write") {
      // now with the original next to it; what is added in red was missing
      saveBeside(notebookId, notebookId, at);
      setShowPages(false);
      setShowTutor(false);
      setBeside(true);
      setTools((x) => ({ ...x, tool: "pen", penColor: "#d32f2f" }));
      setRecall({ ...recall, step: "compare", before: new Set(page.strokes.map((s) => s.id)) });
      return;
    }
    endRecall();
    const gaps = page.strokes.filter((s) => s.kind === "pen" && !recall.before.has(s.id)).map((s) => s.id);
    if (!gaps.length) return;
    await flushAll().catch(() => {});
    const n = await cardsOfGaps(notebookId, page, new Set(gaps), e.pages[at].bookmark || `${nbRef.current!.title}, Seite ${at + 1}`);
    if (n) flash(n === 1 ? "1 neue Karte" : `${n} neue Karten`);
  };

  const movePage = (i: number, j: number) => {
    const e = engineRef.current!;
    const n = nbRef.current!;
    if (j < 0 || j >= e.pages.length || i === j) return;
    const ps = [...e.pages];
    ps.splice(j, 0, ...ps.splice(i, 1));
    setAllPages(ps, { ...n, pageIds: ps.map((x) => x.id), updatedAt: Date.now() });
    setTimeout(() => {
      e.scrollToPage(j);
      setCurrent(j);
    }, 30);
  };

  const setBookmark = (i: number, name: string | undefined) => {
    const e = engineRef.current!;
    const { bookmark: _old, ...rest } = e.pages[i];
    const np: Page = name === undefined ? rest : { ...rest, bookmark: name };
    e.pageUpdated(np, false);
    queueSave(np);
    setPages([...e.pages]);
  };

  /** Change the paper of this page, or of all own pages in the notebook. */
  const changePaper = (paper: Paper, all = false) => {
    const e = engineRef.current!;
    rememberPaper(paper);
    for (const [i, p] of [...e.pages, ...(!all && e.spare ? [e.spare] : [])].entries()) {
      if (!isPaper(p) || (!all && i !== current)) continue;
      const { template, width, height, pdf } = paper;
      const { pdf: _, ...rest } = p;
      const np = { ...rest, ...(pdf ? { pdf } : {}), template, width, height, paper: paper.paper, updatedAt: Date.now() };
      e.pageUpdated(np);
      queueSave(np);
    }
    setPages([...e.pages]);
  };

  /** One of the person's own templates: under this page, or on a new one if this is a page of a PDF. */
  const useOwnPaper = async (own: OwnPaper) => {
    try {
      const { file, pdf } = await copyPaper(own);
      await saveFile(file);
      const paper: Paper = { template: "blank", paper: "#ffffff", width: own.sheet.width, height: own.sheet.height, pdf };
      if (curPage && isPaper(curPage)) return changePaper(paper);
      setTplPopover(null);
      await addPage(current, paper);
    } catch (e) {
      void tell("Das hat nicht geklappt", errorOf(e));
    }
  };
  const ownPaper: Own = {
    onPick: (p) => void useOwnPaper(p),
    onSave: async () => {
      const name = (await askText("Name der Vorlage", nb?.title ?? ""))?.trim();
      if (name && curPage) await paperFromPage(name.slice(0, 60), curPage);
    },
  };

  /** Share pages (all without a list) as one PDF or as pictures. */
  const doExport = async (idx?: number[], as: "pdf" | "images" = "pdf") => {
    const n = nbRef.current;
    const e = engineRef.current;
    if (!n || !e) return;
    flash(as === "pdf" ? "PDF wird erstellt …" : "Bilder werden erstellt …");
    const base = fileName(n.title);
    try {
      const list = (idx ?? e.pages.map((_, i) => i)).map((index) => ({ page: e.pages[index], index }));
      if (as === "images") return shareFiles(await exportImages(base, list));
      const bytes = await exportPdf(n, list.map((x) => x.page));
      const part = !idx ? "" : idx.length === 1 ? ` - Seite ${idx[0] + 1}` : ` - ${idx.length} Seiten`;
      downloadBytes(bytes, `${base}${part}.pdf`);
    } catch (err) {
      void tell("Export fehlgeschlagen", errorOf(err));
    }
  };

  const copySelection = (cut = false) => {
    const e = engineRef.current;
    const c = e?.selectionContent();
    if (!e || !c) return;
    setClip(c);
    copyOutside(c);
    if (cut) e.deleteSelection();
    else e.clearSelection();
    flash("Kopiert.");
  };

  /** Put a drawing onto the page and select it, so it can be moved right away. */
  const place = (c: Clip) => {
    setTools((t) => ({ ...t, tool: "lasso" }));
    setTimeout(() => engineRef.current?.paste(c), 0);
  };

  const selectedImage = () => {
    const s = engineRef.current?.selection;
    const it = s?.ids.size === 1 ? engineRef.current!.page(s.pageId)?.items?.find((i) => s.ids.has(i.id)) : undefined;
    return it?.type === "image" ? { pageId: s!.pageId, item: it } : null;
  };
  const startCrop = async () => {
    const it = selectedImage();
    const f = it && (await getFile(it.item.fileId));
    if (it && f) setCropping({ ...it, file: new Blob([f.data], { type: f.type }) });
  };
  const crop = async (r: { blob: Blob; width: number; height: number; quad: Quad }) => {
    const { pageId, item } = cropping!;
    const e = engineRef.current;
    const now = e?.page(pageId)?.items?.find((i) => i.id === item.id);
    if (!e || now?.type !== "image") return; // deleted elsewhere meanwhile
    const fileId = uid();
    await saveFile({ id: fileId, name: "Bild", type: r.blob.type, data: r.blob });
    // what is left stays where it was
    const xs = r.quad.map((c) => c[0]),
      ys = r.quad.map((c) => c[1]);
    const w = (Math.max(...xs) - Math.min(...xs)) * now.w;
    const next = { ...now, fileId, w, h: (w * r.height) / r.width, x: now.x + Math.min(...xs) * now.w, y: now.y + Math.min(...ys) * now.h };
    e.upsertItem(pageId, next);
    e.selectIds(pageId, new Set([item.id]));
  };

  const keepAsElement = async () => {
    const c = engineRef.current?.selectionContent();
    if (!c) return;
    const name = await askText("Name des Elements", "Mein Element");
    if (name === null) return;
    await saveElement(name.trim() || "Element", c);
    engineRef.current?.clearSelection();
    flash("Als Element gespeichert.");
  };

  const [guide, setGuide] = useState<GuideKind | null>(null);
  const layGuide = (kind: GuideKind | null) => {
    engineRef.current?.layGuide(kind);
    setGuide(kind);
    // ready to draw
    if (kind && tools.tool !== "pen" && tools.tool !== "highlighter") setTools((t) => ({ ...t, tool: "pen" }));
  };

  const toggleReading = () => {
    engineRef.current?.setReading(!reading);
    setReading(!reading);
  };

  const pasteClip = async () => {
    const e = engineRef.current;
    if (!e || !clip) return;
    place(await ownImages(clip));
  };

  const insertImage = async (file: File | undefined, at?: DOMPoint) => {
    const e = engineRef.current;
    if (!file || !e) return;
    try {
      const img = await prepareImage(file);
      const fileId = uid();
      await saveFile({ id: fileId, name: file.name, type: img.type, data: img.blob });
      const hit = at && e.hitPage(at.x, at.y);
      const page = hit ? hit.page : e.currentPage();
      if (!page) return;
      const vis = e.visibleRegion(page);
      const w = Math.min(page.width * 0.5, vis.w * 0.7, img.width);
      const h = (w * img.height) / img.width;
      const item = {
        id: uid(),
        type: "image" as const,
        fileId,
        w,
        h,
        x: hit ? Math.max(0, Math.min(page.width - w, hit.x - w / 2)) : Math.max(0, vis.x + (vis.w - w) / 2),
        y: hit ? Math.max(0, Math.min(page.height - h, hit.y - h / 2)) : Math.max(0, vis.y + Math.min(60, (vis.h - h) / 2)),
      };
      e.addContent(page.id, { items: [item] });
      setTools((t) => ({ ...t, tool: "lasso" }));
      setTimeout(() => e.selectIds(page.id, new Set([item.id])), 0);
    } catch (err) {
      void tell("Das Bild konnte nicht eingefügt werden", errorOf(err));
    }
  };

  // ---------------------------------------------------------------- tutor

  /** A picture or text from another app; without anything the last copy from here. */
  const pasteOutside = async (o: Outside = {}, at?: DOMPoint) => {
    if (reading || teaching) return;
    if (!at && ((!o.image && !o.text) || (await isOurs(o)))) return pasteClip();
    if (o.image) return insertImage(o.image, at);
    const text = o.text?.replace(/\r\n?/g, "\n").trim().slice(0, 20_000);
    if (!text) return;
    const page = engineRef.current?.currentPage();
    const w = Math.min(420, (page?.width ?? 595) * 0.7, 24 + Math.max(...text.split("\n").map((l) => l.length)) * tools.textSize * 0.62);
    const t: TextItem = { id: uid(), type: "text", x: 0, y: 0, w: Math.max(60, w), text, size: tools.textSize, color: tools.penColor };
    place({ strokes: [], items: [t], bbox: contentBox([], [t]) });
  };
  const askClipboard = async () => {
    try {
      const o = await readOutside();
      if (!o.image && !o.text && !clip) flash("Die Zwischenablage ist leer.");
      else await pasteOutside(o);
    } catch (e) {
      if (clip) await pasteClip(); // not allowed to look
      else if ((e as DOMException)?.name !== "NotAllowedError") flash("Die Zwischenablage lässt sich gerade nicht lesen.");
    }
  };
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault(); // otherwise the browser would leave the app to show the file
    if (reading || teaching) return;
    const { files, text } = fromTransfer(e.dataTransfer);
    const r = hostRef.current!.getBoundingClientRect();
    const at = new DOMPoint(e.clientX - r.x, e.clientY - r.y);
    if (!files.length && text) return pasteOutside({ text }, at);
    for (const [i, f] of files.entries()) {
      if (f.type.startsWith("image/")) await insertImage(f, new DOMPoint(at.x + i * 24, at.y + i * 24));
      else if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) await insertPdf(f);
      else flash("Bilder, PDFs und Text lassen sich hineinziehen.");
    }
  };

  clipKeys.current = { copy: copySelection, paste: (o) => void pasteOutside(o), ask: () => void (clip ? pasteClip() : askClipboard()) };

  /** Image + text of a page (or a region of it) for the AI. */
  const pageContext = async (page: Page, region?: BBox, liveSnippet = false) => {
    const e = engineRef.current!;
    const found = e.pages.findIndex((p) => p.id === page.id);
    const index = found < 0 ? e.pages.length : found; // the empty page at the end
    const canvas = await renderPageImage(page, region ? 1200 : 1568, region);
    const img = await canvasToBase64(canvas);
    const pdfText = page.pdf ? await pdfPageText(page.pdf.fileId, page.pdf.pageIndex) : undefined;
    const typed = (page.items ?? [])
      .filter((i): i is TextItem => i.type === "text" && !!i.text.trim())
      .map((i) => i.text.trim())
      .join("\n");
    const label = liveSnippet
      ? `Gerade geschriebener Ausschnitt von Seite ${index + 1} im Notizbuch „${nbRef.current?.title ?? ""}“`
      : region
      ? `Ausschnitt (mit dem Lasso markiert) von Seite ${index + 1} im Notizbuch „${nbRef.current?.title ?? ""}“`
      : `Seite ${index + 1} von ${Math.max(e.pages.length, index + 1)} im Notizbuch „${nbRef.current?.title ?? ""}“`;
    const extra = typed ? `${pdfText ? pdfText + "\n" : ""}Getippter Text auf der Seite: ${typed}` : pdfText;
    return { ctx: { ...img, pdfText: extra, label }, canvas };
  };

  const getContext = async (scope: "page" | "selection") => {
    const e = engineRef.current;
    if (!e) return null;
    let page = e.currentPage();
    if (!page) return null;
    let region: BBox | undefined;
    if (scope === "selection" && e.selection) {
      page = e.selectionPage() ?? page;
      const b = e.selection.bbox;
      const pad = 24;
      const x = Math.max(0, b.x - pad),
        y = Math.max(0, b.y - pad);
      region = { x, y, w: Math.min(page.width - x, b.w + pad * 2), h: Math.min(page.height - y, b.h + pad * 2) };
    }
    const { ctx, canvas } = await pageContext(page, region);
    return { ctx, page, preview: canvas.toDataURL("image/jpeg", 0.7) };
  };

  const cardFromSelection = async () => {
    const c = await getContext("selection");
    if (!c) return;
    const bytes = Uint8Array.from(atob(c.ctx.imageBase64), (x) => x.charCodeAt(0));
    engineRef.current?.clearSelection();
    setNewCard(new Blob([bytes], { type: c.ctx.mediaType }));
  };

  const selectionToText = async () => {
    const e = engineRef.current;
    if (!e?.selection) return;
    if (!hasKey(getSettings())) {
      setShowTutor(true);
      return flash("Schalte zuerst den Tutor frei, er liest die Handschrift.");
    }
    const at = { pageId: e.selectionPage()!.id, ids: new Set(e.selection.ids), box: { ...e.selection.bbox } };
    const c = await getContext("selection");
    if (!c) return;
    flash("Handschrift wird gelesen …");
    try {
      const text = await readHandwriting(getSettings(), c.ctx);
      if (text) setReadText({ text, ...at });
      else flash("Hier war nichts zu lesen.");
    } catch (err) {
      flash(errorText(err, getSettings()));
    }
  };

  /** Puts the read text onto the page, in place of the handwriting or below it. */
  const placeReadText = (replace: boolean) => {
    const e = engineRef.current!;
    const { text, pageId, ids, box } = readText!;
    setReadText(null);
    const page = e.page(pageId);
    if (!page) return;
    const size = 14;
    const x = Math.max(0, box.x);
    const item: TextItem = { id: uid(), type: "text", x, y: replace ? Math.max(0, box.y) : box.y + box.h + 6, w: Math.max(120, Math.min(page.width - x - 8, Math.max(box.w, 260))), text, size, color: tools.penColor };
    e.change(pageId, { ...(replace ? { strokes: page.strokes.filter((s) => !ids.has(s.id)) } : {}), items: [...(page.items ?? []), item] });
    e.clearSelection();
  };

  /** Lowest point of the content on a page (strokes, text, images). */
  const contentBottom = (page: Page) => {
    let bottom = 0;
    for (const s of page.strokes) {
      const b = strokeBBox(s);
      bottom = Math.max(bottom, b.y + b.h);
    }
    for (const it of page.items ?? []) {
      const b = itemBBox(it);
      bottom = Math.max(bottom, b.y + b.h);
    }
    return bottom;
  };

  const TUTOR_INK = "#5b4bd6";

  const sheetAt = (i: number) => {
    const e = engineRef.current!;
    return e.pages[i] ?? (i === e.pages.length ? e.spare : null);
  };

  // what the tutor can do in the notebook (AI-first)
  const host: TutorHost = {
    beginTurn: () => {
      focusIdx.current = null;
    },
    pageCount: () => engineRef.current?.pages.length ?? 0,
    currentPage: () => (focusIdx.current ?? engineRef.current?.currentIndex() ?? 0) + 1,
    lookAtPage: async (n) => {
      const page = sheetAt(n - 1);
      return page ? (await pageContext(page)).ctx : null;
    },
    writeOnPage: async (n, text, where) => {
      const e = engineRef.current!;
      let idx = n - 1;
      if (where === "new_page") {
        await addPage(e.pages.length - 1);
        idx = e.pages.length - 1;
      }
      let page = sheetAt(idx) ?? e.pages[(idx = e.pages.length - 1)];
      const x = templateLeft(page.template);
      const w = page.width - x - 40;
      const draft: TextItem = { id: uid(), type: "text", x, y: 0, w, text, size: 14, color: TUTOR_INK };
      const h = textHeight(draft);
      let y = where === "top" || where === "new_page" ? 44 : Math.max(44, contentBottom(page) + 18);
      if (y + h > page.height - 24 && where === "below") {
        idx = await addPage(idx);
        page = e.pages[idx];
        y = 44;
      }
      const item = { ...draft, y };
      e.addContent(page.id, { items: [item] });
      focusIdx.current = idx;
      e.scrollToPage(idx);
      setTimeout(() => e.revealRegion(page.id, { x, y, w, h }), 60);
      return idx + 1;
    },
    addPage: async (title) => {
      const e = engineRef.current!;
      const at = await addPage(e.currentIndex());
      const page = e.pages[at];
      if (title?.trim()) {
        e.addContent(page.id, {
          items: [
            {
              id: uid(),
              type: "text",
              x: templateLeft(page.template),
              y: 36,
              w: page.width - 110,
              text: title.trim(),
              size: 22,
              color: TUTOR_INK,
            },
          ],
        });
      }
      return at + 1;
    },
    goToPage: (n) => {
      focusIdx.current = n - 1;
      engineRef.current?.scrollToPage(n - 1);
    },
    addCards: async (cards) => {
      await addCards(nbRef.current!.id, cards);
      return cards.length;
    },
    markRegion: (n, r, kind, text) => {
      const e = engineRef.current!;
      const page = sheetAt(n - 1);
      if (!page) return;
      setMarks(page, [...(page.marks ?? []), { id: uid(), kind, text, ...r }]);
      e.scrollToPage(n - 1);
    },
  };

  const setMarks = (page: Page, marks: TutorMark[]) => {
    const e = engineRef.current!;
    const cur = e.page(page.id) ?? page;
    const np = { ...cur, marks };
    e.pageUpdated(np, false);
    queueSave(np);
  };

  const clearMarks = () => {
    const e = engineRef.current!;
    for (const p of e.pages) {
      if (p.marks?.length) {
        const np = { ...p, marks: [] };
        e.pageUpdated(np, false);
        queueSave(np);
      }
    }
    setFocusMark(null);
  };

  const askAboutSelection = () => {
    setShowTutor(true);
    setTutorReq({
      id: uid(),
      scope: "selection",
      question: "Schau dir diese markierte Stelle an. Stimmt das so? Gib mir eine Rückmeldung.",
    });
  };

  // ---------------------------------------------------------------- live tutor

  runLiveRef.current = async () => {
    const L = live.current;
    const e = engineRef.current;
    const n = nbRef.current;
    if (!e || !n) return;
    if (L.busy) {
      L.timer = window.setTimeout(() => runLiveRef.current(), 1500);
      return;
    }
    const entries = [...L.pending.entries()];
    L.pending.clear();
    for (const [pageId, ids] of entries) {
      const page = e.page(pageId);
      if (!page) continue;
      const strokes = page.strokes.filter((st) => ids.has(st.id));
      if (!strokes.length) continue;
      if (!liveBudget()) {
        flash("Der Live-Tutor hat sein Tageslimit erreicht (200 Prüfungen).");
        return;
      }
      const b = unionBBox(strokes.map(strokeBBox))!;
      const top = Math.max(0, b.y - 150);
      const bottom = Math.min(page.height, b.y + b.h + 16);
      const region = { x: 0, y: top, w: page.width, h: Math.max(40, bottom - top) };
      L.busy = true;
      setLiveState("checking");
      try {
        const { ctx } = await pageContext(page, region, true);
        const res = await liveCheck(getSettings(), ctx);
        const cur = e.page(pageId);
        if (!cur) continue;
        // replace earlier live warnings in this band (the person may have fixed them)
        const old = cur.marks ?? [];
        const keep = old.filter(
          (m) => !(m.id.startsWith("live:") && m.y * cur.height < bottom && (m.y + m.h) * cur.height > top),
        );
        const marks: TutorMark[] = res.items
          .filter((it) => it.kind === "error" && it.text.trim())
          .slice(0, 2)
          .map((it) => ({
            id: "live:" + uid(),
            kind: "error",
            text: it.text,
            x: (region.x + it.region.x * region.w) / cur.width,
            y: (region.y + it.region.y * region.h) / cur.height,
            w: (it.region.w * region.w) / cur.width,
            h: (it.region.h * region.h) / cur.height,
          }));
        if (keep.length !== old.length || marks.length) setMarks(cur, [...keep, ...marks]);
        if (marks.length) {
          pushTutorMessage(n.id, {
            text: `Auf Seite ${e.pages.findIndex((x) => x.id === pageId) + 1} ist mir etwas aufgefallen:`,
            marks: marks.map((m) => ({ id: m.id, kind: m.kind, text: m.text })),
          });
        }
      } catch (err) {
        console.warn("live tutor", err);
        flash("Live-Tutor: " + errorText(err, getSettings()));
      } finally {
        L.busy = false;
        setLiveState("idle");
      }
    }
  };

  const [zoomWin, setZoomWin] = useState(false);
  const toolBeforeTeaching = useRef<ToolState["tool"]>("pen");
  const enterTeaching = () => {
    if (reading) toggleReading();
    toolBeforeTeaching.current = tools.tool;
    engineRef.current?.clearSelection();
    setTools((t) => ({ ...t, tool: "laser" }));
    setTeaching(true);
  };
  const exitTeaching = () => {
    setTeaching(false);
    setTools((t) => ({ ...t, tool: toolBeforeTeaching.current }));
  };

  const toggleLive = () => {
    const st = getSettings();
    if (!hasKey(st)) {
      setShowTutor(true);
      flash("Schalte zuerst den Tutor frei.");
      return;
    }
    updateSettings({ liveTutor: !st.liveTutor });
    flash(st.liveTutor ? "Live-Tutor aus." : "Live-Tutor an.");
  };

  // ---------------------------------------------------------------- render

  // on the empty page that waits at the end
  const onSpare = pages.length > 0 && current >= pages.length;
  /** all sheets on the desk, the waiting one too: what the number behind the slash says */
  const sheets = Math.max(pages.length + (pages.length && engineRef.current?.spare ? 1 : 0), current + 1);
  const curPageMarked = pages[current]?.bookmark;
  const askBookmark = async (i: number) => {
    const name = await askText("Lesezeichen", "", { placeholder: "Name" });
    if (name !== null) setBookmark(i, name.trim());
  };
  const loaded = !!nb;
  const folderId = nb?.folderId ?? null;
  useEffect(() => {
    if (loaded) setPlace({ folderId, notebookId });
  }, [folderId, notebookId, loaded]);
  const shared = useRooms().has(notebookId);
  const herePage = pages[current]?.id ?? null;
  const hereRef = useRef(herePage);
  hereRef.current = herePage;
  useEffect(() => {
    const room = shared && loaded ? sharedRoom(notebookId) : null;
    room?.enter(hereRef.current);
    return () => room?.leaveScreen();
  }, [shared, loaded, notebookId]);
  useEffect(() => sharedRoom(notebookId)?.at(herePage), [herePage, notebookId]);
  const toggleBeside = () => {
    if (beside) {
      saveBeside(notebookId, null);
      if (listBefore.current) setShowPages(true);
      listBefore.current = false;
    } else {
      saveBeside(notebookId, "");
      listBefore.current = showPages;
      setShowPages(false); // both notebooks need the room
      setShowTutor(false);
    }
    setBeside(!beside);
  };
  /** as it is right now: the previews in `pages` lag behind the pen */
  const here = pages[current] && engineRef.current?.page(pages[current].id);
  const moreItems: MenuItem[] = [
    ...(phone
      ? [
          ...(hist.redo ? [{ label: "Wiederholen", icon: <Icon.redo />, onClick: () => engineRef.current?.redo() }] : []),
          { label: reading ? "Weiterschreiben" : "Lesemodus", icon: <Icon.book />, onClick: () => toggleReading() },
          { label: "Lehrermodus", icon: <Icon.board />, onClick: () => enterTeaching() },
        ]
      : []),
    { label: beside ? "Heft daneben schließen" : "Heft daneben legen", icon: <Icon.split />, onClick: toggleBeside },
    ...(reading ? [] : [{ label: zoomWin ? "Zoomfenster schließen" : "Zoomfenster", icon: <Icon.magnify />, onClick: () => setZoomWin(!zoomWin) }]),
    { label: "Seite danach einfügen", icon: <Icon.plus />, onClick: () => void addPage() },
    { label: "PDF-Seiten einfügen", icon: <Icon.file />, onClick: () => pdfRef.current?.click() },
    { label: "Lernmethoden", icon: <Icon.bulb />, onClick: () => setDialog("methods") },
    { label: "Aufnahmen", icon: <Icon.mic />, onClick: () => setDialog("audio") },
    { label: "Karteikarten", icon: <Icon.cards />, onClick: () => setDialog("cards") },
    ...(onSpare
      ? []
      : [
          { label: "Frühere Stände", icon: <Icon.clock />, onClick: () => void flushAll().catch(() => {}).then(() => setDialog("history")) },
          { label: "Seite duplizieren", icon: <Icon.copy />, onClick: () => void duplicatePage(current) },
          ...(pages[current]?.pdf ? [{ label: "Seite drehen", icon: <Icon.turn />, onClick: () => turnPages([current]) }] : []),
          curPageMarked === undefined
            ? { label: "Lesezeichen setzen", icon: <Icon.bookmark />, onClick: () => askBookmark(current) }
            : { label: "Lesezeichen entfernen", icon: <Icon.bookmark />, onClick: () => setBookmark(current, undefined) },
        ]),
    {
      label: "Papier & Vorlage",
      icon: <Icon.file />,
      onClick: () => setTplPopover(new DOMRect(window.innerWidth - 300, 60, 280, 0)),
    },
    { label: "An Breite anpassen", icon: <Icon.zoomFit />, onClick: () => engineRef.current?.fitWidth() },
    {
      label: settings.zoomLock ? "Zoom freigeben" : "Zoom festhalten",
      icon: <Icon.lock />,
      onClick: () => {
        updateSettings({ zoomLock: !settings.zoomLock });
      },
    },
    { label: "Einstellungen", icon: <Icon.settings />, onClick: onOpenSettings },
    ...(here?.strokes.length || here?.items?.length
      ? [
          {
            label: "Seite leeren",
            icon: <Icon.eraser />,
            onClick: () => {
              const e = engineRef.current;
              e?.clearSelection();
              e?.change(here.id, { strokes: [], items: [] });
            },
          },
        ]
      : []),
    ...(onSpare ? [] : [{ label: "Seite löschen", icon: <Icon.trash />, danger: true, onClick: () => void removePage(current) }]),
  ];

  if (missing) {
    return (
      <div className="empty">
        <h2>Notizbuch nicht gefunden</h2>
        <button className="btn primary" onClick={onClose}>
          Zur Bibliothek
        </button>
      </div>
    );
  }

  /** little room, e.g. next to another notebook */
  const narrow = (hostRef.current?.clientWidth ?? 1000) < 690;
  const curPage = pages[current] ?? engineRef.current?.spare;

  return (
    <div className={"editor" + (teaching ? " teaching" : "")} onDragOver={(e) => e.preventDefault()} onDrop={(e) => void onDrop(e)}>
      <header className="nav" style={teaching ? { display: "none" } : undefined}>
        <div className="nav-left">
          <button className="icon-btn" onClick={onClose} aria-label="Zurück zur Bibliothek">
            <Icon.back />
          </button>
          <button
            className={"icon-btn" + (showPages ? " active" : "")}
            onClick={() => setShowPages(!showPages)}
            aria-label="Seitenübersicht"
          >
            <Icon.pages />
          </button>
          <button className="icon-btn" disabled={!hist.undo} onClick={() => engineRef.current?.undo()} aria-label="Rückgängig">
            <Icon.undo />
          </button>
          {!phone && (
            <button className="icon-btn" disabled={!hist.redo} onClick={() => engineRef.current?.redo()} aria-label="Wiederholen">
              <Icon.redo />
            </button>
          )}
        </div>
        <div className="nav-title">
          {editingTitle && nb ? (
            <input
              className="title-input"
              autoFocus
              defaultValue={nb.title}
              onBlur={(e) => {
                const t = e.target.value.trim() || nb.title;
                const n = { ...nbRef.current!, title: t, updatedAt: Date.now() };
                nbRef.current = n;
                setNb(n);
                openTab(n.id, t);
                guard(saveNotebook(n));
                setEditingTitle(false);
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          ) : (
            <button className="title-btn" onClick={() => setEditingTitle(true)}>
              {nb?.title ?? ""}
            </button>
          )}
        </div>
        <div className="nav-right">
          <RoomButton notebookId={notebookId} pageIds={nb?.pageIds ?? []} onPage={(i) => engineRef.current?.scrollToPage(i)} onInvite={() => setTogether(true)} />
          <ClockButton />
          {(!phone || reading) && (
            <button className={"icon-btn" + (reading ? " active" : "")} onClick={toggleReading} aria-label="Lesemodus" title="Lesemodus">
              <Icon.book />
            </button>
          )}
          {!phone && (
            <button className="teacher-btn" onClick={enterTeaching} aria-label="Lehrermodus" title="Lehrermodus">
              <Icon.board />
              <span>Lehrer</span>
            </button>
          )}
          <button
            className={"tutor-btn" + (showTutor ? " active" : "")}
            onClick={() => setShowTutor(!showTutor)}
            aria-label="Tutor"
          >
            <Icon.tutor />
            <span>Tutor</span>
            {settings.liveTutor && (
              <span
                className={"tutor-live-dot" + (liveState === "checking" ? " checking" : "")}
                title="Live-Tutor liest mit"
              />
            )}
          </button>
          <button
            className="icon-btn"
            onClick={(ev) => setShareMenu(ev.currentTarget.getBoundingClientRect())}
            aria-label="Exportieren"
          >
            <Icon.share />
          </button>
          <button className="icon-btn" onClick={(e) => setMoreMenu(e.currentTarget.getBoundingClientRect())} aria-label="Mehr">
            <Icon.more />
          </button>
        </div>
      </header>

      {!teaching && tabs.length > 1 && (
        <div className="tabs" role="tablist">
          {tabs.map((t) => (
            <div key={t.id} className={"tab" + (t.id === notebookId ? " active" : "")}>
              <button role="tab" aria-selected={t.id === notebookId} onClick={() => t.id !== notebookId && onSwitch(t.id)}>
                {t.title}
              </button>
              <button
                className="tab-x"
                aria-label={`${t.title} schließen`}
                onClick={() => {
                  const next = closeTab(t.id);
                  if (t.id === notebookId) next ? onSwitch(next.id) : onClose();
                }}
              >
                <Icon.close />
              </button>
            </div>
          ))}
        </div>
      )}
      {!teaching && !reading && (
        <Toolbar
          tools={tools}
          onChange={(p) => setTools((t) => ({ ...t, ...p }))}
          presets={presets}
          onPresets={setPresets}
          onInsert={setInsertMenu}
          onSelectAll={() => engineRef.current?.selectAll()}
          onPaste={clip && !selection ? () => void pasteClip() : undefined}
        />
      )}
      <input
        ref={pdfRef}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          void insertPdf(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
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
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          void insertImage(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={imageRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void insertImage(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      <div className="workspace">
        {showPages && !teaching && (
          <PageSidebar
            pages={pages}
            spare={reading ? null : (engineRef.current?.spare ?? null)}
            current={current}
            onSelect={(i) => {
              engineRef.current?.scrollToPage(i);
              setCurrent(i);
            }}
            onOverview={() => (setPages([...(engineRef.current?.pages ?? [])]), setGrid("view"))}
            actions={{
              add: (i) => void addPage(i),
              duplicate: (i) => void duplicatePage(i),
              remove: (i) => void removePage(i),
              move: movePage,
              bookmark: setBookmark,
            }}
          />
        )}
        <div className="stack">
        <div className="panes">
        {beside && !teaching && (
          <Beside
            notebookId={notebookId}
            livePages={pages}
            onClose={toggleBeside}
            onSwap={async (id) => {
              // go on at the page that is in view over there
              await changeNotebook(id, { lastPage: savedBeside(notebookId)?.page ?? 0 }).catch(() => {});
              saveBeside(id, notebookId, current);
              onSwitch(id);
            }}
          />
        )}
        <div className="canvas-wrap">
          <div ref={hostRef} className="canvas-host" />
          {recall && !teaching && (
            <div className="recall-bar" role="toolbar" aria-label="Aus dem Kopf">
              <button className="btn primary" onClick={() => void goOnRecall()}>
                {recall.step === "write" ? <Icon.eye /> : <Icon.check />} {recall.step === "write" ? "Vergleichen" : "Fertig"}
              </button>
              <button className="icon-btn" aria-label="Aus dem Kopf beenden" onClick={endRecall}>
                <Icon.close />
              </button>
            </div>
          )}
          {guide && !reading && !teaching && (
            <div className="guide-bar" role="toolbar" aria-label="Zeichengeräte">
              {(
                [
                  ["set", "Geodreieck", Icon.setSquare],
                  ["ruler", "Lineal", Icon.ruler],
                  ["compass", "Zirkel", Icon.compass],
                ] as const
              ).map(([kind, name, I]) => (
                <button key={kind} className={guide === kind ? "active" : ""} aria-label={name} title={name} aria-pressed={guide === kind} onClick={() => layGuide(kind)}>
                  <I />
                </button>
              ))}
              <button aria-label="Zeichengerät weglegen" title="Weglegen" onClick={() => layGuide(null)}>
                <Icon.close />
              </button>
            </div>
          )}
          {calc && (
            <Calculator
              onClose={() => setCalc(false)}
              onPlace={(text) => {
                const t = formulaItem({ id: uid(), type: "text", x: 0, y: 0, w: 0, text, size: 16, color: tools.penColor });
                place({ strokes: [], items: [t], bbox: contentBox([], [t]) });
              }}
            />
          )}
          {spacing && (
            <div className="guide-bar room-bar" role="toolbar" aria-label="Platz schaffen">
              <span>
                <Icon.room />
              </span>
              <button aria-label="Fertig mit Platz schaffen" title="Fertig" onClick={() => engineRef.current?.setSpacing(false)}>
                <Icon.close />
              </button>
            </div>
          )}
          {printed && !selection && selRect && (
            <div className="sel-menu" style={{ left: Math.max(170, Math.min((hostRef.current?.clientWidth ?? 1000) - 170, selRect.x + selRect.w / 2)), top: Math.max(8, selRect.y - 52) }}>
              <button onClick={() => void navigator.clipboard?.writeText(printed.text).then(() => (setPrinted(null), flash("Text kopiert.")), () => flash("Kopieren ging nicht."))}>Kopieren</button>
              <button onClick={highlightPrinted}>Markieren</button>
              <button
                onClick={() => {
                  setCardText(printed.text);
                  setPrinted(null);
                }}
              >
                Karteikarte
              </button>
            </div>
          )}
          {selection && selRect && !dragging && (
            <div
              className={"sel-menu" + (narrow ? " narrow" : "")}
              style={{
                // keep the whole menu on screen
                left: narrow ? "50%" : Math.max(338, Math.min((hostRef.current?.clientWidth ?? 1000) - 338, selRect.x + selRect.w / 2)),
                top: Math.max(8, selRect.y - 52),
              }}
            >
              {engineRef.current?.selectedText() && (
                <button
                  onClick={() => {
                    const e = engineRef.current!;
                    const t = e.selectedText()!;
                    const pg = e.selectionPage()!;
                    e.clearSelection();
                    if (t.math) return setFormula({ pageId: pg.id, item: t });
                    e.setEditing(t.id);
                    setEditingText({ pageId: pg.id, item: t, isNew: false });
                  }}
                >
                  Bearbeiten
                </button>
              )}
              <button onClick={() => engineRef.current?.deleteSelection()}>Löschen</button>
              <button onClick={() => copySelection()}>Kopieren</button>
              <button onClick={() => copySelection(true)}>Ausschneiden</button>
              {!narrow && <button onClick={() => engineRef.current?.duplicateSelection()}>Duplizieren</button>}
              {engineRef.current?.colorable && (
                <span className="sel-colors">
                  {presets.penColors.slice(0, 5).map((c) => (
                    <button
                      key={c}
                      className="color-dot tiny"
                      style={{ ["--c" as string]: c }}
                      onClick={() => engineRef.current?.recolorSelection(c)}
                      aria-label={`Farbe ${c}`}
                    />
                  ))}
                </span>
              )}
              <button className="sel-tutor" onClick={askAboutSelection}>
                <Icon.tutor /> Tutor fragen
              </button>
              <button onClick={(e) => setSelMore(e.currentTarget.getBoundingClientRect())} aria-label="Mehr für die Auswahl">
                <Icon.more />
              </button>
            </div>
          )}
          {editingText && engineRef.current && (
            <TextEditor
              key={editingText.item.id}
              engine={engineRef.current}
              pageId={editingText.pageId}
              item={editingText.item}
              onDone={(now) => {
                const e = engineRef.current;
                const ed = editingText;
                setEditingText((cur) => (cur?.item.id === ed.item.id ? null : cur));
                if (!e) return;
                e.endEditing(ed.item.id);
                if (now.text.trim()) e.upsertItem(ed.pageId, { ...now, text: now.text.replace(/\s+$/, "") });
                else if (!ed.isNew) e.removeItem(ed.pageId, ed.item.id);
              }}
            />
          )}
          {playing && engineRef.current && <AudioPlayer key={playing.id} rec={playing} engine={engineRef.current} onClose={() => setPlaying(null)} />}
          {teaching && (
            <TeacherBar
              tool={tools.tool}
              color={tools.penColor}
              page={current}
              pages={sheets}
              onTool={(t) => setTools((x) => ({ ...x, tool: t }))}
              onColor={(c) => setTools((x) => ({ ...x, penColor: c }))}
              onPage={(i) => {
                engineRef.current?.scrollToPage(i);
                setCurrent(i);
              }}
              onAddPage={nextPage}
              onExit={exitTeaching}
            />
          )}
          <div className="page-pill" style={teaching ? { display: "none" } : undefined}>
            <span>
              {pages.length ? current + 1 : 0} / {pages.length && sheets}
            </span>
            <button onClick={() => (onSpare ? nextPage() : void addPage())} aria-label="Seite hinzufügen">
              <Icon.plus />
            </button>
          </div>
        </div>
        </div>
        {zoomWin && !reading && !teaching && engineRef.current && (
          <ZoomWindow
            main={engineRef.current}
            tools={tools}
            dark={settings.darkDesk}
            onStroke={(p, s) => engineRef.current?.strokeDone(p, s)}
            onEraserDone={() => setTools((t) => ({ ...t, tool: lastPen.current }))}
            onClose={() => setZoomWin(false)}
          />
        )}
        </div>
        {showTutor && nb && !teaching && (
          <TutorPanel
            notebookId={nb.id}
            getContext={getContext}
            onMarks={setMarks}
            onClearMarks={clearMarks}
            focusMarkId={focusMark}
            request={tutorReq}
            onClose={() => setShowTutor(false)}
            onOpenSettings={onOpenSettings}
            host={host}
            live={{ on: settings.liveTutor, checking: liveState === "checking", toggle: toggleLive }}
          />
        )}
      </div>

      {moreMenu && <Menu anchor={moreMenu} items={moreItems} onClose={() => setMoreMenu(null)} />}
      {insertMenu && (
        <Menu
          anchor={insertMenu}
          onClose={() => setInsertMenu(null)}
          items={[
            ...("read" in (navigator.clipboard ?? {}) ? [{ label: "Aus der Zwischenablage", icon: <Icon.paste />, onClick: () => void askClipboard() }] : []),
            { label: "Bild", icon: <Icon.image />, onClick: () => imageRef.current?.click() },
            { label: "Foto aufnehmen", icon: <Icon.camera />, onClick: () => cameraRef.current?.click() },
            { label: "Blatt scannen", icon: <Icon.scan />, onClick: () => scanRef.current?.click() },
            { label: "PDF-Seiten", icon: <Icon.file />, onClick: () => pdfRef.current?.click() },
            { label: "Formel", icon: <Icon.formula />, onClick: () => setFormula("new") },
            { label: "Funktionsgraph", icon: <Icon.graph />, onClick: () => setGraph(insertMenu) },
            { label: "Geodreieck und Zirkel", icon: <Icon.setSquare />, onClick: () => (engineRef.current?.setSpacing(false), layGuide("set")) },
            { label: "Platz schaffen", icon: <Icon.room />, onClick: () => (layGuide(null), engineRef.current?.setSpacing(true)) },
            { label: "Verknüpfung", icon: <Icon.link />, onClick: () => setLinking({ selected: false }) },
            { label: "Tabelle", icon: <Icon.table />, onClick: () => setTable(insertMenu) },
            { label: "Rechner", icon: <Icon.calc />, onClick: () => (engineRef.current?.setSpacing(false), setCalc(true)) },
            { label: "Elemente", icon: <Icon.shapes />, onClick: () => setElements(insertMenu) },
            { label: "Tonaufnahme", icon: <Icon.mic />, onClick: () => setDialog("audio") },
            { label: "Abdeckband zum Abfragen", icon: <Icon.tape />, onClick: () => setTools((t) => ({ ...t, tool: "tape" })) },
          ]}
        />
      )}
      {selMore && (
        <Menu
          anchor={selMore}
          onClose={() => setSelMore(null)}
          items={[
            ...(selectedImage() ? [{ label: "Zuschneiden", icon: <Icon.crop />, onClick: () => void startCrop() }] : []),
            ...((f) => (f && f !== "no" ? [{ label: f === "full" ? "Füllung entfernen" : "Ausfüllen", icon: <Icon.fill />, onClick: () => engineRef.current?.fillSelection(f === "empty") }] : []))(engineRef.current?.fillable),
            ...(engineRef.current?.stackable
              ? [
                  { label: "Nach vorn", icon: <Icon.front />, onClick: () => engineRef.current?.stackSelection(true) },
                  { label: "Nach hinten", icon: <Icon.behind />, onClick: () => engineRef.current?.stackSelection(false) },
                ]
              : []),
            ...(narrow ? [{ label: "Duplizieren", icon: <Icon.copy />, onClick: () => engineRef.current?.duplicateSelection() }] : []),
            ...((t) =>
              t
                ? [
                    ...(targetOf(t) ? [{ label: "Öffnen", icon: <Icon.share />, onClick: () => void follow(targetOf(t)!, engineRef.current!.selectionPage()!, t.x, t.y) }] : []),
                    { label: t.link ? "Verknüpfung ändern" : "Verknüpfen", icon: <Icon.link />, onClick: () => setLinking({ now: t.link, selected: true }) },
                    ...(t.link ? [{ label: "Verknüpfung lösen", icon: <Icon.close />, onClick: () => engineRef.current?.linkSelection(null) }] : []),
                  ]
                : [])(engineRef.current?.selectedText()),
            ...((t) =>
              t && !t.math
                ? [
                    {
                      label: "Als Formel setzen",
                      icon: <Icon.formula />,
                      onClick: () => {
                        const e = engineRef.current!;
                        const pg = e.selectionPage()!;
                        e.clearSelection();
                        e.upsertItem(pg.id, formulaItem(t));
                      },
                    },
                  ]
                : [])(engineRef.current?.selectedText()),
            { label: "Schrift aufräumen", icon: <Icon.tidy />, onClick: () => void (engineRef.current?.tidySelection() || flash("Hier ist keine Handschrift.")) },
            { label: "In Text umwandeln", icon: <Icon.text />, onClick: () => void selectionToText() },
            { label: "Karteikarte daraus machen", icon: <Icon.cards />, onClick: () => void cardFromSelection() },
            { label: "Als Element speichern", icon: <Icon.shapes />, onClick: () => void keepAsElement() },
          ]}
        />
      )}
      {linking && nb && (
        <LinkDialog
          here={nb}
          pages={pages}
          now={linking.now}
          onClose={() => setLinking(null)}
          onPick={(link, label) => {
            setLinking(null);
            if (linking.selected) return engineRef.current?.linkSelection(link);
            const t: TextItem = { id: uid(), ...linkBox(label, link) };
            place({ strokes: [], items: [t], bbox: contentBox([], [t]) });
          }}
        />
      )}
      {dialog === "methods" && (
        <MethodsDialog
          notebookId={notebookId}
          onClose={() => setDialog(null)}
          onDone={async (made) => {
            await insertMade(made);
            setDialog(null);
          }}
          onRecall={
            pages.length && !onSpare
              ? () => {
                  setDialog(null);
                  void startRecall().catch((err) => void tell("Das hat nicht geklappt", errorOf(err)));
                }
              : undefined
          }
        />
      )}
      {dialog === "history" && pages[current] && (
        <PageHistory
          page={pages[current]}
          onClose={() => setDialog(null)}
          onRestore={(old) => {
            setDialog(null);
            engineRef.current?.clearSelection();
            engineRef.current?.change(old.id, { strokes: old.strokes, items: old.items ?? [] });
          }}
        />
      )}
      {dialog === "cards" && nb && <CardsDialog notebookId={nb.id} title="Karteikarten" onClose={() => setDialog(null)} />}
      {dialog === "audio" && nb && <RecordingsDialog notebookId={nb.id} title={nb.title} onPlay={setPlaying} onClose={() => setDialog(null)} />}
      {cardText !== null && nb && (
        <CardEditor
          initial={{ front: "", back: cardText }}
          onClose={() => setCardText(null)}
          onSave={async (c) => {
            await addCards(nb.id, [c]);
            setCardText(null);
            flash("Karte gesichert.");
          }}
        />
      )}
      {newCard && nb && (
        <CardEditor
          initial={{ front: "", back: "", image: newCard }}
          onClose={() => setNewCard(null)}
          onSave={async (c) => {
            await addCards(nb.id, [c]);
            setNewCard(null);
            flash("Karte gesichert.");
          }}
        />
      )}
      {readText && (
        <Dialog title="Gelesener Text" onClose={() => setReadText(null)}>
          <textarea className="read-text" rows={8} value={readText.text} onChange={(e) => setReadText({ ...readText, text: e.target.value })} aria-label="Gelesener Text" />
          <div className="row read-actions">
            <button className="btn primary" onClick={() => placeReadText(true)}>
              Handschrift ersetzen
            </button>
            <button className="btn" onClick={() => placeReadText(false)}>
              Darunter einsetzen
            </button>
            <button className="btn" onClick={() => void navigator.clipboard?.writeText(readText.text).then(() => (setReadText(null), flash("Text kopiert.")))}>
              Kopieren
            </button>
          </div>
        </Dialog>
      )}
      {together && <TogetherDialog notebookId={notebookId} onClose={() => setTogether(false)} onFriends={() => (setTogether(false), onFriends())} />}
      {sending && <SendDialog notebookId={notebookId} onClose={() => setSending(false)} onFriends={() => (setSending(false), onFriends())} />}
      {scans && <ScanDialog files={scans} onDone={(pdf) => insertPdf(pdf)} onClose={() => setScans(null)} />}
      {cropping && <CropDialog file={cropping.file} onDone={crop} onClose={() => setCropping(null)} />}
      {table && (
        <Popover anchor={table} onClose={() => setTable(null)} width={264}>
          <TableForm
            color={curPage && isDark(curPage.paper) ? "#f2f2f2" : "#1d1d1f"}
            onPick={(c) => {
              setTable(null);
              place(c);
            }}
          />
        </Popover>
      )}
      {formula && (
        <FormulaDialog
          value={formula === "new" ? "" : formula.item.text}
          onClose={() => setFormula(null)}
          onDone={(text) => {
            setFormula(null);
            if (formula !== "new") return engineRef.current?.upsertItem(formula.pageId, formulaItem({ ...formula.item, text }));
            const t = formulaItem({ id: uid(), type: "text", x: 0, y: 0, w: 0, text, size: Math.max(16, tools.textSize), color: tools.penColor });
            place({ strokes: [], items: [t], bbox: contentBox([], [t]) });
          }}
        />
      )}
      {graph && (
        <Popover anchor={graph} onClose={() => setGraph(null)} width={Math.min(440, window.innerWidth - 24)}>
          <GraphForm
            ink={curPage && isDark(curPage.paper) ? "#f2f2f2" : "#1d1d1f"}
            onPick={(c) => {
              setGraph(null);
              place(c);
            }}
          />
        </Popover>
      )}
      {elements && (
        <Popover anchor={elements} onClose={() => setElements(null)} width={Math.min(460, window.innerWidth - 24)}>
          <ElementPicker
            color={tools.penColor}
            onPick={(c) => {
              setElements(null);
              place(c);
            }}
          />
        </Popover>
      )}
      {shareMenu && (
        <Menu
          anchor={shareMenu}
          onClose={() => setShareMenu(null)}
          items={[
            ...(account.share ? [{ label: "Gemeinsam schreiben", icon: <Icon.people />, onClick: () => setTogether(true) }] : []),
            { label: "Heft senden", icon: <Icon.plane />, onClick: () => setSending(true) },
            { label: "Ganzes Notizbuch als PDF", icon: <Icon.share />, onClick: () => void doExport() },
            ...(onSpare
              ? []
              : [
                  { label: `Nur Seite ${current + 1} als PDF`, icon: <Icon.file />, onClick: () => void doExport([current]) },
                  { label: `Seite ${current + 1} als Bild`, icon: <Icon.image />, onClick: () => void doExport([current], "images") },
                ]),
            { label: "Seiten auswählen …", icon: <Icon.pages />, onClick: () => setGrid("select") },
          ]}
        />
      )}
      {tplPopover && curPage && (
        <Popover anchor={tplPopover} onClose={() => setTplPopover(null)} width={Math.min(560, window.innerWidth - 24)}>
          <div className="tpl-pop">
            {!isPaper(curPage) ? (
              <>
                <p className="hint">Das ist eine PDF-Seite, ihr Papier bleibt. Du kannst danach eine leere Seite einfügen:</p>
                <TemplatePicker
                  own={ownPaper}
                  value={lastPaper()}
                  onChange={(p) => {
                    rememberPaper(p);
                    setTplPopover(null);
                    void addPage(current, p);
                  }}
                />
              </>
            ) : (
              <>
                <TemplatePicker own={ownPaper} value={curPage} onChange={(p) => changePaper(p)} />
                {!curPage.pdf && <div className="row tpl-more">
                  <SizePicker value={curPage} onChange={(p) => changePaper(p)} />
                  <div className="swatches">
                    {PAPER_COLORS.map((c) => (
                      <button
                        key={c}
                        className={"swatch paper" + (c === curPage.paper ? " active" : "")}
                        style={{ background: c }}
                        onClick={() => changePaper({ ...curPage, paper: c })}
                        aria-label={`Papierfarbe ${c}`}
                      />
                    ))}
                  </div>
                </div>}
                <div className="row tpl-more">
                  <button className="btn" onClick={() => (changePaper(curPage, true), flash("Papier für alle Seiten übernommen."))}>
                    Für alle Seiten übernehmen
                  </button>
                  <button className="btn" onClick={() => (setTplPopover(null), void addPage(current, curPage))}>
                    <Icon.plus /> Neue Seite damit
                  </button>
                </div>
              </>
            )}
          </div>
        </Popover>
      )}
      {saveError && (
        <div className="save-error" role="alert">
          <Icon.warn /> {saveError}
        </div>
      )}
      {grid && nb && (
        <PageGrid
          notebookId={nb.id}
          pages={pages}
          current={current}
          startSelecting={grid === "select"}
          onClose={() => setGrid(null)}
          onOpen={(i) => {
            setGrid(null);
            engineRef.current?.scrollToPage(i);
            setCurrent(i);
          }}
          actions={{
            sharePdf: (idx) => void doExport(idx),
            shareImages: (idx) => void doExport(idx, "images"),
            duplicate: duplicatePages,
            turn: turnPages,
            remove: removePages,
            move: movePages,
            copyTo: copyPagesTo,
            unbin,
          }}
        />
      )}
      {linkMenu && (
        <Menu
          anchor={linkMenu.rect}
          onClose={() => setLinkMenu(null)}
          items={[
            {
              label: `Öffnen: ${linkMenu.url.replace(/^(https?:\/\/|mailto:)/i, "").slice(0, 60)}`,
              icon: <Icon.share />,
              onClick: () => window.open(linkMenu.url, "_blank", "noopener,noreferrer"),
            },
          ]}
        />
      )}
      {undoPages && (
        <div className="toast action">
          {undoPages.length === 1 ? `Seite ${undoPages[0].index + 1} gelöscht` : `${undoPages.length} Seiten gelöscht`}
          <button onClick={() => void restorePages()}>Rückgängig</button>
        </div>
      )}
      {wayBack && !toast && !undoPages && pages.some((p) => p.id === wayBack.id) && (
        <div className="toast action">
          <button
            onClick={() => {
              setWayBack(null);
              engineRef.current?.backTo(wayBack);
            }}
          >
            Zurück zu Seite {pages.findIndex((p) => p.id === wayBack.id) + 1}
          </button>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
