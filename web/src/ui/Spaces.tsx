import { useEffect, useRef, useState } from "react";
import { dismiss, hurry, lookForPost, setVisible, useFriends, type Friend, type Live } from "../model/friends";
import { ask, letIn, useAsked } from "../model/presence";
import { canJoin, cheer, CHEER_EVENT, CHEERS, enter, getSubject, goOut, invite, joinClock, leaveSpace, makeSpace, roomOf, seatOf, setSubject, useSpaces, type Seat, type SpaceView } from "../model/spaces";
import { duration, MIN } from "../model/study";
import { canTalk, hangUp, mute, talk, useVoice } from "../model/talk";
import { clockText, useClock } from "../model/timer";
import { useAccount } from "../tutor/account";
import { askText, errorOf, sure, tell } from "./ask";
import { ClockButton, StartClock } from "./Clock";
import { AskName, Avatar } from "./Friends";
import { Icon } from "./icons";
import { Dialog } from "./Menu";

function useSeconds() {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
}

const passed = (s: Seat) => Math.max(0, Date.now() - s.from);
/** Time left of what was planned, or the time that has passed. */
const face = (s: Seat) => (s.length ? clockText(Math.max(0, s.length - passed(s))) : clockText(passed(s)));
const learned = (s: Seat) => s.today + (s.phase === "work" ? passed(s) : 0);

/** A desk by night: the lamp is on while someone concentrates, in the break there is a cup. */
function Desk({ seat }: { seat?: Seat }) {
  const work = seat?.phase === "work" && !seat.held;
  return (
    <svg className="desk" viewBox="0 0 200 120" aria-hidden="true">
      {work && <path className="glow" d="M146 40L84 92H196Z" />}
      <path className="wood" d="M10 88h180a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5v-5a5 5 0 0 1 5-5Z" />
      <path className="leg" d="M20 103h12v17H20ZM168 103h12v17h-12Z" />
      {seat && (
        <>
          <path className="lamp" d="M172 88v-36l-22-16" />
          <path className={"shade" + (work ? " on" : "")} d="M136 44l10-18 18 10-10 14Z" />
          <path className="foot" d="M160 84h24v4h-24Z" />
        </>
      )}
      {work && <path className="book" d="M74 88q14-12 28-3 14-9 28 3v-16q-14-9-28 0-14-9-28 0Z" />}
      {seat?.phase === "rest" && (
        <>
          <path className="cup" d="M92 68h24v14a6 6 0 0 1-6 6H98a6 6 0 0 1-6-6ZM116 72h4a5 5 0 0 1 0 10h-4" />
          <path className="steam" d="M99 62q-4-5 0-9t0-9M109 62q-4-5 0-9t0-9" />
        </>
      )}
    </svg>
  );
}

const doing = (s: Seat) => (s.phase === "work" ? (s.held ? "hält an" : "lernt") : s.phase === "rest" ? "macht Pause" : "ist da");
function Place({ seat, me, space, open, onOpen }: { seat: Seat; me: boolean; space: SpaceView; open: boolean; onOpen: () => void }) {
  const signs = space.cheers.filter((c) => c.to === seat.id);
  const label = doing(seat);
  return (
    <li className={"seat " + seat.phase + (seat.held ? " held" : "") + (me ? " me" : "")} aria-label={`${me ? "Du" : seat.name} ${label}`}>
      <button className="seat-top" disabled={me} aria-expanded={me ? undefined : open} onClick={onOpen}>
        <Avatar name={seat.name} address={seat.id} />
        <Desk seat={seat} />
        {seat.talks && (
          <span className="talks" role="img" aria-label="spricht mit">
            <Icon.mic />
          </span>
        )}
        {signs.map((c) => (
          <i key={c.at} className="sign">
            {c.sign}
          </i>
        ))}
      </button>
      <b>{seat.name}</b>
      <span className="seat-clock">{seat.phase === "here" ? "\u00a0" : face(seat)}</span>
      {me ? <Subject /> : <span className="seat-subject">{seat.subject || "\u00a0"}</span>}
      {open && !me && (
        <div className="seat-more">
          {canJoin(seat) && (
            <button className="btn primary" onClick={() => (joinClock(seat), onOpen())}>
              <Icon.play /> Mitmachen
            </button>
          )}
          <div className="signs-row" role="group" aria-label={`Zeichen für ${seat.name}`}>
            {CHEERS.map((x) => (
              <button key={x} aria-label={x} onClick={() => (cheer(space.id, seat.id, x), onOpen())}>
                {x}
              </button>
            ))}
          </div>
        </div>
      )}
    </li>
  );
}

