# Meganotes – Projektplanung

> Ursprünglicher Plan. Was heute gilt (Aufbau, Entscheidungen, Vision, Offenes), steht in [CLAUDE.md](CLAUDE.md).

> Stand: 06.11.2026 · Status: **Planung, noch kein Code**
> Arbeitstitel: „Meganode“ / „Meganotes“ (siehe Abschnitt 10 zum Namen)

---

## 1. Die Idee in einem Satz

Eine iPad-Notiz-App mit dem Funktionsumfang von GoodNotes **plus** einem eingebauten KI-Tutor, der beim Schreiben mitliest, das Geschriebene überprüft (Rechnungen, Lösungswege, Rechtschreibung, Fakten) und den Nutzer gezielt anleitet, statt ihm nur die Lösung zu geben.

---

## 2. Ist das sinnvoll? (Markt & Nutzen)

### Konkurrenz

| App | Stärke | KI heute |
|---|---|---|
| GoodNotes 6 | Marktführer, sehr ausgereift | KI-Assistent, Rechtschreibprüfung für Handschrift, Mathe-Hilfe |
| Notability | Audio-Aufnahme synchron zu Notizen | Zusammenfassungen |
| Noteshelf, CollaNote | Günstig/kostenlos | wenig |
| Nebo (MyScript) | Beste Handschrifterkennung, Mathe | Erkennung, keine Tutor-Funktion |
| Apple Notizen (Math Notes) | Kostenlos, systemweit; rechnet handschriftliche Gleichungen | rechnet nur, erklärt nicht |

### Wo Meganotes anders sein kann

GoodNotes **nachzubauen** ist kein Verkaufsargument: das gibt es schon, und es ist ausgereift. Der eigentliche Mehrwert ist der **Tutor-Modus**:

1. **Live mitlesen:** Die KI sieht, was auf der Seite entsteht (z. B. jede Umformungszeile einer Gleichung).
2. **Schritt für Schritt prüfen:** Sie markiert den *ersten* falschen Schritt direkt auf der Seite, statt das Endergebnis zu bewerten.
3. **Anleiten statt vorsagen:** Sie gibt einen Hinweis („Schau dir das Vorzeichen in Zeile 3 an“), keine fertige Lösung (einstellbar).
4. **Übungsmodus:** Die KI stellt Aufgaben, der Nutzer löst sie handschriftlich, die KI korrigiert.

**Zielgruppe:** Schüler (Oberstufe), Studierende (MINT), Sprachenlernende, Nachhilfe.

**Ehrliches Fazit:** Als Lern-App mit starkem Tutor-Fokus ist die Idee sinnvoll und hat Marktchancen. Als „GoodNotes-Klon mit Chatbot“ eher nicht, weil GoodNotes und Apple selbst KI-Funktionen nachrüsten. Deshalb sollte der **Tutor zuerst** stimmen. Volle GoodNotes-Parität kommt danach Schritt für Schritt.

---

## 3. Plattform & Programmiersprache

### Entscheidung: **Native iPad-App in Swift**

| Option | Bewertung |
|---|---|
| **Swift + SwiftUI + PencilKit** ✅ | Beste Apple-Pencil-Latenz (Pencil-Prediction, Druck, Neigung, Scribble, Doppeltipp/Squeeze), direkter Zugriff auf PDFKit, Vision (Texterkennung), CloudKit. So bauen GoodNotes und Notability. |
| Flutter / React Native | Plattformübergreifend, aber die Stiftlatenz ist spürbar schlechter. PDF und Ink brauchen sowieso nativen Code. Für eine Handschrift-App ungeeignet. |
| Web (PWA) | Keine echte Pencil-Unterstützung, kein Offline-Komfort. Ausgeschlossen. |

