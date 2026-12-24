import { useMemo, useState } from "react";
import { bridgeFor } from "../learn/bridges";
import { pegsFor } from "../learn/numbers";
import { alike, familiar, findSigns, remember, SIGNS, type Sign } from "../learn/symbols";
import { Dialog } from "./Menu";

type Choice = Pick<Sign, "s" | "name">;

/** What fits a term by itself: a well-known comparison or a thing with that very name. */
export function signFor(term: string): Choice | null {
  const known = bridgeFor(term);
  if (known) return known;
  const same = findSigns(term)[0];
  return same && [same.name, ...same.words].some((w) => w.toLowerCase() === term.trim().toLowerCase()) ? same : null;
}

/** Something familiar for `term`: first what it is like, what it sounds like and what was used before. */
export function SignPicker({ term, onPick, onClose, onRemove }: { term: string; onPick: (s: Choice) => void; onClose: () => void; onRemove?: () => void }) {
  const [q, setQ] = useState("");
  const [mine] = useState(familiar);
  const near = useMemo(() => {
    const like = bridgeFor(term);
    const pegs = /\d/.test(term) ? pegsFor(term.match(/\d[\d.,\s]*/)![0]).slice(0, 8) : [];
    return [
      { group: "Ist wie", signs: like ? [like] : [] },
      { group: "Klingt wie", signs: alike(term) },
      { group: "Zahlen", signs: [...new Map(pegs.map((p) => [p.n, { s: p.s, name: p.word }])).values()] },
      { group: "Zuletzt", signs: mine },
    ];
  }, [term, mine]);
  const groups: { group: string; signs: Choice[] }[] = q.trim() ? [{ group: "", signs: findSigns(q) }] : [...near, ...SIGNS];
  return (
    <Dialog
      title={term || "Vertrautes"}
      onClose={onClose}
      footer={
        onRemove && (
          <button className="link danger" onClick={onRemove}>
            Entfernen
          </button>
        )
      }
    >
      <div className="signs">
        <input className="text-input" type="search" placeholder="Suchen" aria-label="Symbol suchen" value={q} onChange={(e) => setQ(e.target.value)} />
        {groups
          .filter((g) => g.signs.length)
          .map((g) => (
            <section key={g.group} aria-label={g.group || "Gefunden"}>
              {g.group && <h4>{g.group}</h4>}
              <div className="sign-grid">
                {g.signs.map((x) => (
                  <button key={x.s + x.name} onClick={() => (remember(x.s), onPick({ s: x.s, name: x.name }))}>
                    <span>{x.s}</span>
                    <small>{x.name}</small>
                  </button>
                ))}
              </div>
            </section>
          ))}
      </div>
    </Dialog>
  );
}

/** What a card is tied to: signs on the first line, words below. */
export function Hint({ hint }: { hint: string }) {
  const [first, ...rest] = hint.split("\n");
  // a hint may also be words only
  const signs = !/[\p{L}\d]/u.test(first);
  return (
    <div className="card-hint">
      {signs && <span>{first}</span>}
      {(signs ? rest : [first, ...rest]).filter(Boolean).map((l, i) => (
        <p key={i}>{l}</p>
      ))}
    </div>
  );
}