function Subject() {
  const [v, setV] = useState(getSubject);
  return <input className="seat-subject" aria-label="Was lernst du?" placeholder="Was lernst du?" maxLength={40} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => setSubject(v)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />;
}

/** Who is learning right now, and the question whether one may join. */
export function LiveFriends({ onOpen }: { onOpen: (id: string) => void }) {
  const { me, live } = useFriends();
  const spaces = useSpaces();
  const asked = useAsked();
  /** rooms one is in anyway, by friend: nobody has to ask there */
  const [known, setKnown] = useState(new Map<string, string>());
  useEffect(() => {
    hurry("looking", true);
    void lookForPost();
    return () => hurry("looking", false);
  }, []);
  useEffect(() => {
    let on = true;
    void Promise.all(live.map(async (l) => [l.address, await roomOf(l.tag, l.box)] as const)).then((r) => on && setKnown(new Map(r.flatMap(([a, id]) => (id ? [[a, id] as const] : [])))));
    return () => void (on = false);
  }, [live, spaces]);
  if (!me || !live.length) return null;
  const go = (l: Live) => void ask(l.address).catch((e) => tell("Das hat nicht geklappt", errorOf(e)));
  return (
    <ul className="seats live-friends" aria-label="Lernen gerade">
      {live.map((l) => (
        <FriendSeat key={l.address} live={l} asked={asked.has(l.address)} onEnter={known.has(l.address) ? () => onOpen(known.get(l.address)!) : null} onAsk={() => go(l)} />
      ))}
    </ul>
  );
}
/** A friend at the desk, just as in a room, but seen from outside. */
function FriendSeat({ live, asked, onEnter, onAsk }: { live: Live; asked: boolean; onEnter: (() => void) | null; onAsk: () => void }) {
  useSeconds();
  const seat = seatOf(live.address, live.name, { w: live.clock, j: live.subject, t: live.today }, live.at);
  return (
    <li className={"seat " + seat.phase + (seat.held ? " held" : "")} aria-label={`${seat.name} ${doing(seat)}`}>
      <div className="seat-top">
        <Avatar name={live.name} address={live.address} />
        <Desk seat={seat} />
      </div>
      <b>{seat.name}</b>
      <span className="seat-clock">{seat.phase === "here" ? "\u00a0" : face(seat)}</span>
      <span className="seat-subject">{seat.subject || "\u00a0"}</span>
      {onEnter ? (
        <button className="btn primary" onClick={onEnter}>
          Reingehen
        </button>
      ) : (
        <button className="btn primary" disabled={asked} aria-label={asked ? `${seat.name} ist gefragt` : `${seat.name} fragen, ob ich dazukommen darf`} onClick={onAsk}>
          {asked ? "Gefragt" : "Dazukommen?"}
        </button>
      )}
    </li>
  );
}
/** Whether friends see oneself like that. */
export function Seen() {
  const { visible } = useFriends();
  return (
    <label className="space-seen">
      Freunde sehen, wenn ich lerne
      <input type="checkbox" className="switch" checked={visible} onChange={(e) => void setVisible(e.target.checked)} />
    </label>
  );
}

