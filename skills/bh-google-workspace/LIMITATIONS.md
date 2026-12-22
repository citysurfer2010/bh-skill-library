# Bekannte Einschränkungen: BH Google Workspace

- Der Gateway-User wird aus dem Teil der E-Mail vor dem @ abgeleitet. Passt er nicht zum Devbox-Namen, schlägt das Verbinden fehl.
- In der Google-Konsole müssen die genutzten APIs aktiviert sein. Solange die App im Testmodus ist, muss jedes Konto als Testnutzer eingetragen sein.
- Im Testmodus läuft die Freigabe nach 7 Tagen ab. Dauerhaft hilft nur die Veröffentlichung der App bei Google.
- Service-Konten wie die Beamer-App haben keine eigene Google-Freigabe.

## Texterkennung (15.11.2026)

- Tesseract steckt im Image des MCP-Gateways (`services/bh-mcp-gateway/Dockerfile`); fehlte es, brach der Server bei jedem Scan ab. Ein fehlendes oder abbrechendes Programm beendet jetzt nur den Aufruf (`lib/pdf-ocr.js`, Regressionstest `regression-ocr-no-crash`).
- OCR braucht 2–5 s je Seite; lange Scans seitenweise in Blöcken zu 20 Seiten abrufen.

## Ablage-Regeln (21.12.2026)

- Die Wurzelordner der Immobilien liegen je Login in `~/.config/bh-google-workspace/drive-places.json` (`[{ id, label }]`, nicht in git), gesetzt mit `drive_places`. Ohne Eintrag meldet `drive_filing_target` `no_roots`.
- Umzug von Zottels bisheriger Datei `/apps/zottel/data/drive-places.json` (`[{ id, label, users }]`): beim Ausliefern je Eintrag und je Login in dessen Arbeitsbereich schreiben, z. B. über das Gateway `drive_places` mit `action: set` und den `roots` dieses Logins, oder die Liste `[{ id, label }]` dieses Logins direkt in die Datei im Konfigurationsordner des Logins kopieren (Rechte 600). Danach die alte Datei löschen; weder Zottel noch das DMS lesen sie noch.
- Gesucht wird nach Stichworten in den Ordnernamen; abweichende ältere Ordner ohne Stichwort werden nicht gefunden (Hinweis „Unterordner fehlt“ in `notes`). Nur direkte Unterordner der Wurzeln gelten als Immobilien (eine Ebene).
- `create: true` legt Ordner mit den Namen der Vorlage `#_Vorlage` an (`filing-rules.js`); das DMS legt bisher nichts an (`create` aus).
- Einmaliger Auslieferungsschritt: Die Wurzeln aus Zottels Datei (`drive-places.json`) von Hand in `drive_places` eintragen; eine Übernahme aus der früheren DMS-Spalte `property_roots` gibt es nicht (sie war live mit Zottels Datei identisch).
- Geschützte Shared Drives: `drive_filing_target` und `drive_places` wenden dieselbe Sperre an wie die übrigen Drive-Werkzeuge (`_blockProtectedDrives` vom Gateway); Wurzeln und Ordner geschützter Drives sind unsichtbar, auch für `create`. Grenzen von `drive_places`: höchstens 20 Wurzeln, Ordner-Id 10 bis 100 Zeichen, Bezeichnung höchstens 120 Zeichen.

## Lange Scans über files.text (21.12.2026)

- Je Aufruf höchstens 8 Seiten Texterkennung (nach 70 s beginnt keine weitere, nach 95 s endet alles) und 60000 Zeichen; eine Seite, die bei 200 dpi zu lange dauert (40 s), wird einmal mit 120 dpi gelesen (25 s), scheitert auch das, ist nur sie ungelesen (`unread` im JSON, im Text „[Seite nicht gelesen]“); weiter mit `fromPage` (`nextPage`). Mit `base64` etwa bis 10 MB, mit `fileId` (PDF, Bilder) bis 30 MB; eine Datei bleibt je Prozess 5 Minuten im Speicher. Gelesene Seiten werden nirgends gemerkt: nach Abbruch oder Neustart wird neu gelesen. `gmail.attachmentText` liest nur den ersten Block und nennt, ab welcher Seite nichts gelesen ist.

## Mail als PDF (21.12.2026)

- Das Aussehen folgt dem Google-Docs-Import, nicht der Mail. Eingebettete Bilder höchstens 20 Stück, je 2 MB, zusammen 5 MB; Text bis 300000 Zeichen, Gekürztes ist im PDF genannt.
- Bricht der Lauf hart ab, kann ein Dokument „Temporär …“ im Drive der Person liegen bleiben.

## Große Dateien (21.12.2026)

- Das Gateway nimmt höchstens 16 MB je Anfrage (nicht angehoben, Container klein). Hochladen über `drive.uploadLarge` (Stücke bis 6 MB, gesamt bis 100 MB), Zurückholen über `drive.pdfBytes` mit `offset`/`length` (bis 30 MB; Google-Dokumente nur ganz).
- Anhänge ohne Dateinamen heißen „Anhang.pdf“ usw., bei mehreren nummeriert.
- PDFs mit Textschicht: Seiten mit weniger als 20 Zeichen werden einzeln per Texterkennung gelesen (im Budget des Aufrufs); Seiten mit etwas Text und zusätzlich eingescanntem Inhalt nicht.
- Versand (26.12.26): Nachrichten über 3 MB gehen als `message/rfc822` an den Upload-Endpunkt (mit `threadId` als multipart); Gmail nimmt höchstens 35 MB an.
- Ordnersuche (22.12.2026): Der Immobilienordner braucht die Schreibweise „…, Straße Nr, …“ (Straße am Anfang eines durch Komma getrennten Teils). Eine Anfrage ohne Hausnummer, mit Ortsnamen ohne Komma vor der Straße oder mit „1“ statt „1-3“ findet nichts. Beim Mieterordner entscheidet nur der Name, nicht das Datum im Ordnernamen: gleicher Nachname bei zwei Mietverhältnissen ist immer `unclear_tenant`. Ein Doppelname mit Bindestrich passt auch auf einen seiner Teile.
