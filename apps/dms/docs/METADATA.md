# DMS-Metadaten: Abgleich mit d.velop und Festlegung für BH

Stand 21.12.2026. Vorlage war der d.velop-Feldsatz eines Hausverwalters (Kategorie + Auswahl, Bezeichnung,
Nummernkreis der Objekte, Kreditor, Partnerreferenz, Beträge, Posteingang, Datenschutz, Teilen mit,
Zuständigkeit). Diese Datei ist die eine Quelle für die Felder des DMS; Änderungen nur hier und im selben Commit im Code.

## Abgleich

| d.velop | BH heute | Festlegung |
|---|---|---|
| Kategorie | `main_cat` | bleibt: Lebensbereich (Immobilien, Gesundheit, Steuer, Versicherung, Fahrzeug, Familie, Finanzen, Sonstiges) |
| Auswahl (Dokumentart je Kategorie, feste Werteliste) | `doc_type` frei, `sub_cat` = Drive-Ordner | **übernehmen** (umgesetzt): `doc_type` = Code aus `doc_types`, gültig nur zur Kategorie; `sub_cat` entfällt als Fachfeld, der Drive-Ordner wird aus Kategorie + Art + Bezug berechnet |
| Bezeichnung mit fester Regel | `title` frei | **übernehmen**: `<Dokumentart> [<Nummer>] – <Bezug>`; Rechnungen: Leistung vom Dokument, ohne Präfix |
| VWG-/Gebäude-/Nutzungseinheiten-/Verträge-/Personen-Nr | `property` (Ordner) + `person` frei | **übernehmen als Bezüge**: Tabelle `document_links` (kind = unit, building, contract, contact, payment, tax_year), mehrere je Dokument, nur feste IDs: Wohnung = `unit_key` der Finanzen, Vertrag = V-Nr, Person/Firma = C-Nr der Kontakte |
| Kreditor-Nr + Kreditorname | `sender_name`, `creditor` frei | **übernehmen**: Absender als Kontakt (C-Nr), Name nur Anzeige; IBAN bleibt |
| Partnerreferenz (Rechnungsnummer) | `invoice_no` | bleibt; Schlüssel für Zahlung und Dubletten (Absender + Nummer + Betrag) |
| Rechnungsdatum / Vertragsdatum | `doc_date` | bleibt |
| Posteingang (Datum) | `received_at` | bleibt |
| Posteingang / Postausgang / Ablage | fehlt | **übernehmen**: `direction` = in, out, internal (eigene Schreiben, Kündigungen, Mieterhöhungen) |
| Ausgangsdatei | `origin_key` | die ersten 16 Zeichen des SHA-256 der Datei, aus der das Dokument entstand; Teile und Paket tragen den Schlüssel der Ausgangsdatei (nur lesbar). Gleiche Datei nochmals (Upload, Mail, Ordnerlauf) = Dublette, auch wenn die Original-Zeile nach dem Aufteilen weg ist |
| Eingangskanal | `channel` | bleibt (drive_inbox, mail, upload, import, scan, app); Kanal `upload` (Anzeige „Hochgeladen“) setzt `source_ref` = `upload:<16 Zeichen sha256 des Inhalts>`, Teile und Paket erben den Kanal, die Finanz-Übergabe macht das DMS selbst (einmal, `finance_sent`); `in_progress` (nur Anzeige, nicht gespeichert) = Zeile wird gerade aufgenommen (Status `error`, Problem „Noch nicht hochgeladen/gelesen“); Kanal `mail` setzt `source_ref` = `gmail:<Nachricht>:<16 Zeichen sha256 des Inhalts>`, `mail_id` (Gmail-Nachricht), `mail_part` (`source_ref` des Anhangs, auch auf Teilen und Paket), `mail_url` (Link zur Nachricht, nur mail.google.com), `mail_subject`, `mail_from` (alle nur lesbar, nicht änderbar) und `finance_sent` = 1 ab der ersten Zeile (die Finanzen bekommt nur Zottel) |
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

## Umsetzung (Stand 21.12.2026, Version 26.12.6)

