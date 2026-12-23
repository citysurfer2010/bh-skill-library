---
name: bh-ui-modules
description: Gemeinsame Oberflächen-Bausteine der BH Apps mit einer Quelle, Dokumentenanzeige (PDF, JPEG, PNG) und ziehbare rechte Leiste. Nutzen, wenn eine App eine Datei anzeigen soll oder wenn an BHDocumentViewer oder BHSideDrawer etwas geändert wird.
---

# Skill: BH UI-Module

Jeder Baustein hat genau **eine Quelle** in `modules/`. Die Apps halten Kopien (sie sind eigenständig und bauen ohne die Library), geschrieben von `scripts/sync-ui-modules.sh`.

| Baustein | Zweck | Dateien |
|---|---|---|
| `bh-side-drawer` | Rechte Detailleiste, in der Breite ziehbar | `bh-side-drawer.js` |
| `bh-side-column` | Rechte Spalte, die Teil der Seite ist, ziehbar machen (noch in keiner App) | `bh-side-column.js` |
| `bh-field-kinds` | Feldarten: `data-kind="date"`, `time`, `euro`, `iban` mit Auswahl und einheitlicher Schreibweise | `bh-field-kinds.js`, `bh-field-kinds.css` |
| `bh-document-viewer` | Eigene Dokumentenanzeige statt PDF-Anzeige des Browsers oder Drive-Rahmen | `bh-document-viewer*.js`, `bh-document-viewer.css`, `bh-pdfjs-assets.js` |

## Regeln

1. **Nur die Quelle ändern,** nie die Kopie in einer App. Danach `scripts/sync-ui-modules.sh`, Version dieses Skills (`manifest.json`) und jeder betroffenen App hochzählen.
2. `scripts/validate.sh` ruft `scripts/sync-ui-modules.sh --check` auf: rot, wenn eine Kopie abweicht, fehlt, oder eine App eine Kopie hält, die nicht in `consumers.json` steht.
3. Neue Funktion bekommt einen Test in `test/`, neue Datei steht in `manifest.json`.
4. Je Datei höchstens 200 Zeilen (die Apps prüfen das), deshalb ist die Anzeige in Teile zerlegt. Die Teile dürfen in beliebiger Reihenfolge geladen werden.
5. Farben nur über die Tokens der App, keine neuen CSS-Variablen.

Einbau, Schnittstellen und Beispiel: `README.md`.

## Tests

```bash
cd skills/bh-ui-modules && npm install && npx playwright install chromium && npm test
```

Ohne Playwright werden die Browser-Tests übersprungen (als „skipped“ gemeldet, nicht als bestanden).

## Noch nicht zentral

Diese Bausteine sind weiter je App kopiert und teils verschieden; Umstellung ist der nächste Schritt: `bh-data-table`, `bh-list-page`, `bh-modal`, `bh-select`, `bh-user-menu`, `bh-app-shell`, `bh-sidebar-resize`, `module-sidebar`, `toast`, `theme`, `app-shell`, `navbar` sowie die CSS-Dateien `tokens`, `bh-controls`, `bh-shell`, `bh-table`.
