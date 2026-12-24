---
name: bh-cases
description: BH Vorgänge, das gemeinsame Board der BH Platform (App apps/cases). Nutzen bei „was ist offen?“, „was ist überfällig?“, „leg einen Vorgang an“, Wiedervorlagen, Nebenkostenabrechnungen, Schäden, Mieterwechsel und allem, was jemand bis zu einer Frist abarbeiten muss.
---

# Skill: BH Vorgänge

## Zweck

Ein Board für Nutzer, Zottel und Entwicklungs-Agenten: was ist abzuarbeiten, wer ist dran, bis wann. Die Regeln stehen in der App (`apps/cases/BUSINESS_LOGIC.md`), dieser Skill reicht nur durch.

## Werkzeuge (am Gateway `cases_<name>`)

| Werkzeug | Zweck |
|---|---|
| `list`, `get`, `types` | Lesen: Liste mit Filtern, ein Vorgang mit Verlauf, Vorgangsarten |
| `create`, `createSub` | Vorgang oder Untervorgang anlegen |
| `update` | Status, wer ist dran, Frist, nächster Schritt, alle Felder (mit `version` aus `get`) |
| `actions`, `addAction`, `changeAction`, `skipAction` | Was die Person zu tun hat; Aktion anlegen (E-Mail-Entwurf senden, Seite öffnen, abhaken), ändern, erledigen, mit Grund nicht machen |
| `proposals`, `decideProposal` | Vorgeschlagene neue Vorgänge aus E-Mails und Dokumenten; anlegen, zu einem vorhandenen legen oder verwerfen (nur wenn die Person es sagt) |
| `comment` | Kommentar in den Verlauf |
| `document` | Unterlage abhaken oder mit Beleg verknüpfen |
| `search_targets`, `link`, `unlink` | Verknüpfungen: erst suchen, dann mit genauer Kennung verknüpfen |
| `delete` | Nur eigene, leere Vorgänge |
| `addSubtype`, `changeSubtype` | Unterarten (Gewerke) pflegen |
| `followup` | Folgevorgang (Wohnung, Mieter, Bezug übernommen) |
| `listCosts`, `addCost`, `changeCost`, `removeCost`, `costs` | Kosten eines Vorgangs und über alle Vorgänge |
| `suggestBooking`, `accounts` | Passende Buchungen und Konten (zuordnen nur ein Mensch) |
| `getPayment`, `paymentSuggestions`, `preparePayment`, `linkPayment`, `paymentAccount` | Zahlung lesen, Empfänger/IBAN vorschlagen, vorbereiten oder offene Rechnung verknüpfen |
| `createContact`, `contactInfo` | Firma anlegen, Telefon und Zahl der Vorgänge |
| `subject`, `letter`, `mails`, `decideMail` | Betreff mit Nummer, Sendung in BH Versand anlegen, E-Mails lesen, vorgeschlagene E-Mail zuordnen oder ablehnen |

„Bezahlt am“ an Kostenzeilen, Abschließen trotz offener Zahlung, Bestätigen, QR-Code, „bezahlt“, Buchung zuordnen und Zahlung verwerfen gibt es nicht als Werkzeug: das macht ein Mensch im Browser.

Nur die Einstellungen (Vorgangsarten) gibt es bewusst nicht als Werkzeug.

## Regeln für Agenten

- Wofür ein Vorgang angelegt wird und was hineingehört, steht als `guide` in der Antwort von `types`: vor dem Anlegen lesen.
- Vor dem Anlegen mit `list` prüfen, ob es den Vorgang schon gibt; wiederholbare Aufrufe mit `external_key`.
- Ist etwas für die Person zu tun, eine Aktion anlegen: Titel = was, Detail = wie. Einen E-Mail-Entwurf immer als `kind: mail` anhängen; gesendet wird er nur durch ihren Klick.
- Nie eine Kennung raten. Passen mehrere Treffer, nachfragen.
- `close_children` nur setzen, wenn die Person zugestimmt hat.
- Private Vorgänge sieht nur, wer sie angelegt hat.

## Einrichtung

Am MCP-Gateway (`services/bh-mcp-gateway/servers.json`, Eintrag `cases`) mit `BH_CASES_URL` und `BH_ACT_AS_SECRET`. Die Werkzeuge wirken erst, nachdem die Person die App einmal als Admin im Browser geöffnet hat: Die App ordnet den Gateway-Benutzernamen dem Teil der Adresse vor dem @ zu, nur wenn er eindeutig ist. Weitere Personen in `users` eintragen.

## Version

26.12.6 (Regel, wann ein Vorgang nötig ist; Vorschläge aus E-Mails und Dokumenten)
