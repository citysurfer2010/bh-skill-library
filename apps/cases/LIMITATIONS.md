# BH Vorgänge: Bekannte Einschränkungen

## Priorität
- Kritisch: Datenverlust, Sicherheit, funktionaler Ausfall
- Wichtig: UX, Skalierung, Performance
- Später: nice-to-have

## Module

| Modul | Datei | Offene Punkte |
|-------|-------|---------------|
| Rechte | lib/people.js, lib/app-caller.js | Wichtig: Werkzeuge wirken erst nach der ersten Anmeldung der Person im Browser; ein entzogenes Admin-Recht merkt die App beim Gateway-Aufruf erst, wenn die Person die App wieder öffnet (Einschränkung der Personen über `users` in `servers.json`) |
| Nebenkosten | lib/type-seed.js | Wichtig: Die Frist rechnet mit dem Kalenderjahr als Abrechnungszeitraum; bei abweichendem Zeitraum die Frist von Hand setzen. Kein Brief, keine Verteilung der Kosten |
| Auswahl | lib/targets.js | Später: finance hat keine Suche, seine Listen werden geholt und in der App gefiltert (finance gibt höchstens 500 Zahlungen) |
| Liste | lib/query.js | Später: höchstens 500 Zeilen in der Oberfläche, ohne Seitenabruf vom Server |
| Board | public/components/case-board.js | Später: Untervorgänge stehen als eigene Karten da („Nur Hauptvorgänge“ blendet sie aus); Ziehen nur mit der Maus. Auf dem Handy sind die Seitengrößen der Liste ausgeblendet |
| Einstellungen | public/components/case-settings.js | Später: Titelvorlage, Art der Untervorgänge und Fristregel nur im Startbestand, nicht in der Oberfläche |
| Erinnerung | — | Wichtig: keine Morgenmeldung durch Zottel zu überfälligen Vorgängen |

## Prozess

Neue Einschränkung erkannt: sofort hier eintragen, nicht merken. Bei Umsetzung mit Datum nach „Erledigt“ verschieben.
