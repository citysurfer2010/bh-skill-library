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
| Aufteilen | lib/split.js | Wichtig: Gescannte PDFs werden nur bis Seite 8 gelesen (Texterkennung). Weitere Seiten bleiben beim letzten Teil, Auszüge daraus fehlen. Bricht das Hochladen der Teile ab, entstehen beim nächsten Lauf Doppel. |
| Immobilie | lib/intake.js | Wichtig: Die Zuordnung zur Immobilie entsteht erst beim Ablegen. „Zu prüfen“-Dokumente haben noch keine. |
| Suche | lib/documents.js | Später: Volltext nur über die ersten 4000 Zeichen |

## Prozess

Neue Einschränkung erkannt: sofort hier eintragen, nicht merken. Bei Umsetzung mit Datum nach „Erledigt“ verschieben.
Details zu einem Modul: `docs/limitations/<modul>.md`.
