// Pictures of familiar things, to tie something new to. They are the signs every device
// brings along, so they look like the ones people know from their messages.

export interface Sign {
  s: string;
  /** the first word is its name, the others are only for searching */
  name: string;
  words: string[];
}

// "sign name also,also"
const RAW: Record<string, string> = {
  Zuhause: `🏠 Haus zuhause,heim|🚪 Tür eingang|🔑 Schlüssel schloss|🛏️ Bett schlafen|🛋️ Sofa couch|🪑 Stuhl sitzen|🚿 Dusche|🛁 Badewanne bad|🚽 Toilette klo|🪞 Spiegel|💡 Lampe licht,birne|🕯️ Kerze|🧸 Teddy kuscheltier|🧦 Socke strumpf|👟 Schuh turnschuh|👕 T-Shirt hemd|👖 Hose jeans|👗 Kleid|🧥 Jacke mantel|🧣 Schal|🧤 Handschuh|🧢 Kappe mütze|👓 Brille|👜 Tasche|🎒 Rucksack ranzen|☂️ Regenschirm schirm|🧹 Besen putzen|🧺 Korb wäsche|🧼 Seife|🧽 Schwamm|🪥 Zahnbürste|🗑️ Mülleimer müll,papierkorb|📱 Handy telefon|📺 Fernseher|⏰ Wecker uhr|⌚ Armbanduhr uhr|🔋 Batterie akku|🔌 Stecker strom|🖼️ Bild gemälde|📦 Kiste paket,karton|🎁 Geschenk|🧲 Magnet|🔨 Hammer|🪚 Säge|🔧 Schraubenschlüssel werkzeug|🪜 Leiter|🧵 Faden garn|🧶 Wolle|✂️ Schere|📌 Reißzwecke pin|📎 Büroklammer|🪣 Eimer|🔥 Feuer flamme|🌡️ Thermometer temperatur`,
  Essen: `🍎 Apfel|🍌 Banane|🍓 Erdbeere|🍒 Kirsche|🍇 Traube wein|🍋 Zitrone sauer|🍊 Orange mandarine|🍉 Melone|🍍 Ananas|🥝 Kiwi|🥑 Avocado|🥕 Karotte möhre|🥔 Kartoffel|🧅 Zwiebel schichten|🧄 Knoblauch|🌽 Mais|🍅 Tomate|🥒 Gurke|🌶️ Chili scharf,schote|🥦 Brokkoli|🍄 Pilz|🍞 Brot toast|🥐 Croissant|🥨 Brezel|🧀 Käse|🥚 Ei|🍳 Spiegelei pfanne|🥓 Speck|🍔 Burger|🍟 Pommes|🍕 Pizza bruch,stück|🌭 Hotdog wurst|🌮 Taco|🥪 Sandwich brot|🍝 Spaghetti nudeln|🍜 Suppe nudelsuppe|🍲 Eintopf suppe|🍣 Sushi|🍗 Keule hähnchen|🍚 Reis|🧂 Salz|🧈 Butter|🍯 Honig|🍫 Schokolade|🍬 Bonbon|🍭 Lolli lutscher|🍩 Donut ring|🍪 Keks|🎂 Torte geburtstag|🍰 Kuchen|🧁 Muffin|🍦 Eis|🍿 Popcorn kino|🥛 Milch|☕ Kaffee tasse,kakao|🍵 Tee|🧃 Saft|🥤 Limo becher,cola|🧊 Eiswürfel kalt|🥄 Löffel|🍴 Besteck gabel,messer|🍽️ Teller`,
  Tiere: `🐶 Hund|🐱 Katze|🐭 Maus|🐹 Hamster|🐰 Hase kaninchen|🦊 Fuchs|🐻 Bär|🐼 Panda|🐨 Koala|🐯 Tiger|🦁 Löwe|🐮 Kuh|🐷 Schwein|🐸 Frosch|🐵 Affe|🐔 Huhn henne|🐥 Küken|🐧 Pinguin|🕊️ Taube frieden|🦆 Ente|🦅 Adler|🦉 Eule|🦇 Fledermaus|🐺 Wolf|🐗 Wildschwein|🐴 Pferd|🦄 Einhorn|🦓 Zebra|🦒 Giraffe|🐘 Elefant|🦏 Nashorn|🦛 Nilpferd|🐪 Kamel|🦘 Känguru|🐑 Schaf|🐐 Ziege|🦌 Hirsch reh|🐝 Biene|🦋 Schmetterling|🐛 Raupe|🐌 Schnecke langsam|🐞 Marienkäfer|🐜 Ameise|🕷️ Spinne|🕸️ Spinnennetz netz|🦂 Skorpion|🐢 Schildkröte panzer|🐍 Schlange|🦎 Eidechse|🐙 Krake tintenfisch|🦀 Krebs|🐠 Fisch|🐬 Delfin|🐳 Wal|🦈 Hai|🐊 Krokodil|🦭 Robbe|🦢 Schwan|🦩 Flamingo|🦚 Pfau|🦜 Papagei|🐿️ Eichhörnchen|🦔 Igel|🦫 Biber|🦖 Dinosaurier|🐉 Drache|🐾 Pfote spur`,
  Natur: `☀️ Sonne|🌙 Mond|⭐ Stern|🌍 Erde welt|🪐 Planet saturn|☁️ Wolke|🌧️ Regen|⛈️ Gewitter|⚡ Blitz strom|❄️ Schneeflocke schnee,kalt|⛄ Schneemann|🌈 Regenbogen|🌪️ Wirbelsturm|💨 Wind|💧 Tropfen wasser|🌊 Welle meer|🌋 Vulkan|⛰️ Berg|🏔️ Gipfel berg|🏝️ Insel|🏜️ Wüste|🏞️ Fluss tal|🌳 Baum|🌲 Tanne|🌴 Palme|🌵 Kaktus|🌱 Keimling pflanze,samen|🌿 Zweig kraut|🍀 Kleeblatt glück|🍁 Blatt herbst|🌹 Rose|🌻 Sonnenblume|🌷 Tulpe|🌸 Blüte|🌾 Weizen getreide|🪨 Stein fels|🪵 Holz|🐚 Muschel|💎 Diamant edelstein|🌌 Weltall galaxie`,
  Sport: `⚽ Fußball|🏀 Basketball|🏐 Volleyball|🎾 Tennis|🏓 Tischtennis|🏸 Federball badminton|🥊 Boxhandschuh boxen|🥋 Judo karate|🏋️ Gewichtheben hantel,bankdrücken|🤸 Turnen rad|🏃 Laufen rennen|🚶 Gehen|🏊 Schwimmen|🤿 Tauchen|🚴 Radfahren|⛷️ Skifahren|🏂 Snowboard|⛸️ Schlittschuh|🛹 Skateboard|🏄 Surfen|🧗 Klettern|🏇 Reiten|🤾 Handball|🥅 Tor|🏆 Pokal|🥇 Medaille gold|🏁 Zielflagge ziel|🎳 Bowling kegeln|🎯 Zielscheibe dart,treffer|🎣 Angel|🪁 Drachen|🎮 Videospiel game,controller|🎲 Würfel zufall|♟️ Schach bauer|🧩 Puzzle teil|🃏 Karten joker|🎨 Farben malen,palette|🎭 Theater maske|🎪 Zirkus|🎢 Achterbahn|🎡 Riesenrad|🎠 Karussell|🎸 Gitarre|🎹 Klavier|🥁 Trommel schlagzeug|🎻 Geige|🎺 Trompete|🎤 Mikrofon singen|🎧 Kopfhörer musik|🎵 Note musik|🎬 Film klappe|📷 Kamera foto`,
  Menschen: `👋 Winken hallo|👍 Daumen|✋ Hand|👊 Faust|💪 Arm muskel,stark|🦵 Bein|🦶 Fuß|👂 Ohr|👃 Nase|👁️ Auge|👄 Mund|👅 Zunge|🦷 Zahn|🧠 Gehirn|🫀 Herz organ,pumpe|🫁 Lunge|🦴 Knochen|🩸 Blut|❤️ Liebe herz|😀 Lachen|😢 Weinen traurig|😡 Wut|😴 Schlafen müde|😱 Angst schreck|🤔 Denken|👶 Baby|🧒 Kind|👩 Mama frau|👨 Papa mann|👵 Oma|👴 Opa|👨‍👩‍👧 Familie|👫 Freunde|👥 Gruppe team|👑 Krone könig|🤴 Prinz|👸 Prinzessin|👮 Polizei|👩‍🚒 Feuerwehr|👩‍⚕️ Ärztin arzt|👩‍🏫 Lehrerin lehrer|👩‍🍳 Köchin koch|👷 Bauarbeiter|🕵️ Detektiv|🧙 Zauberer zwerg|🧛 Vampir|🧟 Zombie mumie|👻 Gespenst geist|🤖 Roboter|👽 Alien|🎅 Weihnachtsmann|💀 Totenkopf|🤝 Handschlag vertrag`,
  Unterwegs: `🚗 Auto|🚕 Taxi|🚌 Bus|🚂 Zug lok|🚇 U-Bahn|🚲 Fahrrad rad|🛴 Roller|🛵 Moped|🏍️ Motorrad|🚜 Traktor|🚚 Lastwagen lkw|🚑 Krankenwagen|🚒 Feuerwehrauto|✈️ Flugzeug|🚁 Hubschrauber|🚀 Rakete|🛸 Ufo|⛵ Segelboot boot|🚢 Schiff|⚓ Anker|🛶 Kanu|🚦 Ampel|🛑 Stopp stoppschild|🚧 Baustelle|⛽ Tankstelle|🌉 Brücke|🛣️ Straße autobahn|🛤️ Schiene gleis|🗺️ Karte landkarte|🧭 Kompass|🧳 Koffer|⛺ Zelt|🏰 Schloss burg|⛪ Kirche|🕌 Moschee|🏛️ Tempel säule,rom|🗼 Turm|🗽 Freiheitsstatue|🏭 Fabrik|🏥 Krankenhaus|🏦 Bank geld|🏪 Laden supermarkt|🏟️ Stadion|🏚️ Ruine|🧱 Mauer ziegel|⛲ Brunnen|🚩 Fahne flagge|🪂 Fallschirm|🎆 Feuerwerk`,
  Schule: `📖 Buch|📚 Bücher bibliothek|📓 Heft|✏️ Bleistift stift|🖊️ Kugelschreiber|🖍️ Wachsmalstift|📏 Lineal|📐 Geodreieck winkel|🧮 Abakus rechnen|💻 Laptop computer|🖥️ Bildschirm computer|⌨️ Tastatur|🖱️ Computermaus|💾 Diskette speichern|🖨️ Drucker|📡 Antenne satellit|🔬 Mikroskop|🔭 Teleskop|🧪 Reagenzglas chemie,säure|⚗️ Labor|🧬 DNA erbgut|🦠 Virus bakterie|💊 Tablette medizin|💉 Spritze impfung|⚛️ Atom|⚖️ Waage gleichung|⚙️ Zahnrad maschine|🔗 Kette verbindung|🔒 Schloss sicher|🔍 Lupe suchen|📅 Kalender tag,datum|⏳ Sanduhr zeit|⏱️ Stoppuhr|📈 Wachstum steigung,diagramm|📉 Rückgang fallen|📊 Säulendiagramm statistik|💰 Geld|🪙 Münze|💳 Kreditkarte|🛒 Einkaufswagen|📬 Briefkasten post|✉️ Brief|🔔 Glocke|📣 Megafon|💬 Sprechblase|❓ Fragezeichen|❗ Ausrufezeichen|♻️ Kreislauf recycling|🎈 Ballon|🎓 Abschluss hut|🏷️ Etikett name|🗝️ Alter-Schlüssel schlüssel|🛡️ Schild schutz|⚔️ Schwerter kampf|🏹 Bogen pfeil|💣 Bombe|📜 Urkunde gesetz|🗳️ Wahlurne wahl|🌐 Internet netz`,
};

