// Calm hands: what counts as a real movement, where zooming comes to rest,
// and how to tell the hand that is writing from a finger that wants something.

/** px a finger has to travel before the page follows */
export const SLOP = 14;
/** … when it lands where the writing hand has just been */
export const HAND_SLOP = 44;
/** px two fingers have to spread or close before it counts as zooming */
export const PINCH_SLOP = 24;
/** ms after the pencil during which no touch counts at all */
export const PEN_BUSY = 250;
/** ms after the pencil during which touches near it are probably the hand */
export const PEN_RECENT = 1500;
/** ms after the pencil during which taps beside it do nothing */
export const HAND_TAPS = 450;
/** contacts wider than this are a palm (a thumb reaches about 60) */
export const PALM = 80;

/** Zooming rests at these multiples of "fits the width" (= 100 %). */
const LEVELS = [1, 1.5, 2, 3];
const REST = 0.07;

/**
 * Pulls a zoom factor onto the nearest level. Leaving it is smooth: close to a level
 * nothing moves, and a bit further out the zoom has caught up with the fingers again.
 */
export function restZoom(z: number, fit: number): { zoom: number; at: number | null } {
  for (const l of LEVELS) {
    const u = Math.log(z / (fit * l));
    const a = Math.abs(u);
    if (a <= REST) return { zoom: fit * l, at: l };
    if (a < REST * 3) return { zoom: fit * l * Math.exp(Math.sign(u) * (a - REST) * 1.5), at: null };
  }
  return { zoom: z, at: null };
}

export interface Sample {
  x: number;
  y: number;
  t: number;
}

/** Speed (px/ms) over the last moments; 0 if the finger had already come to rest. */
export function speed(samples: Sample[], now: number): { x: number; y: number } {
  const s = samples.filter((p) => now - p.t < 110);
  const a = s[0];
  const b = s[s.length - 1];
  if (!a || now - b.t > 50 || b.t - a.t < 12) return { x: 0, y: 0 };
  const cap = (v: number) => Math.max(-4, Math.min(4, v));
  return { x: cap((b.x - a.x) / (b.t - a.t)), y: cap((b.y - a.y) / (b.t - a.t)) };
}

/** Is this touch where the hand rests that holds the pencil? (beside and below the tip) */
export const nearHand = (pen: { x: number; y: number }, x: number, y: number) => y > pen.y - 70 && y < pen.y + 520 && Math.abs(x - pen.x) < 420;

/** What the screen reported lately (no content of the notes), for finding out why writing stops. */
export const inputLog: string[] = [];
export function logInput(line: string) {
  inputLog.push(line);
  if (inputLog.length > 600) inputLog.splice(0, 200);
}
