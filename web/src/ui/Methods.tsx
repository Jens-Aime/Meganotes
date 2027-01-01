import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { digits, pegs, pegsFor, setPeg, type Peg } from "../learn/numbers";
import {
  changePlace, drawScene, guessKind, KINDS, listPlaces, numberPages, journey, palacePages, pegPages, photoScene, savePlace, SCENES, sheetOf, sortedPages, tiePages,
  type Kind, type Made, type Scene, type Tie,
} from "../learn/pages";
import { drawPlace, PLACES } from "../learn/places";
import { deleteElement } from "../editor/elements";
import { loadImage, prepareImage } from "../ink/items";
import { TEMPLATES } from "../ink/templates";
import { listCards } from "../model/cards";
import { parseList } from "../model/quiz";
import { uid } from "../model/ids";
import { topicsOf } from "../model/topics";
import { A4, type Card, type SavedElement } from "../model/types";
import { errorOf, sure, tell } from "./ask";
import { DrillDialog } from "./DrillDialog";
import { Icon } from "./icons";
import { Dialog } from "./Menu";
import { SignPicker, signFor } from "./SignPicker";
import { Preview } from "./TemplatePicker";

type View = "sort" | "tie" | "palace" | "numbers" | "drill";
const SHEETS = ["map", "explain", "steps", "questions", "mistakes", "evidence"];

const WAYS: { view: View; label: string; art: () => ReactNode }[] = [
  { view: "sort", label: "Stoff sortieren", art: () => <SortArt /> },
  { view: "tie", label: "Merkbilder", art: () => <span className="art-signs">⚡<i>=</i>🌊</span> },
  { view: "palace", label: "Gedächtnispalast", art: () => <PlaceArt /> },
  { view: "numbers", label: "Zahlen merken", art: () => <span className="art-signs"><b>17</b><i>=</i>📅</span> },
  { view: "drill", label: "Rechenaufgaben", art: () => <span className="art-signs"><b>7 · 8</b></span> },
];

function SortArt() {
  return (
    <span className="art-sort">
      {KINDS.map((k, i) => (
        <i key={k.kind} style={{ background: k.color, width: `${[74, 52, 88, 60, 40][i]}%` }} />
      ))}
    </span>
  );
}
function PlaceArt() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => drawPlace(ref.current!.getContext("2d")!, PLACES[0], 0.3), []);
  return <canvas ref={ref} width={240} height={180} className="art-place" />;
}

