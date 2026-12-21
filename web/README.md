# Meganotes Web

Die Web-Version von Meganotes: Notizbücher mit Apple-Pencil-Schrift, PDF-Import/-Export und KI-Tutor (Claude).

## Entwickeln

```bash
npm install
npm run dev      # Entwicklungsserver, im WLAN auch vom iPad erreichbar
npm run build    # Produktions-Build nach dist/
```

## Veröffentlichen (fly.io)

Jeder Push auf den Entwicklungs-Branch baut die App per GitHub Actions
(`.github/workflows/deploy-web.yml`) und veröffentlicht sie auf fly.io,
sobald das GitHub-Secret `FLY_API_TOKEN` hinterlegt ist.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `src/editor/engine.ts` | Zeichenfläche: Zoom/Scrollen, Stift, Radierer, Lasso, Rückgängig |
| `src/ink/` | Strichform (perfect-freehand), Vorlagen, Seiten-Rendering |
| `src/model/` | Datenmodell, IndexedDB, Einstellungen |
| `src/pdf/` | PDF-Import (pdf.js) und -Export (pdf-lib) |
| `src/tutor/` | Claude-Anbindung und Tutor-Seitenleiste |
| `src/library/` | Bibliothek mit Notizbüchern |
