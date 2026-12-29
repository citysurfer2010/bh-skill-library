---
name: bh-dochub
description: DocHub, Dokumente zur Unterschrift. Nutzen bei „DocHub“, „unterschreiben lassen“, „Unterschrift“, „Sign Request“, „schick den Vertrag zur Unterschrift“, „was ist noch nicht unterschrieben?“, „leg die unterschriebenen Dokumente ab“, „erinnere an die Unterschrift“.
---

# Skill: DocHub

## Zweck

Dokumente zur Unterschrift vorbereiten, den Stand zeigen und fertige PDFs ins DMS legen. Nur Skill mit MCP-Server, keine App, keine eigene Datenbank. **Unterschreiben tut jede Person selbst; der Skill kann weder unterschreiben noch löschen.**

## Werkzeuge (am Gateway `dochub_<name>`)

| Werkzeug | Zweck |
|---|---|
| `list` | Dokumente in DocHub mit Stand und `documentId` |
| `status` | Was wartet (mit Tagen), was ist fertig, was ist abgelegt, Vorschlag zum Bezug |
| `prepare` | Quelle (DMS-Nummer, Drive-Datei, Google-Doc) und Unterzeichner: PDF `JJMMTT_Art_Objekt_Person.pdf` in den Drive-Ordner „DocHub“, Upload nach DocHub mit Personen und Feldern, Aufgabe am Vorgang, Begleittext, Hinweise zur Schriftform. **Versendet nichts** |
| `collect` | Fertige PDFs ins DMS (Name mit `_Signed`), Vorgang verknüpfen, „Vertrag (DMS)“ setzen. Vorschau, außer `apply:true` |
| `send`, `remind`, `void` | Anfrage senden, erinnern, zurückziehen. **Wirken nach außen** |

## Regeln für Agenten

- `send`, `remind`, `void`: zuerst ohne `confirm` aufrufen, die Vorschau (Dokument, Empfänger, Text) der Person zeigen, und **nur nach ihrem ausdrücklichen Ja** mit `confirm:true` und dem `check` aus genau dieser Vorschau wiederholen. In Zottel ist das Ja der Knopf auf der Karte; sie holt die Vorschau selbst. Außerhalb der Plattform lehnt das Gateway `confirm` ab: dann nur die Vorschau zeigen und auf Zottel verweisen. Bei „Unklar“ nie erneut senden, erst `status`.
- `send` verlangt für jede Person ein Feld und läuft nur ohne bestehende (oder nach zurückgezogener) Anfrage. Bei Stand „unbekannt“ sind `send`, `remind`, `void` gesperrt.
- `prepare` ändert nur Entwürfe ohne Anfrage und legt auf gedrehten, zugeschnittenen oder abweichend großen Seiten keine Felder an (wird gemeldet).
- `prepare` nennt je Person Seite und Feld; „[unsicher, bitte prüfen]“ so weitergeben. Vor dem Senden das Gratis-Kontingent nennen.
- `collect` legt nur ab, was einen sicheren privaten Bezug hat (beim Vorbereiten vermerkt, Nummer im Dateinamen, Anschrift mit Mietername; die Anschrift allein ist nur ein Vorschlag). Schon Abgelegtes wird nur gemeldet. Im selben Konto liegen berufliche Dokumente: sonst nur vorschlagen und die Person fragen; dann mit `documentId`/`messageId` und `case`, `tenancy` oder `unit`.
- Geht DocHub direkt nicht, sagt die Antwort das: dann Drive-Link, „Öffnen mit → DocHub → Sign Request“, und Stand aus den Mails von `no-reply@dochub.com`.

## Zugang und Zugangsdaten

- Zugangsdaten liegen in BH Keys und für den Betrieb in der Gateway-Umgebung (`BH_DOCHUB_USER`, `BH_DOCHUB_PASSWORD`), nie im Skill, Repo oder Protokoll. `BH_DOCHUB_OWNER` nennt den einen Nutzer, für den die DocHub-Zugriffe laufen.
- Der Skill meldet sich per HTTP mit dem Konto des Inhabers an. Eine Anmeldung im Browser ist nicht enthalten.
- Keine öffentlich dokumentierte Schnittstelle: Nutzungsbedingungen und Risiko stehen in `LIMITATIONS.md`.
- Lehnt DocHub die Anmeldung ab (400, 401, 403, 422), ist sie gesperrt, bis die Zugangsdaten geändert sind. Keinen zweiten Versuch erzwingen (Kontosperre).

## Einrichtung

`services/bh-mcp-gateway/servers.json`, Eintrag `dochub`; `.env` mit den drei `BH_DOCHUB_*`-Werten, dann `platform/gateway/setup-mcp-gateway.sh`. BH Vorgänge muss die Person einmal als Admin im Browser geöffnet haben (auch für das DMS). Grenzen: [LIMITATIONS.md](LIMITATIONS.md).

## Version

26.12.1 (erste Fassung)
