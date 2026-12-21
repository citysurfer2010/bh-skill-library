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
