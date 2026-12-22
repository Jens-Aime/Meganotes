import { useEffect, useRef, useState } from "react";
import { like, look, looked, publish, takeBack } from "../model/feed";
import { useFriends, type Post } from "../model/friends";
import { SignInNeeded } from "../model/links";
import type { Notebook } from "../model/types";
import { SignIn } from "../tutor/SignIn";
import { useAccount } from "../tutor/account";
import { errorOf, sure, tell } from "./ask";
import { Avatar } from "./Friends";
import { Icon } from "./icons";
import { Dialog } from "./Menu";
import { Spaces } from "./Spaces";
import { ago } from "./Together";

/** Friends, their rooms and what they are showing. */
export function Social({ notebooks, space, onSpace, onAdd, onTake }: { notebooks: Notebook[]; space: string | null; onSpace: (id: string) => void; onAdd: (tab: "scan" | "me") => void; onTake: (code: string) => void }) {
  const { me, friends, posts } = useFriends();
  const [picking, setPicking] = useState(false);
  useEffect(looked, [posts.length]);
  useEffect(() => looked, []);
  return (
    <div className="social">
      <section className="panel" aria-label="Freunde">
        <header>
          <h3>Freunde</h3>
          <span className="spacer" />
          <button className="link" onClick={() => onAdd("me")}>
            {me?.handle ? `@${me.handle}` : "Mein Code"}
          </button>
        </header>
        <div className="send-friends">
          {friends.map((f) => (
            <button key={f.address} onClick={() => onAdd("me")} aria-label={f.name}>
              <Avatar {...f} />
              <span>{f.name}</span>
            </button>
          ))}
          <button onClick={() => onAdd("scan")} aria-label="Freund hinzufügen">
            <span className="avatar new">
              <Icon.plus />
            </span>
            <span>Freund</span>
          </button>
        </div>
      </section>
      <Spaces openId={space} onOpen={onSpace} />
      {posts.length > 0 ? (
        <>
          <button className="btn primary wide" onClick={() => setPicking(true)}>
            <Icon.plus /> Heft zeigen
          </button>
          <ul className="feed" aria-label="Von Freunden">
            {posts.map((p) => (
              <Shown key={p.id} post={p} onTake={onTake} />
            ))}
          </ul>
        </>
      ) : (
        <section className="feed-none">
          <svg className="art" viewBox="0 0 180 110" aria-hidden="true">
            <rect x="16" y="26" width="58" height="76" rx="6" fill="#4a5bd4" opacity="0.35" transform="rotate(-8 45 64)" />
            <rect x="106" y="26" width="58" height="76" rx="6" fill="#d0721f" opacity="0.35" transform="rotate(8 135 64)" />
            <rect x="58" y="14" width="64" height="86" rx="6" fill="#fff" stroke="#c9cde8" strokeWidth="2" />
            <path d="M70 34h40M70 46h40M70 58h26" stroke="#c9cde8" strokeWidth="4" strokeLinecap="round" />
            <path d="M90 90c-9-6-13-10-13-15a7 7 0 0 1 13-4 7 7 0 0 1 13 4c0 5-4 9-13 15Z" fill="#e0485c" />
          </svg>
          <button className="btn primary" onClick={() => (friends.length ? setPicking(true) : onAdd("scan"))}>
            <Icon.plus /> {friends.length ? "Heft zeigen" : "Freund hinzufügen"}
          </button>
        </section>
      )}
      {picking && <PickBook notebooks={notebooks} onClose={() => setPicking(false)} />}
    </div>
  );
}

function PickBook({ notebooks, onClose }: { notebooks: Notebook[]; onClose: () => void }) {
  const { show, busy, signIn, error } = usePublish(onClose);
  return (
    <Dialog title="Welches Heft?" onClose={onClose}>
      {signIn && <SignIn />}
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
      <div className="pick-books">
        {[...notebooks]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 60)
          .map((n) => (
            <button key={n.id} disabled={!!busy} onClick={() => void show(n.id)}>
              <i style={{ background: n.cover }} />
              <b>{n.title}</b>
              {busy === n.id && <span className="hint">Wird geteilt …</span>}
            </button>
          ))}
      </div>
    </Dialog>
  );
}

