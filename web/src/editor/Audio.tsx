import { useEffect, useRef, useState } from "react";
import type { Recording } from "../model/types";
import { clock, deleteRecording, listRecordings, renameRecording, startRecording, stopRecording, useRecording } from "../model/audio";
import { shareFiles } from "../pdf/export";
import { Dialog, Menu } from "../ui/Menu";
import { Icon } from "../ui/icons";
import type { NoteEngine } from "./engine";

/** Always visible while the microphone is on, wherever you are in the app. */
export function RecordingPill() {
  const rec = useRecording();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    // keep the iPad awake, the recording stops when it locks
    let lock: WakeLockSentinel | null = null;
    let alive = true;
    const keep = () =>
      document.visibilityState === "visible" &&
      void navigator.wakeLock?.request("screen").then(
        (l) => (alive ? (lock = l) : void l.release()),
        () => {},
      );
    keep();
    document.addEventListener("visibilitychange", keep);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", keep);
      void lock?.release().catch(() => {});
    };
  }, [rec]);
  if (!rec) return null;
  return (
    <div className="rec-pill" role="status">
      <i className="rec-dot" />
      <span>{clock(Date.now() - rec.startedAt)}</span>
      <button onClick={() => void stopRecording().then((err) => err && alert(err))}>Stoppen</button>
    </div>
  );
}

export function RecordingsDialog({
  notebookId,
  title,
  onPlay,
  onClose,
}: {
  notebookId: string;
  title: string;
  onPlay: (r: Recording) => void;
  onClose: () => void;
}) {
  const running = useRecording();
  const [list, setList] = useState<Recording[] | null>(null);
  const [menu, setMenu] = useState<{ rect: DOMRect; r: Recording } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () => listRecordings(notebookId).then(setList);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void reload(), [notebookId, running]);
  const start = async () => {
    try {
      const day = new Date().toLocaleDateString("de-DE", { day: "numeric", month: "long" });
      await startRecording(notebookId, `${title}, ${day}`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Dialog title="Aufnahmen" onClose={onClose} cancel={false} footer={<button className="link" onClick={onClose}>Fertig</button>}>
      <button className="btn primary wide" disabled={!!running} onClick={() => void start()}>
        <Icon.mic /> {running ? "Aufnahme läuft" : "Aufnahme starten"}
      </button>
      {error && <p className="error-text">{error}</p>}
      <p className="hint">
        Schreib während der Aufnahme ganz normal mit. Beim Abspielen erscheint deine Schrift im selben Tempo. Lass Meganotes dabei
        geöffnet, sonst stoppt das iPad die Aufnahme. Frag vorher, ob die anderen einverstanden sind.
      </p>
      {!!list?.length && (
        <ul className="card-list">
          {list.map((r) => (
            <li key={r.id}>
              <button onClick={() => (onPlay(r), onClose())}>
                <b>{r.name}</b>
                <span>
                  {new Date(r.startedAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr · {clock(r.duration)}
                </span>
              </button>
              <button className="icon-btn small" aria-label={`Optionen für ${r.name}`} onClick={(e) => setMenu({ rect: e.currentTarget.getBoundingClientRect(), r })}>
                <Icon.more />
              </button>
            </li>
          ))}
        </ul>
      )}
      {menu && (
        <Menu
          anchor={menu.rect}
          onClose={() => setMenu(null)}
          items={[
            {
              label: "Umbenennen",
              onClick: async () => {
                const n = prompt("Name der Aufnahme", menu.r.name)?.trim();
                if (n) await renameRecording(menu.r, n);
                await reload();
              },
            },
            {
              label: "Teilen",
              icon: <Icon.share />,
              onClick: () => shareFiles([new File([menu.r.data!], `${menu.r.name}.${/mp4/.test(menu.r.type) ? "m4a" : "webm"}`, { type: menu.r.type })]),
            },
            {
              label: "Löschen",
              icon: <Icon.trash />,
              danger: true,
              onClick: async () => {
                if (confirm(`„${menu.r.name}“ löschen? Deine Notizen bleiben.`)) await deleteRecording(menu.r.id);
                await reload();
              },
            },
          ]}
        />
      )}
    </Dialog>
  );
}

const SPEEDS = [1, 1.25, 1.5, 2];

/** Plays a recording and lets the ink appear as it was written. */
export function AudioPlayer({ rec, engine, onClose }: { rec: Recording; engine: NoteEngine; onClose: () => void }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0); // ms
  const [speed, setSpeed] = useState(0);
  const [failed, setFailed] = useState(false);
  const total = Math.max(1, rec.duration);

  useEffect(() => {
    const a = ref.current!;
    const url = URL.createObjectURL(rec.data!);
    a.src = url;
    let raf = 0;
    let measuring = false;
    // recordings from Chrome don't know their length until the end was visited once
    a.onloadedmetadata = () => {
      if (a.duration === Infinity) {
        measuring = true;
        a.currentTime = 1e7;
      } else void a.play().catch(() => {});
    };
    a.onseeked = () => {
      if (!measuring) return;
      measuring = false;
      a.currentTime = 0;
      void a.play().catch(() => {});
    };
    a.onerror = () => a.src === url && setFailed(true);
    const loop = () => {
      if (!measuring) {
        const ms = a.currentTime * 1000;
        setPos(ms);
        engine.setPlayback({ from: rec.startedAt, to: rec.startedAt + rec.duration, now: rec.startedAt + ms });
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    engine.seekTo = (t) => {
      if (t < rec.startedAt || t > rec.startedAt + rec.duration) return false;
      a.currentTime = Math.max(0, (t - rec.startedAt) / 1000 - 1);
      void a.play().catch(() => {});
      return true;
    };
    return () => {
      cancelAnimationFrame(raf);
      a.pause();
      a.removeAttribute("src");
      URL.revokeObjectURL(url);
      engine.seekTo = null;
      engine.setPlayback(null);
    };
  }, [rec, engine]);

  const seek = (ms: number) => {
    ref.current!.currentTime = Math.max(0, Math.min(total, ms)) / 1000;
  };
  return (
    <div className="player" role="group" aria-label={`Aufnahme ${rec.name}`}>
      <audio ref={ref} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <button className="icon-btn" aria-label={playing ? "Pause" : "Abspielen"} onClick={() => (playing ? ref.current!.pause() : void ref.current!.play())}>
        {playing ? <Icon.pause /> : <Icon.play />}
      </button>
      <button className="player-text" aria-label="10 Sekunden zurück" onClick={() => seek(pos - 10000)}>
        −10 s
      </button>
      <span className="player-time">{clock(pos)}</span>
      <input type="range" aria-label="Stelle in der Aufnahme" min={0} max={total} value={Math.min(pos, total)} onChange={(e) => seek(+e.target.value)} />
      <span className="player-time">{clock(total)}</span>
      <button
        className="player-text"
        aria-label="Geschwindigkeit"
        onClick={() => {
          const n = (speed + 1) % SPEEDS.length;
          setSpeed(n);
          ref.current!.playbackRate = SPEEDS[n];
        }}
      >
        {String(SPEEDS[speed]).replace(".", ",")}×
      </button>
      <button className="icon-btn" aria-label="Aufnahme schließen" onClick={onClose}>
        <Icon.close />
      </button>
      {failed && <span className="error-text">Diese Aufnahme lässt sich hier nicht abspielen.</span>}
    </div>
  );
}