Eine Quelle für Codes und Tabellen; der Code liest dieselben Listen (`lib/doc-types.js`, `lib/categories.js`).

### Tabellen
- `categories`: nur Hauptkategorien (Spalte `parent` bleibt im Schema, wird nicht mehr gefüllt). Codes der Hauptkategorien sind die bisherigen (`immobilien`, `gesundheit`, `steuern`, `versicherung`, `fahrzeug`, `familie`, `finanzen`, `sonstiges_main`).
- `doc_types` (Schlüssel `category` + `code`): `label`, `keep_years` (leer = unbegrenzt), `confidential_default`, `period_kind`, `sort`. Startliste wird bei jedem Start per Upsert eingespielt; von Hand ergänzte Arten bleiben.
  `period_kind`: `none`, `year` (Abrechnungs-, Plan-, Steuerjahr), `range` (von bis), `term` (Vertragslaufzeit).
- `document_links` (`document_id`, `kind`, `ref`, `label`, eindeutig je Dokument + Art + Kennung): `unit` = `unit_key` der Finanzen, `building` = Drive-Ordner-ID des Immobilienordners (nur von Hand über die API; die Oberfläche bietet es nicht an), `contract` = V-Nr, `contact` = C-Nr, `payment` = Zahlungs-Id der Finanzen, `tax_year` = JJJJ (bleibt im Gleichschritt mit der Spalte `tax_year`).
  `ref` ist nie leer: ist nur ein Name bekannt (kein oder mehrere Treffer, App nicht erreichbar), entsteht kein Bezug, sondern ein Eintrag `unit` oder `contact` in `uncertain`.

### Spalten am Dokument
Neu: `direction` (in, out, internal; Standard in), `confidential` (0/1, Vorgabe aus `doc_types`), `period_from`, `period_to`, `tax_year`, `tax_use` (`anlage_v`, `krankheit`, `haushaltsnah_35a`, `vorsorge`, `werbungskosten`, leer), `keep_until`, `content_hash` (SHA-256 der Datei), `sender_contact` (C-Nr), `subject` (Leistung/Thema, Baustein der Bezeichnung), `title_manual`, `hints` (Hinweise, z. B. gleiche Datei nochmals eingegangen).
Nicht mehr gelesen oder geschrieben (im Schema geblieben): `sub_cat`, `property`, `property_key`, `property_label`, `person`, `contract`, `creditor`, `payment_id`.

