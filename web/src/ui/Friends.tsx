import { useEffect, useState } from "react";
import { cleanName, dismiss, introduce, lookForPost, myInvitation, removeFriend, useFriends } from "../model/friends";
import { SignInNeeded } from "../model/links";
import { SignIn } from "../tutor/SignIn";
import { useAccount } from "../tutor/account";
import { Icon } from "./icons";
import { Qr } from "./Qr";
import { sure } from "./ask";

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

/** The own QR code and everybody who has scanned it. */
export function MyCode() {
  const { me, friends, inbox } = useFriends();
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
      {inbox.map(
        (x) =>
          x.kind === "hello" && (
            <div key={x.n} className="post">
              <Avatar {...x} />
              <span>
                <b>{x.name}</b>
              </span>
              <button className="btn primary" onClick={() => dismiss(x, true)}>
                Annehmen
              </button>
              <button className="icon-btn" aria-label="Ablehnen" onClick={() => dismiss(x)}>
                <Icon.close />
              </button>
            </div>
          ),
      )}
      {friends.length > 0 && (
        <ul className="friend-list" aria-label="Freunde">
          {friends.map((f) => (
            <li key={f.address}>
              <Avatar {...f} />
              <span>{f.name}</span>
              <button className="icon-btn small" aria-label={`${f.name} entfernen`} onClick={async () => (await sure(`${f.name} entfernen?`, "Entfernen", "Ihr könnt euch dann keine Hefte mehr direkt schicken.")) && removeFriend(f.address)}>
                <Icon.trash />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