/** Shows a notebook to all friends; asks for the code first if that is needed. */
export function usePublish(onDone: () => void) {
  const { friends, posts } = useFriends();
  const account = useAccount();
  const [busy, setBusy] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const show = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await publish(id, friends, posts);
      setWaiting(null);
      onDone();
    } catch (e) {
      if (e instanceof SignInNeeded) setWaiting(id);
      else setError(errorOf(e));
    }
    setBusy(null);
  };
  useEffect(() => {
    if (waiting && account.maySend) void show(waiting);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, account.maySend]);
  return { show, busy, error, signIn: !!waiting && !account.maySend };
}

function Shown({ post: p, onTake }: { post: Post; onTake: (code: string) => void }) {
  const { friends, hearts } = useFriends();
  const [images, setImages] = useState<string[] | null | undefined>(undefined);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLLIElement>(null);
  // only what comes near the screen is fetched
  useEffect(() => {
    let on = true;
    const o = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        o.disconnect();
        look(p).then((x) => on && setImages(x), () => on && setImages([]));
      },
      { rootMargin: "600px" },
    );
    o.observe(box.current!);
    return () => ((on = false), o.disconnect());
  }, [p.preview]);
  const mine = p.from === null;
  const loved = hearts.get(p.id) ?? [];
  const back = async () => {
    if (!(await sure("Nicht mehr zeigen?", "Entfernen", "Wer das Heft schon übernommen hat, behält es."))) return;
    setBusy(true);
    await takeBack(p, friends).catch((e) => tell("Das hat nicht geklappt", errorOf(e)));
    setBusy(false);
  };
  return (
    <li ref={box}>
      <div className="feed-head">
        <Avatar name={p.name || "?"} address={p.from ?? "ich"} />
        <span>
          <b>{p.title}</b>
          <small>
            {mine ? "Du" : p.name} · {ago(p.at)}
          </small>
        </span>
        {mine && (
          <button className="icon-btn" aria-label={`${p.title} nicht mehr zeigen`} disabled={busy} onClick={() => void back()}>
            <Icon.trash />
          </button>
        )}
      </div>
      <div className="feed-pages" tabIndex={0} aria-label={`Seiten von ${p.title}`} onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {images?.map((u, i) => <img key={u} src={u} alt={`Seite ${i + 1}`} draggable={false} />)}
        {images === null && <p>Nicht mehr da</p>}
        {images?.length === 0 && <p>Gerade nicht erreichbar</p>}
      </div>
      {!!images && images.length > 1 && (
        <div className="feed-dots" aria-hidden="true">
          {images.map((u, i) => (
            <i key={u} className={i === at ? "on" : ""} />
          ))}
        </div>
      )}
      <div className="feed-foot">
        {mine ? (
          <span className={"heart" + (loved.length ? " on" : "")} aria-label={loved.length ? `Gefällt ${loved.join(", ")}` : "Noch kein Herz"}>
            <Heart /> {loved.slice(0, 3).join(", ")}
            {loved.length > 3 && ` +${loved.length - 3}`}
          </span>
        ) : (
          <button className={"heart" + (p.liked ? " on" : "")} aria-pressed={!!p.liked} aria-label="Gefällt mir" onClick={() => void like(p).catch((e) => tell("Das hat nicht geklappt", errorOf(e)))}>
            <Heart />
          </button>
        )}
        <span className="spacer" />
        <small>
          {p.pages} {p.pages === 1 ? "Seite" : "Seiten"}
        </small>
        {!mine && images !== null && (
          <button className="btn primary" onClick={() => onTake(p.code)}>
            <Icon.inbox /> Übernehmen
          </button>
        )}
      </div>
    </li>
  );
}

const Heart = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 20C6 15.600 3.500 12.500 3.500 9A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 8.500 2c0 3.500-2.500 6.600-8.500 11Z" />
  </svg>
);