### Regeln
- **Bezeichnung und Dateiname** (seit 26.12.8): beide setzen sich aus einer Vorlage und den Metadaten zusammen, siehe Abschnitt „Bezeichnung und Dateiname: Vorlagen“. `lib/title.js` und `filing.fileName` rufen nur noch die Vorlagen-Engine. Ein von Hand geschriebener Titel bleibt (`title_manual`), leeren gibt die Vorlage zurück; ein von Hand geschriebener Dateiname ebenso (`file_name_manual`).
- **Aufbewahrung** (`keep_until`): `keep_years` leer = leer (unbegrenzt). `term` = Ende des Vertrags (`period_to`) + Jahre, ohne Ende leer. Sonst Ende des Kalenderjahres von `period_to`, sonst Steuerjahr, sonst Dokumentdatum, plus Jahre.
- **Vertraulich**: Liste, Zähler, Detail, Bezugsliste und „Nach Immobilie“ zeigen solche Dokumente nur Admins und dem Eigentümer (`owner`); für andere gibt es das Dokument nicht (404). Die Vorgabe kommt beim Anlegen aus der Dokumentart und folgt einem Artwechsel, solange die Person es nicht selbst gesetzt hat.
- **Gleiche Datei**: Hash vor dem Lesen, je Eigentümer; ist er bekannt, entsteht kein zweites Dokument, am bestehenden steht ein Hinweis, die Kopie kommt nach „DMS Eingang/Dubletten“. Aufgeteilte Originale tragen keinen Hash.
- **Ablage**: Immobilien in den Ordner der Wohnung bzw. des Gebäudes (Art nach `lib/property-folders.js` `kindOf`, Ordner über das Werkzeug `google_drive_filing_target` des Google-Skills), alles andere `DMS Ablage/<Hauptkategorie>/<Dokumentart>/<Jahr>`; Jahr = Steuerjahr, sonst Jahr des Dokuments.
- **Filter**: `GET /api/documents?link=unit:<unit_key>` (auch `contract:`, `contact:`, `building:`), `type=<code>`, `sender=<C-Nr>`, `main`, `status`, `q`.
- **Finanz-App**: `lib/apps.js` ruft `GET /api/external/units` (`{items:[{unit_key,label}]}`) und `GET /api/external/units/match?place=…` (`{unit}` oder `null`, nur bei genau einem Treffer; erkennt „Wohnung 27“, „Whg. 27“, „WE-Nr. 27“) auf. Ohne eindeutigen Treffer bleibt die Wohnung `uncertain`.
- **Übergabe an die Finanzen**: Rechnungen und Mahnungen mit dem Merker `finance_sent`; schlägt die Übergabe fehl, wird sie später nachgeholt (3 Versuche), nie doppelt. Der Auftrag trägt `confidential`; die Finanzen werten es noch nicht aus.
- **Datenübernahme** (`lib/legacy-migrate.js`, einmalig, Merker in `meta`): alte Unterkategorie → Dokumentart und Hauptkategorie, `property_key/label` → `building`-Bezug, `contract` → Vertragsbezug, `payment_id` → Zahlungsbezug, `creditor` (nur C-Nummer) → `sender_contact`; Vertraulich und Aufbewahrung aus der Art, ein vorhandener Titel bleibt (`title_manual`). Erst danach werden die Kategorien der ersten Version gelöscht; von Hand angelegte bleiben.
- **Fehler und Wiederholung**: eine Datei, die nicht gelesen werden kann, wird dreimal versucht (die Zeile bleibt, `tries` zählt), danach „Zu prüfen“ ohne weitere Aufrufe. Aufgeteilte Teile werden sofort mit `source_ref` (`split:<Original>:<Seiten>`) angelegt, ein abgebrochener Durchgang macht keinen Teil doppelt.

