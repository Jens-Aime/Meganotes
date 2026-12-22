import { useEffect, useRef, useState } from "react";
import { Dialog } from "../ui/Menu";
import { Formula } from "../ui/Formula";
import { Icon } from "../ui/icons";

/** What a key shows, what it writes (# is where the writing goes on), and its name. */
type Key = [show: string, write: string, name: string];
const BUILD: Key[] = [
  ["a/b", "(#)/()", "Bruch"],
  ["x^n", "^(#)", "Hochgestellt"],
  ["x_n", "_(#)", "Tiefgestellt"],
  ["sqrt x", "sqrt(#)", "Wurzel"],
  ["root(n)(x)", "root(#)()", "n-te Wurzel"],
  ["|x|", "abs(#)", "Betrag"],
  ["(x)", "(#)", "Klammern"],
  ["sum", "sum_(#)^() ", "Summe"],
  ["int", "int_(#)^() ", "Integral"],
  ["lim", "lim_(#->) ", "Grenzwert"],
  ["vec a", "vec(#)", "Vektorpfeil"],
  ["(a;b)", "(#; ; )", "Spaltenvektor"],
  ["(a b;c d)", "(#, ; , )", "Matrix"],
  ["{a;b", "{#, ; , ", "Fallunterscheidung"],
];
const SIGNS: Key[] = [
  ...["sin", "cos", "tan", "ln"].map((f): Key => [f, `${f}(#)`, f]),
  ["π", "π#", "Pi"],
  ["α", "α#", "Alpha"],
  ["λ", "λ#", "Lambda"],
  ["∞", "∞#", "Unendlich"],
  ["∈", " ∈ #", "Element von"],
  ["ℝ", "ℝ#", "Reelle Zahlen"],
  ["±", " ± #", "Plus minus"],
  ["≈", " ≈ #", "Ungefähr"],
  ["≠", " ≠ #", "Ungleich"],
  ["→", " → #", "Pfeil"],
  ["⇒", " ⇒ #", "Daraus folgt"],
  ["⇔", " ⇔ #", "Genau dann"],
];
const plain = (c: string): Key => [c, c + "#", c];
const op = (c: string, write: string, name: string): Key => [c, ` ${write} #`, name];
const PAD: Key[] = [
  ...["7", "8", "9"].map(plain), op("+", "+", "Plus"), op("−", "-", "Minus"), plain("x"), plain("y"),
  ["", "", "Löschen"],
  ...["4", "5", "6"].map(plain), op("·", "*", "Mal"), op("=", "=", "Gleich"), ...["a", "b", "n"].map(plain),
  ...["1", "2", "3", "0"].map(plain), [",", ",#", "Komma"], op("<", "<", "Kleiner"), op("≤", "≤", "Kleiner gleich"), op("≥", "≥", "Größer gleich"),
];

type State = { text: string; from: number; to: number };

/** Writes a key at the cursor; what is selected moves into the first gap. */
export function press({ text, from, to }: State, write: string): State {
  const [a, b] = write.split("#");
  const before = text.slice(0, from);
  const start = /^\s/.test(a) && (!before.trim() || /\s$/.test(before)) ? a.trimStart() : a;
  const chosen = text.slice(from, to);
  const at = before.length + start.length + chosen.length;
  // with something in the first gap, the next one is up
  const s = { text: before + start + chosen + b + text.slice(to), from: at, to: at };
  return chosen && b.includes("(") ? onward(s) : s;
}

/** To the next gap: out of this bracket, and into the next one if it is empty. */
export function onward({ text, to }: State): State {
  const m = /[);,]|$/.exec(text.slice(to).replace(/(\d),(?=\d)/g, "$1."))!;
  let at = Math.min(text.length, to + m.index + 1);
  at += /^\s*[\^_/]?\((?=\s*[);,]|->)/.exec(text.slice(at))?.[0].length ?? 0;
  if (/^ (?=[;,) ]|$)/.test(text.slice(at))) at++;
  return { text, from: at, to: at };
}

/** One step back; a word or an empty pair of brackets goes as a whole. */
export function back({ text, from, to }: State): State {
  if (from !== to) return { text: text.slice(0, from) + text.slice(to), from, to: from };
  const before = text.slice(0, from);
  const after = text.slice(to);
  const empty = /(?:[\^_/]|[A-Za-z]{2,})?\($/.exec(before);
  if (empty && /^\s*\)/.test(after)) return { text: before.slice(0, empty.index) + after.replace(/^\s*\)/, ""), from: empty.index, to: empty.index };
  const n = /(?:\s[^\s\w]\s|[A-Za-z]{3,}|[\s\S])$/u.exec(before)?.[0].length ?? 0;
  return { text: before.slice(0, from - n) + after, from: from - n, to: from - n };
}

export function FormulaDialog({ value, onDone, onClose }: { value: string; onDone: (text: string) => void; onClose: () => void }) {
  const [s, set] = useState<State>({ text: value, from: value.length, to: value.length });
  const field = useRef<HTMLTextAreaElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(480);
  const moved = useRef(false);

  useEffect(() => {
    const el = field.current!;
    // with a finger or pencil the keys below are enough; a tap on the field brings the keyboard
    if (matchMedia("(pointer: fine)").matches) el.focus();
    el.setSelectionRange(value.length, value.length);
    setRoom(view.current!.clientWidth - 32);
  }, []);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    field.current!.setSelectionRange(s.from, s.to);
  }, [s]);
  /** As it stands in the field right now: not every way of moving the cursor is reported. */
  const change = (step: (now: State) => State) => {
    const { selectionStart: from, selectionEnd: to } = field.current!;
    moved.current = true;
    set(step({ text: s.text, from, to }));
  };

  const key = ([show, write, name]: Key) => (
    <button key={name} type="button" aria-label={name} className={/^\d$/.test(show) ? "num" : ""} onClick={() => change((now) => (write ? press(now, write) : back(now)))}>
      {write ? <Formula src={show} size={/[;/]/.test(show) ? 13 : show === "sum" || show === "int" ? 13 : 17} /> : <Icon.backspace />}
    </button>
  );
  const lines = Math.min(5, s.text.split("\n").length);
  return (
    <Dialog
      title="Formel"
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={!s.text.trim()} onClick={() => onDone(s.text.trim())}>
          Fertig
        </button>
      }
    >
      <div className="formula-form">
        <div className="formula-view" ref={view}>
          <Formula src={s.text} size={26} max={room} />
        </div>
        <textarea
          ref={field}
          className="text-input mono"
          aria-label="Formel eingeben"
          rows={lines}
          value={s.text}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => set({ text: e.target.value, from: e.target.selectionStart, to: e.target.selectionEnd })}
          onKeyDown={(e) => {
            if (e.key !== "Tab" || e.shiftKey) return;
            e.preventDefault();
            change(onward);
          }}
        />
        {/* a tap here must not take the keyboard away */}
        <div className="formula-keys" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
          {BUILD.map(key)}
          <button type="button" aria-label="Neue Zeile" onClick={() => change((now) => press(now, "\n#"))}>
            <Icon.enter />
          </button>
          <button type="button" aria-label="Weiter zur nächsten Stelle" className="next" onClick={() => change(onward)}>
            <Icon.tab />
          </button>
          {SIGNS.map(key)}
          {PAD.map(key)}
        </div>
      </div>
    </Dialog>
  );
}
