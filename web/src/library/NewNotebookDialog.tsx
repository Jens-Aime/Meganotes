import { syllables } from "../ui/syllables";
import { useState } from "react";
import { calendarName, isCalendar } from "../ink/calendar";
import { COVER_COLORS, PAPER_COLORS, type OwnPaper } from "../model/types";
import { Dialog } from "../ui/Menu";
import { SizePicker, TemplatePicker, lastPaper, rememberPaper, type Paper } from "../ui/TemplatePicker";

export function NewNotebookDialog({
  onClose,
  onCreate,
  initialCover,
}: {
  initialCover?: string;
  onClose: () => void;
  onCreate: (o: { title: string; cover: string; own?: OwnPaper } & Paper) => void;
}) {
  const [title, setTitle] = useState("");
  const [cover, setCover] = useState(initialCover ?? COVER_COLORS[0]);
  const [paper, setPaper] = useState<Paper>(lastPaper);
  const [own, setOwn] = useState<OwnPaper>();

  const name = title.trim() || (!own && isCalendar(paper.template) ? `Kalender ${calendarName(paper.template.slice(6)).replace("Schuljahr ", "")}` : "Unbenanntes Notizbuch");

  const create = () => {
    rememberPaper(paper);
    onCreate({ title: name, cover, ...paper, own });
  };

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
          </div>
          <div className="nb-title">{syllables(title || name)}</div>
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
          <TemplatePicker value={paper} onChange={(p) => (setOwn(undefined), setPaper(p))} calendar own={{ chosen: own?.id, onPick: setOwn }} />
          {!own && (
            <>
          <div className="field-label">Format</div>
          <SizePicker value={paper} onChange={setPaper} />
          <div className="field-label">Papierfarbe</div>
          <div className="swatches">
            {PAPER_COLORS.map((c) => (
              <button
                key={c}
                className={"swatch paper" + (c === paper.paper ? " active" : "")}
                style={{ background: c }}
                onClick={() => setPaper({ ...paper, paper: c })}
                aria-label={`Papierfarbe ${c}`}
              />
            ))}
          </div>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
