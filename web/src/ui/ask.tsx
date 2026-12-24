import { useEffect, useRef, useState, useSyncExternalStore } from "react";

// Short questions and messages in the app's own look, instead of the browser's grey windows.

interface Question {
  id: number;
  title: string;
  text?: string;
  /** a line to type in */
  value?: string;
  /** grey in the empty line */
  placeholder?: string;
  numeric?: boolean;
  yes: string;
  no?: string;
  danger?: boolean;
  done: (answer: string | null) => void;
}

let queue: Question[] = [];
let count = 0;
const listeners = new Set<() => void>();
const set = (q: Question[]) => {
  queue = q;
  listeners.forEach((l) => l());
};
const ask = (q: Omit<Question, "id" | "done">) =>
  new Promise<string | null>((ok) => {
    const id = ++count;
    const done = (answer: string | null) => {
      if (!queue.some((x) => x.id === id)) return;
      set(queue.filter((x) => x.id !== id));
      ok(answer);
    };
    set([...queue, { ...q, id, done }]);
  });

export const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Says something that has to be read. */
export const tell = async (title: string, text?: string) => void (await ask({ title, text, yes: "OK" }));

/** A yes or no question; `yes` names what happens. */
export const sure = async (title: string, yes: string, text?: string, danger = true) => (await ask({ title, text, yes, no: "Abbrechen", danger })) !== null;

/** Asks for a line of text; null if cancelled. */
export const askText = (title: string, value = "", o: { text?: string; yes?: string; numeric?: boolean; placeholder?: string } = {}) =>
  ask({ title, value, yes: o.yes ?? "Sichern", no: "Abbrechen", text: o.text, numeric: o.numeric, placeholder: o.placeholder });

/** Shows them one after the other, above everything else. */
export function Questions() {
  const q = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => queue,
  )[0];
  return q ? <Ask key={q.id} q={q} /> : null;
}

function Ask({ q }: { q: Question }) {
  const [value, setValue] = useState(q.value ?? "");
  const input = useRef<HTMLInputElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLFormElement>(null);
  const typed = q.value !== undefined;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (typed) input.current?.select();
    else first.current?.focus({ preventScroll: true });
    // what lies below must not hear the keys
    const key = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      if (e.key === "Escape") return void (e.preventDefault(), q.done(null));
      if (e.key !== "Tab") return;
      const all = [...box.current!.querySelectorAll<HTMLElement>("input, button")];
      const i = all.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      if (before?.isConnected && before !== document.body) before.focus({ preventScroll: true });
    };
  }, [q, typed]);
  return (
    <div className="dialog-backdrop question-backdrop">
      <form
        ref={box}
        className="question"
        role="alertdialog"
        aria-label={q.title}
        onSubmit={(e) => {
          e.preventDefault();
          q.done(value);
        }}
      >
        <h2>{q.title}</h2>
        {q.text && <p>{q.text}</p>}
        {typed && (
          <input
            ref={input}
            className="text-input"
            aria-label={q.title}
            placeholder={q.placeholder}
            autoFocus
            autoComplete="off"
            maxLength={300}
            inputMode={q.numeric ? "numeric" : undefined}
            enterKeyHint="done"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        )}
        <div className="question-buttons">
          {q.no && (
            <button ref={q.danger ? first : undefined} type="button" className="btn" onClick={() => q.done(null)}>
              {q.no}
            </button>
          )}
          <button ref={q.danger ? undefined : first} className={"btn primary" + (q.danger ? " danger" : "")}>
            {q.yes}
          </button>
        </div>
      </form>
    </div>
  );
}