export const SIGNS: { group: string; signs: Sign[] }[] = Object.entries(RAW).map(([group, raw]) => ({
  group,
  signs: raw.split("|").map((x) => {
    const [s, name, more] = x.split(" ");
    return { s, name: name.replace("Alter-", "Alter "), words: more?.split(",") ?? [] };
  }),
}));
const ALL = SIGNS.flatMap((g) => g.signs);
const byId = new Map(ALL.map((x) => [x.s, x]));
export const signName = (s: string) => byId.get(s)?.name ?? "";

const flat = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[^a-z]/g, "");

export function findSigns(q: string): Sign[] {
  const f = flat(q);
  if (!f) return [];
  const rank = (x: Sign) => {
    const n = flat(x.name);
    if (n === f || x.words.some((w) => flat(w) === f)) return 0;
    if (n.startsWith(f)) return 1;
    if (x.words.some((w) => flat(w).startsWith(f))) return 2;
    return n.includes(f) && f.length > 2 ? 3 : 9;
  };
  return ALL.map((x) => [rank(x), x] as const)
    .filter(([r]) => r < 9)
    .sort((a, b) => a[0] - b[0])
    .map(([, x]) => x);
}

/** How a German word sounds, after Hans Joachim Postel's "Kölner Phonetik", with vowels at the front only. */
export function sound(word: string): string {
  const w = flat(word).replace(/ph/g, "f");
  let out = "";
  for (let i = 0; i < w.length; i++) {
    const [c, before, after] = [w[i], w[i - 1] ?? "", w[i + 1] ?? ""];
    let n = "";
    if ("aeijouy".includes(c)) n = "0";
    else if ("bp".includes(c)) n = "1";
    else if ("dt".includes(c)) n = "csz".includes(after) && after ? "8" : "2";
    else if ("fvw".includes(c)) n = "3";
    else if ("gkq".includes(c)) n = "4";
    else if (c === "c") n = (i === 0 ? "ahkloqrux" : "ahkoqux").includes(after) && after && !("sz".includes(before) && before) ? "4" : "8";
    else if (c === "x") n = "ckq".includes(before) && before ? "8" : "48";
    else if (c === "l") n = "5";
    else if ("mn".includes(c)) n = "6";
    else if (c === "r") n = "7";
    else if ("sz".includes(c)) n = "8";
    out += n;
  }
  out = out.replace(/(.)\1+/g, "$1");
  return out[0] + out.slice(1).replace(/0/g, "");
}

