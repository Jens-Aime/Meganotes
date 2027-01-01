import { useCallback, useEffect, useRef, useState } from "react";
import type { Notebook, Page } from "../model/types";
import { getNotebook, getPages, listFolders, listNotebooks, onRemoteChanges } from "../model/db";
import { pendingPage } from "../model/saver";
import { findTarget, linkAt } from "./follow";
import { pdfLinkAt } from "../pdf/pdf";
import { useSettings } from "../model/settings";
import { Icon } from "../ui/icons";
import { NoteEngine, type ToolState } from "./engine";

// Which notebook lies beside which one, and where it was left. Only for this device.
const KEY = "meganotes.beside.v1";
const SPLIT = "meganotes.beside.split";
interface Saved {
  /** null: panel closed, "": open, but nothing chosen yet */
  id: string | null;
  page: number;
  t: number;
}
const readAll = (): Record<string, Saved> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
};
export function savedBeside(notebookId: string): Saved | null {
  const s = readAll()[notebookId];
  return typeof s?.id === "string" ? s : null;
}
export function saveBeside(notebookId: string, id: string | null, page = 0) {
  const all = readAll();
  if (id === null) delete all[notebookId];
  else all[notebookId] = { id, page, t: Date.now() };
  // the 40 used last are plenty
  const keep = Object.entries(all).sort((a, b) => b[1].t - a[1].t).slice(0, 40);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    /* ignore */
  }
}

const NONE = {} as ToolState; // never read: in reading mode no tool is used

