# Meganotes Web

Die Web-Version von Meganotes: Notizbücher mit Apple-Pencil-Schrift, PDF-Import/-Export und KI-Tutor (Claude).

## Funktionen (Version 0.3)

- Bibliothek mit Ordnern, Favoriten, Suche, Deckblättern, PDF-Import
- Stifte (Füller, Kuli, Pinsel), Textmarker, Radierer (ganz/teilweise),
  Lasso (verschieben, skalieren, färben, duplizieren), Textfelder, Bilder
- Zeichnen und halten → gerade Linie, Kreis, Rechteck, Dreieck …
- Seiten: Vorlagen, einfügen, duplizieren, verschieben, löschen
- Mehrere PDFs auf einmal importieren, PDF-Seiten in ein Heft einfügen
- Suche in Titeln, PDF-Text und getipptem Text (keine Handschrift)
- Papierkorb (30 Tage), PDF-Export, Sicherung aller Daten in einer Datei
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
```

## Veröffentlichen (fly.io)

Jeder Push wird von GitHub Actions (`.github/workflows/web-build.yml`) gebaut,
im Browser getestet und nur bei Erfolg auf fly.io veröffentlicht.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `src/editor/engine.ts` | Zeichenfläche: Zoom/Scrollen, Stift, Radierer, Lasso, Rückgängig |
| `src/ink/` | Strichform (perfect-freehand), Vorlagen, Seiten-Rendering |
| `src/model/` | Datenmodell, IndexedDB, Einstellungen |
| `src/pdf/` | PDF-Import (pdf.js) und -Export (pdf-lib) |
| `src/tutor/` | Claude-Anbindung und Tutor-Seitenleiste |
| `src/library/` | Bibliothek mit Notizbüchern |
