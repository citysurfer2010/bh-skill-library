---
name: bh-browser
description: Zentraler Browser der BH Platform für Online-Formulare (Nachsendeauftrag, Abmeldungen, Anträge) und Portale mit Anmeldung. Liest Seiten, füllt Felder aus, arbeitet Aufträge im Hintergrund ab, hält vor dem Absenden an, meldet sich mit versiegelten Zugangsdaten aus BH Keys an und lädt Dokumente herunter. Nutzen, wenn eine App oder ein Nutzer etwas auf einer Webseite eintragen oder aus einem Portal holen lassen will.
---

# Skill: BH Browser

## Zweck

Ein Chromium im eigenen Container `bh-browser`, den jede App und jeder angemeldete Nutzer über das MCP-Gateway nutzen kann (`browser_*`). Er liest Seiten, füllt Formulare, geht über „Weiter“ durch mehrseitige Formulare und hält an, bevor etwas abgeschickt wird. Abgeschickt wird nur mit `browser_submit`, und das ruft ein Aufrufer erst nach ausdrücklicher Freigabe der Person auf. Zottel ist der erste Nutzer (Karte „Zottel möchte dieses Formular absenden“).

## Aufbau

| Baustein | Aufgabe |
|---|---|
| `worker/server.js`, `worker/lib/app.js` | HTTP im Netz `bh-browser-net`, Port 3810, jeder Aufruf mit Schlüssel und Nutzer (`x-user`) |
| `worker/lib/pool.js` | Ein Chromium, höchstens 2 Kontexte zugleich, je Nutzer oder Auftrag getrennt, 15 Minuten Leerlauf, Chromium geht zu, wenn nichts offen ist |
| `worker/lib/actions.js` | Lesen, Ausfüllen, Klicken, Hochladen, Bildschirmfoto, Absenden |
| `worker/lib/page-model.js` | Felder mit stabiler Referenz (`ref`), Knöpfe, Anzeichen für Anmeldung, Captcha, Code |
| `worker/lib/login.js`, `login-outcome.js`, `login-page.js`, `seal.js`, `signed-routes.js` | Anmeldung mit versiegeltem Auftrag aus BH Keys |
| `worker/lib/signed-in.js` | Schutz der angemeldeten Sitzung: Passwort nur zum Portal, Schwärzen, nur lesen |
| `worker/lib/bank.js`, `approval.js` | „Bank (nur ansehen)“: Warten auf die Freigabe in der App, strenge Nur-Lesen-Sitzung |
| `worker/lib/download.js`, `fetch-file.js`, `file-type.js` | PDF und Bilder aus dem angemeldeten Portal |
| `worker/lib/testmode.js` | Test-Schalter `BH_BROWSER_TEST_LOOPBACK`, nur mit `NODE_ENV=test` |
| `worker/lib/classify.js`, `blockers.js` | Was ein Knopf tut (navigate oder submit); „Hier musst du selbst ran“ |
| `worker/lib/guard.js` | Nur öffentliche http/https-Adressen, jede Anfrage und jede Weiterleitung wird geprüft |
| `worker/lib/jobs.js`, `db.js`, `webhook.js` | Warteschlange mit SQLite (`/data/jobs.db`), Aufträge im Hintergrund, optionaler Ping an den Aufrufer |
| `server/` | Schlanke stdio-Brücke für das Gateway (Server-ID `browser`, Werkzeuge `browser_*`) |
| `setup/setup-browser.sh` | Baut und startet den Container, legt Schlüssel und Netz an |

## Werkzeuge (Gateway-Namen)

| Werkzeug | Zweck |
|---|---|
| `browser_open(url)` | Seite öffnen und lesen: Titel, URL, Text (gekürzt), Felder, Knöpfe |
| `browser_read(offset?)` | Aktuelle Seite neu lesen. Text höchstens 3.000 Zeichen (Bank-Sitzung 15.000); ist `textLength` größer, mit `offset` weiterlesen |
| `browser_fill(fields)` | `[{ref|label, value}]`: Text, Auswahl, Häkchen, Radio, Datum (TT.MM.JJJJ); Ergebnis je Feld |
| `browser_click(ref|text)` | „Weiter“ und Ähnliches; Knöpfe, die absenden, bestellen oder bezahlen, werden abgelehnt |
| `browser_upload(ref, filename, base64)` | Datei in ein Dateifeld (intern: der Aufrufer holt die Datei selbst) |
| `browser_screenshot(jobId?)` | PNG base64 (intern) |
| `browser_submit(ref, jobId?, expectUrl?)` | Absenden (intern: nur nach ausdrücklicher Freigabe der Person) |
| `browser_login(sealed, await_approval?)`, `browser_login(pending)` | Portal-Anmeldung (intern: nur BH Keys): `{state, reason, sent, session, blockedHost}`; Bank: `awaiting_approval` mit `pending`, bis die Person in der Banking-App bestätigt |
| `browser_close({session})` | Pflicht nach der Arbeit im Portal (sonst Ende nach 3 Minuten Leerlauf) |
| `browser_download(session, ref\|url)` | PDF oder Bild bis 10 MB aus dem angemeldeten Portal (intern): `{filename, mimeType, size, base64}` |
| `browser_close()` | Sitzung schließen; `open`, `read`, `click`, `screenshot`, `close` wirken mit `session` auf die Portalsitzung |
| `browser_job_start(steps, goal?, webhookUrl?)` | Auftrag in die Warteschlange, Antwort `jobId` |
| `browser_job_status(jobId)` | Zustand, letzter Schritt, Seite, Bildschirmfoto, Fehler, „wartet auf Nutzer“ |
| `browser_job_list()`, `browser_job_cancel(jobId)` | Eigene Aufträge ansehen, abbrechen |

„Intern“ heißt: das Sprachmodell eines Aufrufers soll sie nie frei rufen können. Zottel sperrt sie für `use_tool`.

## Ausrollen

`bash /opt/bh-skill-library/skills/bh-browser/setup/setup-browser.sh` (Root auf dem BH-Server), danach `bash /opt/bh-skill-library/platform/gateway/setup-mcp-gateway.sh` (nimmt `BH_BROWSER_URL`/`BH_BROWSER_TOKEN` in die Gateway-Umgebung auf und verbindet das Netz). Betrieb und Fehlersuche: `README.md`.
