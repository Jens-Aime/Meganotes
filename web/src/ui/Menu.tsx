import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  checked?: boolean;
  onClick: () => void;
}

/** A small popover menu anchored to a rectangle (iPad-style). */
export function Menu({ anchor, items, onClose }: { anchor: DOMRect; items: MenuItem[]; onClose: () => void }) {
  return (
    <Popover anchor={anchor} onClose={onClose}>
      <div className="menu">
        {items.map((it) => (
          <button
            key={it.label}
            className={"menu-item" + (it.danger ? " danger" : "")}
            onClick={() => {
              onClose();
              it.onClick();
            }}
          >
            <span className="menu-check">{it.checked ? "✓" : ""}</span>
            <span className="menu-label">{it.label}</span>
            {it.icon && <span className="menu-icon">{it.icon}</span>}
          </button>
        ))}
      </div>
    </Popover>
  );
}

export function Popover({
  anchor,
  onClose,
  children,
  width,
}: {
  anchor: DOMRect;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: anchor.left, top: anchor.bottom + 8 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth,
      h = el.offsetHeight;
    let left = anchor.left + anchor.width / 2 - w / 2;
    left = Math.max(8, Math.min(window.innerWidth - w - 8, left));
    let top = anchor.bottom + 8;
    if (top + h > window.innerHeight - 8) top = Math.max(8, anchor.top - h - 8);
    setPos({ left, top });
  }, [anchor]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  return (
    <div className="popover-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="popover" style={{ left: pos.left, top: pos.top, width }}>
        {children}
      </div>
    </div>
  );
}

/** Stays open when something beside it is tapped, so nothing typed is lost by accident. */
export function Dialog({ title, onClose, children, footer, cancel = true, wide }: { cancel?: boolean; wide?: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="dialog-backdrop">
      <div className={"dialog" + (wide ? " wide" : "")} role="dialog" aria-label={title}>
        <div className="dialog-head">
          {cancel ? (
            <button className="link" onClick={onClose}>
              Abbrechen
            </button>
          ) : (
            <span />
          )}
          <h2>{title}</h2>
          <div className="dialog-head-right">{footer}</div>
        </div>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}
