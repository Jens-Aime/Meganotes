# Meganotes

Handschrift-App zum Lernen für iPad und Apple Pencil, als installierbare Web-App: https://meganotes.fly.dev
Oberfläche und Gespräche auf Deutsch, Code und Kommentare auf Englisch. `PLANUNG.md` ist der ursprüngliche Plan und in Teilen überholt.

**Dieses Repository ist öffentlich.** Keine Schlüssel, Zugangscodes, persönlichen Daten oder Vertriebspläne hineinschreiben.

Zusammenarbeit: „du“, kurz und verständlich, wenig Rückfragen, so viel wie möglich selbst erledigen und prüfen. Offen sagen, was ungeprüft ist.

## Vision: Lernen mit Freunden

Ich sehe, wer gerade was lernt, frage an, ob ich dazukommen darf, und teile Notizen. Nachhilfelehrer nutzen dieselben Lernräume und Hefte wie alle anderen, keine eigene Version.

Davon gibt es heute: Freunde über Benutzername oder QR-Code, Lernräume auf Einladung (wer lernt was, Uhr gemeinsam laufen lassen, Zeichen geben), Freunde beim Lernen am Tisch sehen (auch ohne Lernraum) und fragen, ob man dazukommen darf, im Lernraum miteinander sprechen, gemeinsame Hefte live, Feed unter Freunden, Lernpakt, Lehrermodus.
Noch nicht gebaut: Video im Lernraum. Technisch dieselbe direkte Verbindung wie beim Sprechen.

## Threads

| Thread | Aufgabe | Ändert Code |
|---|---|---|
| **Bauen** | Entwickeln, testen, veröffentlichen, diese Datei aktuell halten | ja, als einziger |
| **Lernen** | Erklärt den Code und fragt den Nutzer ab | nein |
| **Vertrieb** | Texte, Influencer, Nachhilfelehrer, Zahlen | nein |

- „Lernen“ verrät keine Lösungen, auch nicht auf Nachfrage und nicht in Kommentaren oder Beispielen. Stattdessen: Rückfragen, Hinweise in kleinen Schritten, auf die Doku zeigen, Versuche des Nutzers besprechen.
- Fällt in „Lernen“ oder „Vertrieb“ eine Codeänderung an, dort nur beschreiben und an „Bauen“ geben.
- „Vertrieb“ erfindet keine Nutzerzahlen oder Bewertungen und schreibt niemanden an, ohne dass der Nutzer es freigibt.
- Ist unklar, welcher Thread das ist: nachfragen und bis dahin nichts am Code ändern.

## Offen (Stand 01.01.2027, 0.64)

Nicht nebenbei beheben, erst wenn der Nutzer es in „Bauen“ beauftragt:

1. **KI ist auf dem Server aus.** Es fehlt das fly.io-Secret `ANTHROPIC_API_KEY`. Prüfen: `/api/status` meldet `"ai":false`. Mit eigenem Schlüssel in den Einstellungen geht der Tutor.
2. **Impressum und Datenschutz sind leer.** Der Nutzer füllt sie in der App aus (Einstellungen → Impressum und Datenschutz), vor der ersten Werbung.
3. **Das KI-Tagesbudget beginnt nach einem Serverneustart bei null.** Der Server schläft bei Ruhe ein, das passiert also oft. **Übung des Nutzers: kein Thread löst das oder verrät die Lösung.** „Bauen“ prüft und veröffentlicht erst, wenn der Nutzer seine Fassung zeigt.
4. **Neue Nutzer brauchen den Zugangscode für gemeinsame Hefte und zum Senden.** Ausgenommen ist, wer über eine Einladung von jemandem mit Zugang oder einen Empfehlungslink kommt.

Nie auf einem echten iPad geprüft: Stiftgefühl, Kamera, Ton, Teilen-Menü, Mitteilungen. Echte KI-Antworten sind ebenfalls ungeprüft.

## Aufbau

- `web/`: React, TypeScript, Vite. Alles liegt zuerst auf dem Gerät (IndexedDB).
  - `src/editor/engine.ts` Zeichenfläche ohne Framework: Stift, Zoom, Lasso, Rückgängig; `Editor.tsx` alles darum herum
  - `src/ink/` Strichform, Vorlagen, Formeln, Zeichnen der Seiten
  - `src/model/` Daten und Logik. `db.ts` Speicher, `rooms.ts` gemeinsame Hefte, `spaces.ts` Lernräume, `friends.ts` Freunde, `presence.ts` wer gerade lernt und Anfragen, `talk.ts` Sprechen (`voice.ts` ist das Vorlesen), `feed.ts` Feed und Lernpakt, `partner.ts` Empfehlungslinks
  - `src/sync/` verschlüsselter Geräte-Abgleich, `src/tutor/` KI, `src/library/` Bibliothek und Lernen, `src/learn/` Lernmethoden, `src/pdf/` Import und Export
  - `src/update.ts` enthält `VERSION`; bei jeder Veröffentlichung mit Änderungen an der App erhöhen