## Bezeichnung und Dateiname: Vorlagen
Tabelle `name_templates` (`scope`, `key`, `title_tpl`, `file_tpl`, `updated_by`, `updated_at`, eindeutig je `scope` + `key`). Ebenen: `default` (Schlüssel leer), `category` (Kategorie-Code), `doc_type` (`kategorie/art`). Je Feld gilt die genaueste gesetzte Ebene (Dokumentart, Kategorie, Standard, fest eingebauter Wert); `NULL` = erben. Verwaltung: Einstellungen, „Bezeichnungen“ (`/dms/settings/names`), API `/api/name-templates` (nur Admin).
- **Platzhalter** in `{…}`: `{Dokumentart} {Kategorie} {Absender} {Betreff} {Rechnungsnummer} {Vertragsnummer} {Datum} {Zeitraum} {Steuerjahr} {Bezug} {Vertrag} {Person} {Betrag} {Nummer}`. `{Datum}` = Dokumentdatum, sonst Eingang, Format `{Datum:JJJJ-MM-TT}`, `{Datum:JJMMTT}`, `{Datum:MM/JJJJ}`, `{Datum:JJJJ}` (Format nur aus JJJJ, JJ, MM, TT und Trennern `- . / _` oder Leerzeichen; Standard TT.MM.JJJJ). `{Zeitraum}` = „2025“ (ganzes Jahr) oder „01.2025–06.2025“, `{Zeitraum:JJJJ}` = Jahr des Zeitraumendes (sonst Steuerjahr). `{Bezug}` = erste Wohnung, sonst erstes Gebäude; `{Vertrag}` und `{Person}` = erster Vertrags- bzw. Kontaktbezug; `{Betrag}` = Brutto, deutsch (1.234,56); `{Nummer}` = D-Nummer; `{Art}` = Dokumentart mit Rechnungsnummer, ohne beides die Bezeichnung (wie die frühere Dateinamenregel).
- **Weitere Schreibweisen**: `{A|B|"Text"}` nimmt den ersten Wert, der da ist; `{Absender:60}` kürzt auf 60 Zeichen (Zahl ab 1; Zeichen, nicht Bytes); `Vorlage 1 || Vorlage 2` nimmt die erste Vorlage mit Ergebnis.
- **Leere Werte** entfallen samt Trennzeichen davor (und schließender Klammer dahinter): kein „ – “ am Ende, keine leeren Klammern, keine doppelten Leerzeichen. Eigene Wörter der Vorlage bleiben; Satzzeichen in den Werten selbst („Müller e.K.“, „Str.“) werden nie abgeschnitten, nur die Trenner der Vorlage an den Rändern. Unbekannte Platzhalter, falsche Formate, unpaarige Klammern und mehr als 300 Zeichen sind Prüffehler beim Speichern (400).
- **Dateiname**: Drive-sicher (`/ \ : * ? " < > |` und Steuerzeichen werden Leerzeichen, mehrfache Leer- und Unterstriche eins), höchstens 150 Zeichen vor der Endung, nie leer („Dokument“); die Endung hängt das DMS an. Bei einem von Hand getippten Namen gilt immer die echte Endung der Datei (eine getippte gleiche Endung wird entfernt, eine andere bleibt Teil des Namens), beim Ablegen eines Fotos „.pdf“.
- **Startwerte** (einmalig beim ersten Start, Merker `name_templates_seed` in `meta`; später geleerte Ebenen bleiben leer): Standard Bezeichnung `{Dokumentart|"Dokument"} {Rechnungsnummer|Vertragsnummer} – {Bezug|Vertrag|Person|Betreff|Absender}`, Dateiname `{Datum:JJMMTT}_{Absender:60}_{Art:60}_{Bezug:80}`. Je Dokumentart mit Zeitraumart `year` trägt die Bezeichnung zusätzlich `{Zeitraum:JJJJ}` hinter Rechnungs- und Vertragsnummer; Rechnungsarten (`invoice`, `doctor_invoice`, `premium_invoice`) beginnen mit `{Betreff} ||` (nur die Leistung, sonst die allgemeine Form). Das ergibt wie bisher z. B. „Hausgeldabrechnung 2025 – Musterstraße 3a WE 27“ und `261103_Muster Heizung GmbH_Rechnung R-77_Musterstraße 1 WE 10.pdf` (Test `unit-templates.test.js` vergleicht über alle Dokumentarten mit der früheren Regel).
- **Verwalter- und Objektnummern** (seit 26.12.12): Bei Hausgeld-, Heizkosten-, Betriebskostenabrechnung, Wirtschaftsplan, Protokoll und Einladung der Kategorie Immobilien bleiben `{Rechnungsnummer}` und `{Vertragsnummer}` leer, und Nummern wie „33 51“, „4709.04111.02“, „111001“ oder „WE23-ET:NAME“ fallen aus `{Betreff}` und `{Person}`; im Titel steht das Jahr. Protokoll und Einladung haben dafür den Startwert `{Dokumentart} {Zeitraum:JJJJ|Datum:JJJJ} – …`. Bestehende Titel ändern sich erst durch „Erneut prüfen“ oder „Übernehmen“.
- **Übernehmen** (`lib/name-apply.js`): nach dem Speichern zeigt `GET /api/name-templates/impact?scope&key`, wie viele Bezeichnungen und Dateien sich ändern würden; `POST /api/name-templates/apply {scope,key,after?}` setzt sie neu, höchstens 25 Dokumente je Aufruf (Antwort `{changed, failed, remaining, last}`, weiter mit `after = last`). Bezeichnungen nur mit `title_manual = 0`, Dateien nur abgelegter Dokumente mit `file_name_manual = 0` über `google_drive_rename_file` (im Drive des Eigentümers), nie verschoben. Eingang und „Ablegen“ benennen mit der Vorlage der Ebene, außer `file_name_manual = 1`.
- **Dateiname von Hand**: im Panel („Datei“, Feld „Dateiname“) setzt eine Änderung `file_name_manual = 1` (nur über die API-Route, nie über interne Aufrufe), ein abgelegtes Dokument wird sofort in Drive umbenannt; Leeren gibt den Namen an die Vorlage zurück.

