import { useEffect, useRef, useState } from "react";
import { askHandle, befriend, dismiss, findHandle, knock, readInvitation, useFriends, type Friend, type Note } from "../model/friends";
import { addCards, listCards } from "../model/cards";
import type { Quiz } from "../model/feed";
import { cleanHandle } from "../model/names";
import { ownHeft, takeHeft, type Heft } from "../model/heft";
import { fetchLink, linkFor } from "../model/links";
import { saveErrorText } from "../model/saver";
import { AskName, Avatar, MyCode } from "./Friends";
import { Icon } from "./icons";
import { Dialog } from "./Menu";
import { Scanner } from "./Qr";
import { HeftHead } from "./SendDialog";
import { JoinRoom } from "./Together";
import { roomLink } from "../model/rooms";

/** what to receive: nothing yet, a link, a notebook from a file or a new friend */
export interface Arrival {
  code?: string;
  /** invitation to a shared notebook */
  room?: string;
  /** flashcards that come with a notebook from the feed */
  cards?: Quiz[];
  heft?: Heft;
  friend?: Friend;
  /** the note it came with */
  note?: Note;
  folderId?: string | null;
  tab?: "scan" | "me";
}

/** On the iPad a link opens in Safari, which knows nothing of the app on the home screen. */
const besideApp = () => navigator.maxTouchPoints > 1 && !(navigator as Navigator & { standalone?: boolean }).standalone && !matchMedia("(display-mode: standalone)").matches;

