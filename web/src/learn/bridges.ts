// Bridges to what is known already. A comparison helps most when it also says where it stops
// being true, so every one of these has both.

export interface Bridge {
  s: string;
  name: string;
  same: string;
  other: string;
}

// term | sign | name | alike | different
const RAW = `gleichung|⚖️|Waage|Was ich links tue, tue ich auch rechts.|Auf einer Waage gibt es keine negativen Gewichte.
funktion|🥤|Getränkeautomat|Zu jedem Knopf kommt genau ein Getränk.|Eine Funktion ist nie leer und kostet nichts.
variable|📦|Kiste mit Etikett|Der Name bleibt, der Inhalt kann sich ändern.|Eine Unbekannte ist fest, ich kenne sie nur noch nicht.
ableitung|🚗|Tacho|Zeigt, wie schnell sich etwas gerade ändert.|Die Ableitung gibt es nicht nur für die Zeit.
steigung|⛰️|Bergstraße|So viel hoch pro Stück nach vorn.|Eine Gerade ist überall gleich steil.
integral|🛁|Badewanne|Viele kleine Zuflüsse ergeben zusammen den Wasserstand.|Fläche unter der Achse zählt negativ.
grenzwert|🧲|Magnet|Die Werte werden immer näher herangezogen.|Er muss nie wirklich erreicht werden.
stetig|✏️|Stift, der nicht absetzt|Der Graph hat keinen Sprung.|Es gibt stetige Funktionen, die man nicht zeichnen kann.
bruch|🍕|Pizza|Unten: in wie viele Stücke. Oben: wie viele ich nehme.|Ein Bruch darf auch größer als eine ganze Pizza sein.
prozent|🍫|Tafel mit 100 Stücken|Prozent sagt, wie viele von 100.|Es gibt auch mehr als 100 %.
negative zahl|🛗|Aufzug in den Keller|Null ist das Erdgeschoss, minus geht nach unten.|Zahlen gehen ohne Ende weiter.
logarithmus|🧅|Zwiebel|Fragt, wie oft ich teilen muss, bis 1 übrig ist.|Das Ergebnis muss keine ganze Zahl sein.
exponential|🦠|Bakterien|Je mehr da sind, desto mehr kommen dazu.|Echten Bakterien geht irgendwann das Futter aus.
vektor|🏹|Pfeil|Hat eine Richtung und eine Länge.|Ein Vektor hat keinen festen Ort.
matrix|🍫|Schokoladentafel|Reihen und Spalten.|Beim Malnehmen kommt es auf die Reihenfolge an.
wahrscheinlichkeit|🎲|Würfel|Günstige Fälle geteilt durch alle.|Das geht nur so, wenn alle Fälle gleich wahrscheinlich sind.
menge|🎒|Rucksack|Es zählt nur, was drin ist.|In einer Menge ist nichts doppelt.
beweis|🕵️|Detektiv|Jeder Schritt folgt aus dem, was schon feststeht.|Es bleibt kein Rest von Zweifel.
induktion|🎳|Dominosteine|Der erste fällt, und jeder stößt den nächsten um.|Es sind unendlich viele Steine.
wurzel|🌱|Pflanze ausgraben|Sucht, woraus die Zahl entstanden ist.|Im Reellen gibt es keine Wurzel aus negativen Zahlen.
zelle|🏭|Fabrik|Jede Abteilung hat ihre Aufgabe.|Eine Zelle kann sich selbst teilen.
mitochondri|🔋|Kraftwerk|Liefert die Energie.|Sie macht Energie nutzbar, sie erzeugt keine.
zellkern|🧠|Chefbüro|Dort liegen die Baupläne.|Er denkt nicht und entscheidet nicht.
dna|📖|Kochbuch|Enthält die Rezepte für alle Eiweiße.|Fast jede Zelle hat das ganze Buch und liest nur einen Teil.
enzym|🔑|Schlüssel und Schloss|Passt nur zu einem bestimmten Stoff.|Es passt seine Form beim Binden etwas an.
herz|🫀|Pumpe|Drückt das Blut durch die Rohre.|Es sind zwei Pumpen nebeneinander.
niere|☕|Kaffeefilter|Hält zurück, was bleiben soll.|Das meiste Wasser holt sie sich wieder zurück.
immunsystem|👮|Polizei|Erkennt Fremde und merkt sich Gesichter.|Es kann sich irren, dann entsteht eine Allergie.
nerv|🔌|Stromkabel|Leitet Signale weiter.|Zwischen zwei Nervenzellen springt meist ein chemischer Stoff über.
fotosynthese|👩‍🍳|Küche|Aus Zutaten wird mit Energie Zucker.|Der Herd ist die Sonne, und Sauerstoff bleibt übrig.
osmose|🍒|Kirschen im Regen|Wasser zieht dorthin, wo mehr gelöst ist.|Es geht nur durch eine Haut, die nicht alles durchlässt.
evolution|🐕|Hundezucht|Merkmale setzen sich über Generationen durch.|Niemand wählt aus und es gibt kein Ziel.
ökosystem|🕸️|Spinnennetz|Zieht man an einem Faden, wackelt alles.|Es verändert sich ständig von selbst.
atom|🏟️|Fliege im Stadion|Der Kern ist winzig, der Rest fast leer.|Elektronen kreisen nicht auf festen Bahnen.
molekül|🧩|Bausteine|Aus wenigen Sorten entsteht sehr vieles.|Es passen nur bestimmte Teile zusammen.
ionenbindung|🧲|Magnete|Plus und Minus ziehen sich an.|Es sind elektrische Ladungen, keine magnetischen Pole.
elektronenpaarbindung|🤝|Gemeinsames Spielzeug|Beide teilen sich, was sie brauchen.|Oft zieht einer etwas stärker.
katalysator|🛤️|Tunnel durch den Berg|Der Weg wird leichter.|Er wird am Ende nicht verbraucht.
spannung|🌊|Höhe des Wasserfalls|Je höher, desto stärker drückt es.|Spannung liegt immer zwischen zwei Punkten.
strom|💧|Wasser im Rohr|Fließt, wenn Druck da ist.|Aus einem offenen Kabel läuft kein Strom heraus.
widerstand|🥤|Dünner Strohhalm|Je enger, desto weniger kommt durch.|Dabei wird Energie zu Wärme.
trägheit|🚌|Bus, der bremst|Was sich bewegt, will weiter.|Trägheit ist keine Kraft.
energie|💰|Geld|Wechselt die Form und den Besitzer.|Energie lässt sich nicht drucken.
druck|👠|Absatz auf dem Fuß|Gleiche Kraft auf weniger Fläche tut mehr weh.|In Wasser wirkt Druck nach allen Seiten.
welle|🏟️|La Ola im Stadion|Die Bewegung wandert, die Leute bleiben.|Licht braucht keine Leute, es geht auch durchs Leere.
gewaltenteilung|⚽|Fußballspiel|Regeln machen, spielen und pfeifen verschiedene Leute.|Im Staat kontrollieren sich alle drei gegenseitig.
verfassung|📜|Spielregeln|Gelten für alle, auch für die Stärksten.|Der Kern des Grundgesetzes darf nie geändert werden.
demokratie|👥|Klassensprecherwahl|Viele bestimmen, wer für sie spricht.|Eine Mehrheit darf nicht alles.
inflation|🎈|Luftballon|Alles bläht sich auf, ohne mehr zu werden.|Preise steigen nicht alle gleich schnell.
angebot|🎟️|Konzertkarten|Wenig Karten, viele Fans: Der Preis steigt.|Manches kaufen Leute auch, wenn es teurer wird.
aktie|🍰|Stück vom Kuchen|Mir gehört ein Teil vom Ganzen.|Der Kuchen kann größer oder kleiner werden.
zins|🏠|Miete|Ich zahle dafür, etwas eine Zeit lang zu benutzen.|Bei Zinseszins zahle ich Miete auf die Miete.
algorithmus|👩‍🍳|Rezept|Schritt für Schritt zum Ergebnis.|Ein Computer errät nicht, was gemeint war.
arbeitsspeicher|🪑|Schreibtisch|Was ich gerade brauche, liegt griffbereit.|Ohne Strom ist der Tisch leer.
schleife|🎠|Karussell|Dasselbe noch einmal, bis Schluss ist.|Jede Runde kann etwas anderes ausrechnen.
rekursion|🪆|Matroschka|In jeder steckt eine kleinere.|Ohne kleinste Puppe hört es nie auf.
internet|📬|Post|Päckchen mit Adresse gehen über viele Stationen.|Eine Nachricht reist in vielen Teilen auf verschiedenen Wegen.
verschlüsselung|🔒|Abgeschlossener Koffer|Jeder darf ihn tragen, öffnen kann ihn nur, wer den Schlüssel hat.|Manchmal schließt ein anderer Schlüssel zu als auf.
metapher|🌉|Brücke|Trägt eine Bedeutung an einen anderen Ort.|Das Wort „wie“ kommt dabei nicht vor.
plattentektonik|🧊|Eisschollen|Sie treiben, stoßen zusammen und schieben sich hoch.|Darunter ist kein Wasser, sondern zäher, heißer Stein.
treibhauseffekt|🧥|Decke|Sie lässt Wärme schlechter hinaus.|Ganz ohne ihn wäre die Erde gefroren.
gedächtnis|🌲|Waldweg|Je öfter ich gehe, desto breiter wird er.|Beim Erinnern verändert sich der Weg ein wenig.`;

const LIST = RAW.split("\n").map((l) => {
  const [term, s, name, same, other] = l.split("|");
  return { term, s, name, same, other };
});

const plain = (s: string) => s.toLowerCase().replace(/photo/g, "foto").replace(/oe/g, "ö").replace(/\s+/g, " ").trim();

/** The best known comparison for a term, if there is one. */
export function bridgeFor(term: string): Bridge | null {
  const t = plain(term);
  if (!t) return null;
  const words = t.split(/[^\p{L}]+/u);
  const hit =
    LIST.find((b) => t === b.term) ??
    // "die lineare Funktion", "Ableitungen", "Pflanzenzelle" …
    LIST.filter((b) => (b.term.includes(" ") ? t.includes(b.term.slice(0, -1)) : words.some((w) => w.startsWith(b.term) && w.length <= b.term.length + 3)))[0] ??
    LIST.find((b) => b.term.length >= 5 && words.some((w) => w.endsWith(b.term) && w.length > b.term.length));
  return hit ? { s: hit.s, name: hit.name, same: hit.same, other: hit.other } : null;
}
export const bridgeCount = LIST.length;