- `server/`: Node 22 ohne Pakete, SQLite auf dem fly.io-Volume `/data`. `server.mjs` verteilt; `sync`, `room`, `share`, `box` (Freunde), `partner`, `push`. Neue Datei hier → auch ins `Dockerfile` (ein Test prüft es).

## Befehle (in `web/`)

```bash
npm ci
npm run dev                                   # Entwicklung
npm run build                                 # Typprüfung und dist/
STATIC_DIR=dist PORT=4173 INSECURE_COOKIE=1 node ../server/server.mjs   # gebaute App mit echtem Server
```

Der Server hält Dateien im Speicher: nach jedem Build neu starten.

## Tests

Zuerst `npm run build`. Browsertests brauchen das Paket `playwright` mit Chromium und WebKit.

```bash
node --test ../server/*.test.mjs tests/*.test.mjs   # Logik und Angriffe auf den Server
node tests/smoke.cjs [Adresse] [Teil des Namens]    # Bedienung, Server auf 4173 muss laufen
node tests/sync.cjs [Teil des Namens]               # mehrere Geräte, startet eigenen Server
BROWSER=webkit node tests/smoke.cjs                 # Safaris Engine, zählt für das iPad
node tests/rundgang.cjs <Ordner>                    # Bild von jedem Bereich, meldet Sichtbares
BOOK=1 node tests/zufall.cjs 1 45                   # 45 Sekunden zufälliges Tippen
```

Jede Fehlerbehebung bekommt einen Test. Tests nie überspringen oder abschwächen, um grün zu werden. Bei sichtbaren Änderungen die Bilder ansehen: quer, hoch, dunkel, Handy.

## Veröffentlichung

- Nur `main` wird veröffentlicht. `web-build.yml` baut, testet in Chromium und WebKit und bringt es dann auf fly.io.
- Arbeiten auf einem eigenen Branch, dann Pull Request nach `main`. Dort laufen alle Tests, ohne Veröffentlichung. Zusammenführen, wenn alles grün ist und der Nutzer es möchte.
- Ein neuer Push bricht einen laufenden Durchgang ab: warten, bis der vorige fertig ist (rund 7 Minuten).
- Danach live prüfen: `/api/status` nennt unter `app` die ausgelieferte Datei, vergleichen mit `dist/assets/index-*.js`.
- Das GitHub-Secret `FLY_API_TOKEN` ist hinterlegt. Schlüssel gehören nur in GitHub- oder fly.io-Secrets, nie in den Chat.

## Entscheidungen und Gründe

- **Web-App statt App Store:** kein Mac, keine Apple-Gebühr. Die native App bleibt ein späteres Ziel.
- **Ende-zu-Ende verschlüsselt, keine Konten:** Der Server kennt nur Nummern und Pakete. Benutzernamen dienen nur dem Finden.
- **Kein öffentlicher Feed, keine offenen Lernräume, keine Videos:** Auch Kinder nutzen die App. Was vorher nötig wäre, steht am Ende von `PLANUNG.md`.
- **Genau eine Maschine auf fly.io:** Die Daten liegen auf einem Volume. 256 MB, höchstens 400 offene Live-Verbindungen, nie mit großem Ansturm getestet.
- **Server ohne Pakete:** kleiner, weniger Angriffsfläche. Strenge CSP: keine Inline-Skripte.
- **Eigener KI-Schlüssel oder Server-Schlüssel:** Anmeldung mit einem claude.ai-Konto ist für fremde Apps nicht möglich.
- **Oberfläche:** keine erklärenden Hinweissätze, wenige Werkzeuge in der Leiste, Fenster schließen nur über Abbrechen oder Fertig, auch für Kinder einfach. Nur Ordner, keine Module. Die nächste leere Seite wartet immer schon. Die Seitenanzeige zählt sie mit („1 / 3“), die Gesamtzahl ändert sich also nie durch Blättern.
- **Freunde sehen, wer lernt:** wer in einem Lernraum sitzt oder die Lernuhr laufen hat, mit Fach und Uhr, nur für Freunde, ohne Namen des Raums, unter „Freunde“ abschaltbar. Ein Nein bleibt still, der andere erfährt es nicht.
- **Sprechen geht direkt von Gerät zu Gerät (WebRTC):** kostet nichts und läuft nicht über unseren Server. Höchstens 6 Leute. Ein STUN-Server von Cloudflare sagt dem Gerät seine IP-Adresse. Ohne TURN-Server klappt es in manchen Netzen nicht, etwa Mobilfunk oder Schule. Nie auf echten Geräten geprüft.
- **Die Kamera geht erst an, wenn jemand auf „QR-Code scannen“ tippt.** Benutzernamen gehen immer ohne sie.
- **Lernräume ohne Zugangscode:** Solche Räume fassen nur ihren Namen (16 KB), sind in der Zahl begrenzt und schalten nichts anderes frei. So kann niemand Fremdes den Speicher füllen.
- **Empfehlungslinks zählen nur Summen pro Tag:** keine Verfolgung einzelner Menschen. Die Zahlen sind deshalb fälschbar.

