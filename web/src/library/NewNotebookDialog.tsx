import { useState } from "react";
import { COVER_COLORS, PAPER_COLORS, type Template } from "../model/types";
import { Dialog } from "../ui/Menu";
import { TemplatePicker } from "../ui/TemplatePicker";

export function NewNotebookDialog({
  onClose,
  onCreate,
  initialCover,
}: {
  initialCover?: string;
  onClose: () => void;
  onCreate: (o: { title: string; cover: string; template: Template; paper: string }) => void;
}) {
  const [title, setTitle] = useState("");
  const [cover, setCover] = useState(initialCover ?? COVER_COLORS[0]);
  const [template, setTemplate] = useState<Template>("lined");
  const [paper, setPaper] = useState(PAPER_COLORS[0]);

  const create = () =>
    onCreate({ title: title.trim() || "Unbenanntes Notizbuch", cover, template, paper });

  return (
    <Dialog
      title="Neues Notizbuch"
      onClose={onClose}
      footer={
        <button className="link strong" onClick={create}>
          Erstellen
        </button>
      }
    >
      <div className="new-nb">
        <div className="new-nb-preview">
          <div className="nb-cover big" style={{ background: cover }}>
            <div className="nb-spine" />
            <div className="nb-label">{title || "Unbenanntes Notizbuch"}</div>
          </div>
        </div>
        <div className="new-nb-form">
          <input
            className="text-input"
            autoFocus
            placeholder="Titel"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
          />
          <div className="field-label">Deckblatt</div>
          <div className="swatches">
            {COVER_COLORS.map((c) => (
              <button
                key={c}
                className={"swatch" + (c === cover ? " active" : "")}
                style={{ background: c }}
                onClick={() => setCover(c)}
                aria-label={`Farbe ${c}`}
              />
            ))}
          </div>
          <div className="field-label">Papier</div>
          <TemplatePicker template={template} paper={paper} onTemplate={setTemplate} />
          <div className="field-label">Papierfarbe</div>
          <div className="swatches">
            {PAPER_COLORS.map((c) => (
              <button
                key={c}
                className={"swatch paper" + (c === paper ? " active" : "")}
                style={{ background: c }}
                onClick={() => setPaper(c)}
                aria-label={`Papierfarbe ${c}`}
              />
            ))}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