/** Ways to learn something by heart or to understand it. All end in pages to write on and, where it makes sense, cards. */
export function MethodsDialog({ notebookId, topics = "", title = "", onDone, onRecall, onClose }: { notebookId?: string; topics?: string; title?: string; onDone: (m: Made) => void | Promise<unknown>; onRecall?: () => void; onClose: () => void }) {
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const back = () => setView(null);
  const make = async (work: () => Promise<Made>) => {
    if (busy) return;
    setBusy(true);
    try {
      await onDone(await work());
    } catch (e) {
      void tell("Das hat nicht geklappt", errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  if (view === "drill")
    return <DrillDialog onClose={back} onDone={([sheet, solutions], name) => void make(async () => ({ name, pages: [sheet], after: [solutions], tasks: true }))} />;
  if (view === "tie") return <TieDialog notebookId={notebookId} busy={busy} onMake={make} onClose={back} />;
  if (view === "palace") return <PalaceDialog busy={busy} onMake={make} onClose={back} />;
  if (view === "numbers") return <NumbersDialog busy={busy} onMake={make} onClose={back} />;
  if (view === "sort") return <SortDialog topics={topics} title={title} busy={busy} onMake={make} onClose={back} />;
  const paper = { template: "", paper: "#ffffff", width: A4.width, height: A4.height };
  return (
    <Dialog title="Lernmethoden" onClose={onClose} cancel={false} footer={<button className="link strong" onClick={onClose}>Fertig</button>}>
      <div className="methods">
        <div className="method-ways">
          {WAYS.map(({ view: v, label, art: Art }) => (
            <button key={v} onClick={() => setView(v)}>
              <Art />
              <b>{label}</b>
            </button>
          ))}
          {onRecall && (
            <button onClick={onRecall}>
              <span className="art-signs">🙈<i />✏️</span>
              <b>Aus dem Kopf</b>
            </button>
          )}
        </div>
        <div className="method-sheets">
          {SHEETS.map((id) => {
            const name = TEMPLATES.find((t) => t.id === id)!.name;
            return (
              <button key={id} disabled={busy} onClick={() => void make(async () => sheetOf(id, name))}>
                <Preview value={paper} template={id} />
                <span>{name}</span>
              </button>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}

interface Work {
  busy: boolean;
  onMake: (work: () => Promise<Made>) => Promise<void>;
  onClose: () => void;
}
const Done = ({ off, onClick, children = "Fertig" }: { off: boolean; onClick: () => void; children?: ReactNode }) => (
  <button className="btn primary" disabled={off} onClick={onClick}>
    {children}
  </button>
);

// ---------------------------------------------------------------- rows to fill in

interface Row extends Tie {
  id: string;
  /** chosen by hand: typing on doesn't change it any more */
  own?: boolean;
}
const row = (t: Partial<Row> = {}): Row => ({ id: uid(), term: "", meaning: "", s: "", name: "", ...t });
/** One empty row is always there to go on. */
const open = (rows: Row[]) => (rows.length && !rows[rows.length - 1].term.trim() ? rows : [...rows, row()]);
const guessed = (r: Row): Row => {
  if (r.own) return r;
  const g = signFor(r.term);
  return { ...r, s: g?.s ?? "", name: g?.name ?? "" };
};

/** Several lines at once, from a list somewhere else. */
export function linesOf(text: string): { term: string; meaning: string }[] {
  const pairs = parseList(text);
  if (pairs.length) return pairs.map((p) => ({ term: p.front, meaning: p.back }));
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, "").trim())
    .filter(Boolean)
    .slice(0, 200)
    .map((term) => ({ term: term.slice(0, 300), meaning: "" }));
}

function useRows(first: () => Row[] = () => []) {
  const [rows, set] = useState<Row[]>(() => open(first()));
  const change = (id: string, part: Partial<Row>) =>
    set((all) => open(all.map((r) => (r.id !== id ? r : "term" in part ? guessed({ ...r, ...part }) : { ...r, ...part }))));
  const remove = (id: string) => set((all) => open(all.filter((r) => r.id !== id)));
  const paste = (id: string) => (e: React.ClipboardEvent) => {
    const t = e.clipboardData.getData("text/plain");
    if (!/\n/.test(t.trim()) && !/\t/.test(t)) return;
    e.preventDefault();
    const more = linesOf(t).map((x) => guessed(row(x)));
    set((all) => {
      const i = all.findIndex((r) => r.id === id);
      return open([...all.slice(0, all[i].term.trim() ? i + 1 : i), ...more, ...all.slice(i + 1)]);
    });
  };
  const filled = rows.filter((r) => r.term.trim()).map((r) => ({ ...r, term: r.term.trim(), meaning: r.meaning.trim(), name: r.name.trim() }));
  return { rows, set, change, remove, paste, filled };
}
type Rows = ReturnType<typeof useRows>;

/** Enter goes on to the next field, as in a table. */
const onward = (e: React.KeyboardEvent<HTMLElement>) => {
  if (e.key !== "Enter" || (e.target as HTMLElement).tagName !== "INPUT") return;
  e.preventDefault();
  const all = [...e.currentTarget.querySelectorAll("input")];
  all[all.indexOf(e.target as HTMLInputElement) + 1]?.focus();
};

function TieRows({ list, wide, onSign }: { list: Rows; wide?: boolean; onSign: (r: Row) => void }) {
  return (
    <ol className={"tie-rows" + (wide ? " wide" : "")} onKeyDown={onward}>
      {list.rows.slice(0, 200).map((r, i) => (
        <li key={r.id}>
          <span className="tie-new">
            <input className="text-input" aria-label={`Merken ${i + 1}`} placeholder={i ? "" : "Merken"} maxLength={300} value={r.term} readOnly={!!r.card} onPaste={r.card ? undefined : list.paste(r.id)} onChange={(e) => list.change(r.id, { term: e.target.value })} />
            {wide && <input className="text-input" aria-label={`Bedeutung ${i + 1}`} placeholder={i ? "" : "Bedeutung"} maxLength={1000} value={r.meaning} readOnly={!!r.card} onChange={(e) => list.change(r.id, { meaning: e.target.value })} />}
          </span>
          <button className={"tie-sign" + (r.s ? "" : " none")} aria-label={`Symbol ${i + 1}`} disabled={!r.term.trim()} onClick={() => onSign(r)}>
            {r.s || <Icon.plus />}
          </button>
          {wide && (
            <input
              className="text-input tie-name"
              aria-label={`Vertraut ${i + 1}`}
              placeholder={i ? "" : "ist wie …"}
              maxLength={120}
              disabled={!r.term.trim()}
              value={r.name}
              onChange={(e) => {
                const s = r.own && r.s ? r.s : (signFor(e.target.value)?.s ?? r.s);
                list.change(r.id, { name: e.target.value, s, own: true });
              }}
            />
          )}
          <button className="icon-btn small" aria-label={`Zeile ${i + 1} löschen`} disabled={!r.term && !r.meaning} onClick={() => list.remove(r.id)}>
            <Icon.close />
          </button>
        </li>
      ))}
    </ol>
  );
}

const Pick = ({ list, sign, set }: { list: Rows; sign: Row; set: (r: Row | null) => void }) => (
  <SignPicker
    term={sign.term.trim()}
    onClose={() => set(null)}
    onPick={(x) => {
      list.change(sign.id, { ...x, own: true });
      set(null);
    }}
    onRemove={
      sign.s
        ? () => {
            list.change(sign.id, { s: "", name: "", own: true });
            set(null);
          }
        : undefined
    }
  />
);

function TieDialog({ notebookId, busy, onMake, onClose }: Work & { notebookId?: string }) {
  const list = useRows();
  const [sign, setSign] = useState<Row | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  useEffect(() => {
    if (notebookId) void listCards(notebookId).then((c) => setCards(c.filter((x) => x.front && x.back && !x.hint && x.front.length <= 120)));
  }, [notebookId]);
  if (sign) return <Pick list={list} sign={sign} set={setSign} />;
  const left = cards.filter((c) => !list.rows.some((r) => r.card === c.id));
  return (
    <Dialog wide title="Merkbilder" onClose={onClose} footer={<Done off={busy || !list.filled.length} onClick={() => void onMake(() => tiePages(list.filled))} />}>
      <TieRows wide list={list} onSign={setSign} />
      {left.length > 0 && (
        <button
          className="btn"
          onClick={() => {
            // the ones that are forgotten most come first
            const next = [...left].sort((a, b) => a.ease - b.ease || a.reps - b.reps).slice(0, 12);
            list.set((all) => open([...all.filter((r) => r.term.trim()), ...next.map((c) => guessed(row({ term: c.front, meaning: c.back, card: c.id })))]));
          }}
        >
          <Icon.cards /> Aus Karteikarten
        </button>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- memory palace

const MOST = 30;
interface Photo {
  id: string;
  name: string;
  image: CanvasImageSource;
  width: number;
  height: number;
  /** not stored yet */
  blob?: Blob;
}

function PalaceDialog({ busy, onMake, onClose }: Work) {
  const list = useRows();
  const [sign, setSign] = useState<Row | null>(null);
  const [own, setOwn] = useState<SavedElement[]>([]);
  const [chosen, setChosen] = useState(SCENES[0].id);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [spots, setSpots] = useState<[number, number][]>([]);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => void listPlaces().then(setOwn), []);
  const mine = photo?.id === chosen ? photo : null;
  const scene: Scene = useMemo(
    () => (mine ? photoScene(mine.id, mine.name, mine.image, mine.width, mine.height, spots) : (SCENES.find((s) => s.id === chosen) ?? SCENES[0])),
    [mine, spots, chosen],
  );
  const take = async (f: File | undefined) => {
    if (!f) return;
    try {
      const p = await prepareImage(f);
      const image = await createImageBitmap(p.blob);
      const id = uid();
      setPhoto({ id, name: "Mein Ort", image, width: p.width, height: p.height, blob: p.blob });
      setSpots([]);
      setChosen(id);
    } catch (e) {
      void tell("Das Bild lässt sich nicht öffnen", errorOf(e));
    }
  };
  const use = async (e: SavedElement) => {
    const it = e.items[0];
    const image = it?.type === "image" ? await loadImage(it.fileId) : null;
    if (!image) return void tell("Das Bild ist noch nicht da");
    setPhoto({ id: e.id, name: e.name, image, width: e.bbox.w, height: e.bbox.h });
    setSpots(e.place!);
    setChosen(e.id);
  };
  if (sign) return <Pick list={list} sign={sign} set={setSign} />;
  const n = list.filled.length;
  const rooms = journey(scene, list.filled);
  const finish = async () => {
    // the photo and its stations are kept for next time
    if (mine?.blob) await savePlace(mine.name, mine.blob, mine.width, mine.height, spots);
    else if (mine) await changePlace(mine.id, spots);
    return palacePages(rooms);
  };
  return (
    <Dialog wide title="Gedächtnispalast" onClose={onClose} footer={<Done off={busy || !n || !rooms[0].ties.length} onClick={() => void onMake(finish)} />}>
      <div className="palace">
        <div className="palace-places" role="group" aria-label="Ort">
          {SCENES.map((s) => (
            <button key={s.id} className={chosen === s.id ? "active" : ""} aria-pressed={chosen === s.id} onClick={() => setChosen(s.id)}>
              <SceneView scene={s} count={0} width={96} />
              <span>{s.name}</span>
            </button>
          ))}
          {mine?.blob && (
            <button className="active" aria-pressed="true">
              <SceneView scene={scene} count={0} width={96} />
              <span>{mine.name}</span>
            </button>
          )}
          {own.map((e) => (
            <button key={e.id} className={chosen === e.id ? "active" : ""} aria-pressed={chosen === e.id} onClick={() => void use(e)}>
              <OwnPlace element={e} />
              <span>{e.name}</span>
              {chosen === e.id && (
                <i
                  className="el-del"
                  role="button"
                  aria-label={`${e.name} löschen`}
                  onClick={async (ev) => {
                    ev.stopPropagation();
                    if (!(await sure(`„${e.name}“ löschen?`, "Löschen"))) return;
                    await deleteElement(e);
                    setChosen(SCENES[0].id);
                    setOwn(await listPlaces());
                  }}
                >
                  <Icon.trash />
                </i>
              )}
            </button>
          ))}
          <button className="palace-add" onClick={() => file.current?.click()}>
            <i>
              <Icon.camera />
            </i>
            <span>Eigenes Foto</span>
          </button>
          <input ref={file} type="file" accept="image/*" hidden aria-label="Foto eines Ortes" onChange={(e) => (void take(e.target.files?.[0]), (e.target.value = ""))} />
        </div>
        <div className="palace-work">
          <div className={"palace-view" + (rooms.length > 1 ? " long" : "")}>
            {mine && <input className="text-input" aria-label="Name des Ortes" maxLength={60} value={mine.name} readOnly={!mine.blob} onChange={(e) => setPhoto({ ...mine, name: e.target.value })} />}
            {rooms.map((r, i) => (
              <SceneView
                key={i}
                scene={r.scene}
                count={mine && !i ? scene.spots.length : r.ties.length}
                signs={r.ties.map((t) => t.s)}
                width={520}
                onSpots={mine && !i ? (f) => setSpots((now) => f(now).slice(0, MOST)) : undefined}
              />
            ))}
          </div>
          <TieRows list={list} onSign={setSign} />
        </div>
      </div>
    </Dialog>
  );
}

function OwnPlace({ element }: { element: SavedElement }) {
  const [scene, setScene] = useState<Scene | null>(null);
  useEffect(() => {
    let on = true;
    const it = element.items[0];
    if (it?.type === "image") void loadImage(it.fileId).then((img) => on && img && setScene(photoScene(element.id, element.name, img, element.bbox.w, element.bbox.h, [])));
    return () => void (on = false);
  }, [element]);
  return scene ? <SceneView scene={scene} count={0} width={96} /> : <canvas className="scene" width={2} height={2} style={{ width: 96, aspectRatio: "4 / 3" }} />;
}

/** The place; with `onSpots` a tap puts a station there, one on a station takes it away and dragging moves it. */
export function SceneView({ scene, count, signs, width, onSpots }: { scene: Scene; count: number; signs?: string[]; width: number; onSpots?: (f: (now: [number, number][]) => [number, number][]) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = signs?.join() ?? "";
  useEffect(() => {
    const c = ref.current!;
    c.width = width * 2;
    c.height = Math.round((width * 2 * scene.height) / scene.width);
    drawScene(c.getContext("2d")!, scene, c.width, count, signs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, count, key, width]);
  const held = useRef<{ i: number; x: number; y: number; moved: boolean } | null>(null);
  const at = (e: React.PointerEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect();
    return [Math.max(0.03, Math.min(0.97, (e.clientX - r.left) / r.width)), Math.max(0.03, Math.min(0.97, (e.clientY - r.top) / r.height))];
  };
  const edit = onSpots && {
    onPointerDown: (e: React.PointerEvent) => {
      const [x, y] = at(e);
      const r = ref.current!.getBoundingClientRect();
      const near = scene.spots.map((s, i) => ({ i, d: Math.hypot((s.x - x) * r.width, (s.y - y) * r.height) })).sort((a, b) => a.d - b.d)[0];
      held.current = { i: near && near.d < 26 ? near.i : -1, x: e.clientX, y: e.clientY, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const h = held.current;
      if (!h || h.i < 0) return;
      if (!h.moved && Math.hypot(e.clientX - h.x, e.clientY - h.y) < 7) return;
      h.moved = true;
      const p = at(e);
      onSpots((now) => now.map((s, i) => (i === h.i ? p : s)));
    },
    onPointerUp: (e: React.PointerEvent) => {
      const h = held.current;
      held.current = null;
      if (!h || h.moved || Math.hypot(e.clientX - h.x, e.clientY - h.y) > 12) return;
      const p = at(e);
      onSpots((now) => (h.i >= 0 ? now.filter((_, i) => i !== h.i) : [...now, p]));
    },
    onPointerCancel: () => (held.current = null),
  };
  return <canvas ref={ref} className={"scene" + (onSpots ? " edit" : "")} style={{ aspectRatio: `${scene.width} / ${scene.height}` }} {...edit} />;
}

// ---------------------------------------------------------------- numbers

interface Fact {
  id: string;
  number: string;
  what: string;
}
const fact = (): Fact => ({ id: uid(), number: "", what: "" });

function NumbersDialog({ busy, onMake, onClose }: Work) {
  const [tab, setTab] = useState<"facts" | "pegs">("facts");
  const [facts, setFacts] = useState<Fact[]>(() => [fact()]);
  const [ten, setTen] = useState(-1);
  const [edit, setEdit] = useState<Peg | null>(null);
  const [, again] = useState(0);
  const change = (id: string, part: Partial<Fact>) =>
    setFacts((all) => {
      const next = all.map((f) => (f.id === id ? { ...f, ...part } : f));
      return /\d/.test(next[next.length - 1].number) ? [...next, fact()] : next;
    });
  if (edit)
    return (
      <SignPicker
        term={edit.n}
        onClose={() => setEdit(null)}
        onPick={(x) => {
          setPeg(edit.n, x.s, x.name);
          setEdit(null);
          again((n) => n + 1);
        }}
      />
    );
  const filled = facts.filter((f) => /\d/.test(f.number)).map((f) => ({ number: f.number.trim(), what: f.what.trim() }));
  const shown = pegs().filter((p) => (ten < 0 ? p.n.length === 1 : p.n.length === 2 && Math.floor(+p.n / 10) === ten));
  const tile = (p: Peg, i: number) => (
    <button key={p.n + i} className="peg" aria-label={`${p.n} ${p.word}`} onClick={() => setEdit(p)}>
      <b>{p.n}</b>
      <span>{p.s}</span>
      <small>{p.n.length === 2 && digits(p.word) === p.n ? <Sounds word={p.word} /> : p.word}</small>
    </button>
  );
  return (
    <Dialog
      wide
      title="Zahlen merken"
      onClose={onClose}
      footer={tab === "facts" ? <Done off={busy || !filled.length} onClick={() => void onMake(() => numberPages(filled))} /> : <Done off={busy} onClick={() => void onMake(() => pegPages(shown))}>{shown[0].n}–{shown[9].n} lernen</Done>}
    >
      <div className="numbers">
        <div className="seg">
          {([["facts", "Meine Zahlen"], ["pegs", "Merkhaken"]] as const).map(([t, l]) => (
            <button key={t} className={"seg-btn" + (t === tab ? " active" : "")} aria-pressed={t === tab} onClick={() => setTab(t)}>
              {l}
            </button>
          ))}
        </div>
        {tab === "facts" ? (
          <ol className="facts" onKeyDown={onward}>
            {facts.map((f, i) => (
              <li key={f.id}>
                <span>
                  <input className="text-input" inputMode="decimal" aria-label={`Zahl ${i + 1}`} placeholder={i ? "" : "1789"} maxLength={300} value={f.number} onChange={(e) => change(f.id, { number: e.target.value })} />
                  <input className="text-input" aria-label={`Wofür ${i + 1}`} placeholder={i ? "" : "Französische Revolution"} maxLength={300} value={f.what} onChange={(e) => change(f.id, { what: e.target.value })} />
                  <button className="icon-btn small" aria-label={`Zeile ${i + 1} löschen`} disabled={facts.length === 1 || i === facts.length - 1} onClick={() => setFacts(facts.filter((x) => x.id !== f.id))}>
                    <Icon.close />
                  </button>
                </span>
                {/\d/.test(f.number) && <div className="pegs">{pegsFor(f.number).map(tile)}</div>}
              </li>
            ))}
          </ol>
        ) : (
          <>
            <div className="tens" role="group" aria-label="Zahlen">
              {[-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((t) => (
                <button key={t} className={t === ten ? "active" : ""} aria-pressed={t === ten} onClick={() => setTen(t)}>
                  {t < 0 ? "0–9" : `${t}0–${t}9`}
                </button>
              ))}
            </div>
            <div className="pegs all">{shown.map(tile)}</div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** The letters that stand for the digits stick out. */
function Sounds({ word }: { word: string }) {
  const parts = word.match(/sch|ch|ck|ph|tz|th|[^aeiouäöüéyh]+|[aeiouäöüéyh]+/gi) ?? [word];
  return (
    <>
      {parts.map((p, i) => (/^[aeiouäöüéyh]+$/i.test(p) ? p : <u key={i}>{p}</u>))}
    </>
  );
}

// ---------------------------------------------------------------- sorting

const KIND_ICONS: Record<Kind, () => ReactNode> = { do: Icon.pen, tie: Icon.link, see: Icon.shapes, prove: Icon.search, keep: Icon.cards };
interface Topic {
  id: string;
  topic: string;
  meaning: string;
  kind: Kind;
  own?: boolean;
}
const topicOf = (t: { term: string; meaning: string }): Topic => ({ id: uid(), topic: t.term, meaning: t.meaning, kind: guessKind(t.term, t.meaning) });

function SortDialog({ topics, title, busy, onMake, onClose }: Work & { topics: string; title: string }) {
  const last = (l: Topic[]) => (l.length && !l[l.length - 1].topic.trim() ? l : [...l, topicOf({ term: "", meaning: "" })]);
  const [list, setList] = useState<Topic[]>(() => last(topicsOf(topics).map((term) => topicOf({ term, meaning: "" }))));
  const change = (id: string, part: Partial<Topic>) =>
    setList((all) =>
      last(
        all.map((t) => {
          if (t.id !== id) return t;
          const n = { ...t, ...part };
          return n.own || "kind" in part ? n : { ...n, kind: guessKind(n.topic, n.meaning) };
        }),
      ),
    );
  const filled = list.filter((t) => t.topic.trim()).map((t) => ({ topic: t.topic.trim(), meaning: t.meaning.trim(), kind: t.kind }));
  return (
    <Dialog wide title="Stoff sortieren" onClose={onClose} footer={<Done off={busy || !filled.length} onClick={() => void onMake(() => sortedPages(title ? `Lernweg ${title}` : "Lernweg", filled))} />}>
      <ol className="sort-rows" onKeyDown={onward}>
        {list.map((t, i) => (
          <li key={t.id}>
            <input
              className="text-input"
              aria-label={`Thema ${i + 1}`}
              placeholder={i ? "" : "Thema"}
              maxLength={300}
              value={t.topic}
              onChange={(e) => change(t.id, { topic: e.target.value })}
              onPaste={(e) => {
                const s = e.clipboardData.getData("text/plain");
                if (!/\n/.test(s.trim())) return;
                e.preventDefault();
                const more = linesOf(s).map(topicOf);
                setList((all) => last([...all.slice(0, t.topic.trim() ? i + 1 : i), ...more, ...all.slice(i + 1)]));
              }}
            />
            <span className="kinds" role="radiogroup" aria-label={`Art ${i + 1}`}>
              {KINDS.map((k) => {
                const I = KIND_ICONS[k.kind];
                const on = t.kind === k.kind && !!t.topic.trim();
                return (
                  <button key={k.kind} role="radio" aria-checked={on} disabled={!t.topic.trim()} aria-label={k.label} style={on ? { background: k.color, color: "#fff" } : { color: k.color }} onClick={() => change(t.id, { kind: k.kind, own: true })}>
                    <I />
                    <small>{k.label}</small>
                  </button>
                );
              })}
            </span>
            <button className="icon-btn small" aria-label={`Thema ${i + 1} löschen`} disabled={!t.topic} onClick={() => setList(last(list.filter((x) => x.id !== t.id)))}>
              <Icon.close />
            </button>
            {t.kind === "keep" && t.topic.trim() && <input className="text-input sort-answer" aria-label={`Antwort ${i + 1}`} placeholder="Antwort" maxLength={1000} value={t.meaning} onChange={(e) => change(t.id, { meaning: e.target.value, own: true })} />}
          </li>
        ))}
      </ol>
    </Dialog>
  );
}
