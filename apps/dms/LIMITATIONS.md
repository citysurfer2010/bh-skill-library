# DMS: Bekannte Einschränkungen

## Priorität
- Kritisch: Datenverlust, Sicherheit, funktionaler Ausfall
- Wichtig: UX, Skalierung, Performance
- Später: nice-to-have

## Module

| Modul | Datei | Offene Punkte |
|-------|-------|---------------|
| Eingang | lib/intake.js | Wichtig: Drive-Ordner und Gmail-Anhänge (über Zottel, `lib/mail-intake.js`); Upload in der App fehlt noch (Kanäle sind angelegt) |
| Eingang Mail | lib/mail-intake.js, lib/mail-cleanup.js | Wichtig: Mail-Dateien liegen in „DMS Eingang/Mail“ (Name `<Schlüssel>_<Name>`), nie im Eingang selbst; der Ordnerlauf schaut dort nicht hin, Reste (Datei ohne Zeile, Fehlerzeile, Platzhalter) holt der Aufräumschritt nach jedem Ordnerlauf der Person (höchstens 5 Dateien je Lauf; Altfall-Dateien ohne Platzhalter bekommen `mail_id` = `orphan:<Datei-Id>`). Landet eine Mail-Datei (Präfix + Platzhalter) doch im Eingang, behandelt der Ordnerlauf sie als Mail, nie an die Finanzen. Für Mail-Dokumente übergibt nur Zottel an die Finanzen, das DMS nie (`finance_sent=1` ab der ersten Zeile, auch Teile und Pakete; die Zahlung kommt nur als Bezug). Mehrere zahlbare Belege aus einer Mail: eine Zahlung, Hinweis an jedem Dokument. Anhänge bis 20 MB, nur PDF, JPG, PNG, HEIC; Word/Excel bleiben in der Mail. Platzhalter ohne Datei nach 24 h: „Zu prüfen“ (Anhang nicht angekommen). Zwei verschiedene Mails mit gleichem Anhang (gleicher Inhalt) ergeben nur ein Dokument. Läuft ein Ordner-Durchgang, antwortet die Übergabe mit 409 und Zottel versucht es beim nächsten Lauf |
| Eingang | lib/intake.js | Wichtig: Office-Dateien (docx, xlsx) ohne Text werden als Fehler gezeigt, nicht gelesen |
| Ablage | lib/property-folders.js | Wichtig: Die Ablage-Regeln liegen nur im Google-Skill (`drive_filing_target`); hier bleibt die Zuordnung Dokumentart → Art. Das DMS legt keine Ordner an (kein `create`); Wurzelordner stehen im Skill (`drive_places`), ohne Gateway zeigt die Einstellungsseite keine Wurzeln (`rootsProblem`) |
| Aufteilen | lib/split.js | Wichtig: Gescannte PDFs werden nur bis Seite 8 gelesen (Texterkennung). Weitere Seiten bleiben beim letzten Teil, Auszüge daraus fehlen. Bricht das Hochladen der Teile ab, entstehen beim nächsten Lauf Doppel. |
| Bezüge | lib/link-detect.js | Wichtig: Die Wohnung kommt nur bei genau einem Treffer der Finanz-App (`/api/external/units/match`); sonst `uncertain` = unit, und Immobilien-Dokumente liegen unter „Zu prüfen“, bis die Wohnung im Panel gesetzt ist. |
| Bezüge | lib/links.js | Später: Der Gebäude-Bezug (`building`, Drive-Ordner-ID) wird nicht mehr automatisch gesetzt und ist in der Oberfläche nicht wählbar; er geht nur über die API. |
| Gleiche Datei | lib/intake.js | Wichtig: Aufgeteilte Originale (Stapel-Scan) tragen keinen Hash; dieselbe Stapel-Datei nochmals wird neu aufgeteilt. Dubletten gelten je Eigentümer. |
| Vertraulich | lib/doc-row.js | Wichtig: Das DMS ist nur für Admins offen; die Regel „Eigentümer“ greift erst, wenn andere Rollen Zugang bekommen. Die Kontrollseite „Übernahme“ zeigt allen Admins alles. |
| Finanzen | lib/finance-handover.js | Wichtig: Der Auftrag an die Finanzen trägt `confidential`, die Finanzen werten es noch nicht aus (vertrauliche Rechnungen erscheinen dort wie andere). |
| Fotos | lib/intake.js | Später: Die Umwandlung eines Fotos in PDF beim späteren „Ablegen“ (Foto aus Drive neu laden) ist nur durch Lesen des Codes geprüft, nicht durch einen Test. |
| Vorlagen | lib/templates.js | Wichtig: Die Vorlage gilt je Ebene, nicht je Dokument; die Startvorlagen ergeben das Ergebnis der früheren Regeln (Test vergleicht über alle Dokumentarten). Der Dateiname ist auf 150 Zeichen vor der Endung begrenzt (früher 200 samt Endung). |
| Vorlagen | lib/name-apply.js | Wichtig: „Übernehmen“ benennt nur abgelegte Dokumente in Drive um (25 je Aufruf, der Browser wiederholt); eine Datei, die Drive nicht umbenennen lässt, wird gezählt und bleibt beim alten Namen, die Bezeichnung ändert sich trotzdem. Ein von Hand gesetzter Dateiname eines Fotos wird beim Ablegen als PDF-Name übernommen, wie getippt. |
| Vorlagen | lib/name-templates.js | Später: Die Startwerte werden nur einmal eingespielt; neue Dokumentarten im Code bekommen keine eigene Startvorlage und erben vom Standard. Kein Verlauf der Vorlagen (nur `updated_by`/`updated_at`). |
| Vorlagen | public/components/names-view.js | Später: Die Vorschau zeigt je Feldpaar das neueste Dokument der Ebene (Beispieldaten, wenn es keins gibt); ein anderes Dokument wählen geht nur über die API (`document` im Aufruf). |
| Aufbewahrung | lib/doc-types.js | Später: Fristen sind ein Richtwert aus der Dokumentart (Jahresende-Regel), keine Rechtsprüfung; Löschen macht das DMS nie. |
| Steuer | lib/documents.js | Später: Mehrere Steuerjahre je Dokument gehen nur über Bezüge (`tax_year`), die Spalte hält ein Jahr. |
| Suche | lib/documents.js | Später: Volltext nur über die ersten 4000 Zeichen |

## Prozess

Neue Einschränkung erkannt: sofort hier eintragen, nicht merken. Bei Umsetzung mit Datum nach „Erledigt“ verschieben.
Details zu einem Modul: `docs/limitations/<modul>.md`.