/** Talking with everybody who is in the room and wants to. */
function Talk({ space }: { space: SpaceView }) {
  const voice = useVoice();
  const [busy, setBusy] = useState(false);
  if (!canTalk() || !space.inside || space.ended) return null;
  const others = space.seats.slice(1).some((s) => s.talks);
  const go = async () => {
    setBusy(true);
    await talk().catch((e) => tell("Das hat nicht geklappt", errorOf(e)));
    setBusy(false);
  };
  return (
    <div className="talk">
      {voice ? (
        <>
          <VoiceButtons />
          {voice.without.length > 0 && (
            <p className="hint error" role="alert">
              Keine Verbindung zu {voice.without.join(", ")}
            </p>
          )}
        </>
      ) : (
        <button className="btn" disabled={busy} onClick={() => void go()}>
          <Icon.mic /> {others ? "Mitreden" : "Sprechen"}
        </button>
      )}
    </div>
  );
}
function VoiceButtons() {
  const voice = useVoice();
  if (!voice) return null;
  return (
    <>
      <button aria-pressed={voice.muted} aria-label={voice.muted ? "Mikrofon einschalten" : "Mikrofon ausschalten"} onClick={() => mute(!voice.muted)}>
        {voice.muted ? <Icon.micOff /> : <Icon.mic />}
      </button>
      <button className="hang-up" onClick={hangUp}>
        Auflegen
      </button>
    </>
  );
}
/** … goes on while one is writing. */
export function VoicePill() {
  const voice = useVoice();
  if (!voice) return null;
  return (
    <div className="rec-pill voice-pill" role="status">
      <span>{voice.with.join(", ") || "Noch niemand da"}</span>
      <VoiceButtons />
    </div>
  );
}

/** Somebody asks to join; only shown on the device one is learning with. */
function useKnocks() {
  const { inbox } = useFriends();
  const inside = [...useSpaces().values()].some((s) => s.inside && !s.ended);
  const { timer } = useClock();
  return inside || timer ? inbox.filter((x) => x.kind === "ask") : [];
}
function Knock({ note }: { note: ReturnType<typeof useKnocks>[number] }) {
  const [busy, setBusy] = useState(false);
  const yes = async () => {
    setBusy(true);
    await letIn(note).catch((e) => tell("Das hat nicht geklappt", errorOf(e)));
    setBusy(false);
  };
  return (
    <>
      <Avatar {...note} />
      <span>
        <b>{note.name}</b> möchte dazukommen
      </span>
      <button className="btn primary" disabled={busy} onClick={() => void yes()}>
        Ja
      </button>
      <button className="icon-btn" aria-label={`${note.name} nicht hereinlassen`} disabled={busy} onClick={() => dismiss(note)}>
        <Icon.close />
      </button>
    </>
  );
}
/** … while one is writing or looking around; in the room itself it stands above the desks. */
export function KnockToast() {
  const [first] = useKnocks();
  if (!first) return null;
  return (
    <div className="toast knock" role="status">
      <Knock key={first.n} note={first} />
    </div>
  );
}

