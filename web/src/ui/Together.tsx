import { useEffect, useRef, useState } from "react";
import { getNotebook } from "../model/db";
import { inviteFriend, useFriends, type Friend } from "../model/friends";
import { SignInNeeded } from "../model/links";
import { canPush, usePush, wants } from "../model/push";
import { joinRoom, leaveRoom, NEWS_EVENT, peekRoom, PROBLEMS, roomLink, setPush, startRoom, useRooms, WRITING, type Here, type Invitation, type News, type Person, type RoomView } from "../model/rooms";
import type { Notebook } from "../model/types";
import { SignIn } from "../tutor/SignIn";
import { refreshAccount, useAccount } from "../tutor/account";
import { AskName, Avatar } from "./Friends";
import { Icon } from "./icons";
import { Dialog, Popover } from "./Menu";
import { Qr } from "./Qr";
import { HeftHead } from "./SendDialog";
import { sure } from "./ask";

export const isWriting = (h: Here) => Date.now() - h.ink < WRITING;

/** Everybody else who has the notebook open; someone with two devices counts once. */
export function others(room: RoomView | undefined): Here[] {
  const by = new Map<string, Here>();
  for (const h of room?.here ?? []) if (h.id !== room!.me && h.ink >= (by.get(h.id)?.ink ?? -1)) by.set(h.id, h);
  return [...by.values()];
}

export function ago(t: number) {
  const min = Math.round((Date.now() - t) / 60_000);
  if (min < 1) return "gerade eben";
  if (min < 60) return `vor ${min} Min.`;
  if (min < 60 * 20) return `vor ${Math.round(min / 60)} Std.`;
  return new Date(t).toLocaleDateString("de-DE", { day: "numeric", month: "short" });
}

/** Little faces of those who are there; they pulse while they write. */
export function Faces({ people, max = 3 }: { people: Here[]; max?: number }) {
  return (
    <span className="faces">
      {people.slice(0, max).map((h) => (
        <span key={h.id} className={isWriting(h) ? "writing" : ""}>
          <Avatar name={h.name} address={h.id} />
        </span>
      ))}
      {people.length > max && <span className="avatar more">+{people.length - max}</span>}
    </span>
  );
}

