import { useEffect, useRef, useState } from "react";
import { ownHeft, takeHeft, type Heft } from "../model/heft";
import { fetchLink, readLink, showLinkCode } from "../model/links";
import { saveErrorText } from "../model/saver";
import { Icon } from "./icons";
import { Dialog } from "./Menu";
import { HeftHead } from "./SendDialog";

/** what to receive: nothing yet, a link or a notebook from a file */
export interface Arrival {
  code?: string;
  heft?: Heft;
  folderId?: string | null;
}

/** On the iPad a link opens in Safari, which knows nothing of the app on the home screen. */
const besideApp = () => navigator.maxTouchPoints > 1 && !(navigator as Navigator & { standalone?: boolean }).standalone && !matchMedia("(display-mode: standalone)").matches;

export function ReceiveDialog({ arrival, onOpen, onClose }: { arrival: Arrival; onOpen: (id: string, page: number) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [heft, setHeft] = useState<Heft | null>(null);
  const [own, setOwn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const started = useRef(false);

  const show = async (h: Heft) => {
    setOwn(!!(await ownHeft(h)));
    setHeft(h);
  };
  const fetchIt = async (input: string) => {
    const code = readLink(input);
    if (!code) return setError("Das ist kein Link zu einem Heft.");
    setBusy(true);
    setError(null);
    try {
      await show(await fetchLink(code));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (arrival.heft) void show(arrival.heft);
    else if (arrival.code) void fetchIt(arrival.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const take = async (separate: boolean) => {
    if (!heft || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { id, page } = await takeHeft(heft, { separate, folderId: arrival.folderId ?? null });
      onOpen(id, page);
    } catch (e) {
      setBusy(false);
      setError((e as DOMException)?.name === "QuotaExceededError" ? saveErrorText(e).split(".")[0] + "." : "Das hat nicht geklappt. Bitte versuch es noch einmal.");
    }
  };
  const paste = async () => {
    const t = await navigator.clipboard.readText().catch(() => "");
    if (!t) return;
    setText(t);
    void fetchIt(t);
  };

  return (
    <Dialog title="Heft empfangen" onClose={onClose}>
      {heft ? (
        <>
          <HeftHead nb={heft.notebook} />
          <div className="row heft-actions">
            <button className={"btn primary" + (own ? "" : " wide")} disabled={busy} onClick={() => void take(false)}>
              {own ? "Mit meinem Heft zusammenführen" : "Öffnen"}
            </button>
            {own && (
              <button className="btn" disabled={busy} onClick={() => void take(true)}>
                Als eigenes Heft
              </button>
            )}
          </div>
          {arrival.code && besideApp() && (
            <div className="for-app">
              <span>Code für die Meganotes-App</span>
              <button className="btn" onClick={() => void navigator.clipboard.writeText(showLinkCode(arrival.code!)).then(() => setCopied(true), () => {})}>
                {copied ? <Icon.check /> : <Icon.copy />} {showLinkCode(arrival.code)}
              </button>
            </div>
          )}
        </>
      ) : arrival.code && !error ? (
        <p className="hint" role="status">
          Wird geladen …
        </p>
      ) : (
        !arrival.heft && (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) void fetchIt(text);
            }}
          >
            <input
              className="text-input receive-code"
              placeholder="Link oder Code"
              aria-label="Link oder Code"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            {text.trim() ? (
              <button className="btn primary" disabled={busy}>
                {busy ? "Wird geladen …" : "Weiter"}
              </button>
            ) : (
              <button type="button" className="btn primary" onClick={() => void paste()}>
                <Icon.paste /> Einsetzen
              </button>
            )}
          </form>
        )
      )}
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
