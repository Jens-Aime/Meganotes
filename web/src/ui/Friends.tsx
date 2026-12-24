import { useEffect, useState } from "react";
import { accept, cancelAsk, cleanName, dismiss, introduce, lookForPost, myInvitation, removeFriend, takeHandle, useFriends } from "../model/friends";
import { SignInNeeded } from "../model/links";
import { suggestHandle } from "../model/names";
import { SignIn } from "../tutor/SignIn";
import { useAccount } from "../tutor/account";
import { Icon } from "./icons";
import { Qr } from "./Qr";
import { sure, tell } from "./ask";

const HUES = [225, 160, 20, 340, 265, 45, 195, 100];

export function Avatar({ name, address }: { name: string; address: string }) {
  const hue = HUES[[...address].reduce((n, c) => n + c.charCodeAt(0), 0) % HUES.length];
  return (
    <span className="avatar" style={{ background: `hsl(${hue} 45% 45%)` }} aria-hidden="true">
      {[...name][0]?.toUpperCase()}
    </span>
  );
}

/** Asks for the name others see; needed once. */
export function AskName({ onDone }: { onDone?: () => void }) {
  const { me } = useFriends();
  const account = useAccount();
  const [name, setName] = useState(me?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (busy || !cleanName(name)) return;
    setBusy(true);
    setError(null);
    try {
      await introduce(name);
      onDone?.();
    } catch (err) {
      if (err instanceof SignInNeeded) setSignIn(true);
      else setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };
  // signed in just now: go on
  useEffect(() => {
    if (signIn && account.maySend) void go();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signIn, account.maySend]);
  return (
    <>
      <form
        className="row ask-name"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <input className="text-input" placeholder="Dein Vorname oder Spitzname" aria-label="Dein Name" autoComplete="off" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary" disabled={busy || !cleanName(name)}>
          Weiter
        </button>
      </form>
      {signIn && !account.maySend && <SignIn />}
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** The user name others can type; it belongs to nobody else. */
function Handle() {
  const { me } = useFriends();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(() => me?.handle ?? suggestHandle(me?.name ?? ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (me?.handle && !editing)
    return (
      <button className="handle" onClick={() => (setText(me.handle!), setEditing(true))} aria-label="Benutzernamen ändern">
        @{me.handle}
      </button>
    );
  return (
    <form
      className="handle-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !text.trim()) return;
        setBusy(true);
        setError(null);
        try {
          await takeHandle(text);
          setEditing(false);
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        }
        setBusy(false);
      }}
    >
      <div className="row">
        <label className="at">
          <span aria-hidden="true">@</span>
          <input className="text-input" placeholder="Benutzername" aria-label="Benutzername" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={30} value={text} onChange={(e) => (setText(e.target.value), setError(null))} />
        </label>
        <button className="btn primary" disabled={busy || !text.trim()}>
          Sichern
        </button>
      </div>
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** The own QR code and everybody who has scanned it. */
export function MyCode() {
  const { me, friends, asked, inbox } = useFriends();
  const [renaming, setRenaming] = useState(false);
  // someone is probably scanning it right now
  useEffect(() => {
    const t = setInterval(() => void lookForPost(), 2500);
    return () => clearInterval(t);
  }, []);
  if (!me || renaming) return <AskName onDone={() => setRenaming(false)} />;
  return (
    <div className="my-code">
      <Qr value={myInvitation()!} label="Mein QR-Code" />
      <button className="link" onClick={() => setRenaming(true)} aria-label="Namen ändern">
        {me.name}
      </button>
      <Handle />
      {inbox.map(
        (x) =>
          x.kind === "hello" && (
            <div key={x.n} className="post">
              <Avatar {...x} />
              <span>
                <b>{x.name}</b>
                {x.handle && <small>@{x.handle}</small>}
              </span>
              <button className="btn primary" onClick={() => void accept(x).catch((e) => tell("Das hat nicht geklappt", e instanceof Error ? e.message : ""))}>
                Annehmen
              </button>
              <button className="icon-btn" aria-label="Ablehnen" onClick={() => dismiss(x)}>
                <Icon.close />
              </button>
            </div>
          ),
      )}
      {friends.length + asked.length > 0 && (
        <ul className="friend-list" aria-label="Freunde">
          {friends.map((f) => (
            <li key={f.address}>
              <Avatar {...f} />
              <span>
                {f.name}
                {f.handle && <small>@{f.handle}</small>}
              </span>
              <button className="icon-btn small" aria-label={`${f.name} entfernen`} onClick={async () => (await sure(`${f.name} entfernen?`, "Entfernen", "Ihr könnt euch dann keine Hefte mehr direkt schicken.")) && removeFriend(f.address)}>
                <Icon.trash />
              </button>
            </li>
          ))}
          {asked.map((a) => (
            <li key={a.token} className="asked">
              <Avatar name={a.handle} address={a.token} />
              <span>
                @{a.handle}
                <small>angefragt</small>
              </span>
              <button className="icon-btn small" aria-label={`Anfrage an ${a.handle} zurückziehen`} onClick={() => void cancelAsk(a.token)}>
                <Icon.close />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
