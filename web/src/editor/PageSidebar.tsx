import { useEffect, useRef } from "react";
import type { Page } from "../model/types";
import { Thumb } from "../ui/Thumb";
import { Icon } from "../ui/icons";

export function PageSidebar({
  pages,
  current,
  onSelect,
  onAdd,
}: {
  pages: Page[];
  current: number;
  onSelect: (i: number) => void;
  onAdd: () => void;
}) {
  const activeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    <aside className="page-sidebar">
      <div className="page-list">
        {pages.map((p, i) => (
          <button
            key={p.id}
            ref={i === current ? activeRef : undefined}
            className={"page-item" + (i === current ? " active" : "")}
            onClick={() => onSelect(i)}
          >
            <Thumb page={p} width={112} className="page-thumb" />
            <span className="page-num">{i + 1}</span>
          </button>
        ))}
      </div>
      <button className="btn sidebar-add" onClick={onAdd}>
        <Icon.plus /> Seite
      </button>
    </aside>
  );
}
