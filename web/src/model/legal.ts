// The texts for whoever runs Meganotes, made from a few details. They describe what this app really
// does, in plain words; somebody who knows the law should read them once.
// Kept in step with the server: whoever stores something new there adds it here, too.

export const COUNTRIES = ["Deutschland", "Österreich", "Schweiz"] as const;
export interface Operator {
  name: string;
  street: string;
  town: string;
  country: string;
  mail: string;
  /** may be empty */
  phone: string;
}
const HEAD: Record<string, string> = { Deutschland: "Angaben gemäß § 5 DDG", Österreich: "Angaben gemäß § 5 ECG und § 25 MedienG", Schweiz: "Anbieter" };

export const imprintOf = (o: Operator) =>
  `${HEAD[o.country] ?? "Anbieter"}\n\n${o.name}\n${o.street}\n${o.town}\n${o.country}\n\nE-Mail: ${o.mail}${o.phone ? `\nTelefon: ${o.phone}` : ""}`;

/** The details back out of a text that was made from them; null if it has been changed by hand. */
export function operatorOf(imprint: string): Operator | null {
  const [, , name = "", street = "", town = "", country = "", , mail = "", phone = ""] = imprint.split("\n");
  const o = { name, street, town, country, mail: mail.replace("E-Mail: ", ""), phone: phone.replace("Telefon: ", "") };
  return imprintOf(o) === imprint ? o : null;
}

/** What still keeps the details from being published. */
export function missing(o: Operator): string | null {
  if (!/\S\s+\S/.test(o.name.trim())) return "Vor- und Nachname";
  if (!o.street.trim()) return "Straße und Hausnummer";
  if (/postfach|packstation/i.test(o.street)) return "eine Straße (Postfach und Packstation reichen nicht)";
  if (!/\d{4,5}\s+\S/.test(o.town)) return "Postleitzahl und Ort";
  if (!/^\S+@\S+\.\S+$/.test(o.mail.trim())) return "eine E-Mail-Adresse";
  return null;
}

export const privacyOf = (o: Operator, now = new Date()) => `Datenschutzerklärung für Meganotes

1. Verantwortlich
${o.name}, ${o.street}, ${o.town}, ${o.country}
E-Mail: ${o.mail}

2. Deine Hefte
Alles, was du schreibst, wird auf deinem Gerät gespeichert. Ohne dein Zutun verlässt es das Gerät nicht. Es gibt kein Benutzerkonto, und wir fragen nicht nach deinem Namen oder deiner E-Mail-Adresse.

3. Aufruf der App
Beim Laden der App und bei jeder Anfrage erhält der Server technisch notwendig deine IP-Adresse. Sie wird nur kurz im Arbeitsspeicher benutzt, um Missbrauch zu begrenzen, und von uns nicht dauerhaft gespeichert. Der Server steht in Frankfurt am Main und wird von Fly.io, Inc. (USA) betrieben. Fly.io nimmt am Datenschutzrahmen EU-USA teil (Data Privacy Framework).

4. Geräte-Abgleich, gemeinsame Hefte, Senden, Freunde und Lernräume
Wenn du diese Funktionen benutzt, werden Inhalte auf deinem Gerät verschlüsselt und so auf dem Server abgelegt. Den Schlüssel haben nur du und die Menschen, mit denen du teilst. Wir können die Inhalte nicht lesen. Gesendete und gezeigte Hefte sowie Nachrichten an Freunde werden nach 30 Tagen gelöscht. Hefte, die der Betreiber selbst zu einem Empfehlungslink legt, bleiben bis zu 1000 Tage. Unbenutzte gemeinsame Hefte werden nach etwa 400 Tagen gelöscht, unbenutzte Briefkästen nach 90 bis 400 Tagen. Der Geräte-Abgleich bleibt gespeichert, bis du ihn in den Einstellungen löschst.

Lernst du gerade, sehen deine Freunde das mit Fach und Uhr. Das kannst du unter Freunde abschalten.

Sprichst du in einem Lernraum, geht der Ton verschlüsselt direkt von Gerät zu Gerät und wird nicht gespeichert. Dabei erfahren die Geräte der anderen deine IP-Adresse. Damit sich die Geräte finden, fragt deines einen Server von Cloudflare, Inc. (USA) nach seiner eigenen IP-Adresse. Inhalte gehen dort nicht hin.

5. Benutzername
Legst du einen Benutzernamen fest, speichern wir ihn zusammen mit einem öffentlichen Schlüssel, damit Freunde dich finden. Gibst du ihn auf, bleibt er ein halbes Jahr gesperrt und wird dann gelöscht.

6. Mitteilungen
Schaltest du Mitteilungen ein, speichern wir die Adresse, die dein Browser dafür vergibt. Zugestellt werden sie über den Dienst deines Browsers, zum Beispiel von Apple oder Google. Sie enthalten keine Inhalte aus deinen Heften.

7. Empfehlungen
Kommst du über den Link einer Person, die Meganotes empfiehlt, zählen wir, wie viele Menschen über diesen Link gekommen, angefangen und geblieben sind. Gespeichert werden nur Zahlen pro Tag, keine Angaben über dich. Dein Gerät merkt sich, welcher Link es war. Von der empfehlenden Person speichern wir den Namen, unter dem der Link angelegt ist.

8. KI-Tutor
Nur wenn du den KI-Tutor benutzt, werden Bilder und Texte der betreffenden Seite an den Anbieter der KI geschickt (Anthropic, PBC, USA, oder den Anbieter, den du selbst eingestellt hast). Bitte schicke keine Angaben über andere Menschen mit.

9. Cookies und Speicher
Meganotes setzt nur Cookies, die für den Zugang nötig sind, und speichert deine Hefte und Einstellungen im Speicher deines Browsers. Es gibt keine Werbung und keine Verfolgung über andere Seiten.

10. Wenn du unter 16 bist
Frag bitte deine Eltern, bevor du etwas mit anderen teilst, den Geräte-Abgleich einschaltest oder den KI-Tutor benutzt.

11. Deine Rechte
Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch sowie auf Beschwerde bei einer Datenschutzaufsichtsbehörde. Schreib dafür an die Adresse oben. Verschlüsselte Inhalte können wir keiner Person zuordnen; du kannst sie in der App selbst löschen.

12. Rechtsgrundlagen
Wir verarbeiten die Daten, um die gewünschten Funktionen bereitzustellen (Art. 6 Abs. 1 Buchst. b DSGVO) und um den Dienst sicher zu betreiben (Art. 6 Abs. 1 Buchst. f DSGVO).

Stand: ${now.toLocaleDateString("de-DE", { month: "long", year: "numeric" })}`;
