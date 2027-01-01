import { useEffect, useState } from "react";
import { getNotebook, getPages } from "../model/db";
import { readTarget, webAddress } from "../model/jump";
import type { Notebook, Page } from "../model/types";
import { Icon } from "../ui/icons";
import { Dialog } from "../ui/Menu";
import { Thumb } from "../ui/Thumb";
import { NotebookList } from "./Beside";

/** Choose where a link leads. */
export function LinkDialog({ here, pages, now, onPick, onClose }: { here: Notebook; pages: Page[]; now?: string; onPick: (link: string, label: string) => void; onClose: () => void }) {
  const old = readTarget(now);
  const [web, setWeb] = useState(!!old && "url" in old);
  const [url, setUrl] = useState(old && "url" in old ? old.url : "");
  const [choosing, setChoosing] = useState(false);
  const [other, setOther] = useState<{ nb: Notebook; pages: Page[] } | null>(null);
  const [otherId, setOtherId] = useState<string | null>(null);
  useEffect(() => {
    if (!otherId) return setOther(null);
    let alive = true;
    void getNotebook(otherId).then(async (nb) => {
      const ps = nb ? await getPages(nb) : [];
      if (alive && nb) setOther({ nb, pages: ps });
    });
    return () => void (alive = false);
  }, [otherId]);
  const nb = other?.nb ?? here;
  const list = other?.pages ?? pages;
  const address = webAddress(url);
  const label = (p: Page, i: number) => {
    const name = p.bookmark || `Seite ${i + 1}`;
    return other ? `${other.nb.title}, ${name}` : name;
  };
  return (
    <Dialog
      title="Verknüpfen mit"
      onClose={onClose}
      footer={
        web ? (
          <button className="btn primary" disabled={!address} onClick={() => onPick(address!, address!.replace(/^(https?:\/\/(www\.)?|mailto:)/i, "").replace(/\/$/, ""))}>
            Verknüpfen
          </button>
        ) : undefined
      }
    >
      <div className="seg">
        <button className={"seg-btn" + (web ? "" : " active")} onClick={() => setWeb(false)}>
          Seite oder Heft
        </button>
        <button className={"seg-btn" + (web ? " active" : "")} onClick={() => setWeb(true)}>
          Webadresse
        </button>
      </div>
      {web ? (
        <input className="text-input" autoFocus type="url" inputMode="url" autoCapitalize="off" autoCorrect="off" placeholder="www.beispiel.de" aria-label="Webadresse" value={url} onChange={(e) => setUrl(e.target.value)} />
      ) : choosing ? (
        <NotebookList
          current={here.id}
          onPick={(id) => {
            setOtherId(id === here.id ? null : id);
            setChoosing(false);
          }}
        />
      ) : (
        <>
          <button className="link-book" onClick={() => setChoosing(true)} aria-label="Anderes Heft wählen">
            <i style={{ background: nb.cover }} />
            <b>{nb.title}</b>
            <Icon.chevronRight />
          </button>
          <div className="link-pages">
            {other && (
              <button onClick={() => onPick(`heft:${nb.id}`, nb.title)}>
                <span className="link-cover" style={{ background: nb.cover }}>
                  {nb.title}
                </span>
                <small>Ganzes Heft</small>
              </button>
            )}
            {list.map((p, i) => (
              <button key={p.id} onClick={() => onPick(`seite:${p.id}`, label(p, i))} aria-label={label(p, i)}>
                <Thumb page={p} width={96} />
                <small>{p.bookmark ? `${i + 1} · ${p.bookmark}` : i + 1}</small>
              </button>
            ))}
          </div>
        </>
      )}
    </Dialog>
  );
}