export function ReceiveDialog({ arrival, onOpen, onClose }: { arrival: Arrival; onOpen: (id: string, page?: number) => void; onClose: () => void }) {
  const { me } = useFriends();
  const [tab, setTab] = useState(arrival.tab ?? "scan");
  const [text, setText] = useState("");
  const [code, setCode] = useState(arrival.code);
  const [room, setRoom] = useState(arrival.room);
  const [heft, setHeft] = useState<Heft | null>(null);
  const [friend, setFriend] = useState<Friend | null>(null);
  /** a user name that was typed */
  const [handle, setHandle] = useState<string | null>(null);
  const [added, setAdded] = useState(false);
  const [own, setOwn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** the camera only opens when somebody wants to scan; names can be typed without it */
  const [scanning, setScanning] = useState(false);
  const [camera, setCamera] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const started = useRef(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as DOMException)?.name === "QuotaExceededError" ? saveErrorText(e).split(".")[0] + "." : e instanceof Error && e.message ? e.message : "Das hat nicht geklappt. Bitte versuch es noch einmal.");
    }
    setBusy(false);
  };
  const show = async (h: Heft) => {
    setOwn(!!(await ownHeft(h)));
    setHeft(h);
  };
  const fetchIt = (c: string) =>
    run(async () => {
      setCode(c);
      await show(await fetchLink(c));
    });
  const meet = (f: Friend) =>
    run(async () => {
      await knock(f);
      setFriend(f);
    });
  /** Returns false if it means nothing to us. */
  const take = (input: string) => {
    const s = readInvitation(input);
    if (!s) return false;
    if ("room" in s) setRoom(s.room);
    else void ("code" in s ? fetchIt(s.code) : meet(s.friend));
    return true;
  };
  const typed = (input: string) => {
    if (take(input)) return;
    const name = cleanHandle(input);
    if (!name) return setError(/[/:#]|\s\S/.test(input.trim()) || input.trim().length > 15 ? "Das ist kein Link zu einem Heft." : "Diesen Namen gibt es nicht.");
    void run(async () => (await findHandle(name), setHandle(name)));
  };
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (arrival.heft) void run(() => show(arrival.heft!));
    else if (arrival.code) void fetchIt(arrival.code);
    else if (arrival.friend) void meet(arrival.friend);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const keep = (separate: boolean) =>
    run(async () => {
      const { id, page } = await takeHeft(heft!, { separate, folderId: arrival.folderId ?? null });
      if (arrival.note) dismiss(arrival.note);
      if (arrival.cards?.length) {
        // only those that aren't there yet, should it be taken twice
        const have = new Set((await listCards(id)).map((c) => `${c.front}\n${c.back}`));
        await addCards(id, arrival.cards.filter((c) => !have.has(`${c.front}\n${c.back}`)));
      }
      onOpen(id, page);
    });
  const paste = async () => {
    const t = await navigator.clipboard.readText().catch(() => "");
    if (!t) return;
    setText(t);
    typed(t);
  };
  const forApp = (link: string) =>
    besideApp() && (
      <div className="for-app">
        <span>In der Meganotes-App öffnen</span>
        <button className="btn" onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})}>
          {copied ? <Icon.check /> : <Icon.copy />} Kopieren
        </button>
      </div>
    );

  const waiting = busy && !heft && !friend && !handle && !!code;
  const direct = !!(arrival.code || arrival.heft || arrival.friend);
  const body = () => {
    if (room)
      return (
        <>
          <JoinRoom
            code={room}
            folderId={arrival.folderId ?? null}
            onJoined={(id) => {
              if (arrival.note) dismiss(arrival.note);
              onOpen(id);
            }}
          />
          {arrival.room && !arrival.note && forApp(roomLink(room))}
        </>
      );
    if (heft)
      return (
        <>
          <HeftHead nb={heft.notebook} />
          <div className="row heft-actions">
            <button className={"btn primary" + (own ? "" : " wide")} disabled={busy} onClick={() => void keep(false)}>
              {own ? "Mit meinem Heft zusammenführen" : "Öffnen"}
            </button>
            {own && (
              <button className="btn" disabled={busy} onClick={() => void keep(true)}>
                Als eigenes Heft
              </button>
            )}
          </div>
          {arrival.code && !arrival.note && code && forApp(linkFor(code))}
        </>
      );
    if (friend)
      return (
        <div className="meet">
          <Avatar {...friend} />
          <b>{friend.name}</b>
          {added ? (
            <Icon.check />
          ) : me ? (
            <button className="btn primary wide" disabled={busy} onClick={() => void run(async () => (await befriend(friend), setAdded(true)))}>
              Als Freund hinzufügen
            </button>
          ) : (
            <AskName />
          )}
          {!added && arrival.friend && forApp(`${new URL("./", document.baseURI).href.split("#")[0]}#freund=${friend.address}&name=${encodeURIComponent(friend.name)}`)}
        </div>
      );
    if (handle)
      return (
        <div className="meet">
          <Avatar name={handle} address={handle} />
          <b>@{handle}</b>
          {added ? (
            <Icon.check />
          ) : me ? (
            <button className="btn primary wide" disabled={busy} onClick={() => void run(async () => (await askHandle(handle), setAdded(true)))}>
              Anfragen
            </button>
          ) : (
            <AskName />
          )}
        </div>
      );
    if (waiting)
      return (
        <p className="hint" role="status">
          Wird geladen …
        </p>
      );
    if (direct) return null;
    return (
      <>
        <div className="seg receive-tabs" role="tablist">
          <button role="tab" aria-selected={tab === "scan"} className={"seg-btn" + (tab === "scan" ? " active" : "")} onClick={() => (setTab("scan"), setError(null))}>
            {arrival.tab === "scan" ? "Hinzufügen" : "Empfangen"}
          </button>
          <button role="tab" aria-selected={tab === "me"} className={"seg-btn" + (tab === "me" ? " active" : "")} onClick={() => (setTab("me"), setError(null))}>
            Mein Code
          </button>
        </div>
        {tab === "me" ? (
          <MyCode />
        ) : (
          <>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) typed(text);
              }}
            >
              <input
                className="text-input receive-code"
                placeholder="Benutzername, Link oder Code"
                aria-label="Benutzername, Link oder Code"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={text}
                onChange={(e) => (setText(e.target.value), setError(null))}
              />
              {text.trim() ? (
                <button className="btn primary" disabled={busy}>
                  Weiter
                </button>
              ) : (
                <button type="button" className="btn" onClick={() => void paste()}>
                  <Icon.paste /> Einsetzen
                </button>
              )}
            </form>
            {scanning && !camera ? (
              <div className="scan-here">
                <Scanner onRead={take} onError={setCamera} />
              </div>
            ) : (
              <button className="btn wide scan-start" onClick={() => (setCamera(null), setError(null), setScanning(true))}>
                <Icon.scan /> QR-Code scannen
              </button>
            )}
            {camera && <p className="hint">{camera}</p>}
          </>
        )}
      </>
    );
  };

  return (
    <Dialog
      title={room ? "Gemeinsames Heft" : friend || handle ? "Neuer Freund" : tab === "me" && !direct && !heft ? "Mein Code" : arrival.tab ? "Freund hinzufügen" : "Empfangen"}
      onClose={onClose}
      cancel={!added && !(tab === "me" && !heft && !friend && !handle && !room)}
      footer={
        added || (tab === "me" && !heft && !friend && !handle && !room) ? (
          <button className="link strong" onClick={onClose}>
            Fertig
          </button>
        ) : undefined
      }
    >
      {body()}
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
