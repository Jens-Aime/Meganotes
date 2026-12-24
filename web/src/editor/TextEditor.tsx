import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TextItem } from "../model/types";
import type { NoteEngine } from "./engine";
import { LINE_HEIGHT, TEXT_FONT, TEXT_PAD, lineShift } from "../ink/items";
import { Icon } from "../ui/icons";

const BOXES = ["", "#fff3b0", "#d9f2dc", "#dbe9fb", "#fbdde8"];
const SIZES = [10, 12, 14, 16, 18, 22, 28, 36, 48, 64];

/**
 * A textarea placed exactly over a text box on the page. The engine hides the
 * box while it is being edited; we follow scrolling/zooming via frame listeners.
 */
export function TextEditor({
  engine,
  pageId,
  item: first,
  onDone,
}: {
  engine: NoteEngine;
  pageId: string;
  item: TextItem;
  onDone: (item: TextItem) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [item, setItem] = useState(first);
  const set = (patch: Partial<TextItem>) => setItem((i) => ({ ...i, ...patch }));
  const done = useRef(false);

  const place = () => {
    const el = ref.current;
    if (!el) return;
    const r = engine.toScreen(pageId, { x: item.x, y: item.y, w: item.w, h: 10 });
    if (!r) return;
    const z = engine.zoom;
    el.style.left = `${r.x}px`;
    el.style.top = `${r.y}px`;
    el.style.width = `${r.w}px`;
    el.style.fontSize = `${item.size * z}px`;
    el.style.padding = `${TEXT_PAD * z}px`;
    // so that nothing jumps when the text field becomes part of the page
    const up = Math.min(TEXT_PAD, Math.max(-TEXT_PAD, lineShift(item)));
    el.style.paddingTop = `${(TEXT_PAD - up) * z}px`;
    el.style.paddingBottom = `${(TEXT_PAD + up) * z}px`;
    el.style.height = "auto";
    const h = Math.max(item.size * LINE_HEIGHT * z + TEXT_PAD * 2 * z, el.scrollHeight);
    el.style.height = `${h}px`;
    // above the text, below it if there is no room, and never beside the screen
    const b = bar.current!;
    const room = b.parentElement!.clientWidth - b.offsetWidth - 8;
    b.style.left = `${Math.max(8, Math.min(room, r.x))}px`;
    b.style.top = `${r.y > b.offsetHeight + 16 ? r.y - b.offsetHeight - 10 : Math.max(8, r.y + h + 10)}px`;
  };

  useLayoutEffect(place);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    engine.frameListeners.add(place);
    const el = ref.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    return () => {
      engine.frameListeners.delete(place);
      // replaced by another editor (e.g. tap elsewhere): keep what was typed.
      // (deferred, so React's dev double-mount doesn't close the editor)
      mounted.current = false;
      const fin = finishRef.current;
      setTimeout(() => !mounted.current && fin());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone(item);
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  const step = (d: number) => {
    const next = d > 0 ? SIZES.find((s) => s > item.size + 0.1) : SIZES.findLast((s) => s < item.size - 0.1);
    if (next) set({ size: next });
  };
  const align = item.align ?? "left";

  return (
    <>
    {/* a tap here must not take the keyboard away */}
    <div ref={bar} className="text-bar" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      <button aria-label="Fett" aria-pressed={!!item.bold} className={item.bold ? "active" : ""} onClick={() => set({ bold: !item.bold || undefined })}>
        <b>B</b>
      </button>
      <button aria-label="Kleiner" onClick={() => step(-1)}>
        <small>A</small>
      </button>
      <button aria-label="Größer" onClick={() => step(1)}>
        A
      </button>
      <button aria-label={{ left: "Linksbündig", center: "Zentriert", right: "Rechtsbündig" }[align]} onClick={() => set({ align: ({ left: "center", center: "right", right: undefined } as const)[align] })}>
        {align === "left" ? <Icon.alignLeft /> : align === "center" ? <Icon.alignCenter /> : <Icon.alignRight />}
      </button>
      <i />
      {BOXES.map((c) => (
        <button
          key={c}
          aria-label={c ? `Hintergrund ${c}` : "Ohne Hintergrund"}
          aria-pressed={(item.bg ?? "") === c}
          className={"text-box" + ((item.bg ?? "") === c ? " active" : "")}
          // white writing from a dark page can't be read on a light box
          onClick={() => set({ bg: c || undefined, ...(c && light(item.color) ? { color: "#1d1d1f" } : {}) })}
        >
          <span className={c ? "" : "none"} style={{ background: c || undefined }} />
        </button>
      ))}
    </div>
    <textarea
      ref={ref}
      className="text-editor"
      value={item.text}
      placeholder="Text eingeben"
      spellCheck
      style={{ color: item.color, fontFamily: TEXT_FONT, lineHeight: LINE_HEIGHT, fontWeight: item.bold ? 700 : 400, textAlign: align, ...(item.bg ? { background: item.bg } : {}) }}
      onChange={(e) => set({ text: e.target.value })}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
      }}
    />
    </>
  );
}

function light(color: string) {
  const n = parseInt(color.slice(1), 16);
  return (((n >> 16) & 255) + ((n >> 8) & 255) + (n & 255)) / 3 > 190;
}