## Dokumentarten je Kategorie (Code, Bezeichnung, Aufbewahrung, vertraulich, Zeitraumart)

- Immobilien (`immobilien`): `purchase_contract` Kaufvertrag, `land_register` Grundbuchauszug, `declaration_of_division` Teilungserklärung, `energy_certificate` Energieausweis, `rental_agreement` Mietvertrag (3 J) {term}, `rental_amendment` Nachtrag (3 J) {term}, `rent_adjustment` Mietanpassung (10 J), `termination` Kündigung (10 J), `handover_protocol` Übergabeprotokoll (10 J), `meeting_invitation` Einladung Eigentümerversammlung (10 J), `meeting_minutes` Protokoll Eigentümerversammlung, `hoa_statement` Hausgeldabrechnung (10 J) {year}, `business_plan` Wirtschaftsplan (10 J) {year}, `operating_costs` Betriebskostenabrechnung (10 J) {year}, `heating_costs` Heizkostenabrechnung (10 J) {year, Messdienst}, `property_tax_notice` Grundsteuerbescheid (10 J) {year}, `invoice` Rechnung (10 J), `reminder` Mahnung (10 J), `quote` Angebot (10 J), `correspondence` Schriftverkehr
- Gesundheit (`gesundheit`): `doctor_invoice` Arztrechnung (10 J) [vertraulich], `prescription` Rezept (10 J) [vertraulich], `medical_report` Befund [vertraulich], `beihilfe_notice` Erstattungsbescheid Beihilfe (10 J) [vertraulich], `insurer_refund` Erstattung PKV (10 J) [vertraulich], `correspondence` Schriftverkehr [vertraulich]
- Steuer (`steuern`): `tax_return` Steuererklärung (10 J) [vertraulich] {year}, `tax_assessment` Steuerbescheid (10 J) [vertraulich] {year}, `wage_tax_certificate` Lohnsteuerbescheinigung (10 J) [vertraulich] {year}, `donation_receipt` Spendenbescheinigung (10 J) [vertraulich] {year}, `correspondence` Schriftverkehr (10 J) [vertraulich]
- Versicherung (`versicherung`): `policy` Police (3 J) {term}, `premium_invoice` Beitragsrechnung (10 J) {year}, `amendment` Nachtrag (3 J) {term}, `termination` Kündigung (3 J), `claim_report` Schadensmeldung, `correspondence` Schriftverkehr
- Fahrzeug (`fahrzeug`): `purchase_contract` Kaufvertrag, `lease_contract` Leasingvertrag (3 J) {term}, `registration` Zulassung, `vehicle_tax_notice` Kfz-Steuerbescheid (10 J) {year}, `invoice` Rechnung (10 J), `reminder` Mahnung (10 J), `correspondence` Schriftverkehr
- Familie (`familie`): `id_document` Ausweis [vertraulich], `certificate` Urkunde [vertraulich], `school_report` Zeugnis [vertraulich], `school` Schule/Kita, `correspondence` Schriftverkehr
- Finanzen (`finanzen`): `bank_statement` Kontoauszug (10 J) {range}, `loan_agreement` Darlehensvertrag (3 J) {term}, `depot_statement` Depotauszug (10 J) {range}, `contract` Vertrag (3 J) {term}, `payslip` Gehaltsabrechnung (10 J) [vertraulich], `invoice` Rechnung (10 J), `reminder` Mahnung (10 J), `correspondence` Schriftverkehr
- Sonstiges (`sonstiges_main`): `invoice` Rechnung (10 J), `reminder` Mahnung (10 J), `contract` Vertrag (3 J) {term}, `correspondence` Schriftverkehr

Mahnungen (`reminder`) gelten wie Rechnungen als Zahlungsgrundlage (Übergabe an die Finanzen), tragen aber ihre eigene Bezeichnung.

Neue Arten: Zeile in `lib/doc-types.js` (Start-Upsert) oder von Hand in `doc_types`, und hier in die Liste. Neue Hauptkategorien: Tabelle `categories`.