/** The room itself. Closing the window doesn't mean leaving: one stays seated while writing. */
export function SpaceDialog({ id, onClose, onFriends }: { id: string; onClose: () => void; onFriends: () => void }) {
  const space = useSpaces().get(id);
  const { timer } = useClock();
  const { friends } = useFriends();
  const knocks = useKnocks();
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [sent, setSent] = useState<string[]>([]);
  useSeconds();
  useEffect(() => enter(id), [id]);
  if (!space) return null;
  const seats = space.seats;
  const together = seats.reduce((n, s) => n + learned(s), 0);
  const call = (f: Friend) => void invite(id, f).then(() => setSent((l) => [...l, f.address]), (e) => tell("Das hat nicht geklappt", errorOf(e)));
  const quit = async () => {
    const [title, yes] = space.owner ? ["Lernraum für alle schließen?", "Schließen"] : ["Lernraum verlassen?", "Verlassen"];
    if (!(await sure(title, yes))) return;
    await leaveSpace(id).then(onClose, (e) => tell("Das hat nicht geklappt", errorOf(e)));
  };
  return (
    <Dialog
      wide
      title={space.name}
      onClose={onClose}
      cancel={false}
      footer={
        <button className="link strong" onClick={onClose}>
          Fertig
        </button>
      }
    >
      <div className="space">
        {space.ended && (
          <p className="hint error" role="alert">
            Dieser Lernraum wurde geschlossen.
          </p>
        )}
        {space.inside &&
          knocks.map((x) => (
            <div key={x.n} className="post">
              <Knock note={x} />
            </div>
          ))}
        {together >= MIN && (
          <p className="space-sum" aria-label="Heute zusammen gelernt">
            <Icon.flame /> <b>{duration(together)}</b>
          </p>
        )}
        <ul className="seats">
          {seats.map((s, i) => (
            <Place key={s.id} seat={s} me={space.inside && i === 0} space={space} open={open === s.id} onOpen={() => setOpen(open === s.id ? null : s.id)} />
          ))}
          <li className="seat free">
            <button className="seat-top" aria-label="Einladen" aria-expanded={asking} onClick={() => setAsking(!asking)}>
              <span className="avatar new">
                <Icon.plus />
              </span>
              <Desk />
            </button>
          </li>
        </ul>
        {asking && (
          <div className="send-friends" aria-label="Wen einladen?">
            {friends.length > 1 && (
              <button disabled={friends.every((f) => sent.includes(f.address))} onClick={() => friends.filter((f) => !sent.includes(f.address)).forEach(call)} aria-label="Alle einladen">
                <span className="avatar all">
                  <Icon.people />
                </span>
                <span>Alle</span>
              </button>
            )}
            {friends.map((f) => (
              <button key={f.address} disabled={sent.includes(f.address)} onClick={() => call(f)} aria-label={`${f.name} einladen`}>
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
        <Talk space={space} />
        <div className="space-clock">
          {timer ? (
            <div className="running">
              <ClockButton />
            </div>
          ) : (
            <StartClock />
          )}
        </div>
        {friends.length > 0 && <Seen />}
        <div className="row space-foot">
          <button className="btn" onClick={() => (goOut(), onClose())}>
            Rausgehen
          </button>
          <button className="link danger" onClick={() => void quit()}>
            {space.owner ? "Lernraum schließen" : "Lernraum verlassen"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/** On the page for learning: the rooms and who is in them. */
export function Spaces({ openId, onOpen }: { openId: string | null; onOpen: (id: string) => void }) {
  const spaces = [...useSpaces().values()];
  const { me } = useFriends();
  const account = useAccount();
  const [need, setNeed] = useState(false);
  const wanted = useRef("");
  const make = async () => {
    if (!me) return setNeed(true);
    wanted.current ||= (await askText("Lernraum", "Lernraum"))?.trim() ?? "";
    if (!wanted.current) return;
    try {
      const id = await makeSpace(wanted.current);
      wanted.current = "";
      onOpen(id);
    } catch (e) {
      void tell("Das hat nicht geklappt", errorOf(e));
    }
  };
  useEffect(() => {
    if (!need || !me) return;
    setNeed(false);
    void make();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [need, me]);
  if (!account.share && !spaces.length) return null;
  return (
    <section className="panel spaces" aria-label="Lernräume">
      <header>
        <h3>Lernräume</h3>
        <span className="spacer" />
        <button className="icon-btn small" aria-label="Neuer Lernraum" onClick={() => void make()}>
          <Icon.plus />
        </button>
      </header>
      {spaces.map((s) => (
        <button key={s.id} className={"space-row" + (s.inside ? " inside" : "") + (openId === s.id ? " open" : "")} onClick={() => onOpen(s.id)}>
          <Icon.people />
          <b>{s.name}</b>
          <span className="faces">
            {s.seats.slice(0, 5).map((p) => (
              <span key={p.id} className={p.phase === "work" && !p.held ? "lit" : ""}>
                <Avatar name={p.name} address={p.id} />
              </span>
            ))}
            {s.seats.length > 5 && <span className="avatar more">+{s.seats.length - 5}</span>}
          </span>
          <Icon.chevronRight />
        </button>
      ))}
      {!spaces.length && !need && (
        <button className="link space-first" onClick={() => void make()}>
          <Icon.plus /> Lernraum einrichten
        </button>
      )}
      {need && (
        <Dialog title="Lernraum" onClose={() => ((wanted.current = ""), setNeed(false))}>
          <AskName />
        </Dialog>
      )}
    </section>
  );
}

/** Somebody cheers while one is writing. */
export function Cheers() {
  const [c, setC] = useState<{ name: string; by: string; sign: string } | null>(null);
  const timer = useRef(0);
  useEffect(() => {
    const on = (e: Event) => {
      if (document.querySelector(".space")) return; // seen on the desk already
      setC((e as CustomEvent).detail);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setC(null), 4000);
    };
    window.addEventListener(CHEER_EVENT, on);
    return () => window.removeEventListener(CHEER_EVENT, on);
  }, []);
  if (!c) return null;
  return (
    <div className="toast cheer" role="status">
      <Avatar name={c.name} address={c.by} />
      <span>
        <b>{c.name}</b>
      </span>
      <i>{c.sign}</i>
    </div>
  );
}
