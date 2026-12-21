import { useState } from "react";
import { FOLDER_COLORS, type Template } from "../model/types";
import { Dialog } from "../ui/Menu";

export interface ModuleNotebook {
  title: string;
  template: Template;
}

/** Typical notebooks for a university module; the user ticks what they need. */
const PRESETS: (ModuleNotebook & { on: boolean })[] = [
  { title: "Vorlesung", template: "lined", on: true },
  { title: "Übungen", template: "grid", on: true },
  { title: "Tutorium", template: "grid", on: false },
  { title: "Zusammenfassung", template: "cornell", on: true },
  { title: "Klausurvorbereitung", template: "grid", on: false },
];

export function NewFolderDialog({
  kind,
  onClose,
  onCreate,
}: {
  kind: "folder" | "module";
  onClose: () => void;
  onCreate: (o: { name: string; color: string; kind: "folder" | "module"; notebooks: ModuleNotebook[] }) => void;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(FOLDER_COLORS[kind === "module" ? 0 : 7]);
  const [books, setBooks] = useState(PRESETS);
  const [extra, setExtra] = useState("");

  const create = () => {
    const nbs = books.filter((b) => b.on).map(({ title, template }) => ({ title, template }));
    if (extra.trim()) nbs.push({ title: extra.trim(), template: "lined" });
    onCreate({
      name: name.trim() || (kind === "module" ? "Neues Modul" : "Neuer Ordner"),
      color,
      kind,
      notebooks: kind === "module" ? nbs : [],
    });
  };

  return (
    <Dialog
      title={kind === "module" ? "Neues Modul" : "Neuer Ordner"}
      onClose={onClose}
      footer={
        <button className="link strong" onClick={create}>
          Erstellen
        </button>
      }
    >
      <input
        className="text-input"
        autoFocus
        placeholder={kind === "module" ? "z. B. Analysis 1" : "z. B. 1. Semester"}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && create()}
      />
      <div className="field-label">Farbe</div>
      <div className="swatches">
        {FOLDER_COLORS.map((c) => (
          <button
            key={c}
            className={"swatch" + (c === color ? " active" : "")}
            style={{ background: c }}
            onClick={() => setColor(c)}
            aria-label={`Farbe ${c}`}
          />
        ))}
      </div>
      {kind === "module" && (
        <>
          <div className="field-label">Hefte in diesem Modul</div>
          <div className="choice-list">
            {books.map((b, i) => (
              <label key={b.title} className="check-row">
                <input
                  type="checkbox"
                  checked={b.on}
                  onChange={(e) => setBooks(books.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))}
                />
                <span>{b.title}</span>
                <small>{b.template === "lined" ? "liniert" : b.template === "grid" ? "kariert" : "Cornell"}</small>
              </label>
            ))}
          </div>
          <input
            className="text-input"
            style={{ marginTop: 8 }}
            placeholder="Weiteres Heft (optional)"
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
          />
          <p className="hint">Ein Modul ist ein Ordner für ein Fach. Weitere Hefte und PDFs (z. B. Folien) kannst du jederzeit hinzufügen.</p>
        </>
      )}
    </Dialog>
  );
}
