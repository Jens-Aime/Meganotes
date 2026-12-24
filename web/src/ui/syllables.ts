// Long German words are divided between syllables, the same way on every device: Safari and
// Chrome differ in what they can hyphenate, and otherwise cut a word anywhere.

const LONG = 13;
const SOFT = "\u00ad";
const VOWEL = "aeiouyäöüáàâéèêíóôúAEIOUYÄÖÜ";
/** consonants that begin a syllable together, longest first */
const ONSET = /(?:sch[lmnrw]?|chr|spr|str|pfl|pfr|ch|ph|th|qu|[bfgkp]l|[bdfgkptw]r|kn|gn|pf|ß|[^\s])$/i;

function divide(word: string): string {
  let out = "";
  let last = 0; // where the current piece begins
  const parts = [...word.matchAll(new RegExp(`[^${VOWEL}]+(?=[${VOWEL}])`, "g"))];
  for (const m of parts) {
    if (!m.index) continue;
    const c = m[0];
    // "ck" stays together with what follows, a double consonant is split
    const begin = /ck$/i.test(c) ? c.length - 2 : c.length > 1 && c.at(-1)!.toLowerCase() === c.at(-2)!.toLowerCase() ? c.length - 1 : ONSET.exec(c)!.index;
    const at = m.index + begin;
    if (at - last < 3 || word.length - at < 3) continue;
    out += word.slice(last, at) + SOFT;
    last = at;
  }
  return out + word.slice(last);
}

export const syllables = (text: string) => text.replace(/\p{L}+/gu, (w) => (w.length < LONG ? w : divide(w)));