## Fehler, die wir schon hatten

- **IndexedDB:** nie `tx.commit()` von Hand. `track.ts` hängt an jeder Transaktion und merkt Änderungen für den Abgleich vor.
- **Abgleich:** Antwort des Servers verloren, zwei Fenster offen, gleichzeitig gelöscht und bearbeitet: Hier gingen Striche verloren. Änderung schlägt Löschung. Nach Eingriffen `sync.cjs` ganz laufen lassen.
- **Safari ist anders als Chrome:** `aspect-ratio` in Rastern sprengt Spalten, keine automatische Silbentrennung (`ui/syllables.ts`), Dateinamen ohne Leerzeichen, Speicher nur in einem Profil auf der Platte.
- **Stift reagiert nicht, solange die Hand aufliegt** (vom Nutzer gemeldet, auf dem iPad nicht nachgestellt): Safari hält eine ruhende Hand neben dem Blatt wohl für einen langen Druck, oder meldet den Stift nur als Berührung. `guard` und `missedPen` in `engine.ts` fangen beides ab. Hilft das nicht: Einstellungen, ganz unten, „Stift-Protokoll kopieren“. „verpasst“, „ohne Anfang“ und „Hand daneben“ zeigen, was gegriffen hat. Zwei Protokolle mit 0.63 zeigen den Rest: Solange Safari eine Berührung der Hand meldet (schmal, rund 42 px, also nicht als Handballen erkannt), kommt vom Stift gar nichts an, weder Zeiger noch Berührung. Safari nimmt wohl immer nur eins von beiden an. Das kann eine Webseite nicht auffangen, eine native App vermutlich schon.
- **Alte Fassung getestet:** Bei einem Typfehler bleibt das alte `dist/` stehen, und der Server liefert Altes aus dem Speicher.
- **Zeitgeber, die immer neu gestellt werden:** Meldungen an Freunde kamen nie an, weil jedes Ereignis die Wartezeit neu begann. Der frühere Termin muss gelten.
- **Tests, die mit der Uhr wetten:** auf einen Zustand warten, nicht auf Millisekunden. Im gemeinsamen Testserver braucht jeder Test eigene Benutzernamen.
- **Neues auf der offenen Seite „Freunde“** kommt alle 5 Sekunden an und gilt dann als gesehen. Tests, die den Punkt erwarten, müssen vorher woanders sein.
- **Einladung schneller als das Heft:** Der Raum steht sofort, das Heft folgt erst. Wer den Link gleich öffnete, las „gibt es nicht mehr“. `peekRoom` wartet jetzt darauf.
- **Zwei eigene Geräte, ein Briefkasten:** Nimmt ein Freund etwas zurück, reicht Löschen nicht. Das andere Gerät hat es vielleicht gerade erst gefunden, und Änderung schlägt Löschung. Deshalb bleibt ein Vermerk (`kind: "gone"`).
- **Der Lerntag beginnt um 4 Uhr:** Ein Test mit „25 Minuten früher“ scheiterte jede Nacht zwischen 4:00 und 4:25 Uhr.
- **„Lesbar auf dem Server“:** Nach Wörtern mit drei Buchstaben nicht suchen, die stehen zufällig auch in verschlüsselten Daten.
- **Verbindungen in Tests:** Antworten von `fetch` aufheben. Wirft Node sie weg, schließt es die Verbindung irgendwann, und Zählungen stimmen nicht mehr.
- **Knöpfe unter anderem:** Meldungen und Leisten lagen über Knöpfen, lange Titel brachen um. `rundgang.cjs` findet das.
- **Aktuelle Seite:** Sie wurde allein aus der Lage auf dem Bildschirm geschätzt und sprang um, sobald sich die Breite änderte oder mehrere Seiten hineinpassten. `stay` in `engine.ts` merkt sich die angesteuerte Seite, bis jemand scrollt.
- **Escape und Tasten:** Jedes Fenster hörte für sich, also gingen mehrere zugleich zu, und Löschen wirkte auf das Blatt darunter. Neue Fenster nehmen `useEscape` aus `ui/Menu.tsx`.
- **CSS:** `--muted` gibt es nicht, es heißt `--text-2`.
