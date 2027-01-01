import { useEffect, useRef, useState } from "react";
import { createBackup, lastBackup, markBackup, restoreBackup } from "../model/backup";
import { downloadBlob } from "../pdf/export";
import { isoDay } from "../model/study";
import { takeout } from "../model/takeout";
import { HINT_LEVELS, MODELS, OPEN_MODELS, updateSettings, useSettings } from "../model/settings";
import { refreshAccount, signOut, useAccount } from "../tutor/account";
import { SignIn } from "../tutor/SignIn";
import { Icon } from "./icons";
import { Dialog } from "./Menu";
import { AboutDialog, PartnersDialog } from "./Partners";
import { Legal } from "./Welcome";
import { SyncSettings } from "./SyncSettings";
import { SetupSteps } from "./SetupSteps";
import { inputLog } from "../editor/gestures";
import { VERSION } from "../update";
import { errorOf, sure, tell } from "./ask";

const size = (n: number) =>
  n > 1e9 ? `${(n / 1e9).toFixed(1).replace(".", ",")} GB` : n > 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;

const installed = matchMedia("(display-mode: standalone)").matches || !!(navigator as Navigator & { standalone?: boolean }).standalone;

export function SettingsDialog({ at, onClose }: { at?: "backup"; onClose: () => void }) {
  const backupRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (at === "backup") backupRef.current?.scrollIntoView({ block: "start" });
  }, [at]);
  const s = useSettings();
  const [key, setKey] = useState(s.apiKey);
  const [orKey, setOrKey] = useState(s.openrouterKey);
  const [show, setShow] = useState(false);
  const [asked, setAsked] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [backup, setBackup] = useState<Blob | null>(null);
  const [pdfs, setPdfs] = useState<Blob | null>(null);
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  const account = useAccount();
  const [run, setRun] = useState<"partners" | "about" | null>(null);
  const last = lastBackup();
  useEffect(() => {
    void refreshAccount();
    navigator.storage?.estimate?.().then(
      (e) => e.quota && setUsage({ used: e.usage ?? 0, quota: e.quota }),
      () => {},
    );
  }, []);
  const restoreRef = useRef<HTMLInputElement>(null);

  const allPdfs = async () => {
    setBusy("PDFs werden erstellt …");
    try {
      const { blob, count, failed } = await takeout((i, n) => setBusy(`Heft ${i + 1} von ${n} …`));
      if (failed.length) await tell("Diese Hefte fehlen", failed.join("\n"));
      if (count) setPdfs(blob);
      else if (!failed.length) await tell("Es gibt noch keine Hefte.");
    } catch (e) {
      void tell("Das hat nicht geklappt", errorOf(e));
    } finally {
      setBusy(null);
    }
  };

  const save = () => {
    updateSettings({ apiKey: key.trim(), openrouterKey: orKey.trim() });
    onClose();
  };

  return (
    <Dialog
      title="Einstellungen"
      cancel={false}
      onClose={save}
      footer={
        <button className="link strong" onClick={save}>
          Fertig
        </button>
      }
    >
      <SyncSettings />

      <section className="settings-section">
        <h3>KI-Tutor</h3>
        {s.provider === "builtin" &&
          (account.signedIn && account.available ? (
            <div className="row ai-status">
              <span>Freigeschaltet. Claude ist fest eingebaut.</span>
              <button className="btn" onClick={async () => (await signOut()) || tell("Abmelden klappt nur mit Internet.")}>
                Abmelden
              </button>
            </div>
          ) : account.available ? (
            <>
              <p className="hint">Gib einmal deinen Zugangscode ein, dann ist die KI auf diesem Gerät freigeschaltet.</p>
              <SignIn />
            </>
          ) : (
            <>
              <p className="hint">
                Damit der Tutor antwortet, braucht der Server einen Claude-Schlüssel. Den legst du auf <b>platform.claude.com</b> unter „API Keys“ an. Bezahlt wird dort nach Nutzung. In
                Claude Max, Ultra und Team steckt dafür monatliches Guthaben, du verknüpfst es auf <b>claude.ai</b> unter „Billing“. Setz am besten gleich ein Monatslimit. Dann:
              </p>
              <SetupSteps name="ANTHROPIC_API_KEY" value="der Schlüssel." />
              <button className="btn" onClick={() => void refreshAccount().then(() => setAsked(true))}>
                Nochmal prüfen
              </button>
              {asked && <p className="hint">Auf dem Server ist noch kein Schlüssel angekommen.</p>}
            </>
          ))}
        <details className="advanced" open={s.provider !== "builtin"}>
        <summary>Anbieter ändern</summary>
        <div className="seg provider-seg">
          <button
            className={"seg-btn" + (s.provider === "builtin" ? " active" : "")}
            onClick={() => updateSettings({ provider: "builtin" })}
          >
            Eingebaut
          </button>
          <button
            className={"seg-btn" + (s.provider === "anthropic" ? " active" : "")}
            onClick={() => updateSettings({ provider: "anthropic" })}
          >
            Eigener Claude-Schlüssel
          </button>
          <button
            className={"seg-btn" + (s.provider === "openrouter" ? " active" : "")}
            onClick={() => updateSettings({ provider: "openrouter" })}
          >
            Offene Modelle
          </button>
        </div>

        {s.provider === "builtin" ? null : s.provider === "anthropic" ? (
          <>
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
              Den Schlüssel bekommst du auf <b>platform.claude.com</b> unter „API Keys“. Du zahlst dort direkt nach Nutzung. In
              Claude Max, Ultra und Team steckt dafür monatliches Guthaben, du verknüpfst es auf <b>claude.ai</b> unter „Billing“. Der Schlüssel bleibt nur auf diesem Gerät gespeichert und
              wird nur an Anthropic geschickt.
            </p>
          </>
        ) : (
          <>
            <label className="field-label" htmlFor="orkey">
              OpenRouter-API-Schlüssel
            </label>
            <div className="row">
              <input
                id="orkey"
                className="text-input mono"
                type={show ? "text" : "password"}
                placeholder="sk-or-…"
                autoComplete="off"
                spellCheck={false}
                value={orKey}
                onChange={(e) => setOrKey(e.target.value)}
              />
              <button className="btn" onClick={() => setShow(!show)}>
                {show ? "Verbergen" : "Zeigen"}
              </button>
            </div>
            <p className="hint">
              Über <b>openrouter.ai</b> erreichst du mit einem Schlüssel viele offene Modelle. Die sind meist deutlich günstiger
              als Claude, lesen Handschrift aber oft schlechter. Am besten vergleichst du selbst. Der Schlüssel bleibt nur auf
              diesem Gerät.
            </p>
            <div className="field-label">Modell (muss Bilder verstehen)</div>
            <div className="choice-list">
              {OPEN_MODELS.map((m) => (
                <button
                  key={m.id}
                  className={"choice" + (s.openrouterModel === m.id ? " active" : "")}
                  onClick={() => updateSettings({ openrouterModel: m.id })}
                >
                  <span className="choice-name">{m.name}</span>
                  <span className="choice-note">{m.note}</span>
                </button>
              ))}
            </div>
            <label className="field-label" htmlFor="ormodel">
              Oder eigene Modell-ID von openrouter.ai/models
            </label>
            <input
              id="ormodel"
              className="text-input mono"
              style={{ width: "100%" }}
              spellCheck={false}
              autoComplete="off"
              value={s.openrouterModel}
              onChange={(e) => updateSettings({ openrouterModel: e.target.value.trim() })}
            />
          </>
        )}
        </details>
        {s.provider !== "openrouter" && (
          <>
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
          </>
        )}

        <label className="toggle-row">
          <span>
            Live-Tutor
            <small>Schickt beim Schreiben Bilder der Seite an die KI, höchstens 200 am Tag.</small>
          </span>
          <input type="checkbox" checked={s.liveTutor} onChange={(e) => updateSettings({ liveTutor: e.target.checked })} />
        </label>
        {s.provider !== "openrouter" && (
          <div className="seg provider-seg" style={{ marginTop: 8 }}>
            {MODELS.filter((m) => m.id !== "claude-opus-5-5").map((m) => (
              <button
                key={m.id}
                className={"seg-btn" + (s.liveModel === m.id ? " active" : "")}
                onClick={() => updateSettings({ liveModel: m.id })}
              >
                Live: {m.name.replace("Claude ", "")}
              </button>
            ))}
          </div>
        )}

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
          </span>
          <input type="checkbox" checked={s.fingerDraw} onChange={(e) => updateSettings({ fingerDraw: e.target.checked })} />
        </label>
        <label className="toggle-row">
          <span>
            Formen begradigen
          </span>
          <input type="checkbox" checked={s.shapeHold} onChange={(e) => updateSettings({ shapeHold: e.target.checked })} />
        </label>
        <label className="toggle-row">
          <span>
            Rückgängig mit zwei Fingern
          </span>
          <input type="checkbox" checked={s.fingerTaps} onChange={(e) => updateSettings({ fingerTaps: e.target.checked })} />
        </label>
        <label className="toggle-row">
          <span>Zur Seite blättern</span>
          <input type="checkbox" checked={s.sideways} onChange={(e) => updateSettings({ sideways: e.target.checked })} />
        </label>
        <label className="toggle-row">
          <span>
            Zoom festhalten
          </span>
          <input type="checkbox" checked={s.zoomLock} onChange={(e) => updateSettings({ zoomLock: e.target.checked })} />
        </label>
        <label className="toggle-row">
          <span>Dunkler Hintergrund im Editor</span>
          <input type="checkbox" checked={s.darkDesk} onChange={(e) => updateSettings({ darkDesk: e.target.checked })} />
        </label>
      </section>

      <section className="settings-section" ref={backupRef}>
        <h3>Sicherung</h3>
        <p className="hint">
          Auch mit Geräte-Abgleich wichtig: Was du löschst, verschwindet auf allen Geräten.
          {!installed && " Über „Teilen → Zum Home-Bildschirm“ installiert, bleiben deine Hefte zuverlässiger erhalten."}
        </p>
        <div className="row" style={{ marginTop: 10 }}>
          {backup ? (
            // second tap on purpose: the iPad only opens the share sheet right after a tap
            <button
              className="btn primary"
              onClick={() => {
                downloadBlob(backup, `Meganotes-Sicherung-${isoDay(new Date())}.meganotes`);
                markBackup();
                setBackup(null);
              }}
            >
              Sicherung speichern ({size(backup.size)})
            </button>
          ) : (
            <button
              className="btn"
              disabled={!!busy}
              onClick={async () => {
                setBusy("Sicherung wird erstellt …");
                try {
                  setBackup(await createBackup());
                } catch (e) {
                  void tell("Sicherung fehlgeschlagen", errorOf(e));
                } finally {
                  setBusy(null);
                }
              }}
            >
              Sicherung erstellen
            </button>
          )}
          <button className="btn" disabled={!!busy} onClick={() => restoreRef.current?.click()}>
            Sicherung einspielen
          </button>
          {pdfs ? (
            <button
              className="btn primary"
              onClick={() => {
                downloadBlob(pdfs, `Meganotes-PDFs-${isoDay(new Date())}.zip`);
                setPdfs(null);
              }}
            >
              PDFs speichern ({size(pdfs.size)})
            </button>
          ) : (
            <button className="btn" disabled={!!busy} onClick={() => void allPdfs()}>
              Alle Hefte als PDF
            </button>
          )}
          {busy && <span className="hint">{busy}</span>}
        </div>
        <p className="hint">
          {last ? `Letzte Sicherung: ${new Date(last).toLocaleDateString("de-DE")}` : "Noch keine Sicherung gespeichert"}
          {usage && ` · Belegt: ${size(usage.used)} von etwa ${size(usage.quota)}`}
        </p>
        <input
          ref={restoreRef}
          type="file"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            if (!(await sure("Sicherung einspielen?", "Einspielen", "Hefte aus der Sicherung ersetzen ihren jetzigen Stand auf diesem Gerät. Alle anderen Hefte bleiben."))) return;
            setBusy("Sicherung wird eingespielt …");
            try {
              const r = await restoreBackup(f);
              await tell("Fertig", `${r.notebooks} ${r.notebooks === 1 ? "Notizbuch" : "Notizbücher"} wiederhergestellt.`);
              location.hash = "";
              location.reload();
            } catch (err) {
              void tell("Einspielen fehlgeschlagen", errorOf(err));
            } finally {
              setBusy(null);
            }
          }}
        />
      </section>
      {account.signedIn && (
        <section className="settings-section">
          <h3>Meganotes betreiben</h3>
          <div className="row">
            <button className="btn" onClick={() => setRun("partners")}>
              <Icon.people /> Empfehlungen
            </button>
            <button className="btn" onClick={() => setRun("about")}>
              <Icon.file /> Impressum und Datenschutz
            </button>
          </div>
        </section>
      )}
      {run === "partners" && <PartnersDialog onClose={() => setRun(null)} />}
      {run === "about" && <AboutDialog onClose={() => setRun(null)} />}
      <Legal />
      <p className="version">
        Meganotes Web · Version {VERSION}
        {inputLog.length > 0 && (
          <>
            {" · "}
            <button
              className="link"
              title="Nur Zeitpunkte und Art der Berührungen, nichts aus deinen Heften"
              onClick={() =>
                void navigator.clipboard.writeText(`Meganotes ${VERSION}\n${inputLog.join("\n")}`).then(
                  () => setCopied(true),
                  () => void tell("Kopieren hat nicht geklappt."),
                )
              }
            >
              {copied ? "Kopiert" : "Stift-Protokoll kopieren"}
            </button>
          </>
        )}
      </p>
    </Dialog>
  );
}
