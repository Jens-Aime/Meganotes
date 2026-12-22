import type { Session } from "../model/types";
import { MIN } from "../model/study";

/** The same plant every time for the same session. */
function dice(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}
const PETALS = ["#e8697d", "#f0a63c", "#8a78e0", "#4d9de0", "#e07fb8"];

/** Drawn upwards from (0, 0). The longer the session, the bigger the plant. */
export function Plant({ s }: { s: Session }) {
  const r = dice(s.id);
  const min = s.ms / MIN;
  const petal = PETALS[Math.floor(r() * PETALS.length)];
  const lean = (r() - 0.5) * 4;
  if (min < 20) {
    const h = 15 + r() * 6;
    return (
      <g>
        <path d={`M0 0Q${lean} ${-h / 2} ${lean} ${-h}`} className="stem" />
        <path d={`M${lean / 2} ${-h * 0.4}q6 -2 7 -7q-7 0 -7 7`} className="leaf" />
        {[0, 72, 144, 216, 288].map((a) => (
          <ellipse key={a} cx={lean} cy={-h - 3.4} rx="2" ry="3.4" fill={petal} transform={`rotate(${a} ${lean} ${-h})`} />
        ))}
        <circle cx={lean} cy={-h} r="2" fill="#fbe08a" />
      </g>
    );
  }
  if (min < 40) {
    const spots = Array.from({ length: 6 }, () => [r() * 20 - 10, -5 - r() * 13]);
    return (
      <g>
        <path d="M-13 0C-17 -12 -9 -21 0 -21S17 -12 13 0Z" className="bush" />
        {spots.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="1.9" fill={petal} />
        ))}
      </g>
    );
  }
  if (min < 75) {
    const h = 24 + r() * 6;
    return (
      <g>
        <path d={`M-1.6 0L-1 ${-h}h2L1.6 0Z`} className="trunk" />
        <circle cx={-6} cy={-h - 2} r="8.5" className="crown" />
        <circle cx={6} cy={-h - 3} r="8.5" className="crown" />
        <circle cx={0} cy={-h - 11} r="9.5" className="crown light" />
        {r() > 0.5 && [[-7, -3], [5, -7], [0, -15]].map(([x, y]) => <circle key={x} cx={x} cy={y - h} r="1.8" fill={petal} />)}
      </g>
    );
  }
  const h = 14;
  return (
    <g>
      <path d={`M-2.6 0L-2 ${-h}h4L2.6 0Z`} className="trunk" />
      <path d={`M-19 ${-h + 2}L0 ${-h - 24}L19 ${-h + 2}Z`} className="fir" />
      <path d={`M-15.5 ${-h - 12}L0 ${-h - 36}L15.5 ${-h - 12}Z`} className="fir mid" />
      <path d={`M-11 ${-h - 26}L0 ${-h - 48}L11 ${-h - 26}Z`} className="fir light" />
    </g>
  );
}

const W = 760,
  H = 190;
const hill = (row: number, x: number) => 104 + row * 36 + Math.sin(x / 150 + row * 2.1) * 7;

/** What an empty garden could look like. */
const DREAM = [24, 50, 15, 95, 30].map((min, i) => ({ s: { id: `traum${i}`, kind: "focus", at: 0, ms: min * MIN } as Session, x: 190 + i * 95, row: [1, 0, 2, 0, 1][i] }));

/** One plant for every session of the month that was seen through; the one that is `growing` right now stands in front. */
export function Garden({ sessions, growing }: { sessions: Session[]; growing?: { ms: number; share: number } | null }) {
  const list = sessions.slice(-72);
  // spread out from the middle, so that a few plants stand together
  const slots = Math.max(9, Math.ceil(list.length / 3) + 1);
  const at = list.map((s, i) => {
    const r = dice(s.id + "x");
    const row = i % 3;
    const k = Math.floor(i / 3);
    const side = k % 2 ? -Math.ceil(k / 2) : Math.ceil(k / 2);
    const x = Math.max(24, Math.min(W - 24, W / 2 + ((side + (row - 1) * 0.36) * (W - 70)) / slots + (r() - 0.5) * 16));
    return { s, row, x };
  });
  return (
    <svg className="garden" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${list.length} Pflanzen in diesem Monat${growing ? ", eine wächst gerade" : ""}`}>
      {[0, 1, 2].map((row) => (
        <g key={row}>
          <path className={`hill h${row}`} d={`M0 ${H}${Array.from({ length: 20 }, (_, i) => `L${(i * W) / 19} ${hill(row, (i * W) / 19).toFixed(1)}`).join("")}L${W} ${H}Z`} />
          {at
            .filter((p) => p.row === row)
            .map(({ s, x }) => (
              <g key={s.id} transform={`translate(${x.toFixed(1)} ${(hill(row, x) + 3).toFixed(1)}) scale(${0.84 + row * 0.12})`}>
                <Plant s={s} />
              </g>
            ))}
          {!list.length &&
            !growing &&
            DREAM.filter((p) => p.row === row).map(({ s, x }) => (
              <g key={s.id} className="dream" transform={`translate(${x} ${hill(row, x) + 3}) scale(${0.95 + row * 0.12})`}>
                <Plant s={s} />
              </g>
            ))}
        </g>
      ))}
      {growing && (
        <g transform={`translate(${W / 2} ${hill(1, W / 2) + 26})`}>
          <ellipse cx="0" cy="1" rx="26" ry="5" className="soil" />
          <g className="grows" transform={`scale(${(0.5 + 1.3 * growing.share).toFixed(3)})`}>
            <Plant s={{ id: "jetzt", kind: "focus", at: 0, ms: growing.ms }} />
          </g>
        </g>
      )}
    </svg>
  );
}
