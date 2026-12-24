# Meganotes Web

Die Web-Version von Meganotes: Notizbücher mit Apple-Pencil-Schrift, PDF-Import/-Export und KI-Tutor (Claude).

## Funktionen (Version 0.7)

- Bibliothek mit Ordnern, Favoriten, Suche, Deckblättern, PDF-Import
- Stifte (Füller, Kuli, Pinsel), Textmarker, Radierer (ganz/teilweise),
  Lasso (verschieben, skalieren, drehen, färben, duplizieren), Textfelder, Bilder
- Gestrichelte und gepunktete Linien, Durchkritzeln und Halten löscht
- Elemente: Achsenkreuz, Körper, Tabellen, Haftnotizen und eigene
- Tabs für offene Hefte, Lesemodus, Seitenübersicht mit Mehrfachauswahl
- PDF-Gliederung und Links in PDFs
- Tonaufnahme, bei der die Schrift beim Abspielen mitläuft
- Karteikarten mit wachsenden Abständen, auch vom Tutor erstellt
- 32 Vorlagen (kariert mit Rand, Millimeterpapier, Stundenplan …), Formate
  von A5 bis A3, hoch und quer
- Eigene Farben und Strichstärken, gerader Marker, Abdeckband zum Abfragen
- Kopieren und Einsetzen zwischen Seiten und Heften, Lesezeichen,
  Finger-Tipps für rückgängig/wiederholen
- Zeichnen und halten → gerade Linie, Kreis, Rechteck, Dreieck …, danach an Griffen ziehen
- Seiten: Vorlagen, einfügen, duplizieren, verschieben, löschen
- Mehrere PDFs auf einmal importieren, PDF-Seiten in ein Heft einfügen
- Suche in Titeln, PDF-Text, getipptem Text und Handschrift (von der KI gelesen)
- Handschrift in Text umwandeln (KI)
- Verschlüsselter Abgleich zwischen mehreren Geräten
- Papierkorb (30 Tage), Export als PDF oder Bild, Sicherung aller Daten in einer Datei
- KI-Tutor (Claude oder offene Modelle über OpenRouter):
  Seite prüfen mit Markierungen, Chat, Lasso-Auswahl erklären,
  Werkzeuge im Notizbuch (Seiten ansehen, schreiben, anlegen, markieren),
  Live-Tutor, der beim Schreiben mitliest

## Entwickeln

```bash
npm install
npm run dev      # Entwicklungsserver, im WLAN auch vom iPad erreichbar
npm run build    # Produktions-Build nach dist/
```

## Testen

```bash
npm run build && npx vite preview --port 4173
node tests/smoke.cjs    # braucht das Paket "playwright"
node tests/sync.cjs     # mehrere Geräte, startet seinen eigenen Server
```

## Veröffentlichen (fly.io)

Nur der Branch `main` wird veröffentlicht: GitHub Actions (`.github/workflows/web-build.yml`)
baut und testet ihn und bringt ihn bei Erfolg auf fly.io. Pull Requests werden nur getestet.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `src/editor/engine.ts` | Zeichenfläche: Zoom/Scrollen, Stift, Radierer, Lasso, Rückgängig |
| `src/ink/` | Strichform (`stroke.ts`), Vorlagen (`templates.ts`), Seiten-Rendering |
| `src/model/` | Datenmodell, IndexedDB, Einstellungen |
| `src/pdf/` | PDF-Import (pdf.js) und -Export (pdf-lib) |
| `src/tutor/` | Claude-Anbindung und Tutor-Seitenleiste |
| `src/sync/` | Geräte-Abgleich: Änderungen merken, verschlüsseln, zusammenführen |
| `src/library/` | Bibliothek mit Notizbüchern |

## Eingebaute KI

`server/server.mjs` liefert die App aus und reicht Anfragen an Claude weiter. Der
Schlüssel liegt nur als Secret auf dem Server (fly.io → App → Secrets):

- `ANTHROPIC_API_KEY`: Schlüssel von platform.claude.com
- `APP_CODE`: selbst gewählter Zugangscode, mindestens 12 Zeichen
- `AI_DAILY_LIMIT_USD` (optional): Tagesbremse, Standard 3. Sie beginnt nach einem
  Neustart des Servers von vorn. Die feste Grenze gehört in die Claude Console.

Lokal mit KI starten: `STATIC_DIR=web/dist INSECURE_COOKIE=1 node server/server.mjs`
(Secrets als Umgebungsvariablen). Angriffstests: `node --test server/server.test.mjs`.

## Geräte-Abgleich

Jede Änderung wird zusammen mit dem Speichern vorgemerkt (`src/sync/track.ts`), auf dem
Gerät verschlüsselt (AES-256-GCM, Schlüssel aus dem Geräte-Code) und in Paketen ohne
lesbaren Namen übertragen. `server/sync.mjs` legt sie auf dem fly.io-Volume `data` ab und
lehnt Änderungen ab, die auf einem alten Stand beruhen. Dann führt das Gerät beide Stände
zusammen (`src/sync/merge.ts`): Striche und Seiten einzeln, eine Änderung schlägt eine
Löschung. Nötig sind `APP_CODE` und genau eine Maschine. Ohne Geräte-Code sind die Daten
auf dem Server unlesbar.