**Später** sind Mac (gleicher Code über Mac Catalyst bzw. SwiftUI) und iPhone fast kostenlos. Android/Windows würden einen zweiten Client bedeuten (Kotlin bzw. C#) und kommen frühestens in einer späten Phase.

### Technologie-Stack

| Bereich | Technologie |
|---|---|
| App-Sprache | Swift 6, SwiftUI (UI), UIKit dort, wo nötig (Canvas, Gesten) |
| Zeichnen / Ink | **PencilKit** fürs MVP, hinter einer eigenen Abstraktion (`InkEngine`). Später optional eine eigene **Metal**-Render-Engine für eigene Pinsel. |
| PDF | PDFKit (Import, Anzeige, Export) |
| Handschrifterkennung (offline) | Apple **Vision** (`VNRecognizeTextRequest`), auf dem Gerät, kostenlos, für Suche & Vorverarbeitung |
| KI-Prüfung | Claude-API mit Bildeingabe (Seitenausschnitt als Bild + erkannter Text), über eigenen Backend-Proxy |
| Lokale Daten | SwiftData (Bibliothek/Index) + eigenes Dokumentformat (siehe 5.2) |
| Sync | **CloudKit** (iCloud): kostenlos für Nutzer und Entwickler, kein eigener Sync-Server nötig |
| Backend (nur KI) | TypeScript auf Serverless (z. B. Cloudflare Workers): API-Schlüssel-Schutz, Nutzerkontingente, Abo-Prüfung |
| Abos / Käufe | StoreKit 2 |
| Tests | Swift Testing / XCTest, UI-Tests mit XCUITest |
| CI | Xcode Cloud oder GitHub Actions (macOS-Runner) |

> ⚠️ **Wichtig für die Entwicklung:** iOS-Apps lassen sich nur auf einem **Mac mit Xcode** bauen und testen. Dazu brauchst du ein **iPad mit Apple Pencil** zum echten Testen und einen **Apple-Developer-Account** (99 $/Jahr).

---

## 4. Funktionsumfang

### 4.1 GoodNotes-Funktionen (Parität), priorisiert

**P0 = MVP · P1 = Version 1.0 · P2 = später**

| Bereich | Funktion | Prio |
|---|---|---|
| Bibliothek | Notizbücher, Ordner, Umbenennen, Löschen, Papierkorb | P0 |
| | Favoriten, Sortierung, Suche nach Titel | P1 |
| | Deckblätter (Cover) | P1 |
| Seiten | Vorlagen: leer, liniert, kariert, gepunktet | P0 |
| | Cornell, Planer, eigene Vorlagen als PDF | P1 |
| | Seiten hinzufügen/löschen/verschieben/duplizieren, Seitenübersicht | P0 |
| | Endlos-Scrollen vertikal/horizontal | P1 |
| Stifte | Füller, Kugelschreiber, Pinselstift; Farbe & Stärke; Druck | P0 |
| | Textmarker (hinter der Schrift), gerader Textmarker | P0 |
| | Radierer (Strich, Pixel/Teil), Rückgängig/Wiederholen | P0 |
| | Formen-Werkzeug (automatisches Begradigen von Linien/Kreisen) | P1 |
| | Laserpointer (Präsentation) | P2 |
| Lasso | Auswählen, Verschieben, Skalieren, Drehen, Farbe ändern, Kopieren | P0 |
| | Handschrift → Text umwandeln | P1 |
| Objekte | Textfelder | P0 |
| | Bilder einfügen/zuschneiden | P1 |
| | Sticker/Elemente-Bibliothek | P2 |
| PDF | PDF importieren und beschriften | P0 |
| | Export als PDF (mit/ohne Annotationen) | P0 |
| | Bild-Export, Teilen-Menü | P1 |
| | Word/PowerPoint importieren (über Konvertierung) | P2 |
| Navigation | Gliederung, Lesezeichen, Hyperlinks zwischen Seiten | P1 |
| | Tabs (mehrere Dokumente offen), Split View | P1 |
| Suche | Suche in Handschrift (OCR) und PDF-Text | P1 |
| Weiteres | Zoom-Fenster zum Schreiben | P1 |
| | Dokumentenscanner (Kamera) | P1 |
| | Audioaufnahme synchron zur Notiz | P2 |
| | Karteikarten / Lernsets | P1 (passt zum Tutor!) |
| | iCloud-Sync zwischen Geräten | P1 |
| | Gemeinsames Bearbeiten in Echtzeit | P2 (sehr aufwendig) |
| | App-Sperre (Face ID) | P2 |
| | Mac-App | P2 |

### 4.2 KI-Funktionen (das Alleinstellungsmerkmal)

| Funktion | Beschreibung | Prio |
|---|---|---|
| **Seite prüfen** | Button bzw. Lasso-Auswahl → KI prüft die Auswahl und markiert Fehler auf der Seite | P0 |
| **Tutor-Seitenleiste** | Chat-Panel neben der Seite; die KI kennt den Seiteninhalt | P0 |
| **Live-Tutor-Modus** | Nach jeder Schreibpause (~1,5 s) wird der neue Bereich geprüft. Die KI meldet sich nur bei Fehlern (dezenter Punkt am Rand). | P1 |
| **Hinweis-Stufen** | 1: „Hier stimmt was nicht“ → 2: Hinweis → 3: Erklärung → 4: Lösung | P1 |
| **Übungsmodus** | Die KI erzeugt eine Aufgabe auf der Seite; der Nutzer löst sie handschriftlich; Bewertung | P1 |
| **Erklär mir das** | Etwas einkreisen → Erklärung | P1 |
| Rechtschreibung & Grammatik in Handschrift | Unterstreichung wie in Word | P1 |
| Zusammenfassen / Karteikarten erzeugen | Aus Notizen automatisch Lernkarten | P2 |
| Fächer-Modi | Mathe, Physik, Chemie (Formeln), Sprachen (Vokabeln/Grammatik), Geschichte (Fakten) | P1–P2 |
| Lehrer-/Eltern-Einstellungen | „Keine Lösungen verraten“, Fachauswahl, Nutzungszeit | P2 |

---

## 5. Architektur

### 5.1 Überblick

```
┌───────────────────────── iPad-App (Swift) ─────────────────────────┐
│                                                                    │
│  UI (SwiftUI)                                                      │
│   ├─ Bibliothek   ├─ Editor/Canvas   ├─ Tutor-Panel   ├─ Settings  │
│                                                                    │
│  Feature-Module                                                    │
│   ├─ InkEngine (PencilKit-Adapter, später Metal)                   │
│   ├─ PageModel (Ebenen: Hintergrund/PDF, Ink, Objekte)             │
│   ├─ PDFService (Import/Export)                                    │
│   ├─ RecognitionService (Vision-OCR, auf dem Gerät)                │
│   ├─ TutorEngine  ──► Region erkennen → Bild+Text → Backend       │
│   │                   ◄── Strukturierte Antwort → Overlay          │
│   ├─ Persistence (SwiftData-Index + Dokumentpakete)                │
│   └─ SyncService (CloudKit)                                        │
└──────────────────────────────┬─────────────────────────────────────┘
                               │ HTTPS (nur KI-Anfragen)
                    ┌──────────▼───────────┐
                    │  KI-Backend (TS)     │  Auth, Kontingente,
                    │  Serverless          │  Abo-Check, Prompts,
                    └──────────┬───────────┘  Logging ohne Inhalte
                               │
                         ┌─────▼─────┐
                         │ Claude-API│
                         └───────────┘
```

### 5.2 Dokumentformat

Jedes Notizbuch wird ein Paket (`.meganote`, intern ein Ordner):

```
Notizbuch.meganote/
├─ manifest.json        # Version, Titel, Seitenreihenfolge, Vorlagen
├─ pages/
│  ├─ <page-id>.ink     # Striche (binär, z. B. PKDrawing-Daten oder eigenes Format)
│  └─ <page-id>.json    # Objekte: Textfelder, Bilder, Links, KI-Markierungen
├─ assets/              # Bilder, importierte PDFs
└─ index/               # OCR-Ergebnisse für die Suche (regenerierbar)
```

**Warum ein eigenes Format:** Es ist versionierbar, sync-freundlich (Seiten einzeln synchronisieren) und unabhängig von PencilKit, falls später eine eigene Ink-Engine kommt.

### 5.3 Wie der KI-Tutor technisch funktioniert

1. **Schreiben erkennen:** Die InkEngine meldet neue Striche mit Begrenzungsrahmen.
2. **Pause abwarten:** Debounce von etwa 1,5 s ohne neue Striche.
3. **Region bestimmen:** Neue Striche werden zu einer Zeile oder einem Block gruppiert, plus Kontext darüber (vorherige Rechenschritte).
4. **Vorverarbeitung auf dem Gerät:** Region als Bild rendern und Vision-OCR laufen lassen. Ist nichts Sinnvolles erkennbar oder hat sich nichts Inhaltliches geändert, wird **nichts gesendet**. Das spart Kosten.
5. **Anfrage ans Backend:** Bild + OCR-Text + Fach-Modus + Hinweis-Stufe + bisheriger Verlauf der Seite.
6. **Strukturierte Antwort** (JSON per Tool-Use/Structured Output), zum Beispiel:
   ```json
   { "status": "error",
     "line": 3,
     "bbox": [120, 340, 410, 380],
     "kind": "sign_error",
     "hint": "Prüf das Vorzeichen, wenn du −3 auf die andere Seite bringst.",
     "explanation": "...",
     "confidence": 0.86 }
   ```
7. **Overlay:** Die App zeichnet die Markierung an die richtige Stelle (eigene Ebene, nicht in die Tinte). Ein Tipp darauf öffnet Hinweis oder Erklärung.
8. **Unsicherheit:** Liegt die Konfidenz unter einem Schwellwert, wird nichts markiert oder nur nachgefragt („Meinst du 5x oder Sx?“). **Falsche Fehlermeldungen sind schlimmer als keine.**

**Modellwahl:** Live-Prüfung mit einem schnellen, günstigen Modell (z. B. `claude-haiku-5-5`), tiefe Erklärungen und Übungsaufgaben mit einem stärkeren Modell (z. B. `claude-sonnet-5-5`). Prompt Caching für System-Prompts und Seitenkontext senkt die Kosten.

### 5.4 Warum ein Backend nötig ist

- Der API-Schlüssel darf **nie** in der App stecken.
- Kontingente pro Nutzer (Kostenkontrolle), Abo-Prüfung
- Prompts lassen sich ohne App-Update verbessern.
- Datenschutz: Inhalte werden nicht gespeichert, nur Metriken.

---

## 6. Aufwand (ehrliche Einschätzung)

GoodNotes wird seit über 10 Jahren von einem großen Team entwickelt. **Volle Parität ist ein Mehrjahresprojekt.** Deshalb arbeiten wir in Phasen. Die Schätzungen gelten für **eine Person in Vollzeit mit Swift-Erfahrung**. Ohne Swift-Erfahrung kommen etwa 2–3 Monate Einarbeitung dazu, in Teilzeit verdoppelt bis verdreifacht sich alles.

| Phase | Inhalt | Dauer |
|---|---|---|
| **0 – Prototyp** | Leere Seite, Stift, Radierer, „Seite prüfen“-Button mit KI → Markierung auf der Seite. *Ziel: Funktioniert der Tutor-Gedanke überhaupt?* | 3–4 Wochen |
| **1 – MVP** | Alle P0-Funktionen: Bibliothek, Vorlagen, Stifte, Lasso, Textfelder, PDF-Import/Export, Tutor-Panel, Seite prüfen, Backend, Abo | 3–4 Monate |
| **2 – Version 1.0** | P1: Live-Tutor, Hinweis-Stufen, Übungsmodus, OCR-Suche, iCloud-Sync, Formen, Bilder, Gliederung, Tabs, Scanner, Karteikarten | +4–6 Monate |
| **3 – Ausbau** | P2: Audio, Mac-App, Sticker, Echtzeit-Kollaboration, Eltern-/Lehrer-Modus, eigene Ink-Engine | +6–12 Monate |

**Bis zum App-Store-Start (MVP):** ca. 4–5 Monate · **Bis „fühlt sich an wie GoodNotes + Tutor“:** ca. 1 bis 1,5 Jahre

### Die schwierigsten Teile

1. **Zuverlässige KI-Prüfung von Handschrift**, besonders Mathe-Notation. Das entscheidet über das ganze Produkt, deshalb kommt sie zuerst in den Prototyp.
2. **Ink-Gefühl** (Latenz, Glättung). Mit PencilKit lösbar, eine eigene Engine wäre sehr aufwendig.
3. **Sync ohne Datenverlust** (Konflikte bei gleichzeitiger Bearbeitung auf zwei Geräten)
4. **Echtzeit-Kollaboration**: eigene Server-Infrastruktur und CRDTs, sehr aufwendig, deshalb bewusst spät

---

## 7. Kosten & Geschäftsmodell

### Laufende Kosten

| Posten | Kosten |
|---|---|
| Apple Developer Program | 99 $/Jahr |
| Mac + iPad + Apple Pencil | einmalig (falls nicht vorhanden) |
| Backend (Serverless) | anfangs ~0–20 €/Monat |
| Sync (CloudKit) | für normale Nutzung kostenlos |
| **KI-API** | **größter variabler Posten**: pro Prüfung ein Bild plus einige hundert Tokens. Genaue Preise prüfen wir in Phase 0 mit echten Messungen. |

### Kostenkontrolle für die KI

- Vorfilterung auf dem Gerät: nur senden, wenn sich inhaltlich etwas geändert hat
- Nur den **Ausschnitt** schicken, nicht die ganze Seite; Bilder verkleinern
- Günstiges Modell für den Live-Modus, starkes nur auf Anfrage
- Prompt Caching
- Tageskontingent im Gratis-Tarif

### Geschäftsmodell (Vorschlag)

- **Gratis:** Notiz-App mit Basisfunktionen, z. B. 3 Notizbücher und wenige KI-Prüfungen pro Tag
- **Pro (Abo, ca. 4–8 €/Monat):** unbegrenzte Notizbücher, Live-Tutor, Übungsmodus, mehr KI-Kontingent
- **Optional:** Schul- oder Familienlizenzen

Ein Abo ist hier nötig, weil die KI laufend Geld kostet. Ein Einmalkauf allein würde das nicht tragen.

---

## 8. Datenschutz & Recht

- **DSGVO:** Inhalte gehen an einen KI-Anbieter, das muss klar in der Datenschutzerklärung stehen und vorher eingewilligt werden. Mit dem Anbieter wird ein Auftragsverarbeitungsvertrag geschlossen. Das Backend speichert keine Inhalte.
- **Minderjährige:** In Deutschland braucht es unter 16 Jahren die Zustimmung der Eltern zur Datenverarbeitung. Bei Kindern gelten außerdem strengere App-Store-Regeln (Kids Category). Darauf achten wir früh.
- **KI-Modus abschaltbar**, und die App funktioniert vollständig offline ohne KI.
- **Namensrecht:** Den Namen vor dem Start auf Marken prüfen (DPMA/EUIPO) und im App Store suchen.
- **Keine Kopie von GoodNotes:** gleiche *Funktionen* ja, aber eigenes Design, eigene Icons und Vorlagen, keine übernommenen Grafiken oder Texte.

---

## 9. Risiken

| Risiko | Wahrscheinlichkeit | Gegenmaßnahme |
|---|---|---|
| KI erkennt Handschrift oder Mathe falsch und meldet falsche Fehler | hoch | Konfidenz-Schwelle, Rückfragen statt Behauptungen, Prototyp zuerst |
| Apple oder GoodNotes bauen denselben Tutor | mittel | Schnell sein, Fokus auf Pädagogik (Hinweis-Stufen, Übungsmodus, Fächer) |
| KI-Kosten höher als die Einnahmen | mittel | Vorfilter, Kontingente, Messungen in Phase 0 |
| Umfang zu groß, Projekt wird nie fertig | hoch | Strikte Phasen, MVP ohne Parität veröffentlichen |
| Datenverlust durch Sync-Fehler | mittel | Lokale Versionen/Backups, Sync erst in Phase 2 und gut getestet |

---

## 10. Name

- **„Meganotes“** ist klarer als „Meganode“: „Node“ klingt nach Programmierung (Node.js), „Notes“ sagt sofort, worum es geht. Das Repository heißt bereits so.
- Alternativ mit Tutor-Bezug: „Meganotes Tutor“, „NoteMentor“, „Inkwise“. Vor der Entscheidung auf Marken prüfen.

---

## 11. Repository-Struktur (geplant)

```
Meganotes/
├─ PLANUNG.md                 # dieses Dokument
├─ App/                       # Xcode-Projekt (iPad-App)
│  ├─ Meganotes/              # App-Target, SwiftUI-Views
│  └─ Packages/               # Swift Packages (Module)
│     ├─ InkEngine/
│     ├─ DocumentModel/
│     ├─ PDFService/
│     ├─ Recognition/
│     ├─ TutorEngine/
│     └─ Sync/
├─ Backend/                   # TypeScript, KI-Proxy
└─ docs/                      # Architektur-Entscheidungen, Prompts
```

---

## 12. Nächste Schritte

1. **Offene Fragen klären** (siehe unten)
2. **Phase 0 – Prototyp:** Canvas + „Seite prüfen“ mit echter KI, an echten handschriftlichen Matheaufgaben testen
3. Ergebnisse auswerten: Erkennungsqualität, Antwortzeit, Kosten pro Prüfung
4. Erst dann: MVP

### Entscheidungen (Stand 02.12.2026)

| Frage | Entscheidung |
|---|---|
| Ziel | **Echtes Produkt im App Store** |
| Umfang | **GoodNotes-Funktionen + KI-Tutor** (Tutor begleitet beim Lernen: schaut aufs Geschriebene, gibt Hinweise und Verbesserungsvorschläge) |
| Entwicklung | Claude schreibt den Code, Nutzer testet auf eigenem iPad mit Apple Pencil |
| KI-Anbindung | **Austauschbarer KI-Anbieter** (`AIProvider`-Schnittstelle). Start mit **Claude**. **Der Nutzer zahlt die KI selbst**: zuerst über einen eigenen API-Schlüssel („Bring your own key“), später optional ein Abo in der App über unser Backend |
| Name | noch offen: Meganotes (Arbeitstitel), „Free Notes“, „Open Notes“; vor dem Start auf Marken prüfen |

### Neue Entscheidung (21.12.2026): Zuerst als Web-App

Ohne eigenen Mac und ohne die 99 $/Jahr für Apple starten wir mit einer **Web-App (PWA)**, die sich auf dem iPad über „Teilen → Zum Home-Bildschirm“ wie eine App installieren lässt. Damit testen wir Stift-Gefühl, Bedienung und vor allem den **KI-Tutor**, bevor Geld für die native App ausgegeben wird.

| Bereich | Web-App (jetzt) |
|---|---|
| Code | `web/`: TypeScript, React, Vite |
| Stift | Pointer Events mit Druck (Apple Pencil), `perfect-freehand` für die Strichform, Finger scrollt/zoomt |
| Speicher | IndexedDB im Browser, nur auf dem Gerät |
| PDF | Import mit pdf.js, Export mit pdf-lib |
| KI | Claude direkt aus dem Browser mit eigenem API-Schlüssel des Nutzers |
| Hosting | fly.io (Static-Server mit nginx), automatisch per GitHub Actions |

Die native Swift-App bleibt das Ziel für den App Store. Datenmodell und Tutor-Prompts aus der Web-App übernehmen wir dann.

### Noch offene Fragen

1. ~~Mac vorhanden?~~ Nein → zuerst Web-App (siehe oben)
2. **Fächer-Fokus** für den Tutor-Start: Mathe, Sprachen oder alles?
3. **Zielgruppe:** Schüler (Jugendschutz, Eltern-Einwilligung) oder Studierende/Erwachsene?
4. **Plattform später:** Nur iPad/Mac, oder auch Android/Windows?

## Öffentlicher Feed und offene Lernräume

Seit 0.51 gibt es einen Feed unter Freunden (`web/src/model/feed.ts`): verschlüsselt, 30 Tage, nur auf Einladung.
Bevor Fremde etwas voneinander sehen, braucht es:

- Konten, damit Sperren wirken und nicht nur ein neues Gerät nötig ist
- Melden, Blockieren und jemanden, der Meldungen zeitnah prüft und entfernt
- eine Altersprüfung, die mehr ist als eine Frage, und getrennte Bereiche für Kinder
- eine Lösung für fremde Arbeitsblätter und Schulbuchseiten in geteilten Heften
- Nutzungsbedingungen, Impressum und Datenschutzerklärung dafür
- öffentlich Gezeigtes läge lesbar auf dem Server, anders als alles bisher
