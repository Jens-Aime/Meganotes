import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TextItem } from "../model/types";
import type { NoteEngine } from "./engine";
import { LINE_HEIGHT, TEXT_FONT, TEXT_PAD } from "../ink/items";

/**
 * A textarea placed exactly over a text box on the page. The engine hides the
 * box while it is being edited; we follow scrolling/zooming via frame listeners.
 */
export function TextEditor({
  engine,
  pageId,
  item,
  onDone,
}: {
  engine: NoteEngine;
  pageId: string;
  item: TextItem;
  onDone: (text: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(item.text);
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
    el.style.height = "auto";
    el.style.height = `${Math.max(item.size * LINE_HEIGHT * z + TEXT_PAD * 2 * z, el.scrollHeight)}px`;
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
    onDone(ref.current?.value ?? text);
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  return (
    <textarea
      ref={ref}
      className="text-editor"
      value={text}
      placeholder="Text eingeben"
      spellCheck
      style={{ color: item.color, fontFamily: TEXT_FONT, lineHeight: LINE_HEIGHT }}
      onChange={(e) => setText(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
      }}
    />
  );
}
