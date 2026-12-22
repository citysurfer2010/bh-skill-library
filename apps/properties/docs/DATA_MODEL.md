# BH Immobilien: Datenmodell

Grundsatz wie in Salesforce: eigene Objekte mit echten Beziehungen, jede Angabe genau einmal. Verbindlich sind `lib/model/*.js` (Felder) und `lib/model/schema-sql.js` (Tabellen und Sperren); dieses Dokument beschreibt sie.

## Objektdiagramm

```mermaid
erDiagram
  PROPERTY ||--o{ BUILDING : hat
  BUILDING ||--o{ UNIT : hat
  UNIT ||--o{ AGREEMENT_UNIT : ""
  RENTAL_AGREEMENT ||--o{ AGREEMENT_UNIT : ""
  RENTAL_AGREEMENT ||--o{ AGREEMENT_PARTY : "Mieter, Bürge"
  RENTAL_AGREEMENT ||--o{ AGREEMENT_TERM : "Vertragspositionen"
  UNIT ||--o{ UNIT_CHARGE : Hausgeld
  UNIT ||--o{ TAX_NOTICE : Grundsteuer
  UNIT ||--o{ COST_STATEMENT : Hausgeldabrechnung
  COST_STATEMENT ||--o{ COST_ITEM : Posten
  RENTAL_AGREEMENT ||--o{ UTILITY_STATEMENT : Nebenkostenabrechnung
  UTILITY_STATEMENT ||--o{ UTILITY_LINE : Positionen
  BANK_ACCOUNT ||--o{ ACCOUNT_ASSIGNMENT : ""
  ACCOUNT_ASSIGNMENT }o--|| UNIT : "oder Liegenschaft, Gebäude, Mietverhältnis"
  PROPERTY ||--o{ PROPERTY_ROLE : "oder Gebäude, Einheit"
  PROPERTY ||--o{ SERVICE_CONTRACT : "oder Gebäude, Einheit"
```

## Felder aller Objekte

`id` (stabil), `number` (sprechend), `external_key` (eindeutig je Anleger), `archived_at` (Archivieren statt Löschen), `created_by/at`, `updated_by/at`, `version` (gleichzeitiges Ändern: 409). Der Status ist „Aktiv“ oder „Archiviert“; Mietverhältnis und Nebenkostenabrechnung haben zusätzlich ihren fachlichen Status.

| Objekt (Schlüssel, Nummer) | Fachfelder | Beziehungen |
|---|---|---|
| `property` P- | Name, WEG-Bezeichnung, Liegenschaftsnummer, Gesamt-MEA, Notiz | |
| `building` B- | Name, Straße, Hausnummer, PLZ, Ort, Baujahr | property |
| `unit` U- | Nummer, Art, Lage, Wohnfläche, Zimmer, MEA, Nutzung, Nutzernummer Messdienst, Kaufdatum, Kaufpreis, Finanz-Kennung | building |
| `property_role` PR- | Rolle, Kontakt-ID, Anteil %, gültig von/bis | genau eines: property, building, unit |
| `agreement` RA- | Beginn, Ende, Kündigung am, Entwurf, Kaution (Betrag, Art, eingegangen, ausgezahlt), Versandart, Nachsendeanschrift, Notiz | |
| `agreement_unit` AU- | Rolle (Wohnung, Stellplatz, Keller, Gewerbe), gültig von/bis | agreement, unit |
| `agreement_party` AP- | Rolle (Hauptmieter, Mitmieter, Bürge), Kontakt-ID, gültig von/bis | agreement |
| `term` RT- | Art (Kaltmiete, BK-Vorauszahlung, Heizkosten-Vorauszahlung, Stellplatz, Pauschale, Sonstiges), Betrag monatlich in Cent, gültig von/bis, Grund | agreement |
| `charge` UC- | Art (Hausgeld ohne Rücklage, Rücklage), Betrag monatlich, gültig von/bis, Grund | unit |
| `tax_notice` TX- | Jahresbetrag, gültig von/bis, Bescheiddatum, Beleg (DMS) | unit |
| `contract` SC- | Art, Titel, Anbieter (Kontakt-ID), Vertragsnummer, Beginn, Ende, Kündigungsfrist und Verlängerung in Monaten, Kosten, Turnus, umlagefähig, Finanz-Vertragsnummer | genau eines: property, building, unit |
| `bank_account` BA- | Inhaber, Bezeichnung, IBAN (Prüfsumme), Notiz | |
| `account_assignment` BZ- | Zweck (Mieteingang, Hausgeld, Kaution, Rücklage der WEG), gültig von/bis | bank_account und genau eines: property, building, unit, agreement |
| `cost_statement` CS- | Zeitraum, Quelle, Datum, Beleg, Status (Offen, Teilweise, Vollständig), Hausgeld-Soll | unit |
| `cost_item` CI- | Kostenart, Betrag, umlagefähig, Verteilerschlüssel, CO2-Anteil Vermieter, Betrag bereits ohne CO2, davon Heizung (bei Sammelposten), Beleg | cost_statement |
| `utility_statement` NK- | Zeitraum, Fassung, korrigierte Fassung, tatsächlich gezahlt, tatsächlicher Heizkostenanteil (mit „bereits ohne CO2“), Heizkosten-Methode, Mieter und Anschrift, Storno-Grund, Status (Entwurf, Freigegeben), Ergebnis | agreement |
| `utility_line` NL- | Reihenfolge, Art, Bezeichnung, Ausgangsbetrag, Zähler und Nenner (Tage), Betrag, Rechenweg | utility_statement |
| `link` LK- | Art (Kontakt, Dokument, Vorgang, Drive-Datei, Link), Kennung, Bezeichnung | genau eines: property, unit, agreement |

