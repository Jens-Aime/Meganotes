import { useEffect, useState } from "react";
import { createSync, joinSync, leaveSync, problemText, restoreSync, syncNow, useSync } from "../sync/sync";
import { readCode, showCode } from "../sync/codec";
import { getAccount, refreshAccount, useAccount } from "../tutor/account";
import { SignIn } from "../tutor/SignIn";

const ago = (t: number) => {
  const min = Math.floor((Date.now() - t) / 60000);
  return min < 1 ? "gerade eben" : min < 60 ? `vor ${min} Min.` : new Date(t).toLocaleString("de-DE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

export function SyncSettings() {
  const s = useSync();
  const account = useAccount();
  const [joining, setJoining] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      const p = (e as { problem?: Parameters<typeof problemText>[0] }).problem;
      setError(p ? problemText(p) : "Das hat nicht geklappt. Bitte versuch es noch einmal.");
    } finally {
      setBusy(false);
    }
  };

  const body = () => {
    if (!s.code && !account.sync) {
      return (
        <>
          <p className="hint">
            {account.codeShort
              ? "Der Code auf dem Server ist zu kurz. Er braucht mindestens 12 Zeichen. Ändere ihn so:"
              : "Hier erscheint ein Feld für deinen Zugangscode, sobald du ihn einmal auf dem Server hinterlegt hast. Das geht nur bei fly.io, nicht in der App:"}
          </p>
          <ol className="steps">
            <li>
              Auf <b>fly.io</b> anmelden und die App <b>{location.hostname.split(".")[0]}</b> öffnen.
            </li>
            <li>
              Links auf <b>Secrets</b> und ein neues Secret anlegen.
            </li>
            <li>
              Name: <b className="mono">APP_CODE</b>, Wert: ein Code, den du dir ausdenkst (mindestens 12 Zeichen).
            </li>
            <li>Speichern, eine Minute warten und hier auf „Nochmal prüfen“ tippen.</li>
          </ol>
          <button className="btn" disabled={busy} onClick={() => void run(async () => (await refreshAccount(), setError(getAccount().sync ? null : "Auf dem Server ist noch kein gültiger Code angekommen.")))}>
            Nochmal prüfen
          </button>
        </>
      );
    }
    if (!account.signedIn && (!s.code || s.problem === "signin")) {
      return (
        <>
          <p className="hint">{s.code ? problemText("signin") : "Gib zuerst deinen Zugangscode ein."}</p>
          <SignIn />
        </>
      );
    }
    if (!s.code) {
      const exists = (account.vaults ?? 0) > 0;
      const create = (
        <button
          className={"btn" + (exists ? "" : " primary")}
          disabled={busy}
          onClick={() => {
            if (exists && !confirm("Es gibt schon einen Abgleich. Wenn du neu anfängst, bekommt dieses Gerät die Hefte der anderen nicht. Trotzdem neu anfangen?")) return;
            void run(async () => {
              await createSync();
              setShown(true);
            });
          }}
        >
          {exists ? "Neu anfangen" : "Abgleich einschalten"}
        </button>
      );
      return (
        <>
          <p className="hint">
            {exists
              ? "Auf einem anderen Gerät läuft der Abgleich schon. Dort findest du unter „Einstellungen → Geräte-Abgleich“ den Geräte-Code."
              : "Deine Hefte sind dann auf allen deinen Geräten gleich. Sie werden schon auf diesem Gerät verschlüsselt, der Server kann sie nicht lesen."}
          </p>
          {exists || joining ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const code = readCode(text);
                if (!code) return setError("Der Geräte-Code hat 25 Zeichen. Schau bitte noch einmal nach.");
                void run(async () => {
                  if (!(await joinSync(code))) setError("Zu diesem Geräte-Code gibt es keinen Abgleich. Vielleicht ist ein Zeichen falsch.");
                });
              }}
            >
              <input
                className="text-input mono sync-code"
                placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"
                aria-label="Geräte-Code"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <div className="row" style={{ marginTop: 10 }}>
                <button className="btn primary" disabled={busy || !text.trim()}>
                  Verbinden
                </button>
                {create}
              </div>
            </form>
          ) : (
            <div className="row" style={{ marginTop: 10 }}>
              {create}
              <button className="btn" onClick={() => setJoining(true)}>
                Mit anderem Gerät verbinden
              </button>
            </div>
          )}
        </>
      );
    }
    return (
      <>
        <div className="row ai-status" role="status">
          <span>
            {s.busy && s.total > 3
              ? `Wird abgeglichen: ${Math.min(s.done, s.total)} von ${s.total}`
              : s.problem
                ? problemText(s.problem)
                : s.last
                  ? `Alles abgeglichen (${ago(s.last)})`
                  : "Wird abgeglichen …"}
          </span>
          {s.problem === "gone" ? (
            <button className="btn primary" disabled={busy} onClick={() => void run(restoreSync)}>
              Neu hochladen
            </button>
          ) : (
            <button className="btn" disabled={s.busy} onClick={() => void syncNow()}>
              Jetzt abgleichen
            </button>
          )}
        </div>
        {shown ? (
          <>
            <p className="hint">
              Gib diesen Geräte-Code auf deinem anderen Gerät ein. Bewahr ihn auch sicher auf, zum Beispiel in deiner Passwort-App: Ohne ihn kommt niemand an die Hefte auf dem Server, auch du nicht.
            </p>
            <div className="row">
              <output className="text-input mono sync-code" aria-label="Geräte-Code">
                {showCode(s.code)}
              </output>
              <button
                className="btn"
                onClick={() =>
                  void navigator.clipboard.writeText(showCode(s.code!)).then(
                    () => setCopied(true),
                    () => setError("Kopieren ging nicht. Bitte schreib den Code ab."),
                  )
                }
              >
                {copied ? "Kopiert" : "Kopieren"}
              </button>
            </div>
          </>
        ) : (
          <button className="btn" onClick={() => setShown(true)}>
            Weiteres Gerät verbinden
          </button>
        )}
        <details className="advanced">
          <summary>Abgleich beenden</summary>
          <p className="hint">Deine Hefte bleiben in jedem Fall auf diesem Gerät.</p>
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => confirm("Dieses Gerät nicht mehr abgleichen?") && void run(() => leaveSync(false))}>
              Nur auf diesem Gerät
            </button>
            <button
              className="btn danger"
              disabled={busy}
              onClick={() => confirm("Alle Hefte vom Server löschen? Der Abgleich endet dann auf allen Geräten.") && void run(() => leaveSync(true))}
            >
              Überall, Serverdaten löschen
            </button>
          </div>
        </details>
      </>
    );
  };

  return (
    <section className="settings-section">
      <h3>Geräte-Abgleich</h3>
      {body()}
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