/** A second notebook to look things up in while writing. Fingers and pencil only turn pages here. */
export function Beside({ notebookId, livePages, onClose, onSwap }: { notebookId: string; livePages: Page[]; onClose: () => void; onSwap: (id: string) => void }) {
  const [id, setId] = useState(() => savedBeside(notebookId)?.id || null);
  const [nb, setNb] = useState<Notebook | null>(null);
  const [view, setView] = useState({ page: 0, count: 0 });
  const [split, setSplit] = useState(() => {
    const v = Number(localStorage.getItem(SPLIT));
    return v >= 0.2 && v <= 0.8 ? v : 0.45;
  });
  const host = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const engine = useRef<NoteEngine | null>(null);
  const settings = useSettings();

  const choose = useCallback(
    (to: string | null) => {
      saveBeside(notebookId, to ?? "");
      setNb(null);
      setId(to);
    },
    [notebookId],
  );

  useEffect(() => {
    if (!id) return;
    let alive = true;
    const e = new NoteEngine(host.current!, NONE, {
      onPageChanged: () => {}, // tape can be opened to look underneath, nothing is saved
      onHistory: () => {},
      onView: (page) => {
        setView({ page, count: e.pages.length });
        if (alive && e.pages.length) saveBeside(notebookId, id, page);
      },
      onSelection: () => {},
      onMarkTap: () => {},
      onPenDetected: () => {},
      onEditText: () => {},
      onTap: async (page, x, y) => {
        const own = linkAt(page, x, y);
        if (own) {
          const i = "page" in own ? e.pages.findIndex((p) => p.id === own.page) : -1;
          if (i >= 0) return e.scrollToPage(i);
          const there = "url" in own ? null : await findTarget(own);
          if (there && alive) {
            saveBeside(notebookId, there.id, there.page ?? 0);
            setNb(null);
            setId(there.id);
          }
          return;
        }
        if (!page.pdf) return e.followCalendar(page, x, y);
        const link = await pdfLinkAt(page.pdf.fileId, page.pdf.pageIndex, x, y, page.pdf.turn);
        if (!alive || !link || "url" in link) return;
        const to = e.pages.findIndex((p) => p.pdf?.fileId === page.pdf!.fileId && p.pdf.pageIndex === link.pageIndex);
        if (to >= 0) e.scrollToPage(to);
      },
    });
    engine.current = e;
    e.setReading(true);
    const renew = (ps: Page[]) => {
      e.setPagesInPlace(ps);
      setView({ page: Math.min(e.currentIndex(), Math.max(0, ps.length - 1)), count: ps.length });
    };
    const load = async (first: boolean) => {
      const n = await getNotebook(id);
      if (!alive) return;
      if (!n || n.trashedAt) return choose(null);
      const ps = (await getPages(n)).map((p) => pendingPage(p.id) ?? p);
      if (!alive) return;
      setNb(n);
      if (!first) return renew(ps);
      const at = savedBeside(notebookId)?.page ?? 0;
      e.setPages(ps, false);
      if (at > 0 && at < ps.length) e.scrollToPage(at);
      setView({ page: at < ps.length ? at : 0, count: ps.length });
    };
    void load(true);
    const off = onRemoteChanges(() => void load(false));
    return () => {
      alive = false;
      off();
      e.destroy();
      engine.current = null;
    };
  }, [id, notebookId, choose]);

  useEffect(() => {
    engine.current?.setDarkDesk(settings.darkDesk);
    engine.current?.setSideways(settings.sideways);
  }, [settings.darkDesk, settings.sideways, id]);
  // the same notebook on both sides: show what is being written over there
  useEffect(() => {
    if (id !== notebookId || !engine.current?.pages.length || !livePages.length) return;
    engine.current.setPagesInPlace(livePages);
    setView((v) => ({ page: Math.min(v.page, livePages.length - 1), count: livePages.length }));
  }, [livePages, id, notebookId]);

  const drag = (e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    const other = box.current!.parentElement!.lastElementChild!.getBoundingClientRect();
    const mine = box.current!.getBoundingClientRect();
    const column = getComputedStyle(box.current!.parentElement!).flexDirection === "column";
    el.setPointerCapture(e.pointerId);
    let v = split;
    const move = (m: PointerEvent) => {
      v = column ? (m.clientY - mine.top) / (mine.height + other.height) : (m.clientX - mine.left) / (mine.width + other.width);
      setSplit((v = Math.max(0.2, Math.min(0.8, v))));
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      try {
        localStorage.setItem(SPLIT, String(v));
      } catch {
        /* ignore */
      }
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", up, { once: true });
  };

  return (
    <>
      <div className="beside" ref={box} style={{ flexGrow: split / (1 - split) }}>
        <div className="beside-head">
          <button className="beside-title" onClick={() => choose(null)} disabled={!id} title="Anderes Heft wählen">
            {id ? (nb?.title ?? "") : "Was möchtest du daneben legen?"}
          </button>
          {id && view.count > 0 && (
            <span className="beside-page">
              {view.page + 1} / {view.count}
            </span>
          )}
          {id && id !== notebookId && (
            <button className="icon-btn" onClick={() => onSwap(id)} aria-label="Hefte tauschen" title="Tauschen: in diesem Heft schreiben">
              <Icon.swap />
            </button>
          )}
          <button className="icon-btn" onClick={onClose} aria-label="Heft daneben schließen">
            <Icon.close />
          </button>
        </div>
        {id ? (
          <div className="beside-view">
            <div ref={host} className="canvas-host" />
          </div>
        ) : (
          <NotebookList current={notebookId} onPick={choose} />
        )}
      </div>
      <div className="split-bar" role="separator" aria-label="Größe ändern" onPointerDown={drag}>
        <i />
      </div>
    </>
  );
}

export function NotebookList({ current, onPick }: { current: string; onPick: (id: string) => void }) {
  const [list, setList] = useState<{ n: Notebook; folder: string }[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    void Promise.all([listNotebooks(), listFolders()]).then(([ns, fs]) => {
      const names = new Map(fs.map((f) => [f.id, f.name]));
      // what was open last comes first, this notebook at the end
      ns = ns.filter((n) => !n.trashedAt).sort((a, b) => Number(a.id === current) - Number(b.id === current) || (b.openedAt ?? b.updatedAt) - (a.openedAt ?? a.updatedAt));
      setList(ns.map((n) => ({ n, folder: (n.folderId && names.get(n.folderId)) || "" })));
    });
  }, [current]);
  const s = q.trim().toLowerCase();
  return (
    <div className="beside-list">
      {(list?.length ?? 0) > 6 && <input className="text-input" placeholder="Heft suchen" aria-label="Heft suchen" value={q} onChange={(e) => setQ(e.target.value)} />}
      {list
        ?.filter(({ n, folder }) => !s || `${n.title} ${folder}`.toLowerCase().includes(s))
        .map(({ n, folder }) => (
          <button key={n.id} className="beside-item" onClick={() => onPick(n.id)}>
            <i style={{ background: n.cover }} />
            <span>
              <b>{n.title}</b>
              <small>{n.id === current ? "dieses Heft, andere Seite" : [folder, `${n.pageIds.length} ${n.pageIds.length === 1 ? "Seite" : "Seiten"}`].filter(Boolean).join(" · ")}</small>
            </span>
          </button>
        ))}
    </div>
  );
}
