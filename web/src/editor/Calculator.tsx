import { useRef, useState } from "react";
import { Icon } from "../ui/icons";
import { calculate } from "./plot";

interface Line {
  src: string;
  text: string;
  value: number;
}
// stays while the app is open, also when the calculator is closed in between
let kept: Line[] = [];
let place = { x: 16, y: 16 };
const MODE = "meganotes.calc.deg";
const isDeg = () => {
  try {
    return localStorage.getItem(MODE) !== "0";
  } catch {
    return true;
  }
};

const KEYS: [label: string, insert: string, name?: string][] = [
  ["sin", "sin("], ["cos", "cos("], ["tan", "tan("], ["(", "("], [")", ")"], ["⌫", "del", "Zeichen löschen"],
  ["sin⁻¹", "arcsin(", "Arkussinus"], ["cos⁻¹", "arccos(", "Arkuskosinus"], ["tan⁻¹", "arctan(", "Arkustangens"], ["ln", "ln("], ["log", "log("], ["e", "e"],
  ["7", "7"], ["8", "8"], ["9", "9"], ["÷", "÷", "geteilt"], ["√", "√(", "Wurzel"], ["x²", "²", "Quadrat"],
  ["4", "4"], ["5", "5"], ["6", "6"], ["·", "·", "mal"], ["xⁿ", "^", "hoch"], ["π", "π", "Pi"],
  ["1", "1"], ["2", "2"], ["3", "3"], ["−", "−", "minus"], ["n!", "!", "Fakultät"], ["Ans", "Ans", "Letztes Ergebnis"],
  ["0", "0"], [",", ",", "Komma"], ["C", "clear", "Alles löschen"], ["+", "+", "plus"], ["=", "="],
];

/** Lies on the desk and stays open while writing goes on. */
export function Calculator({ onClose, onPlace }: { onClose: () => void; onPlace: (text: string) => void }) {
  const [src, setSrc] = useState("");
  const [lines, setLines] = useState(kept);
  const [deg, setDeg] = useState(isDeg);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(place);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLElement>(null);
  const ans = lines[lines.length - 1]?.value ?? 0;

  let live: string | null = null;
  try {
    if (/[^\d,\s]/.test(src)) live = calculate(src, { deg, ans }).text;
  } catch {
    /* not finished yet */
  }

  const type = (s: string) => {
    const el = input.current!;
    const from = el.selectionStart ?? src.length;
    const to = el.selectionEnd ?? from;
    // "+ 3" right after a result goes on with it
    if (!src && lines.length && /^[+−·÷^²!]/.test(s)) s = "Ans" + s;
    set(src.slice(0, from) + s + src.slice(to), from + s.length);
  };
  const set = (s: string, caret = s.length) => {
    setSrc(s.slice(0, 300));
    setError(null);
    requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true });
      input.current?.setSelectionRange(caret, caret);
      if (caret === s.length && input.current) input.current.scrollLeft = 1e6;
    });
  };
  const equals = () => {
    if (!src.trim()) return;
    try {
      const line = { src, ...calculate(src, { deg, ans }) };
      setLines((kept = [...lines, line].slice(-50)));
      set("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const press = (k: string) => {
    if (k === "=") return equals();
    if (k === "clear") return src ? set("") : (setLines((kept = [])), set(""));
    if (k !== "del") return type(k);
    const el = input.current!;
    const to = el.selectionEnd ?? src.length;
    let from = el.selectionStart ?? to;
    // "sin(" goes as a whole
    if (from === to) from -= /(?:[a-z]+\(|√\(|Ans)$/i.exec(src.slice(0, to))?.[0].length ?? 1;
    from = Math.max(0, from);
    set(src.slice(0, from) + src.slice(to), from);
  };
  const last = lines[lines.length - 1];

  return (
    <section
      ref={box}
      className="calc"
      aria-label="Rechner"
      // never beside the desk, also after the iPad was turned or the page overview opened
      style={{ left: `max(0px, min(${at.x}px, calc(100% - 316px)))`, top: `max(0px, min(${at.y}px, calc(100% - 60px)))` }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          const el = e.currentTarget;
          const room = box.current!.parentElement!.getBoundingClientRect();
          const me = box.current!.getBoundingClientRect();
          const dx = e.clientX - (me.left - room.left), dy = e.clientY - (me.top - room.top);
          el.setPointerCapture(e.pointerId);
          el.onpointermove = (m) => setAt((place = { x: Math.max(0, Math.min(room.width - me.width, m.clientX - dx)), y: Math.max(0, Math.min(room.height - 60, m.clientY - dy)) }));
          el.onpointerup = el.onpointercancel = () => (el.onpointermove = null);
        }}
      >
        <button
          className="calc-mode"
          aria-label={deg ? "Winkel in Grad" : "Winkel im Bogenmaß"}
          onClick={() => {
            setDeg(!deg);
            try {
              localStorage.setItem(MODE, deg ? "0" : "1");
            } catch {
              /* ignore */
            }
          }}
        >
          {deg ? "Grad" : "Bogenmaß"}
        </button>
        <span className="spacer" />
        <button className="icon-btn small" aria-label="Rechnung aufs Blatt" disabled={!last} onClick={() => onPlace(`${last.src} = ${last.text}`)}>
          <Icon.pen />
        </button>
        <button className="icon-btn small" aria-label="Rechner schließen" onClick={onClose}>
          <Icon.close />
        </button>
      </header>
      <ol ref={(el) => void (el && (el.scrollTop = 1e6))}>
        {lines.map((l, i) => (
          <li key={i}>
            <button onClick={() => type(/[−^]/.test(l.text) ? `(${l.text})` : l.text)}>
              <span>{l.src}</span>
              <b>{l.text}</b>
            </button>
          </li>
        ))}
      </ol>
      <input
        ref={input}
        aria-label="Rechnung"
        value={src}
        inputMode="none"
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => set(e.target.value.replace(/\*/g, "·").replace(/\//g, "÷").replace(/-/g, "−").replace(/\./g, ","), e.target.selectionStart ?? undefined)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "=") {
            e.preventDefault();
            equals();
          }
        }}
      />
      <output role={error ? "alert" : undefined} className={error ? "error" : ""}>
        {error ?? (live === null ? "" : "= " + live)}
      </output>
      <div className="calc-keys">
        {KEYS.map(([label, k, name]) => (
          <button key={label} className={/^[\d,]$/.test(label) ? "num" : label === "=" ? "eq" : ""} aria-label={name} onPointerDown={(e) => e.preventDefault()} onClick={() => press(k)}>
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
