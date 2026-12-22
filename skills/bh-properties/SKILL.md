---
name: bh-properties
description: BH Immobilien, die Stammdaten der vermieteten Wohnungen (App apps/properties). Nutzen bei Fragen zu Wohnungen, Mietern, Kaltmiete, Vorauszahlungen, Hausgeld, Grundsteuer, Verträgen und Konten am Objekt, fehlenden Unterlagen und bei der Nebenkosten-Vorschau.
---

# Skill: BH Immobilien

## Zweck

Eine Quelle für Liegenschaften, Gebäude, Einheiten, Mietverhältnisse, Verträge am Objekt, Kontozuordnung und Abrechnungsdaten. Die Regeln stehen in der App (`apps/properties/BUSINESS_LOGIC.md`, Datenmodell in `docs/DATA_MODEL.md`), dieser Skill reicht nur durch.

## Werkzeuge (am Gateway `properties_<name>`)

| Werkzeug | Zweck |
|---|---|
| `overview`, `portfolio`, `unit`, `place`, `related` | Lesen: Einheiten mit Lücken, Gebäude, alles zu einer Einheit, Vorgänge und Dokumente |
| `schema`, `list`, `get` | Objekte und Felder, Listen, ein Eintrag mit Version |
| `create`, `update`, `archive`, `restore` | Schreiben (archivieren statt löschen) |
| `preview`, `statement_save`, `statement_release`, `statement_cancel` | Nebenkosten: rechnen, als Entwurf speichern, festschreiben, stornieren |
| `search_targets` | Kontakte, Dokumente und Vorgänge suchen |
| `suggestions`, `take_over` | Wohnungen und Verträge aus Finanzen übernehmen |

## Regeln für Agenten

- Vor dem Anlegen mit `list` oder `overview` prüfen, ob es den Eintrag schon gibt; wiederholbare Aufrufe mit `external_key`.
- Beträge in Cent, Daten als JJJJ-MM-TT, Verweise als Nummern (U-0001). Nie eine Nummer oder einen Kontakt raten.
- `take_over` und `statement_release` nur, wenn die Person Zuordnung oder Stand bestätigt hat.
- `archive`, `restore` und ein vorhandener Entwurf (`statement_save`) brauchen die `version` aus `get` oder `preview`.
- `preview` nennt `blockers` (Freigabe gesperrt) und `warnings`; beides der Person zeigen. `heating_method` im Teiljahr nie selbst wählen, sondern fragen. `confirm_scheduled_prepayments` nur nach ausdrücklicher Bestätigung.
- `statement_cancel` nur auf ausdrücklichen Wunsch mit dem Grund der Person; Entwurf verwerfen: `archive` mit `utility_statement`.
- Eine freigegebene Abrechnung bleibt; eine Änderung ist eine Korrektur (`correct: true`).
- Unbekannte Angaben werden abgelehnt.
- Die Vorschau ist keine Abrechnung an Mieter: Es wird nichts versendet und kein Brief erzeugt.

## Einrichtung

Am MCP-Gateway (`services/bh-mcp-gateway/servers.json`, Eintrag `properties`) mit `BH_PROPERTIES_URL` und `BH_ACT_AS_SECRET`. Die Werkzeuge wirken erst, nachdem die Person die App einmal als Admin im Browser geöffnet hat.

## Version

26.12.1 (erste Fassung)
