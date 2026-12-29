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
| `list_view` | Fertige Listen mit Ansichten und Zählern: Einheiten, Mietverhältnisse, Kautionen (mit Summen), Nebenkosten je Jahr, Verträge, Konten, laufende Zahlungen mit Daueraufträgen, Reparaturen |
| `get_dossier` | Ein Datensatz mit allem Verwandten in beide Richtungen (Mietverhältnis, Kaution, Zähler, Vertrag, Konto, Liegenschaft, Gebäude, Einheit) |
| `schema`, `list`, `get` | Objekte und Felder, Einträge eines Objekts, ein Eintrag mit Version |
| `create`, `update`, `archive`, `restore` | Schreiben (archivieren statt löschen) |
| `deposit_reverse`, `deposit_settlement_reverse` | Kautionsbewegung bzw. Kautionsabrechnung stornieren |
| `preview`, `statement_save`, `statement_release`, `statement_cancel` | Nebenkosten: rechnen, als Entwurf speichern, festschreiben, stornieren |
| `statement_item`, `statement_item_add`, `statement_item_remove` | Zeilen eines Abrechnungs-Entwurfs ein- und ausblenden, umbenennen, ändern, hinzufügen, selbst hinzugefügte entfernen; der Entwurf wird neu gerechnet |
| `repair_decide` | Vorgeschlagene Kleinreparaturen übernehmen oder ablehnen |
| `statement_delivery`, `statement_dispatch`, `statement_dispatch_year` | Versand und Zugang festhalten; freigegebenen Brief (PDF) einzeln oder je Jahr an BH Versand übergeben (versendet nichts) |
| `statement_read_house_money` | Zeilen aus der hinterlegten Hausgeldabrechnung in den Entwurf lesen; geht es nicht auf, wird nichts eingetragen |
| `statement_letter`, `statement_attachments` | Brief und Anlagen einer Abrechnung; Freigeben nur in der App |
| `letter_template`, `letter_template_save` | feste Texte des Briefs |
| `notice_prepare`, `notice_record` | Kündigung eines Mietverhältnisses erfassen: zuerst Vorschlag und Hinweise zeigen und bestätigen lassen; dann Mietverhältnis, Vorgänge (Kündigung, Wohnungsabnahme, Neuvermietung) und Bestätigung als Gmail-Entwurf (wird nie gesendet). Zurücknehmen nur in der App |
| `document_templates`, `document_fields`, `document_create` | Verträge und Schreiben aus unseren Vorlagen (Drive-Ordner `03_Vorlagen`): Ein Skript setzt die Werte des Mietverhältnisses ein, gefragt wird nur nach fehlenden Angaben; es wird nichts versendet |
| `weg_account`, `weg_change` | WEG-Konto einer Wohnung zum heutigen Tag; Wechsel von Verwaltung oder Hausgeldkonto |
| `search_targets` | Kontakte, Dokumente und Vorgänge suchen |
| `suggestions`, `take_over` | Wohnungen und Verträge aus Finanzen übernehmen |
| `ledger_list`, `ledger_account` | Mieterkonten: Salden, Rückstände, Hinweise; ein Konto mit Buchungen, Monaten, offenen Posten, gezahlten Vorauszahlungen |
| `ledger_run`, `ledger_fetch` | Sollstellung (auch als Probelauf `dry_run`); Zahlungen aus BH Finanzen abrufen und klare Treffer zuordnen |
| `ledger_payments`, `ledger_assign`, `ledger_release` | Zuzuordnen mit Vorschlägen; Zahlung zuordnen oder aufteilen; Zuordnung lösen |
| `ledger_payment`, `ledger_payment_cancel` | Zahlung oder Auszahlung von Hand erfassen bzw. stornieren |
| `ledger_book`, `ledger_cancel` | Forderung, Gutschrift, Mietminderung, Ratenplan buchen bzw. stornieren |
| `ledger_start`, `ledger_flag` | Buchungsbeginn und Anfangssaldo; Kennzeichen „nicht automatisch verrechnen“, „nicht als überfällig melden“ |
| `ledger_payers`, `ledger_payer_save` | Bestätigte Zahler eines Mietverhältnisses |
| `rent_steps`, `rent_reminder_preview` | Nächste Staffeln mit Stand der Erinnerungs-E-Mail; Vorschau der E-Mail (versendet nichts) |
| `rent_reminder_settings`, `rent_reminder_save` | Schalter der automatischen Erinnerung lesen; ausschalten, Vorlauf ändern (nur solange aus). Einschalten nur in der App |
| `rent_adjustments`, `rent_development`, `rent_adjustment`, `rent_values` | Mietanpassungen lesen: was wann möglich ist, Sperrgründe, Potenzial, Verlauf, eingetragene Index- und Mietspiegelwerte |
| `rent_adjustment_calculate`, `rent_adjustment_propose`, `rent_adjustment_discard`, `rent_adjustment_run` | rechnen, Vorschlag anlegen, Vorschlag verwerfen, Lauf anstoßen. Freigeben, verschicken, Zugang und Zustimmung eintragen nur eine Person in der App |

