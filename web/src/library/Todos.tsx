import { useState } from "react";
import { uid } from "../model/ids";
import { change, remove, save, useAll } from "../model/log";
import { addDays, dayName, daysBetween, isoDay } from "../model/study";
import type { Folder, Todo } from "../model/types";
import { Icon } from "../ui/icons";
import { Menu, type MenuItem } from "../ui/Menu";
import { askText } from "../ui/ask";

/** Homework and everything else that must not be forgotten. */
export function Todos({ folders }: { folders: Folder[] }) {
  const all = useAll("todos");
  const [title, setTitle] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ rect: DOMRect; items: MenuItem[] } | null>(null);
  if (!all) return null;
  const today = isoDay(new Date());
  // ticked off today stays in view: that is the best part
  const list = all
    .filter((t) => !t.doneAt || isoDay(new Date(t.doneAt)) === today)
    .sort((a, b) => Number(!!a.doneAt) - Number(!!b.doneAt) || (a.day ?? "9").localeCompare(b.day ?? "9") || a.createdAt - b.createdAt);

  const add = async () => {
    const t = title.trim();
    if (!t) return;
    setTitle("");
    await save("todos", { id: uid(), title: t.slice(0, 300), day, folderId: null, doneAt: null, createdAt: Date.now() });
  };
  const days = (pick: (d: string | null) => void): MenuItem[] => [
    { label: "Heute", onClick: () => pick(today) },
    { label: "Morgen", onClick: () => pick(addDays(today, 1)) },
    ...[2, 3, 4, 5, 6, 7].map((n) => ({ label: n === 7 ? "In einer Woche" : dayName(addDays(today, n), today), onClick: () => pick(addDays(today, n)) })),
    { label: "Ohne Datum", onClick: () => pick(null) },
  ];
  const edit = (t: Todo, rect: DOMRect): MenuItem[] => [
    { label: "Datum", icon: <Icon.calendar />, onClick: () => setTimeout(() => setMenu({ rect, items: days((d) => void change("todos", t.id, (x) => ({ ...x, day: d }))) }), 0) },
    ...(folders.length
      ? [
          {
            label: "Fach",
            icon: <Icon.folder />,
            onClick: () =>
              setTimeout(
                () =>
                  setMenu({
                    rect,
                    items: [...folders.map((f) => ({ label: f.name, checked: f.id === t.folderId, onClick: () => void change("todos", t.id, (x) => ({ ...x, folderId: f.id })) })), { label: "Ohne Fach", checked: !t.folderId, onClick: () => void change("todos", t.id, (x) => ({ ...x, folderId: null })) }],
                  }),
                0,
              ),
          },
        ]
      : []),
    {
      label: "Umbenennen",
      icon: <Icon.pen />,
      onClick: async () => {
        const n = (await askText("Aufgabe", t.title))?.trim();
        if (n) void change("todos", t.id, (x) => ({ ...x, title: n.slice(0, 300) }));
      },
    },
    { label: "Löschen", danger: true, icon: <Icon.trash />, onClick: () => void remove("todos", t.id) },
  ];

  return (
    <section className="panel todos" aria-label="Aufgaben">
      <header>
        <h3>Aufgaben</h3>
      </header>
      <ul>
        {list.map((t) => {
          const f = folders.find((x) => x.id === t.folderId);
          return (
            <li key={t.id} className={t.doneAt ? "done" : ""}>
              <button className="tick" role="checkbox" aria-checked={!!t.doneAt} aria-label={t.title} onClick={() => void change("todos", t.id, (x) => ({ ...x, doneAt: t.doneAt ? null : Date.now() }))}>
                {t.doneAt && <Icon.check />}
              </button>
              <span className="todo-title">
                {t.title}
                {f && (
                  <small>
                    <i style={{ background: f.color ?? "var(--text-2)" }} /> {f.name}
                  </small>
                )}
              </span>
              {t.day && <span className={"todo-day" + (!t.doneAt && daysBetween(today, t.day) < 0 ? " late" : daysBetween(today, t.day) === 0 ? " now" : "")}>{dayName(t.day, today)}</span>}
              <button
                className="icon-btn small"
                aria-label={`${t.title} bearbeiten`}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setMenu({ rect, items: edit(t, rect) });
                }}
              >
                <Icon.more />
              </button>
            </li>
          );
        })}
      </ul>
      <form
        className="todo-new"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <button className="icon-btn small" aria-label="Aufgabe hinzufügen" disabled={!title.trim()}>
          <Icon.plus />
        </button>
        <input value={title} placeholder="Neue Aufgabe" aria-label="Neue Aufgabe" maxLength={300} onChange={(e) => setTitle(e.target.value)} />
        <button type="button" className={"todo-day pick" + (day ? " now" : "")} aria-label="Datum wählen" onClick={(e) => setMenu({ rect: e.currentTarget.getBoundingClientRect(), items: days(setDay) })}>
          {day ? dayName(day, today) : <Icon.calendar />}
        </button>
      </form>
      {menu && <Menu anchor={menu.rect} items={menu.items} onClose={() => setMenu(null)} />}
    </section>
  );
}
