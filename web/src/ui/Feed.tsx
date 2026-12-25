import { useEffect, useRef, useState } from "react";
import { Plant } from "../library/Garden";
import { look, looked, ownWeek, publish, say, shareWeek, takeBack, thisWeek, type Inside } from "../model/feed";
import { useFriends, type Post } from "../model/friends";
import { SignInNeeded } from "../model/links";
import { onRemoteChanges } from "../model/db";
import { onSaved } from "../model/log";
import { duration, MIN } from "../model/study";
import type { Notebook, Said, Session } from "../model/types";
import { SignIn } from "../tutor/SignIn";
import { useAccount } from "../tutor/account";
import { errorOf, sure, tell } from "./ask";
import { Avatar } from "./Friends";
import { Icon } from "./icons";
import { Dialog } from "./Menu";
import { PactPanel } from "./Pact";
import { Reels } from "./Reels";
import { LiveFriends, Seen, Spaces } from "./Spaces";
import { ago } from "./Together";

/** Friends, their rooms and what they are showing. */
export function Social({ notebooks, space, onSpace, onAdd, onTake }: { notebooks: Notebook[]; space: string | null; onSpace: (id: string) => void; onAdd: (tab: "scan" | "me") => void; onTake: (code: string, cards: Inside["cards"]) => void }) {
  const { me, friends, posts, live } = useFriends();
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
            <button key={f.address} className={live.some((l) => l.address === f.address) ? "lit" : undefined} onClick={() => onAdd("me")} aria-label={f.name}>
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
        <LiveFriends onOpen={onSpace} />
        {friends.length > 0 && <Seen />}
      </section>
      <Spaces openId={space} onOpen={onSpace} />
      {friends.length > 0 && <PactPanel />}
      {friends.length > 0 && <SharedGarden />}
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

/** One plant for everybody; it grows with the time learned this week. Nobody is first or last. */
function SharedGarden() {
  const { me, friends, weeks, showsWeek } = useFriends();
  const [mine, setMine] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    const count = () => void ownWeek().then((w) => on && setMine(w.ms));
    count();
    const offs = [onSaved((store) => store === "sessions" && count()), onRemoteChanges((c) => c.some((x) => x.store === "sessions") && count())];
    return () => {
      on = false;
      offs.forEach((off) => off());
    };
  }, [showsWeek]);
  const flip = async (on: boolean) => {
    setBusy(true);
    await shareWeek(on).catch((e) => tell("Das hat nicht geklappt", errorOf(e)));
    setBusy(false);
  };
  const now = thisWeek();
  const all = [{ address: "ich", name: me?.name ?? "Du", ms: mine }, ...weeks.filter((w) => friends.some((f) => f.address === w.address)).map((w) => ({ ...w, ms: w.week === now ? w.ms : 0 }))];
  const sum = all.reduce((n, w) => n + w.ms, 0);
  return (
    <section className="panel shared-garden" aria-label="Gemeinsamer Garten">
      <header>
        <h3>Gemeinsamer Garten</h3>
        <small>diese Woche</small>
        <span className="spacer" />
        {showsWeek && sum >= MIN && <b>{duration(sum)}</b>}
      </header>
      {showsWeek ? (
        <>
          <ul>
            {all.map((w) => (
              <li key={w.address} aria-label={`${w.name}: ${duration(w.ms)}`}>
                <svg viewBox="-30 -72 60 80" aria-hidden="true">
                  <ellipse cx="0" cy="1" rx="22" ry="5" className="soil" />
                  {w.ms >= MIN && (
                    <g transform={`scale(${grown(w.ms).size})`}>
                      <Plant s={grown(w.ms).plant(w.address)} />
                    </g>
                  )}
                </svg>
                <b>{w.name}</b>
                <small>{duration(w.ms)}</small>
              </li>
            ))}
          </ul>
          <button className="link" disabled={busy} onClick={() => void flip(false)}>
            Nicht mehr mitmachen
          </button>
        </>
      ) : (
        <button className="btn primary" disabled={busy} onClick={() => void flip(true)}>
          <Icon.leaf /> Mitmachen
        </button>
      )}
    </section>
  );
}
/** From a flower to a big fir. */
function grown(ms: number) {
  const h = ms / 3_600_000;
  const [min, from, to, big] = h < 1 ? [15, 0, 1, 1.9] : h < 3 ? [30, 1, 3, 1.6] : h < 6 ? [50, 3, 6, 1.25] : [90, 6, 20, 0.9];
  return { size: big * (0.7 + 0.4 * Math.min(1, (h - from) / (to - from))), plant: (id: string): Session => ({ id, kind: "focus", at: 0, ms: min * MIN }) };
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

function Shown({ post: p, onTake }: { post: Post; onTake: (code: string, cards: Inside["cards"]) => void }) {
  const { friends, hearts } = useFriends();
  const [inside, setInside] = useState<Inside | null | undefined>(undefined);
  const [quiz, setQuiz] = useState(false);
  const images = inside && inside.images;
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
        look(p).then((x) => on && setInside(x), () => on && setInside({ images: [], numbers: [], cards: [] }));
      },
      { rootMargin: "600px" },
    );
    o.observe(box.current!);
    return () => ((on = false), o.disconnect());
  }, [p.preview]);
  const mine = p.from === null;
  const loved = hearts.get(p.id) ?? [];
  const said = p.said ?? (p.liked ? "heart" : undefined);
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
            {mine ? "Du" : p.name} · {ago(p.at)} · {p.pages} {p.pages === 1 ? "Seite" : "Seiten"}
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
      {mine
        ? loved.length > 0 && (
            <ul className="said" aria-label="Was Freunde dazu sagen">
              {loved.map((l, i) => (
                <li key={i} className={l.said}>
                  <i aria-hidden="true">{SIGN[l.said].sign}</i> {l.name}
                  {l.said === "stuck" && l.about ? ` · Seite ${l.about}` : ""}
                </li>
              ))}
            </ul>
          )
        : images !== null && (
            <div className="say" role="group" aria-label="Dazu sagen">
              {(Object.keys(SIGN) as Said[]).map((k) => (
                <button key={k} className={said === k ? "on" : ""} aria-pressed={said === k} onClick={() => void say(p, k, k === "stuck" ? (inside?.numbers[at] ?? at + 1) : undefined).catch((e) => tell("Das hat nicht geklappt", errorOf(e)))}>
                  <i aria-hidden="true">{SIGN[k].sign}</i>
                  <span>
                    {SIGN[k].text}
                    {k === "stuck" && said === k && p.about ? ` · S. ${p.about}` : ""}
                  </span>
                </button>
              ))}
            </div>
          )}
      <div className="feed-foot">
        <span className="spacer" />
        {!!inside?.cards.length && (
          <button className="btn" onClick={() => setQuiz(true)}>
            <Icon.cards /> {inside.cards.length} {inside.cards.length === 1 ? "Karte" : "Karten"}
          </button>
        )}
        {!mine && images !== null && (
          <button className="btn primary" onClick={() => onTake(p.code, inside?.cards ?? [])}>
            <Icon.inbox /> Übernehmen
          </button>
        )}
      </div>
      {quiz && inside && <Reels own={[]} quizzes={inside.cards.map((c) => ({ ...c, from: p.name, address: p.from ?? "ich", title: p.title }))} onClose={() => setQuiz(false)} />}
    </li>
  );
}

const SIGN: Record<Said, { sign: string; text: string }> = {
  heart: { sign: "❤️", text: "Gefällt mir" },
  help: { sign: "💡", text: "Hat geholfen" },
  stuck: { sign: "🤔", text: "Verstehe ich nicht" },
};
