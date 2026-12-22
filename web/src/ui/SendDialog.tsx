import { useEffect, useRef, useState } from "react";
import { getNotebook } from "../model/db";
import { makeHeft, packHeft, wasSent } from "../model/heft";
import { deleteLink, linkFor, sendLink, sentLinks, showLinkCode, SignInNeeded, type SentLink } from "../model/links";
import type { Notebook } from "../model/types";
import { downloadBytes, exportPdf } from "../pdf/export";
import { SignIn } from "../tutor/SignIn";
import { refreshAccount, useAccount } from "../tutor/account";
import { Icon } from "./icons";
import { Dialog } from "./Menu";

const day = (t: number) => new Date(t).toLocaleDateString("de-DE", { day: "numeric", month: "long" });

export function HeftHead({ nb }: { nb: Pick<Notebook, "title" | "cover" | "pageIds"> }) {
  return (
    <div className="heft-head">
      <div className="nb-cover" style={{ background: nb.cover }}>
        <div className="nb-spine" />
      </div>
      <div>
        <b>{nb.title}</b>
        <span>
          {nb.pageIds.length} {nb.pageIds.length === 1 ? "Seite" : "Seiten"}
        </span>
      </div>
    </div>
  );
}

/** Sends a notebook so that others can go on writing in it. */
export function SendDialog({ notebookId, onClose }: { notebookId: string; onClose: () => void }) {
  const account = useAccount();
  const [nb, setNb] = useState<Notebook | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [link, setLink] = useState<SentLink | null>(null);
  const [old, setOld] = useState(() => sentLinks(notebookId));
  const [copied, setCopied] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    void refreshAccount();
    void getNotebook(notebookId).then((n) => setNb(n ?? null));
    return () => void (alive.current = false);
  }, [notebookId]);

  const run = async (text: string, work: () => Promise<void>) => {
    setBusy(text);
    setError(null);
    try {
      await work();
    } catch (e) {
      if (e instanceof SignInNeeded) setSignIn(true);
      else setError(e instanceof Error && e.message ? e.message : "Das hat nicht geklappt. Bitte versuch es noch einmal.");
    }
    if (alive.current) setBusy(null);
  };
  const asLink = () =>
    run("Wird hochgeladen …", async () => {
      setLink(await sendLink(notebookId));
      setSignIn(false);
    });
  const asFile = () =>
    run("Datei wird erstellt …", async () => {
      const h = await makeHeft(notebookId);
      const bytes = await exportPdf(h.notebook, h.pages, await packHeft(h));
      await wasSent(h);
      downloadBytes(bytes, `${(h.notebook.title || "Heft").replace(/[\\/:*?"<>|]/g, "-")}.pdf`);
      onClose();
    });
  // signed in just now: go on with what was wanted
  useEffect(() => {
    if (signIn && account.maySend && !busy) void asLink();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signIn, account.maySend]);

  const copy = (l: SentLink) =>
    void navigator.clipboard.writeText(linkFor(l.code)).then(
      () => setCopied(l.code),
      () => setError("Kopieren ging nicht."),
    );
  const share = (l: SentLink) => void navigator.share({ title: nb?.title, url: linkFor(l.code) }).catch(() => {});
  const remove = (l: SentLink) =>
    confirm("Link löschen? Wer das Heft schon geöffnet hat, behält es.") &&
    void run("Wird gelöscht …", async () => {
      await deleteLink(l);
      setOld(sentLinks(notebookId));
      if (link?.code === l.code) setLink(null);
    });
  const earlier = old.filter((l) => l.code !== link?.code);

  return (
    <Dialog title="Senden" onClose={onClose} cancel={!link} footer={link ? <button className="link strong" onClick={onClose}>Fertig</button> : undefined}>
      {nb && <HeftHead nb={nb} />}
      {link ? (
        <div className="send-link">
          <output className="link-code">{showLinkCode(link.code)}</output>
          <div className="row">
            {"share" in navigator && (
              <button className="btn primary" onClick={() => share(link)}>
                <Icon.share /> Teilen
              </button>
            )}
            <button className={"btn" + ("share" in navigator ? "" : " primary")} onClick={() => copy(link)}>
              {copied === link.code ? <Icon.check /> : <Icon.copy />} Link kopieren
            </button>
            <button className="btn" disabled={!!busy} onClick={() => remove(link)} aria-label="Link löschen">
              <Icon.trash />
            </button>
          </div>
        </div>
      ) : (
        <div className="send-ways">
          {account.share && (
            <button className="send-way" disabled={!!busy} onClick={() => void asLink()}>
              <Icon.link />
              <b>Link</b>
              <small>30 Tage gültig</small>
            </button>
          )}
          <button className="send-way" disabled={!!busy} onClick={() => void asFile()}>
            <Icon.file />
            <b>Datei</b>
            <small>PDF, das in Meganotes ein Heft bleibt</small>
          </button>
        </div>
      )}
      {signIn && !account.maySend && <SignIn />}
      {busy && (
        <p className="hint" role="status">
          {busy}
        </p>
      )}
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
      {earlier.length > 0 && (
        <ul className="old-links" aria-label="Frühere Links">
          {earlier.map((l) => (
            <li key={l.code}>
              <Icon.link />
              <span>{day(l.at)}</span>
              <button className="icon-btn small" onClick={() => copy(l)} aria-label={`Link vom ${day(l.at)} kopieren`}>
                {copied === l.code ? <Icon.check /> : <Icon.copy />}
              </button>
              <button className="icon-btn small" disabled={!!busy} onClick={() => remove(l)} aria-label={`Link vom ${day(l.at)} löschen`}>
                <Icon.trash />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
