# BH Immobilien: Produktkontext und Entscheidungen

## Zweck

Eine Quelle für privat gehaltene, vermietete Wohnungen statt einer Tabelle, und die Grundlage der jährlichen Nebenkostenabrechnung. Vorbild: Property Building, Property Unit, Rental Agreement, Service Contract und Bank Account in Salesforce.

## Entscheidungen

- Struktur nach `docs/DATA_MODEL.md`: eigene Objekte, echte Fremdschlüssel, Sperren in der Datenbank, jede Angabe einmal.
- Nur Admins. Andere Rollen bekommen 403, Seiten wie Daten.
- Archivieren statt Löschen.
- Die Nebenkosten-Vorschau rechnet nur. Kein Brief, kein Versand.
- Ein neuer Stand (Miete, Hausgeld, Grundsteuer) beendet den offenen davor am Vortag; andere Überschneidungen werden abgelehnt.
- Finanzen bleibt unverändert; Übernahme nur nach Bestätigung mit fester Kennung.

## Nachbarn

Finanzen (Wohnungen, Verträge: nur für den Abgleich), Kontakte (Personen und Firmen), DMS (Dokumente), Vorgänge (offene Vorgänge), MCP-Gateway über den Skill `bh-properties`.
