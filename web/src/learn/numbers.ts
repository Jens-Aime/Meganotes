// Numbers as pictures. For two digits the consonants of a word say the number (the "Major
// system", with the letters used for German); for one digit the shape or number of a thing.

export interface Peg {
  n: string;
  s: string;
  word: string;
}

const ONE = "🥚 Ei|🕯️ Kerze|🦢 Schwan|🔱 Dreizack|🍀 Kleeblatt|✋ Hand|🎲 Würfel|🧙 Zwerg|⛄ Schneemann|🎈 Ballon";
const TWO = `🥫 Soße|🌱 Saat|☀️ Sonne|🧵 Saum|🧪 Säure|🪢 Seil|🦠 Seuche|🧦 Socke|🛋️ Sofa|🍲 Suppe
☕ Tasse|🛍️ Tüte|🌲 Tanne|⛪ Dom|🚪 Tür|🧩 Teil|👜 Tasche|📅 Tag|📺 TV|🕊️ Taube
👃 Nase|🎵 Note|👩‍🍼 Nanny|📛 Name|🫘 Niere|🐊 Nil|🏺 Nische|🐸 Unke|👦 Neffe|🛞 Nabe
🐭 Maus|🧘 Matte|👨 Mann|👩 Mama|🌊 Meer|🗑️ Müll|🕌 Moschee|🦟 Mücke|🛵 Mofa|📁 Mappe
🌹 Rose|🚲 Rad|🏚️ Ruine|💪 Arm|🚰 Rohr|🧻 Rolle|💨 Rauch|🎸 Rock|🪸 Riff|🐛 Raupe
🎟️ Los|🦸 Held|🐕 Leine|🐑 Lamm|🎓 Lehre|🍭 Lolli|🕳️ Loch|🚂 Lok|🦁 Löwe|🔍 Lupe
🏹 Schuss|🌶️ Schote|🛤️ Schiene|🫧 Schaum|✂️ Schere|🧣 Schal|♟️ Schach|🍫 Schoko|🐏 Schaf|🏖️ Schippe
🧀 Käse|📿 Kette|🛶 Kanu|🎮 Game|🛒 Karre|🍗 Keule|🍳 Küche|🎻 Geige|🥐 Café|🧢 Kappe
🦶 Fuß|📷 Foto|🚩 Fahne|🏆 WM|🔥 Feuer|🐳 Wal|🐟 Fisch|⚖️ Waage|📶 WiFi|🍯 Wabe
🚌 Bus|⛵ Boot|🐝 Biene|🌳 Baum|🐻 Bär|🏀 Ball|📖 Buch|🥁 Pauke|🦚 Pfau|👶 Baby`;

const read = (x: string, n: string): Peg => ({ n, s: x.slice(0, x.indexOf(" ")), word: x.slice(x.indexOf(" ") + 1) });
const PEGS = [...ONE.split("|").map((x, i) => read(x, `${i}`)), ...TWO.split(/[|\n]/).map((x, i) => read(x, `${i}`.padStart(2, "0")))];

/** The digits the consonants of a word stand for. */
export function digits(word: string): string {
  let w = word.toLowerCase().replace(/ß/g, "s").normalize("NFD").replace(/[^a-z]/g, "");
  let out = "";
  const rules: [RegExp, string][] = [
    [/^sch/, "6"],
    [/^ch/, "6"],
    [/^ck/, "7"],
    [/^ph/, "8"],
    [/^pf/, "98"],
    [/^tz/, "0"],
    [/^(dt|th)/, "1"],
    [/^qu/, "78"],
    [/^x/, "70"],
    [/^([bcdfgklmnprstz])\1/, ""],
    [/^[sz]/, "0"],
    [/^[td]/, "1"],
    [/^n/, "2"],
    [/^m/, "3"],
    [/^r/, "4"],
    [/^l/, "5"],
    [/^j/, "6"],
    [/^[kgcq]/, "7"],
    [/^[fvw]/, "8"],
    [/^[pb]/, "9"],
    [/^./, ""],
  ];
  while (w) {
    const [re, d] = rules.find(([r]) => r.test(w))!;
    const m = re.exec(w)!;
    if (m[1] && !d && /^(.)\1/.test(w)) {
      w = w.slice(1); // a doubled letter is heard once
      continue;
    }
    out += d;
    w = w.slice(m[0].length);
  }
  return out;
}

const KEY = "meganotes.pegs.v1";
type Own = Record<string, [string, string]>;
function own(): Own {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
/** Pictures of one's own stick better: they replace the ones given here. */
export function setPeg(n: string, s: string, word: string) {
  const o = own();
  const given = PEGS.find((p) => p.n === n);
  if (given?.s === s) delete o[n];
  else o[n] = [s, word];
  try {
    localStorage.setItem(KEY, JSON.stringify(o));
  } catch {
    /* ignore */
  }
}
export function pegs(): Peg[] {
  const o = own();
  return PEGS.map((p) => (Array.isArray(o[p.n]) ? { n: p.n, s: String(o[p.n][0]), word: String(o[p.n][1]) } : p));
}

/** A number in pairs from the front; a digit left over stands alone at the end. */
export function pegsFor(number: string): Peg[] {
  const d = number.replace(/\D/g, "");
  const all = new Map(pegs().map((p) => [p.n, p]));
  return (d.match(/\d{1,2}/g) ?? []).map((n) => all.get(n)!);
}
