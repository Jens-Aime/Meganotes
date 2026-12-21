# Meganotes Web

Die Web-Version von Meganotes: Notizbücher mit Apple-Pencil-Schrift, PDF-Import/-Export und KI-Tutor (Claude).

## Funktionen (Version 0.2)

- Bibliothek mit Ordnern, Favoriten, Suche, Deckblättern, PDF-Import
- Stifte (Füller, Kuli, Pinsel), Textmarker, Radierer (ganz/teilweise),
  Lasso (verschieben, skalieren, färben, duplizieren), Textfelder, Bilder
- Zeichnen und halten → gerade Linie, Kreis, Rechteck, Dreieck …
- Seiten: Vorlagen, einfügen, duplizieren, verschieben, löschen
- PDF-Export, Sicherung aller Daten als JSON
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

## Veröffentlichen (fly.io)

fly.io ist direkt mit dem GitHub-Repository verbunden und baut mit
`Dockerfile` und `fly.toml` im Hauptordner. GitHub Actions
(`.github/workflows/web-build.yml`) prüft bei jedem Push, ob die App baut.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `src/editor/engine.ts` | Zeichenfläche: Zoom/Scrollen, Stift, Radierer, Lasso, Rückgängig |
| `src/ink/` | Strichform (perfect-freehand), Vorlagen, Seiten-Rendering |
| `src/model/` | Datenmodell, IndexedDB, Einstellungen |
| `src/pdf/` | PDF-Import (pdf.js) und -Export (pdf-lib) |
| `src/tutor/` | Claude-Anbindung und Tutor-Seitenleiste |
| `src/library/` | Bibliothek mit Notizbüchern |
