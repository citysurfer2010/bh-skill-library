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
  RENTAL_AGREEMENT ||--o{ DEPOSIT : Kaution
  DEPOSIT ||--o{ DEPOSIT_MOVEMENT : Bewegungen
  DEPOSIT ||--o{ DEPOSIT_CLAIM : Einbehalte
  DEPOSIT ||--o{ DEPOSIT_SETTLEMENT : Abrechnungen
  UNIT ||--o{ METER : "oder Gebäude"
  METER ||--o{ METER_READING : Stände
  BANK_ACCOUNT ||--o{ DEPOSIT : "liegt auf"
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
| `building` B- | Name, Straße, Hausnummer, PLZ, Ort, Baujahr, Heizungsart, Heizung zentral oder Etage, Energieausweis (gültig bis, Bedarf oder Verbrauch, Klasse, Kennwert), Denkmalschutz, Notiz | property |
| `unit` U- | Nummer, Art, Lage, Wohnfläche, Zimmer, MEA, Nutzung ohne Mietverhältnis (nur Eigennutzung oder leer), Rechtsform (nur Stellplatz und Keller: Teileigentum, Sondernutzungsrecht, ohne eigenes Recht), Nutzernummer Messdienst, Übergang von Nutzen und Lasten (`purchase_date`), Kaufpreis, Finanz-Kennung, Stockwerk, Bäder, Balkon, Einbauküche, Kellernummer, Grundbuch (Amtsgericht, Grundbuch von, Blatt), Notiz | building; `belongs_to` eine andere Einheit desselben Gebäudes |
| `property_role` PR- | Rolle (Eigentümer, Verwaltung, Hausmeister, Messdienst, Beirat), Kontakt-ID, Anteil %, gültig von/bis, Notiz | genau eines: property, building, unit |
| `agreement` RA- | Beginn, Ende, Kündigung eingegangen am, gekündigt von (Mieter, Vermieter), Entwurf, Nebenkosten (Pflicht: Vorauszahlung mit Abrechnung, Pauschale, Inklusivmiete), Mietanpassung (keine, Staffel, Index), Personen im Haushalt, keine Kaution vereinbart, übergeben am, zurückgegeben am, Unterschrift, Kündigungsausschluss bis, Schlüssel, Schlüssel zurückgegeben, Kleinreparaturen (je Fall, % im Jahr), besondere Vereinbarungen, Vertrag (DMS), Versandart, Nachsendeanschrift, Notiz | |
| `agreement_unit` AU- | Rolle (Wohnung, Stellplatz, Keller, Gewerbe), gültig von/bis | agreement, unit |
| `agreement_party` AP- | Rolle (Hauptmieter, Mitmieter; der Bürge steht an der Kaution), Kontakt-ID, gültig von/bis | agreement |
| `term` RT- | Art (Kaltmiete, BK-Vorauszahlung, Heizkosten-Vorauszahlung, Stellplatz, Pauschale, Sonstiges, Mietminderung als positiver Betrag), Betrag monatlich in Cent, gültig von/bis, Grund (auch Vergleichsmiete, Modernisierung), Notiz, Beleg | agreement; `unit` (freiwillig, eine Einheit des Mietverhältnisses, z. B. einer von zwei Stellplätzen) |
| `deposit` KT- | Art (Barkaution, Sparbuch, Bürgschaft, Verpfändung), Soll, fällig am, Raten (1 bis 3), Bürge (Kontakt, nur Bürgschaft), Dokument, Notiz | agreement (mehrere je Mietverhältnis), bank_account (dort soll sie liegen) |
| `deposit_movement` KB- | Art (Einzahlung Mieter, Umbuchung, Zinsen, Verrechnung, Rückzahlung, Bürgschaft erhalten, zurückgegeben, in Anspruch genommen), Betrag > 0 (ganze Cent, höchstens 10 Mio. €), gebucht am, Buchung in Finanzen, Notiz; wird nie geändert | deposit, from_account, to_account, claim, reverses |
| `deposit_claim` KE- | Grund (Mietrückstand, Nebenkosten, Schaden/Reparatur, Sonstiges), Jahr (Pflicht bei Nebenkosten), Betrag, Begründung (Pflicht), Beleg, Status (Vorbehalten, Festgestellt, Freigegeben) | deposit |
| `deposit_settlement` KA- | Abgerechnet am, Schreiben (DMS), Notiz und die beim Anlegen festgehaltenen Beträge: Guthaben mit Zinsen, Mietrückstand, Schäden, Einbehalt Nebenkosten, Sonstiges, Auszahlung, Nachforderung; wird nie geändert | deposit, reverses (Storno) |
| `meter` Z- | Art (Kaltwasser, Warmwasser, Wärmemenge, Heizkostenverteiler, Strom, Gas, Sonstiger), Zählernummer, Maßeinheit, Raum, Einbauort, Liefervertrag (Mieter, Vermieter, WEG), eingebaut am, geeicht bis, ausgebaut am, Beleg, Notiz | genau eines: building, unit; predecessor (ersetzter Zähler) |
| `meter_reading` ZS- | Abgelesen am, Stand (leer nur bei Rücknahme durch Korrektur), Maßeinheit, Anlass, Quelle, Grund der Korrektur, Beleg, Notiz; wird nie geändert | meter, agreement, corrects |
| `charge` UC- | Art (Hausgeld ohne Rücklage, Rücklage), Betrag monatlich, gültig von/bis, Grund, Zahlungsart | unit, Zahlkonto (`pay_account`) |
| `tax_notice` TX- | Jahresbetrag, gültig von/bis, Bescheiddatum, Beleg (DMS), Kassenzeichen, Behörde (Kontakt), Anteil (Grundbuchblatt), Zahlungsart | unit, Zahlkonto (`pay_account`) |
| `contract` SC- | Art, Titel, Anbieter (Kontakt-ID), Vertragsnummer, Beginn, Ende, Kündigung am, Kündigungsfrist und Verlängerung in Monaten, Kosten, Turnus, umlagefähig, Finanz-Vertragsnummer, Kundennummer, Objektnummer, Zahlungsart (Lastschrift, Überweisung, Dauerauftrag), Dokument (DMS), Notiz, zuletzt geprüft, Prüfintervall in Monaten | genau eines: property, building, unit; Zahlkonto (`pay_account`) |
| `bank_account` BA- | Inhaber, Bezeichnung, IBAN (Prüfsumme), Institut, BIC (8 oder 11 Zeichen), Kontoart (Girokonto, Kautionskonto, Sparbuch, Rücklage, Konto der WEG), gültig von/bis, Notiz | |
| `account_assignment` BZ- | Zweck (Mieteingang, Hausgeld, Kaution, Rücklage der WEG), gültig von/bis | bank_account und genau eines: property, building, unit, agreement |
| `cost_statement` CS- | Zeitraum, Quelle, Datum, Beleg, Status (Offen, Teilweise, Vollständig), Hausgeld-Soll | unit |
| `cost_item` CI- | Kostenart, Betrag, umlagefähig, Verteilerschlüssel, CO2-Anteil Vermieter, Betrag bereits ohne CO2, davon Heizung (bei Sammelposten), Bezeichnung laut Abrechnung (`title`, ab 26.12.10), Beleg | cost_statement |
| `utility_statement` NK- | Zeitraum, Fassung, korrigierte Fassung, tatsächlich gezahlt, Ablesewerte Heizung, Warmwasser, Kaltwasser (mit „bereits ohne CO2“), Heizkosten-Methode, Mieter und Anschrift, Storno-Grund, Status (Entwurf, Freigegeben), Ergebnis | agreement |
| `utility_line` NL- | Reihenfolge, Art, Bezeichnung, Ausgangsbetrag, Zähler und Nenner (Tage), Betrag, Rechenweg | utility_statement |
| `link` LK- | Art (Dokument, Vorgang, Drive-Datei oder Ordner, Link), Kennung, Bezeichnung | genau eines: property, building, unit, agreement |

Stammdaten mit festem Schlüssel: `unit_kinds`, `cost_types` (§ 2 BetrKV mit Vorgabe umlagefähig, Kennzeichen Heizung), `roles`, `contract_types`, `account_purposes`, `term_types`, `degree_days` (Gradtagstabelle in Tausendsteln: Jan 170, Feb 150, Mär 130, Apr 80, Mai 40, Jun–Aug 40, Sep 30, Okt 80, Nov 120, Dez 160).

## Mieterkonten

Eigene Tabellen (`lib/model/ledger-sql.js`), keine Objekte der allgemeinen Routen. Nummern: MP- Posten, ZB- Zahlung, MB- Buchung.

| Tabelle | Inhalt |
|---|---|
| `ledger_account` | je Mietverhältnis Buchungsbeginn (Monat), Anfangssaldo mit Notiz, version |
| `ledger_item` | Forderung, Gutschrift, Saldovortrag: Monat, Art, Einheit, Datum, fällig, Betrag (Gutschrift negativ), Herkunft, Anteilstage, RT-Verweise, Abrechnung, Buchung, Schlüssel `slot`, Gegenbuchung, Grund |
| `ledger_booking` | Kopf einer Buchung von Hand samt Angaben je Art (Minderung, Raten, Kaution); storniert, nie geändert |
| `ledger_payment` | Bankbuchung (eindeutige Finanz-ID) oder Zahlung von Hand |
| `ledger_share` | Teil einer Zahlung: Miete, Kaution (Vermerk), nicht Miete, verknüpft, zurückgegangen; einmal lösbar |
| `ledger_payer`, `ledger_flag`, `ledger_state` | bestätigte Zahler; Kennzeichen je Forderung; Stand des Laufs, je Konto verschwundene oder geänderte Buchungen (`gone:`) und Ersatz (`replaces:`) |

Sperren: nichts wird gelöscht, ersetzt oder geändert außer Storno bzw. Lösen; je `slot` höchstens eine nicht stornierte Zeile; je Zeile eine Gegenbuchung mit gleichem Betrag; Anteile höchstens so hoch wie die Zahlung. Verrechnung, Salden, Status werden berechnet, nie gespeichert.

## Version 5: Kosten, Verträge, Konten

| Objekt | Neu | Entfallen |
|---|---|---|
| agreement | heating_arrangement, operating_costs_clause(_text), minor_repair_clause, _cents, _year_pct, _year_cents, _year_basis, _wording, _document_ref, _page | |
| cost_exclusion (KX), repair_decision (RD) | neu | |
| cost_statement | resolved_on, peak_cents, paid_difference_cents, balance_cents | |
| cost_item, utility_line | total_cents, key_share, key_total (Zeile auch allocation_key, cost_ref, document_ref) | |
| utility_statement | co2_checked, repairs_only, sent_on, sent_via, received_on, delivery_document_ref, dispatch_ref | |
| charge | contract, status, resolved_on, document_ref, plan_ref, note, Art special_levy | payment_method, pay_account |
| tax_notice | interval, tax_office_ref_no, note, payee_account | |
| contract | subtype, payee_account, last_check_document_ref, next_check_manual_on, Arten inkl. service | allocatable |
| bank_account | holder_ref, source_note, document_ref, weg_property, weg_purpose, valid_from (Pflicht), valid_from_estimated, phone_confirmed_on/_by, Art loan | Art reserve |
| standing_order (DA), standing_order_item (DI) | neu | |

Zwecke der Kontozuordnung: nur noch rent, deposit. Umstieg 4 → 5: Daten mit entfallenen Zwecken oder Kontoart Rücklage (auch archiviert) brechen den Start ab, nichts wird geändert. Je Wohnung mit Hausgeld entsteht der Vertrag, Zahlweise und Konto wandern dorthin; Konten ohne Beginn bekommen den ersten bekannten Tag, als geschätzt markiert. An einer freigegebenen Abrechnung dürfen nur Versand, Zugang, Beleg und die Versandnummer ergänzt werden.

## Kündigung in einem Schritt (`lib/model/notice-sql.js`)

`notice`: je erfasster Kündigung Mietverhältnis, „Schreiben vom“, DMS-Dokument, Sprache der Bestätigung, früheres Vertragsende (für das Zurücknehmen) und Fortschritt (Vorgangsnummern, Entwurf). Höchstens eine nicht zurückgenommene je Mietverhältnis. Kündigung, „Gekündigt von“ und Ende stehen nur am Mietverhältnis.

## Berechnet, nie gespeichert

- Status des Mietverhältnisses: Entwurf, Beendet, Gekündigt, Noch nicht begonnen, Aktiv (aus Entwurf, Ende, Kündigung, Beginn und heute).
- Nutzung der Einheit (`usage_now`): läuft heute ein Mietverhältnis, ist sie vermietet; sonst gilt die eingetragene Nutzung Eigennutzung, andernfalls Leerstand.
- Nächster Kündigungstermin eines Vertrags.
- Mietverhältnis: Gesamtmiete (`total_rent_cents`, alle Positionen am Stichtag; vor Beginn am Tag der ersten Position), befristet (`fixed_term`, Ende ohne Kündigung), Vermieter (`landlords`, Eigentümer der Einheit vor Gebäude vor Liegenschaft), Mietkonto (`rent_account`: Zuordnung am Mietverhältnis vor Einheit vor Gebäude vor Liegenschaft), Kautionskonto (`deposit_account`: Konto der Kaution, Barkaution zuerst, dort wo das Geld liegt, sonst wo es liegen soll; erst ohne Kaution mit Konto die Zuordnung). Stichtag: heute, vor Beginn der Beginn, nach dem Ende der letzte Tag. Mieter in allen Listen: die an diesem Tag gültigen Parteien ohne Bürgen.
- Kaution: Ist erhalten (`received_cents`, Einzahlungen und erhaltene Bürgschaft), fehlt (`missing_cents` = Soll − Ist, nie unter 0), Bestand (`balance_cents`, mit Zinsen) und je Konto (`balances`), offene Einbehalte (`reserved_cents`: nicht freigegeben, noch nicht verrechnet), auszahlbar (`payable_cents` = Bestand − offene Einbehalte; bei Bürgschaft leer, dafür `to_return`), Nachforderung (`back_claim_cents`), aufzufüllen (`refill_cents`). Status: In Abrechnung (beendet, Bestand > 0), Abgerechnet (beendet, etwas eingegangen, Bestand 0), Aufzufüllen (läuft, nach Verrechnung, Rückzahlung, Rückgabe oder Inanspruchnahme unter Soll), Vollständig, Teilweise eingegangen, Offen.
- Nachforderung (`back_claim_cents`) nur aus **festgestellten** offenen Einbehalten über dem Bestand; vorbehaltene zählen nie.
- Vorschlag für den Nebenkosten-Einbehalt (`utility_suggestions`), Hinweise am Mietverhältnis (`notices`) und nächster Erhöhungstermin (`next_increase_on`), Regeln in `BUSINESS_LOGIC.md`.
- Zähler: Status (Aktiv, Ausgebaut), Hinweise, letzter Stand; je Stand Verbrauch und Tage seit dem Vorstand, ob er zählt und womit er korrigiert ist; je Mietverhältnis Verbrauch, auch über einen Zählertausch.
- Einbehalt: verrechnet und offen. Bewegung: storniert und womit, laufender Bestand nach Buchungsdatum (`balance_after_cents`, stornierte Paare zählen nicht).
- Vertrag: Status (Künftig, Laufend, Gekündigt = „Kündigung am“ gesetzt und Ende nicht vorbei, Beendet = Ende vorbei und gekündigt oder ohne Verlängerung), nächste Prüfung (letzte Prüfung, sonst Beginn, plus Intervall), Jahresbetrag (`annual_cents`, nicht bei einmalig).
- Summen der Hausgeldabrechnung (aus den Posten) und die Vorschau der Nebenkosten.

Ausnahme: Beim Freigeben einer Nebenkostenabrechnung werden Positionen und Ergebnis als fester Stand gespeichert.

## Sperren in der Datenbank

- Fremdschlüssel (`PRAGMA foreign_keys=ON`), `CHECK` und `UNIQUE`. Eindeutigkeit gilt nur für nicht archivierte Einträge; die Finanz-Verweise (`finance_unit_key`, `finance_ref`) bleiben auch archiviert belegt (dann wiederherstellen).
- Eigentümeranteile eines Ortes zusammen höchstens 100 % an jedem Tag.
- Keine Mietposition vor Vertragsbeginn.
- Je Mietverhältnis keine überlappenden Abrechnungszeiträume; je Fassung höchstens eine Korrektur.
- Keine zwei gleichzeitig laufenden Mietverhältnisse (ohne Entwurf) für dieselbe Einheit.
- Keine überlappenden Zeiträume: Vertragspositionen je Mietverhältnis, Art und Einheit, Hausgeld je Einheit und Art, Grundsteuer je Einheit, Rollen je Ziel, Rolle und Kontakt, Kontozuordnung je Konto, Ziel und Zweck.
- Grundsteuer steht nur im Bescheid, nie zusätzlich als Kostenposten.
- Kaution: Bestand je Kaution und je Konto nie negativ (Sicht `deposit_ledger`), auch nicht in der Reihenfolge der Buchungsdaten (Sicht `deposit_effective` ohne stornierte Paare); Buchungsdatum nie in der Zukunft; Verrechnung und Inanspruchnahme nur auf einen festgestellten Einbehalt derselben Kaution und höchstens in seiner Höhe; ein verrechneter Einbehalt bleibt festgestellt und nie kleiner als das Verrechnete; Bewegungsart passt zur Kautionsart; Von- und Auf-Konto je Art verboten oder erlaubt; Art und Mietverhältnis fest, sobald es Bewegungen gibt; „keine Kaution“ und eine Kaution schließen sich aus; Kaution und Mietverhältnis mit Bestand lassen sich nicht archivieren; auf Archiviertes (Kaution, Mietverhältnis, Konto, Einbehalt) wird nicht gebucht; Beträge nur ganze Cent bis 10 Mio. €.
- Kautionsabrechnungen und Zählerstände sind unveränderlich wie Bewegungen; Storno bzw. Korrektur ist eine neue Zeile mit Verweis (je Zeile höchstens eine).
- Zählerstand: nicht in der Zukunft, nicht nach dem Ausbau, Maßeinheit wie am Zähler, Mietverhältnis nur das der Einheit; Korrektur nur mit Grund und am selben Zähler. Mit Ständen bleiben Art, Maßeinheit und Ort des Zählers fest, das Ausbaudatum liegt nicht vor einem Stand. Vorgänger: anderer Zähler derselben Art am selben Ort.
- Eine Position mit Einheit nennt eine Einheit des Mietverhältnisses; Rechtsform nur bei Stellplatz und Keller.
- Kautionsbewegungen sind unveränderlich (auch gegen `DELETE` und `INSERT OR REPLACE`; nach dem Einfügen darf nur die Nummer vergeben werden) und nie archiviert; Storno ist eine Gegenbuchung mit Verweis, je Bewegung genau eine, nicht vor der stornierten Buchung datiert. Auch `deposit` und `deposit_claim` lassen sich nicht per `REPLACE` ersetzen.
- Eine Einheit gehört (`belongs_to`) nur zu einer anderen desselben Gebäudes: nicht zu sich selbst, keine Kette.
- Freigegebene Nebenkostenabrechnung samt Positionen ist unveränderlich, auch gegen `INSERT OR REPLACE` (`recursive_triggers`, Trigger vor dem Einfügen).
- Verlauf je Feld (`events`) ist nur anfügbar.

## Schema-Version

`PRAGMA user_version` (heute 6; Schritt 6 ergänzt `utility_statement.heating_source`, `utility_statement.missing_costs_reason`, `charge.retro_settled_on`, `repair_decision.clause_note`; `repairs_only` gehört zum eindeutigen Index der Abrechnung), Schritte in `lib/migrate.js`. Schritt 4 legt jede Tabelle nach der heutigen Definition neu an und übernimmt, was unter gleichem Namen da war (Spalten, Prüfungen und Verweise wie bei einer Neuanlage; Fremdschlüssel werden am Ende geprüft). Bestehende Einträge: Nebenkosten aus den Positionen (Pauschale ohne Vorauszahlung sonst Vorauszahlung), Nutzung „Vermietet“ und „Leerstand“ wird leer. Der Start bricht vor jeder Änderung mit Meldung ab, wenn alte Kautionsangaben, die Rollen Versorger oder Bürge oder Verweise auf Kontakte erfasst sind. Trigger, Sichten und eindeutige Indizes werden bei jedem Start neu angelegt.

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

## Mietanpassungen (`lib/model/adjust-sql.js`)

Eigene Tabellen, per `CREATE TABLE IF NOT EXISTS`, nicht über die Objektdefinitionen.

- `adjust` (MA-…): Mietverhältnis, Art, Position (`term_kind`, `unit`), Status, alt/neu in Cent, Daten (frühestens, wirksam, verschickt, Zugang, Zustimmungs- und Klagefrist), Rechenweg (`calc`), Sendung, angelegte Positionen (`term_number`, bei zwei mit Komma), beide Vorauszahlungen in `positions`, Antwort zur Kündigung (`termination_answer`), Rest erledigt (`rest_closed_at`). Eindeutiger Teilindex: eine offene je Position. Verlauf in `events` (`rent_adjustment`).
- `adjust_letter`: jeder freigegebene Brief mit Prüfsumme und Fingerabdruck, unveränderlich; der jüngste gilt.
- `adjust_value`: VPI-Werte und Mietspiegelwerte je Einheit (mit Ausgabe) mit Quelle und Stand; der jüngste Eintrag gilt.
- `adjust_setting`: Basismonat des Index, erfasste Vereinbarung zur Erhöhung je Mietverhältnis.
- `adjust_action`: einmal je Anlass angelegte Aktionen.

