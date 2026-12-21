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
| Ablage | lib/property-folders.js | Wichtig: Die Ablage-Regeln liegen nur im Google-Skill (`drive_filing_target`); hier bleibt die Zuordnung Dokumentart → Art. Das DMS legt keine Ordner an (kein `create`); Wurzelordner stehen im Skill (`drive_places`), ohne Gateway zeigt die Einstellungsseite keine Wurzeln (`rootsProblem`) |
| Aufteilen | lib/split.js | Wichtig: Gescannte PDFs werden nur bis Seite 8 gelesen (Texterkennung). Weitere Seiten bleiben beim letzten Teil, Auszüge daraus fehlen. Bricht das Hochladen der Teile ab, entstehen beim nächsten Lauf Doppel. |
| Bezüge | lib/link-detect.js | Wichtig: Die Wohnung kommt nur bei genau einem Treffer der Finanz-App (`/api/external/units/match`); sonst `uncertain` = unit, und Immobilien-Dokumente liegen unter „Zu prüfen“, bis die Wohnung im Panel gesetzt ist. |
| Bezüge | lib/links.js | Später: Der Gebäude-Bezug (`building`, Drive-Ordner-ID) wird nicht mehr automatisch gesetzt und ist in der Oberfläche nicht wählbar; er geht nur über die API. |
| Gleiche Datei | lib/intake.js | Wichtig: Aufgeteilte Originale (Stapel-Scan) tragen keinen Hash; dieselbe Stapel-Datei nochmals wird neu aufgeteilt. Dubletten gelten je Eigentümer. |
| Vertraulich | lib/doc-row.js | Wichtig: Das DMS ist nur für Admins offen; die Regel „Eigentümer“ greift erst, wenn andere Rollen Zugang bekommen. Die Kontrollseite „Übernahme“ zeigt allen Admins alles. |
| Finanzen | lib/finance-handover.js | Wichtig: Der Auftrag an die Finanzen trägt `confidential`, die Finanzen werten es noch nicht aus (vertrauliche Rechnungen erscheinen dort wie andere). |
| Fotos | lib/intake.js | Später: Die Umwandlung eines Fotos in PDF beim späteren „Ablegen“ (Foto aus Drive neu laden) ist nur durch Lesen des Codes geprüft, nicht durch einen Test. |
| Aufbewahrung | lib/doc-types.js | Später: Fristen sind ein Richtwert aus der Dokumentart (Jahresende-Regel), keine Rechtsprüfung; Löschen macht das DMS nie. |
| Steuer | lib/documents.js | Später: Mehrere Steuerjahre je Dokument gehen nur über Bezüge (`tax_year`), die Spalte hält ein Jahr. |
| Suche | lib/documents.js | Später: Volltext nur über die ersten 4000 Zeichen |

## Prozess

Neue Einschränkung erkannt: sofort hier eintragen, nicht merken. Bei Umsetzung mit Datum nach „Erledigt“ verschieben.
Details zu einem Modul: `docs/limitations/<modul>.md`.
