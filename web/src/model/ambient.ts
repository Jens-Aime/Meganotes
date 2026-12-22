// Quiet background sounds for learning. Worked out here, no files, so they are there offline as well.

export type Ambient = "regen" | "meer" | "feuer" | "rauschen";
export const AMBIENTS: { id: Ambient; name: string }[] = [
  { id: "regen", name: "Regen" },
  { id: "meer", name: "Meer" },
  { id: "feuer", name: "Feuer" },
  { id: "rauschen", name: "Rauschen" },
];

let audio: AudioContext | null = null;
export const sound = () => (audio?.state === "running" ? audio : null);
/** Has to be called from a tap, otherwise Safari stays silent. */
export function wakeSound() {
  try {
    audio ??= new AudioContext();
    void audio.resume();
  } catch {
    /* no sound then */
  }
}

/** How long a loop lasts: long enough not to be noticed, waves come in evenly. */
export const SECONDS: Record<Ambient, number> = { regen: 14, meer: 24, feuer: 18, rauschen: 10 };
/** the end runs over into the beginning */
const FADE = 2;

/** One channel of a loop without a seam, loudest value about 0.9. */
export function samples(kind: Ambient, rate: number, random: () => number = Math.random): Float32Array<ArrayBuffer> {
  const n = Math.round(SECONDS[kind] * rate);
  const more = Math.round(FADE * rate);
  const raw = new Float32Array(n + more);
  const white = () => random() * 2 - 1;
  /** share of the old value a filter keeps, for a cut-off frequency */
  const keep = (hz: number) => Math.exp((-2 * Math.PI * hz) / rate);
  const a = keep(kind === "regen" ? 5200 : kind === "meer" ? 750 : kind === "feuer" ? 160 : 420);
  const b = keep(kind === "regen" ? 900 : 40);
  let low = 0,
    under = 0;
  for (let i = 0; i < raw.length; i++) {
    low = a * low + (1 - a) * white();
    under = b * under + (1 - b) * low;
    raw[i] = low - under; // between the two cut-offs
  }
  /** a short sound at a random place: a drop or a crackle */
  const pop = (loud: number, hz: number, seconds: number, noisy: boolean) => {
    const at = Math.floor(random() * n);
    const len = Math.min(Math.floor(seconds * 6 * rate), raw.length - at);
    for (let i = 0; i < len; i++) {
      const fall = Math.exp(-i / (seconds * rate)) * Math.min(1, i / (0.0008 * rate));
      raw[at + i] += loud * fall * (noisy ? white() : Math.sin((2 * Math.PI * hz * i) / rate));
    }
  };
  const level = Math.sqrt(raw.reduce((s, x) => s + x * x, 0) / raw.length);
  if (kind === "regen") for (let k = 0; k < SECONDS.regen * 45; k++) pop(level * (0.4 + 1.6 * random() ** 3), 1400 + 2600 * random(), 0.004, false);
  if (kind === "feuer") for (let k = 0; k < SECONDS.feuer * 9; k++) pop(level * (1 + 7 * random() ** 4), 0, 0.002 + 0.006 * random(), true);
  if (kind === "meer")
    for (let i = 0; i < raw.length; i++) {
      // three waves per loop, no two alike; they come up faster than they run out
      const t = ((i % n) / n) * 3;
      const p = t % 1;
      const wave = (p < 0.35 ? Math.sin((p / 0.35) * (Math.PI / 2)) : Math.cos(((p - 0.35) / 0.65) * (Math.PI / 2))) ** 2;
      raw[i] *= 0.22 + [0.75, 0.55, 0.65][Math.floor(t)] * wave;
    }
  const out = raw.subarray(0, n);
  for (let i = 0; i < more; i++) {
    const x = (i / more) * (Math.PI / 2);
    out[i] = raw[i] * Math.sin(x) + raw[n + i] * Math.cos(x);
  }
  let top = 0;
  for (const x of out) top = Math.max(top, Math.abs(x));
  return Float32Array.from(out, (x) => (x / top) * 0.9);
}

const LOUD: Record<Ambient, number> = { regen: 0.2, meer: 0.35, feuer: 0.35, rauschen: 0.22 };
const ready = new Map<Ambient, AudioBuffer>();
let playing: { kind: Ambient; gain: GainNode; source: AudioBufferSourceNode } | null = null;
export const nowPlaying = () => (sound() && playing?.kind) || null;

/** Fades over to this sound, or to silence. */
export function play(kind: Ambient | null) {
  const ctx = audio;
  if ((playing?.kind ?? null) === kind) return;
  if (playing) {
    const { gain, source } = playing;
    playing = null;
    const t = gain.context.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(0, t, 0.35);
    source.stop(t + 2);
  }
  if (!kind || !ctx) return;
  let buffer = ready.get(kind);
  if (!buffer) {
    // half the rate is enough for noise and takes half the time
    const rate = 24_000;
    buffer = ctx.createBuffer(2, SECONDS[kind] * rate, rate);
    for (const c of [0, 1]) buffer.copyToChannel(samples(kind, rate), c);
    ready.set(kind, buffer);
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  gain.gain.setTargetAtTime(LOUD[kind], ctx.currentTime, 0.7);
  source.connect(gain).connect(ctx.destination);
  source.start();
  playing = { kind, gain, source };
}
