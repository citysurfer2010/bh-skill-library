# DMS: Bekannte Einschränkungen

## Priorität
- Kritisch: Datenverlust, Sicherheit, funktionaler Ausfall
- Wichtig: UX, Skalierung, Performance
- Später: nice-to-have

## Module

| Modul | Datei | Offene Punkte |
|-------|-------|---------------|
| Eingang | lib/intake.js | Wichtig: nur Drive-Ordner; Gmail-Anhänge und Upload in der App fehlen noch (Kanäle sind angelegt) |
| Eingang | lib/intake.js | Wichtig: Office-Dateien (docx, xlsx) ohne Text werden als Fehler gezeigt, nicht gelesen |
| Ablage | lib/property-folders.js | Wichtig: Ablage-Regeln doppelt mit Zottel; bei Änderung beide anpassen (später gemeinsamer Baustein) |
| Suche | lib/documents.js | Später: Volltext nur über die ersten 4000 Zeichen |

## Prozess

Neue Einschränkung erkannt: sofort hier eintragen, nicht merken. Bei Umsetzung mit Datum nach „Erledigt“ verschieben.
Details zu einem Modul: `docs/limitations/<modul>.md`.