/** In the bar of a shared notebook: who is there. */
export function RoomButton({ notebookId, pageIds, onPage, onInvite }: { notebookId: string; pageIds: string[]; onPage: (i: number) => void; onInvite: () => void }) {
  const room = useRooms().get(notebookId);
  const [at, setAt] = useState<DOMRect | null>(null);
  if (!room) return null;
  const there = others(room);
  const name = (id: string) => (id === room.me ? "Du" : (room.members.find((m) => m.id === id)?.name ?? "Jemand"));
  const go = (page: string | null) => {
    const i = page ? pageIds.indexOf(page) : -1;
    if (i >= 0) onPage(i);
    setAt(null);
  };
  const activity = room.activity.filter((a) => pageIds.includes(a.page)).slice(0, 6);
  const away = room.members.filter((m) => m.id !== room.me && !there.some((h) => h.id === m.id));
  const label = there.length ? there.map((h) => `${h.name} ${isWriting(h) ? "schreibt gerade" : "ist da"}`).join(", ") : "Gemeinsames Heft";
  return (
    <>
      <button className={"room-btn" + (room.problem ? " off" : "")} onClick={(e) => setAt(e.currentTarget.getBoundingClientRect())} aria-label={label} title={label}>
        {there.length ? <Faces people={there} /> : <Icon.people />}
      </button>
      {at && (
        <Popover anchor={at} onClose={() => setAt(null)} width={300}>
          <div className="room-pop">
            {room.problem && <p className="hint error">{room.problem === "offline" ? "Offline" : PROBLEMS[room.problem]}</p>}
            {there.map((h) => {
              const i = h.page ? pageIds.indexOf(h.page) : -1;
              return (
                <button key={h.id} className="room-row" onClick={() => go(h.page)}>
                  <Avatar name={h.name} address={h.id} />
                  <span>
                    <b>{h.name}</b>
                    <small>
                      {isWriting(h) ? "schreibt gerade" : "ist da"}
                      {i >= 0 && ` · Seite ${i + 1}`}
                    </small>
                  </span>
                  <i className="online" />
                </button>
              );
            })}
            {away.map((m) => {
              const last = room.activity.find((a) => a.by === m.id);
              return (
                <button key={m.id} className="room-row away" onClick={() => go(last?.page ?? null)}>
                  <Avatar name={m.name} address={m.id} />
                  <span>
                    <b>{m.name}</b>
                    {last && <small>{ago(last.at)}</small>}
                  </span>
                </button>
              );
            })}
            {activity.length > 0 && (
              <ul aria-label="Letzte Änderungen">
                {activity.map((a) => (
                  <li key={a.page}>
                    <button onClick={() => go(a.page)}>
                      <span>
                        {name(a.by)} · Seite {pageIds.indexOf(a.page) + 1}
                      </span>
                      <small>{ago(a.at)}</small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="row">
              <button className="btn" onClick={() => (setAt(null), onInvite())}>
                <Icon.plus /> Einladen
              </button>
              <Bell notebookId={notebookId} />
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}

/** Messages about this notebook while the app is closed. */
function Bell({ notebookId }: { notebookId: string }) {
  const on = wants(notebookId, usePush());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canPush()) return null;
  const flip = async () => {
    setBusy(true);
    setError(null);
    await setPush(notebookId, !on).catch((e) => setError(message(e)));
    setBusy(false);
  };
  return (
    <>
      <button className={"btn bell" + (on ? " active" : "")} disabled={busy} aria-label="Mitteilungen" title="Mitteilungen" aria-pressed={on} onClick={() => void flip()}>
        {on ? <Icon.bell /> : <Icon.bellOff />}
      </button>
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

const message = (e: unknown) => (e instanceof Error && e.message ? e.message : "Das hat nicht geklappt. Bitte versuch es noch einmal.");

/** Turns a notebook into a shared one and invites others. */
export function TogetherDialog({ notebookId, onClose, onFriends }: { notebookId: string; onClose: () => void; onFriends: () => void }) {
  const room = useRooms().get(notebookId);
  const { me, friends } = useFriends();
  const account = useAccount();
  const [nb, setNb] = useState<Notebook | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [sent, setSent] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    void refreshAccount();
    void getNotebook(notebookId).then((n) => setNb(n ?? null));
  }, [notebookId]);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      if (e instanceof SignInNeeded) setSignIn(true);
      else setError(message(e));
    }
    setBusy(false);
    setSending(null);
  };
  const start = () => run(async () => (await startRoom(notebookId), setSignIn(false)));
  // signed in just now: go on
  useEffect(() => {
    if (signIn && account.maySend && !busy) void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signIn, account.maySend]);
  const invite = (f: Friend) => {
    setSending(f.address);
    void run(async () => (await inviteFriend(f, room!.code, nb?.title ?? ""), setSent((s) => [...s, f.address])));
  };
  const leave = async () => {
    const alone = room!.members.filter((m) => m.id !== room!.me).length === 0;
    const [title, yes, text] = room!.owner ? (["Für alle beenden?", "Beenden", "Jeder behält das Heft, wie es jetzt ist."] as const) : (["Nicht mehr mitmachen?", "Verlassen", "Du behältst das Heft, wie es jetzt ist."] as const);
    if (alone || (await sure(title, yes, text))) void run(async () => (await leaveRoom(notebookId, room!.owner), onClose()));
  };
  const link = room ? roomLink(room.code) : "";
  const members: Person[] = room ? [...room.members].sort((a, b) => Number(b.id === room.me) - Number(a.id === room.me)) : [];
  return (
    <Dialog
      title="Gemeinsam schreiben"
      onClose={onClose}
      cancel={!room}
      footer={
        room && (
          <button className="link strong" onClick={onClose}>
            Fertig
          </button>
        )
      }
    >
      {nb && <HeftHead nb={nb} />}
      {!me ? (
        <AskName />
      ) : !room ? (
        <button className="btn primary wide big" disabled={busy || !nb} onClick={() => void start()}>
          <Icon.people /> Los geht’s
        </button>
      ) : (
        <>
          <div className="send-friends">
            {friends.map((f) => (
              <button key={f.address} disabled={busy || sent.includes(f.address)} onClick={() => invite(f)} aria-label={`${f.name} einladen`} className={sending === f.address ? "busy" : ""}>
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
          <div className="send-link">
            <Qr value={link} label="QR-Code zum Mitmachen" />
            <div className="row">
              {"share" in navigator && (
                <button className="btn primary" onClick={() => void navigator.share({ title: nb?.title, url: link }).catch(() => {})}>
                  <Icon.share /> Teilen
                </button>
              )}
              <button className={"btn" + ("share" in navigator ? "" : " primary")} onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => setError("Kopieren ging nicht."))}>
                {copied ? <Icon.check /> : <Icon.copy />} Link kopieren
              </button>
            </div>
          </div>
          {members.length > 1 && (
            <ul className="friend-list" aria-label="Wer mitmacht">
              {members.map((m) => (
                <li key={m.id}>
                  <Avatar name={m.name} address={m.id} />
                  <span>{m.id === room.me ? `${m.name} (du)` : m.name}</span>
                </li>
              ))}
            </ul>
          )}
          {canPush() && (
            <div className="row">
              <Bell notebookId={notebookId} />
            </div>
          )}
          {room.problem && room.problem !== "offline" && <p className="hint error">{PROBLEMS[room.problem]}</p>}
          <button className="link danger room-leave" disabled={busy} onClick={leave}>
            {room.owner ? "Beenden" : "Nicht mehr mitmachen"}
          </button>
        </>
      )}
      {signIn && !account.maySend && <SignIn />}
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

/** The content of the dialog someone sees who was invited. */
export function JoinRoom({ code, folderId, onJoined }: { code: string; folderId: string | null; onJoined: (id: string) => void }) {
  const { me } = useFriends();
  const [inv, setInv] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    peekRoom(code).then(setInv, (e) => setError(message(e)));
  }, [code]);
  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      onJoined(await joinRoom(inv!, folderId));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <>
      {inv && <HeftHead nb={{ title: inv.title, cover: inv.cover, pageIds: Array.from({ length: inv.pages }, String) }} />}
      {inv &&
        (me ? (
          <button className="btn primary wide big" disabled={busy} onClick={() => void join()}>
            <Icon.people /> {inv.mine ? "Öffnen" : "Mitmachen"}
          </button>
        ) : (
          <AskName />
        ))}
      {!inv && !error && (
        <p className="hint" role="status">
          Wird geladen …
        </p>
      )}
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** "Peter arbeitet gerade an …": shown wherever the person is, unless they see it anyway. */
export function RoomNews({ openId, onOpen }: { openId: string | null; onOpen: (id: string) => void }) {
  const [news, setNews] = useState<News | null>(null);
  const timer = useRef(0);
  useEffect(() => {
    const on = (e: Event) => {
      setNews((e as CustomEvent<News>).detail);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setNews(null), 7000);
    };
    window.addEventListener(NEWS_EVENT, on);
    return () => window.removeEventListener(NEWS_EVENT, on);
  }, []);
  if (!news) return null;
  const here = openId === news.room;
  const text = { here: here ? "ist jetzt auch da" : `arbeitet gerade an „${news.title}“`, wrote: `hat „${news.title}“ geändert`, joined: here ? "macht jetzt mit" : `macht jetzt bei „${news.title}“ mit` }[news.kind];
  return (
    <div className="toast action room-news" role="status">
      <Avatar name={news.who} address={news.by} />
      <span>
        <b>{news.who}</b> {text}
      </span>
      {!here && <button onClick={() => (onOpen(news.room), setNews(null))}>Öffnen</button>}
    </div>
  );
}