/** Things whose name sounds like the word: a bridge for vocabulary and technical terms. */
export function alike(term: string, max = 6): Sign[] {
  const words = term.split(/[^\p{L}]+/u).filter((w) => flat(w).length > 2 && !/^(der|die|das|ein|eine|einen|the|und|von|mit|für|to|les|des)$/i.test(w));
  const found = new Map<Sign, number>();
  for (const w of words) {
    const [f, a] = [flat(w), sound(w)];
    for (const x of ALL) {
      if (x.name.includes(" ")) continue;
      const [n, b] = [flat(x.name), sound(x.name)];
      if (n === f) {
        found.set(x, 99);
        continue;
      }
      let same = 0;
      while (same < a.length && a[same] === b[same]) same++;
      let letters = 0;
      while (letters < f.length && f[letters] === n[letters]) letters++;
      // the beginning of a word is what is remembered best
      let score = same >= 2 ? same * 2 + letters * 1.5 - Math.abs(b.length - same) : letters >= 3 ? letters * 1.5 : 0;
      if (n.length >= 3 && f.includes(n)) score = Math.max(score, n.length * 2);
      if (score >= 4) found.set(x, Math.max(found.get(x) ?? 0, score));
    }
  }
  return [...found].sort((x, y) => y[1] - x[1]).slice(0, max).map(([x]) => x);
}

// ---------------------------------------------------------------- what this person uses

const KEY = "meganotes.signs.v1";
function used(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
export function remember(s: string) {
  const u = used();
  u[s] = (Number(u[s]) || 0) + 1;
  try {
    localStorage.setItem(KEY, JSON.stringify(u));
  } catch {
    /* ignore */
  }
}
/** Most used first. */
export const familiar = (): Sign[] =>
  Object.entries(used())
    .sort((a, b) => b[1] - a[1])
    .flatMap(([s]) => byId.get(s) ?? [])
    .slice(0, 16);
