// Asking for cards in different ways, and checking what was answered.
import type { Card } from "./types";

type Sides = Pick<Card, "front" | "back">;

const plain = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[$]/g, "") // around formulas
    .replace(/ß/g, "ss")
    .replace(/[.!?"„“”'’`´:]+/g, " ")
    .replace(/\s*([-+*/=()])\s*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

/** Number of letters to change, up to `max`. */
function distance(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  // swapped neighbours count once
  let two: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let k = 1; k <= b.length; k++) {
      next[k] = Math.min(row[k] + 1, next[k - 1] + 1, row[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
      if (i > 1 && k > 1 && a[i - 1] === b[k - 2] && a[i - 2] === b[k - 1]) next[k] = Math.min(next[k], two[k - 2] + 1);
    }
    two = row;
    row = next;
  }
  return row[b.length];
}

/** "right", "close" (a slip of the pen) or "wrong". One of several meanings is enough. */
export function check(typed: string, wanted: string): "right" | "close" | "wrong" {
  const t = plain(typed);
  if (!t) return "wrong";
  const options = new Set<string>();
  for (const w of [wanted, wanted.replace(/\([^)]*\)/g, " ")]) for (const x of [w, ...w.split(/[;\n]|,\s|\s\/\s/)]) if (plain(x)) options.add(plain(x));
  if (options.has(t)) return "right";
  // a wrong digit or sign is never a slip
  if (/[\d+*=]/.test(t)) return "wrong";
  for (const o of options) if (!/[\d+*=]/.test(o) && o.length >= 5 && distance(t, o, o.length >= 12 ? 2 : 1) <= (o.length >= 12 ? 2 : 1)) return "close";
  return "wrong";
}

export function shuffle<T>(list: T[], random = Math.random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const k = Math.floor(random() * (i + 1));
    [out[i], out[k]] = [out[k], out[i]];
  }
  return out;
}

const SHORT = 90;
const short = (s: string) => !!s.trim() && s.length <= SHORT;

/** Can be asked by typing or choosing. */
export const askable = (c: Card) => short(c.back) && !c.cover && c.imageSide !== "back" && (!!c.front.trim() || !!c.image);
/** Both sides fit on a small tile. */
export const pairable = (c: Card) => short(c.back) && short(c.front) && !c.image;

/** Different values of one side, so no question has two right answers. */
export function unique<T extends Sides>(cards: T[], side: "front" | "back"): T[] {
  const seen = new Set<string>();
  return cards.filter((c) => !seen.has(plain(c[side])) && !!seen.add(plain(c[side])));
}

/** The right answer among three others, most alike in length. */
export function choices(card: Card, all: Card[], random = Math.random): string[] {
  const others = unique(all.filter(askable), "back").filter((c) => plain(c.back) !== plain(card.back) && (!card.front || plain(c.front) !== plain(card.front)));
  const near = shuffle(others, random)
    .sort((a, b) => Math.abs(a.back.length - card.back.length) - Math.abs(b.back.length - card.back.length))
    .slice(0, 8);
  return shuffle([card.back, ...shuffle(near, random).slice(0, 3).map((c) => c.back)], random);
}

/** Lists as other apps export them: one card per line, sides separated by tab, ";", " - " or "=". */
export function parseList(text: string): Sides[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim() && !/^#(separator|html|tags|deck|notetype|columns)/i.test(l));
  const separators = [/\t+/, /\s*;\s*/, /\s+[-–—]\s+/, /\s*=\s*/, /\s*,\s*/, /:\s+/];
  const sep = separators.find((s) => lines.filter((l) => s.test(l)).length >= Math.max(1, lines.length * 0.7));
  if (!sep) return [];
  const clean = (s: string) =>
    s
      .trim()
      .replace(/^"([\s\S]*)"$/, "$1")
      .replace(/""/g, '"')
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[a-z/][^>]*>/gi, "")
      .replace(/&nbsp;/g, " ")
      .trim()
      .slice(0, 5000);
  return lines.slice(0, 5000).flatMap((l) => {
    const m = sep.exec(l);
    if (!m) return [];
    const front = clean(l.slice(0, m.index)),
      back = clean(l.slice(m.index + m[0].length).replace(/\t.*$/, ""));
    return front && back ? [{ front, back }] : [];
  });
}

export const listText = (cards: Card[]) =>
  cards
    .filter((c) => c.front && c.back)
    .map((c) => [c.front, c.back].map((s) => s.replace(/[\t\n]+/g, " ")).join("\t"))
    .join("\n");