## Regeln für Agenten

- Für „welche …?“ zuerst `list_view` mit der passenden Ansicht; Stand der Nebenkosten eines Jahres: `list_view` mit `list: statements`. Berechnete Werte (Gesamtmiete, Vermieter, Konten, Vertragsstatus, nächste Prüfung) nie selbst nachrechnen und nie schreiben.
- Kaution: `deposit` (Soll, Art, Konto), Geld nur als `deposit_movement`, Einbehalt als `deposit_claim`. Ist, Bestand, Status, Auszahlbetrag, „Aufzufüllen“ und „Zurückzugeben“ sind berechnet. Bewegungen nie ändern oder archivieren, sondern `deposit_reverse` (immer mit Freigabekarte). `status: determined` eines Einbehalts und jede Verrechnung, Inanspruchnahme einer Bürgschaft (`guarantee_call`) oder Rückzahlung nur, wenn die Person es bestätigt hat. Buchungsdatum nie in der Zukunft. Gibt es keine Kaution: am Mietverhältnis `no_deposit`. Nachforderung entsteht nur aus festgestellten Einbehalten. `utility_suggestions` ist ein Vorschlag (Hausregel): Einbehalt nur anlegen, wenn die Person ihn bestätigt. `deposit_settlement` hält die Beträge selbst fest (nie mitgeben); Storno mit `deposit_settlement_reverse` (immer mit Freigabekarte).
- Mietverhältnis anlegen: `utility_arrangement` ist Pflicht (`prepayment`, `flat_rate`, `inclusive`); nie raten, fragen. `terminated_on` ist der Eingang der Kündigung, `returned_on` die Rückgabe, nicht das Vertragsende.
- Zähler: `meter`, Stände als `meter_reading`. Ein Stand wird nie geändert: neuer Stand mit `corrects` und `cancel_reason`. Hinweise (kleiner als Vorstand, höher als Folgestand) vor dem Weiterarbeiten nachfragen. Verbräuche sind personenbezogen: nicht an andere Mieter weitergeben.
- Zwischenablesung: `heating_override_cents`, `hot_water_override_cents`, `cold_water_override_cents` nur mit Werten aus der Ablesung.
- Vertrag gekündigt: `terminated_on` setzen; ein Ende allein ist keine Kündigung.
- `preview` nennt `notices` mit Schwere `blocking`, `warning` oder `info`.
- Vor dem Anlegen mit `list` oder `overview` prüfen, ob es den Eintrag schon gibt; wiederholbare Aufrufe mit `external_key`.
- Beträge in Cent, Daten als JJJJ-MM-TT, Verweise als Nummern (U-0001). Nie eine Nummer oder einen Kontakt raten.
- `take_over` und `statement_release` nur, wenn die Person Zuordnung oder Stand bestätigt hat.
- `archive`, `restore` und ein vorhandener Entwurf (`statement_save`) brauchen die `version` aus `get` oder `preview`.
- `preview` nennt `blockers` (Freigabe gesperrt) und `warnings`; beides der Person zeigen. `heating_method` im Teiljahr nie selbst wählen, sondern fragen. `confirm_scheduled_prepayments` nur nach ausdrücklicher Bestätigung.
- `statement_cancel` nur auf ausdrücklichen Wunsch mit dem Grund der Person; Entwurf verwerfen: `archive` mit `utility_statement`.
- Eine freigegebene Abrechnung bleibt; eine Änderung ist eine Korrektur (`correct: true`).
- Unbekannte Angaben werden abgelehnt.
- Fehlen umlagefähige Posten oder Heizkosten (`preview.missing_costs`), Posten nachtragen; `confirm_missing_costs` mit `missing_costs_reason` nur auf ausdrücklichen Wunsch mit dem Grund der Person. Heizkosten in zwei Quellen: die Person fragen, nie selbst `heating_source` wählen.
- Verwaltungswechsel: erst `weg_change` mit `preview: true` und der Person `ends` und `starts` zeigen.
- Die Vorschau nennt bei zwei Heizquellen `heating_sources` mit Betrag je Quelle; ein gesperrtes Konto hat `iban_locked` mit `iban_lock_reason`.
- Versand, Zugang und Übergabe gehen nur mit der jüngsten freigegebenen, nicht stornierten Fassung.
- „Erledigt am“ zu einer rückwirkenden Differenz (`retro_settled_on`) sagt nur ein Mensch im Browser.
- Schreiben an Geld- und Kontoobjekten, `repair_decide`, `weg_change`, `statement_release` und `statement_dispatch` zeigen immer eine Freigabekarte.
- Pauschale und Inklusivmiete werden nie abgerechnet. `confirm_co2_checked` nur, wenn die Person den CO2-Anteil geprüft hat.
- Hausgeld: die Fassungen (`charge`) brauchen `status` (`draft` Vorlage, `resolved` Beschlossen mit `resolved_on` und Protokoll `document_ref`); nie „beschlossen“ raten. Zahlweise und Zahlkonto stehen am Hausgeldvertrag, das Empfängerkonto ist das WEG-Konto zum Stichtag.
- Bankkonten haben immer `valid_from`; ist der Beginn unbekannt: Datum der ersten Buchung oder Quelle mit `valid_from_estimated`. Ein Wechsel ist ein neues Konto, nichts wird überschrieben.
- Daueraufträge (`standing_order`): die App ändert nichts bei der Bank. „In der Bank geändert“ und „IBAN telefonisch bestätigt“ kann nur ein Mensch im Browser sagen. Vor jeder Änderung einer IBAN auf den Anruf hinweisen.
- Reparaturen: „Reparaturen konnten nicht geprüft werden“ heißt nie „keine Reparaturen“. Die Person entscheidet.
- Die Vorschau ist keine Abrechnung an Mieter: Es wird nichts versendet und kein Brief erzeugt.
- Mieterkonten: Beträge in Cent, positiver Saldo heißt, der Mieter schuldet. Vor einem ersten Lauf immer `ledger_run` mit `dry_run: true` und der Person die Summen zeigen. Buchen, zuordnen, lösen, stornieren, Buchungsbeginn, Kennzeichen und Zahler nur auf ausdrücklichen Wunsch bzw. nach Bestätigung; nie einen Grund selbst erfinden. Hinweise (auch zu § 543 BGB) nur zeigen: es wird nichts gemahnt, gekündigt oder überwiesen.
- Die Erinnerung vor einer Staffel geht, wenn eingeschaltet, von selbst raus. Nie selbst eine zweite E-Mail dazu anlegen; Hinweise aus `rent_steps` der Person zeigen.
- Jede Erinnerung geht erst raus, nachdem eine Person ihren Inhalt auf der Seite bestätigt hat („Stimmt so“ in der Vorschau oder „E-Mails prüfen“); Werkzeuge können das nicht. Nach jeder Änderung an Betrag, Konto, Namen oder Adresse neu. Das vorher sagen.

## Einrichtung

Am MCP-Gateway (`services/bh-mcp-gateway/servers.json`, Eintrag `properties`) mit `BH_PROPERTIES_URL` und `BH_ACT_AS_SECRET`. Die Werkzeuge wirken erst, nachdem die Person die App einmal als Admin im Browser geöffnet hat.

## Version

27.12.1 („Kündigung erfassen“: `notice_prepare`, `notice_record`)
26.12.19 (Mietanpassung der Vorauszahlungen: Heizung und CO2-Anteil richtig zugeordnet, offene Vorschläge werden neu gerechnet)
26.12.17 (Mieterkonten: `ledger_*`; Staffel-Erinnerung: `rent_steps`, `rent_reminder_*`)
26.12.6 (`statement_item*`, `statement_read_house_money`)
26.12.2 (Listenansichten `list_view`, Datensätze `get_dossier`, neue Felder, Kaution als eigenes Objekt mit Abrechnung, Zähler)
26.12.1 (erste Fassung)
