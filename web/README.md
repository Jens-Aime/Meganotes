# Meganotes Web

Die Web-Version von Meganotes: Notizbücher mit Apple-Pencil-Schrift, PDF-Import/-Export und KI-Tutor (Claude).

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
