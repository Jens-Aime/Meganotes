import { useEffect, useState } from "react";
import type { Page } from "../model/types";
import { listHistory } from "../model/db";
import { Dialog } from "../ui/Menu";
import { Thumb } from "../ui/Thumb";

function when(t: number) {
  const time = new Date(t).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  const midnight = new Date().setHours(0, 0, 0, 0);
  if (t >= midnight) return `Heute, ${time}`;
  if (t >= midnight - 86400000) return `Gestern, ${time}`;
  return `${new Date(t).toLocaleDateString("de-DE", { day: "numeric", month: "short" })}, ${time}`;
}

/** What a page looked like before, and the way back. */
export function PageHistory({ page, onRestore, onClose }: { page: Page; onRestore: (p: Page) => void; onClose: () => void }) {
  const [list, setList] = useState<Page[] | null>(null);
  const [chosen, setChosen] = useState<Page | null>(null);
  useEffect(() => {
    let alive = true;
    listHistory(page.id).then(
      (l) => {
        if (!alive) return;
        setList(l);
        setChosen(l[0] ?? null);
      },
      () => alive && setList([]),
    );
    return () => void (alive = false);
  }, [page.id]);

  return (
    <Dialog
      title="Frühere Stände"
      wide
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={!chosen} onClick={() => chosen && onRestore(chosen)}>
          Zurückholen
        </button>
      }
    >
      {list && !list.length && <p className="hint">Von dieser Seite gibt es noch keine früheren Stände.</p>}
      {chosen && list && (
        <div className="page-past">
          <Thumb key={chosen.updatedAt} page={chosen} width={window.innerWidth < 720 ? 220 : 400} className="page-thumb past-big" />
          <div className="past-list">
            {list.map((p) => (
              <button key={p.updatedAt} className={"grid-page" + (p === chosen ? " picked" : "")} aria-pressed={p === chosen} onClick={() => setChosen(p)}>
                <Thumb page={p} width={92} className="page-thumb" />
                <span>{when(p.updatedAt)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Dialog>
  );
}
