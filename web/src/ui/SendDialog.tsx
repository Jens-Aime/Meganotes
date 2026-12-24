import { useEffect, useRef, useState } from "react";
import { getNotebook } from "../model/db";
import { tellFriend, useFriends, type Friend } from "../model/friends";
import { makeHeft, packHeft, wasSent } from "../model/heft";
import { deleteLink, linkFor, sendLink, sentLinks, showLinkCode, SignInNeeded, type SentLink } from "../model/links";
import type { Notebook } from "../model/types";
import { downloadBytes, exportPdf } from "../pdf/export";
import { SignIn } from "../tutor/SignIn";
import { refreshAccount, useAccount } from "../tutor/account";
import { Avatar } from "./Friends";
import { usePublish } from "./Feed";
import { Icon } from "./icons";
import { Dialog } from "./Menu";
import { Qr } from "./Qr";
import { sure } from "./ask";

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
export function SendDialog({ notebookId, onClose, onFriends }: { notebookId: string; onClose: () => void; onFriends: () => void }) {
  const account = useAccount();
  const { friends } = useFriends();
  /** friends who have it already */
  const [sent, setSent] = useState<string[]>([]);
  const [sending, setSending] = useState<string | null>(null);
  /** one upload is enough for several friends */
  const upload = useRef<SentLink | null>(null);
  const [nb, setNb] = useState<Notebook | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [link, setLink] = useState<SentLink | null>(null);
  const [old, setOld] = useState(() => sentLinks(notebookId));
  const [copied, setCopied] = useState("");
  const [shown, setShown] = useState(false);
  const feed = usePublish(() => setShown(true));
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
      setLink((upload.current ??= await sendLink(notebookId)));
      setSignIn(false);
    });
  const toFriend = (f: Friend) =>
    run("", async () => {
      setSending(f.address);
      try {
        upload.current ??= await sendLink(notebookId);
        await tellFriend(f, upload.current, nb!.title, nb!.pageIds.length);
        setSent((s) => [...s, f.address]);
      } finally {
        setSending(null);
      }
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
  const remove = async (l: SentLink) =>
    (await sure("Link löschen?", "Löschen", "Wer das Heft schon geöffnet hat, behält es.")) &&
    void run("Wird gelöscht …", async () => {
      await deleteLink(l);
      setOld(sentLinks(notebookId));
      if (upload.current?.code === l.code) upload.current = null;
      if (link?.code === l.code) setLink(null);
    });
  const earlier = old.filter((l) => l.code !== link?.code);
  const done = !!link || shown || sent.length > 0;

  return (
    <Dialog title="Senden" onClose={onClose} cancel={!done} footer={done ? <button className="link strong" onClick={onClose}>Fertig</button> : undefined}>
      {nb && <HeftHead nb={nb} />}
      {link ? (
        <div className="send-link">
          <Qr value={linkFor(link.code)} label="QR-Code zum Heft" />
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
        <>
        {account.share && (
          <div className="send-friends">
            {friends.map((f) => (
              <button key={f.address} disabled={busy !== null || sent.includes(f.address) || !nb} onClick={() => void toFriend(f)} aria-label={`An ${f.name} senden`} className={sending === f.address ? "busy" : ""}>
                <Avatar {...f} />
                {sent.includes(f.address) && (
                  <i>
                    <Icon.check />
                  </i>
                )}
                <span>{f.name}</span>
              </button>
            ))}
            <button onClick={onFriends} aria-label="Freund hinzufügen">
              <span className="avatar new">
                <Icon.plus />
              </span>
              <span>Freund</span>
            </button>
          </div>
        )}
        <div className="send-ways">
          {account.share && friends.length > 0 && (
            <button className="send-way" disabled={!!busy || !!feed.busy || shown} onClick={() => void feed.show(notebookId)}>
              {shown ? <Icon.check /> : <Icon.people />}
              <b>Allen Freunden zeigen</b>
              <small>{feed.busy ? "Wird geteilt …" : "30 Tage"}</small>
            </button>
          )}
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
        </>
      )}
      {(feed.signIn || (signIn && !account.maySend)) && <SignIn />}
      {feed.error && (
        <p className="hint error" role="alert">
          {feed.error}
        </p>
      )}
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
