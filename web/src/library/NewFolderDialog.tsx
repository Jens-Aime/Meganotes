import { useState } from "react";
import { FOLDER_COLORS } from "../model/types";
import { Dialog } from "../ui/Menu";

export function NewFolderDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (o: { name: string; color: string }) => void }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(FOLDER_COLORS[0]);
  const create = () => onCreate({ name: name.trim() || "Neuer Ordner", color });

  return (
    <Dialog
      title="Neuer Ordner"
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
        placeholder="z. B. Analysis 1"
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
    </Dialog>
  );
}
