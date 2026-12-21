# DMS-Metadaten: Abgleich mit d.velop und Festlegung für BH

Stand 21.12.2026. Vorlage war der d.velop-Feldsatz eines Hausverwalters (Kategorie + Auswahl, Bezeichnung,
Nummernkreis der Objekte, Kreditor, Partnerreferenz, Beträge, Posteingang, Datenschutz, Teilen mit,
Zuständigkeit). Diese Datei ist die eine Quelle für die Felder des DMS; Änderungen nur hier und im selben Commit im Code.

## Abgleich

| d.velop | BH heute | Festlegung |
|---|---|---|
| Kategorie | `main_cat` | bleibt: Lebensbereich (Immobilien, Gesundheit, Steuer, Versicherung, Fahrzeug, Familie, Finanzen, Sonstiges) |
| Auswahl (Dokumentart je Kategorie, feste Werteliste) | `doc_type` frei, `sub_cat` = Drive-Ordner | **übernehmen**: `doc_type` wird feste Liste je Kategorie; `sub_cat` entfällt als Fachfeld, der Drive-Ordner wird aus Kategorie + Art + Bezug berechnet |
| Bezeichnung mit fester Regel | `title` frei | **übernehmen**: `<Dokumentart> [<Nummer>] – <Bezug>`; Rechnungen: Leistung vom Dokument, ohne Präfix |
| VWG-/Gebäude-/Nutzungseinheiten-/Verträge-/Personen-Nr | `property` (Ordner) + `person` frei | **übernehmen als Bezüge**: Tabelle `document_links` (kind = unit, building, contract, contact, payment, tax_year), mehrere je Dokument, nur feste IDs: Wohnung = `unit_key` der Finanzen, Vertrag = V-Nr, Person/Firma = C-Nr der Kontakte |
| Kreditor-Nr + Kreditorname | `sender_name`, `creditor` frei | **übernehmen**: Absender als Kontakt (C-Nr), Name nur Anzeige; IBAN bleibt |
| Partnerreferenz (Rechnungsnummer) | `invoice_no` | bleibt; Schlüssel für Zahlung und Dubletten (Absender + Nummer + Betrag) |
| Rechnungsdatum / Vertragsdatum | `doc_date` | bleibt |
| Posteingang (Datum) | `received_at` | bleibt |
| Posteingang / Postausgang / Ablage | fehlt | **übernehmen**: `direction` = in, out, internal (eigene Schreiben, Kündigungen, Mieterhöhungen) |
| Eingangskanal | `channel` | bleibt (drive_inbox, gmail, upload, import, zottel) |
| Netto / Steuer / Brutto | `net/tax/gross_cents`, ein `tax_rate` | bleibt; mehrere Steuersätze später als Positionen |
| Datenschutz | fehlt | **übernehmen**: `confidential` 0/1 (Gesundheit, Steuer, Ausweise, Gehalt standardmäßig an); sichtbar nur für Admins und ausdrücklich Berechtigte |
| Teilen mit | fehlt | später: Freigabe einzelner Dokumente an Steuerberater/Hausverwaltung über Links mit Ablaufdatum |
| Zuständigkeit + Zuständigkeit-Status | `status` | **nicht übernehmen**: kein Team-Routing in einer Familie; Status bleibt new/filed/review/error |
| Dringender Fall | `due_on`, `to_pay` | **nicht übernehmen**: Fälligkeit reicht |
| Buchwerk-Nr, Salesforce-ID, PM-Case-ID | — | **nicht übernehmen**: keine WEG-Buchhaltung; Entsprechung sind die Bezüge Zahlung und Vertrag |
| d.velop-Dokument-ID | `number` D000001 + `drive_id` | bleibt |

## Ergänzungen, die d.velop nicht hat, BH aber braucht

- `period_from`, `period_to` (Zeitraum): Abrechnungsjahr, Wirtschaftsplanjahr, Versicherungsjahr, Steuerjahr.
- `tax_year` + `tax_use` (z. B. anlage_v, krankheit, haushaltsnah_35a, vorsorge): Brücke zum Modul Einkommensteuer.
- `keep_until` (Aufbewahrung): aus der Dokumentart berechnet (Steuer und Immobilien-Belege 10 Jahre, Verträge bis 3 Jahre nach Ende, Rest unbegrenzt).
- `content_hash`: gleiche Datei aus Mail und Scan nur einmal.
- Pakete (`parent_id`, `pages`) wie bisher: Gesamtdokument bleibt, Auszüge verweisen darauf.

## Dokumentarten (Auswahl) je Kategorie, Startliste

- Immobilien: Kaufvertrag, Grundbuchauszug, Teilungserklärung, Mietvertrag, Nachtrag, Mietanpassung, Kündigung, Übergabeprotokoll,
  Einladung Eigentümerversammlung, Protokoll Eigentümerversammlung, Hausgeldabrechnung, Wirtschaftsplan, Betriebskostenabrechnung,
  Grundsteuerbescheid, Rechnung, Angebot, Schriftverkehr
- Gesundheit: Arztrechnung, Rezept, Befund, Erstattungsbescheid Beihilfe, Erstattung PKV, Schriftverkehr
- Steuer: Steuererklärung, Steuerbescheid, Lohnsteuerbescheinigung, Spendenbescheinigung, Schriftverkehr
- Versicherung: Police, Beitragsrechnung, Nachtrag, Kündigung, Schadensmeldung, Schriftverkehr
- Fahrzeug: Kaufvertrag, Leasingvertrag, Zulassung, Kfz-Steuerbescheid, Rechnung, Schriftverkehr
- Familie: Ausweis, Urkunde, Zeugnis, Schule/Kita, Schriftverkehr
- Finanzen: Kontoauszug, Darlehensvertrag, Depotauszug, Vertrag, Rechnung, Schriftverkehr
- Sonstiges: Rechnung, Vertrag, Schriftverkehr

Neue Werte kommen in die Tabelle `categories` (Daten, kein Code) und hier in die Liste.