Stammdaten mit festem Schlüssel: `unit_kinds`, `cost_types` (§ 2 BetrKV mit Vorgabe umlagefähig, Kennzeichen Heizung), `roles`, `contract_types`, `account_purposes`, `term_types`, `degree_days` (Gradtagstabelle in Tausendsteln: Jan 170, Feb 150, Mär 130, Apr 80, Mai 40, Jun–Aug 40, Sep 30, Okt 80, Nov 120, Dez 160).

## Berechnet, nie gespeichert

- Status des Mietverhältnisses: Entwurf, Aktiv, Gekündigt, Beendet (aus Entwurf, Kündigung, Ende und heute).
- Nutzung der Einheit (`usage_now`): läuft heute ein Mietverhältnis, ist sie vermietet; sonst gilt die eingetragene Nutzung Eigennutzung, andernfalls Leerstand.
- Nächster Kündigungstermin eines Vertrags.
- Summen der Hausgeldabrechnung (aus den Posten) und die Vorschau der Nebenkosten.

Ausnahme: Beim Freigeben einer Nebenkostenabrechnung werden Positionen und Ergebnis als fester Stand gespeichert.

## Sperren in der Datenbank

- Fremdschlüssel (`PRAGMA foreign_keys=ON`), `CHECK` und `UNIQUE`. Eindeutigkeit gilt nur für nicht archivierte Einträge; die Finanz-Verweise (`finance_unit_key`, `finance_ref`) bleiben auch archiviert belegt (dann wiederherstellen).
- Eigentümeranteile eines Ortes zusammen höchstens 100 % an jedem Tag.
- Keine Mietposition vor Vertragsbeginn.
- Je Mietverhältnis keine überlappenden Abrechnungszeiträume; je Fassung höchstens eine Korrektur.
- Keine zwei gleichzeitig laufenden Mietverhältnisse (ohne Entwurf) für dieselbe Einheit.
- Keine überlappenden Zeiträume: Vertragspositionen je Mietverhältnis und Art, Hausgeld je Einheit und Art, Grundsteuer je Einheit, Rollen je Ziel, Rolle und Kontakt, Kontozuordnung je Konto, Ziel und Zweck.
- Grundsteuer steht nur im Bescheid, nie zusätzlich als Kostenposten.
- Freigegebene Nebenkostenabrechnung samt Positionen ist unveränderlich, auch gegen `INSERT OR REPLACE` (`recursive_triggers`, Trigger vor dem Einfügen).
- Verlauf je Feld (`events`) ist nur anfügbar.

## Schema-Version

`PRAGMA user_version`, Schritte in `lib/migrate.js`. Trigger, Sicht und eindeutige Indizes werden bei jedem Start neu angelegt.

## Zuständigkeit (welche App ist Quelle)

| Angabe | Quelle | Hier |
|---|---|---|
| Gebäude, Einheiten, Mietverhältnisse, Verträge am Objekt, Kontozuordnung, Abrechnungsdaten | BH Immobilien | geführt |
| Buchungen, Kontostände, Kategorien, Zahlungen, Darlehen, Marktwert | Finanzen | nicht geführt |
| Personen und Firmen | Kontakte | nur Kontakt-ID, Bezeichnung als Anzeige-Kopie |
| Dokumente | DMS | nur Verweis |
| Aufgaben | Vorgänge | nur Verweis |

## Abgleich mit Finanzen

Finanzen führt heute Wohnungen (`estate_units`, Kennung `unit_key`; gelesen von DMS, Vorgängen, Schlüsselverwaltung, Zottel) und Verträge (`contracts`, V-Nummern; gelesen vom DMS). Beides bleibt unverändert. Übernommen wird nur nach Bestätigung mit fester Kennung: `unit.finance_unit_key` und `contract.finance_ref` sind eindeutig, ein zweiter Lauf legt nichts an. Gebäude, Nummer und Art wählt die Person, es wird nichts aus Namen geraten.

### Plan: Finanzen liest später hier

1. `GET /api/external/records/unit` liefert je Einheit `finance_unit_key`. Finanzen kann Fläche, Eigentümer und Jahresmiete von dort anzeigen, der Schlüssel `unit_key` bleibt für Darlehen und Zahlungen.
2. Danach schreibt Finanzen diese Felder nicht mehr (`sqm`, `owner`, `rent_year_cents`), und `/api/external/units` bleibt als Adresse für die anderen Apps bestehen.
3. Verträge mit Wohnungsbezug werden in Finanzen nur noch angezeigt, mit `finance_ref` als Brücke.

Jeder Schritt ist eine eigene Änderung an Finanzen und nicht Teil dieser Fassung.
