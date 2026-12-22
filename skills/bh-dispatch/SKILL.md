---
name: bh-dispatch
description: BH Versand, die ausgehende Post der BH Platform (App apps/dispatch). Nutzen bei „bereite den Versand vor“, „schick die Abrechnung an …“ (nur vorbereiten), „was ist noch nicht raus?“, „wurde der Brief zugestellt?“, Postguthaben.
---

# Skill: BH Versand

## Zweck

Ausgehende Post vorbereiten: Sendung mit Empfänger, Text und PDF anlegen; die Person prüft sie in der App und verschickt sie selbst per Klick. **Dieser Skill kann nicht senden**, auch nicht „Geprüft“ setzen, bestätigen oder stornieren. Regeln: `apps/dispatch/BUSINESS_LOGIC.md`.

## Werkzeuge (am Gateway `dispatch_<name>`)

| Werkzeug | Zweck |
|---|---|
| `list`, `get` | Lesen: Ansichten `due`, `sent`, `open`, `all`; eine Sendung mit Versandstand |
| `create` | Entwurf anlegen (PDF als `base64`, `drive_file_id` oder DMS-Nummer) |
| `letter`, `letterUpdate` | Brief schreiben und ändern: Text wird aus „Brief Blanko“ zum fertigen Brief mit PDF |
| `update` | Ändern mit `version` aus `get`; hebt „Geprüft“ auf |
| `discard` | Nicht versendete Sendung verwerfen |
| `balance` | Postguthaben in Cent |

## Regeln für Agenten

- Vor dem Anlegen mit `list` prüfen, ob es die Sendung schon gibt; wiederholbare Aufrufe mit `external_key`.
- Den Weg nur setzen, wenn die Person ihn festgelegt hat, dann `email_on` **und** `post_on` angeben (bei Post auch `registered`). Ohne Angabe gilt die Vorauswahl der App.
- Bei einer Nebenkostenabrechnung `period_from` und `period_to` mitgeben: danach legt das DMS sie beim Mieter ab.
- Der E-Mail-Text darf nicht leer sein, er geht genau so raus. Mit `body_format: markup` gehen `**fett**` und Zeilen mit „- “ als formatierte E-Mail raus.
- Keine Signatur in den Text schreiben, sie kommt beim Senden automatisch.
- Die Vorgangsnummer im Betreff ergänzt die App selbst.
- Danach den Link nennen: `/dispatch/s/VS-0001`.

## Einrichtung

Am MCP-Gateway (`services/bh-mcp-gateway/servers.json`, Eintrag `dispatch`) mit `BH_DISPATCH_URL` und `BH_ACT_AS_SECRET`. Die Werkzeuge wirken erst, nachdem die Person die App einmal als Admin im Browser geöffnet hat.

## Version

26.12.5 (`letter`, `letterUpdate`)
26.12.3 (`body_format`: formatierte E-Mail)
26.12.1 (erste Fassung)
