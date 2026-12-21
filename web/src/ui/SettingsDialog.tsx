import { useState } from "react";
import { HINT_LEVELS, MODELS, updateSettings, useSettings } from "../model/settings";
import { Dialog } from "./Menu";

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const s = useSettings();
  const [key, setKey] = useState(s.apiKey);
  const [show, setShow] = useState(false);

  const save = () => {
    updateSettings({ apiKey: key.trim() });
    onClose();
  };

  return (
    <Dialog
      title="Einstellungen"
      onClose={onClose}
      footer={
        <button className="link strong" onClick={save}>
          Fertig
        </button>
      }
    >
      <section className="settings-section">
        <h3>KI-Tutor</h3>
        <label className="field-label" htmlFor="apikey">
          Claude-API-Schlüssel
        </label>
        <div className="row">
          <input
            id="apikey"
            className="text-input mono"
            type={show ? "text" : "password"}
            placeholder="sk-ant-…"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <button className="btn" onClick={() => setShow(!show)}>
            {show ? "Verbergen" : "Zeigen"}
          </button>
        </div>
        <p className="hint">
          Den Schlüssel bekommst du auf <b>platform.claude.com</b> unter „API Keys“. Du zahlst dort direkt nach Nutzung. Ein
          normales Claude-Abo (Pro/Max) funktioniert hier nicht. Der Schlüssel bleibt nur auf diesem Gerät gespeichert und
          wird nur an Anthropic geschickt.
        </p>

        <div className="field-label">Modell</div>
        <div className="choice-list">
          {MODELS.map((m) => (
            <button
              key={m.id}
              className={"choice" + (s.model === m.id ? " active" : "")}
              onClick={() => updateSettings({ model: m.id })}
            >
              <span className="choice-name">{m.name}</span>
              <span className="choice-note">{m.note}</span>
            </button>
          ))}
        </div>

        <div className="field-label">Wie viel darf der Tutor verraten?</div>
        <div className="choice-list">
          {HINT_LEVELS.map((h) => (
            <button
              key={h.id}
              className={"choice" + (s.hintLevel === h.id ? " active" : "")}
              onClick={() => updateSettings({ hintLevel: h.id })}
            >
              <span className="choice-name">{h.name}</span>
              <span className="choice-note">{h.note}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="settings-section">
        <h3>Schreiben</h3>
        <label className="toggle-row">
          <span>
            Mit dem Finger zeichnen
            <small>Aus: nur der Apple Pencil schreibt, Finger scrollen und zoomen.</small>
          </span>
          <input type="checkbox" checked={s.fingerDraw} onChange={(e) => updateSettings({ fingerDraw: e.target.checked })} />
        </label>
        <label className="toggle-row">
          <span>Dunkler Hintergrund im Editor</span>
          <input type="checkbox" checked={s.darkDesk} onChange={(e) => updateSettings({ darkDesk: e.target.checked })} />
        </label>
      </section>

      <section className="settings-section">
        <h3>Daten</h3>
        <p className="hint">
          Alle Notizbücher liegen nur auf diesem Gerät (im Browser-Speicher). Es gibt noch keinen Sync. Exportiere wichtige
          Notizbücher als PDF. Tipp: Füge Meganotes über „Teilen → Zum Home-Bildschirm“ hinzu, dann bleiben die Daten
          zuverlässiger erhalten.
        </p>
      </section>
      <p className="version">Meganotes Web · Version 0.1</p>
    </Dialog>
  );
}
