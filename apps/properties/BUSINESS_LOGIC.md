# BH Immobilien: Regeln

## Nebenkosten-Vorschau je Mietverhältnis und Zeitraum

- Zeitraum: echte Daten, höchstens 12 Monate; Abrechnungen eines Mietverhältnisses überschneiden sich nicht.
- Anteil tagesgenau: Tage im Mietverhältnis / Tage des Zeitraums. Bei Stellplätzen zählt zusätzlich die Gültigkeit der Zuordnung.
- Kosten: umlagefähige Posten der Hausgeldabrechnungen mit genau dem Abrechnungszeitraum. Andere werden mit Hinweis ausgelassen. Steht dieselbe Kostenart in zwei Quellen, gibt es einen Hinweis.
- Grundsteuer: je Kalenderjahr tagesgenau (365 oder 366 Tage).
- Heizkosten im Teiljahr, Methode wählbar:
  - Zwischenablesung: je ein Wert für Heizung und Warmwasser; jeder ersetzt genau seinen Posten. Ein Sammelposten ohne Aufteilung wird vom Heizungswert (mit dem Warmwasserwert) ersetzt; Warmwasser allein braucht die Aufteilung.
- Kaltwasser hat einen eigenen Ablesewert, unabhängig von der Methode; er ersetzt Wasserversorgung und Entwässerung. Kein Posten zählt doppelt; ein Wert ist nie größer als die Kosten, die er ersetzt.
- Teiljahr: Heizposten ohne Ablesewert sind im Rechenweg als „Schätzung nach Tagen“ bzw. „nach Gradtagen“ gekennzeichnet, mit Hinweis. Wasserkosten nach Verbrauch ohne Ablesewert für Kaltwasser: Hinweis.
  - Gradtage: Heizung nach der Gradtagstabelle (tagesgenau je Monatsblock), Warm- und Kaltwasser nach Tagen. Ein Sammelposten „Heizung und Warmwasser“ braucht die Aufteilung „davon Heizung“.
  - Tage: alles nach Tagen.
- CO2-Anteil Vermieter: im selben Verhältnis wie die zugehörigen Heizkosten; nicht, wenn Posten oder Ablesewert bereits ohne CO2-Anteil sind.
- Vorauszahlungen: Betriebskosten und Heizkosten aus den Vertragspositionen, volle Monate einmal, angefangene nach Tagen; der tatsächlich gezahlte Betrag kann sie ersetzen. Pauschalen werden nicht abgerechnet. Lücken in Kaltmiete oder Vorauszahlungen werden gemeldet.
- Heizungsteil eines Sammelpostens zwischen 0 und dem Betrag (Gutschrift: gleiches Vorzeichen), CO2-Anteil nie größer als der Betrag, Ablesewert nie größer als die ersetzten Kosten.
- Rundung kaufmännisch in Cent, je Position. Was dadurch oder durch Zeiten ohne Mietverhältnis nicht verteilt wird, trägt der Vermieter; ein Rest wird keinem Mieter nachbelastet.
- Hinweise haben eine Schwere (`notices`): `blocking` sperrt die Freigabe, `warning` ist zu prüfen, `info` verlangt nichts (Vorauszahlung nach Soll, Pauschale, Heizkosten vorläufig nach Tagen, fehlende Hausgeldabrechnung eines Stellplatzes oder Kellers, für den nie eine geführt wurde).
- Ergebnis = Kosten + Grundsteuer − CO2 − Vorauszahlungen. Positiv: Nachzahlung, negativ: Guthaben.

## Entwurf, Freigabe, Korrektur

- Als Entwurf speichern (ein vorhandener Entwurf nur mit seiner Version), dann freigeben.
- Die Freigabe rechnet in derselben Transaktion neu. Weichen Positionen, Ergebnis, Mieter, Anschrift oder Methode ab: „Entwurf veraltet, bitte neu speichern“.
- Gesperrt: Mietverhältnis im Entwurf, Hausgeldabrechnung nicht vollständig (Offen oder Teilweise), Teiljahr ohne gewählte Methode, Zwischenablesung ohne Wert, Sammelposten ohne Aufteilung (Gradtage), überschneidender Zeitraum.
- Vereinbarte Vorauszahlung ohne Position und ohne gezahlten Betrag: keine Freigabe (0 ist eine gültige Angabe).
- Eine vollständige Hausgeldabrechnung ohne umlagefähigen Posten oder vereinbarte Heizkosten ohne Heizposten (Wohnung, Gewerbe): Freigabe nur mit Bestätigung und Grund (`missing_costs_reason`).
- Heizung, Warmwasser und Sammelposten sind eine Gruppe: aus zwei Quellen erst nach Wahl einer (`heating_source`).
- Versand, Zugang und Übergabe nur für die jüngste freigegebene, nicht stornierte Fassung.
- Vorauszahlungen „nach Soll“ (kein gezahlter Betrag eingetragen) müssen vor der Freigabe bestätigt werden.
- Die freigegebene Fassung samt Mietername, Anschrift, Methode und Rechenweg ändert sich nie. Eine Korrektur ist eine neue Fassung mit Verweis auf die bisherige.
- Ein Entwurf lässt sich verwerfen; bei einer Korrektur bleibt die gültige Fassung.
- Storno: eine eigene Fassung mit Pflichtgrund, ohne Positionen. Der alte Stand bleibt lesbar; der Zeitraum sperrt keine anderen mehr. Solange ein Korrekturentwurf offen ist, gibt es kein Storno. Über Zottel immer mit Freigabekarte.

## Was abgerechnet wird und was die Freigabe verlangt

- Betriebskosten (`utility_arrangement`) und Heizkosten (`heating_arrangement`) werden getrennt vereinbart. Nur eine Vorauszahlung wird abgerechnet. Pauschale und Inklusivmiete: keine Zeile, kein Ergebnis. Ohne Angabe zu den Heizkosten ist gesperrt.
- Wohnung und Gewerbe: ohne Hausgeldabrechnung keine Freigabe. Stellplatz oder Keller ohne Vorauszahlung: keine Zeile in der Jahresliste.
- Je Kostenposten Gesamtkosten, Anteil und Schlüssel gesamt; fehlen sie, steht ein Hinweis in Vorschau und Abrechnung. Ausgeschlossene Kostenarten (`cost_exclusion`, mit Grund) werden nicht gerechnet. „Betriebskosten laut WEG-Abrechnung“ (`weg_operating`) ist die Summe der Hausgeldabrechnung: ohne diesen Hinweis, im Brief „siehe Anlage“; ohne Anlage mahnt die Brief-Freigabe die Aufstellung an.
- Zwischenablesung Kaltwasser ersetzt nur Wasser und Entwässerung, die nach Verbrauch verteilt werden.
- Vor der Freigabe mit Heizkosten: „CO2-Anteil geprüft“. Ein leerer Anteil zählt nicht still als 0.
- Versand und Zugang: `sent_on`, `sent_via`, `received_on`, Beleg. Erledigt erst mit Zugang; Einwendungsfrist = Zugang + 12 Monate. Nachzahlung nach Fristablauf: Warnung, ein Guthaben bleibt geschuldet.
- „An BH Versand übergeben“ geht nur mit freigegebenem Brief (siehe unten), legt dort eine Sendung an (`external_key properties:NK-…`), versendet nichts und geht nur einmal.

## Abrechnung in der Oberfläche

- Eine Abrechnung öffnet ein großes Modal über der Liste bzw. dem Datensatz, mit fester Adresse: `/properties/statements/NK-0002`, ohne gespeicherte Abrechnung `/properties/statements/RA-0002/2025`. Die Adresse folgt dem, was zu sehen ist (nach „Als Entwurf speichern“ steht die NK-Nummer da). Der Reiter-Link `/agreements/…?tab=costs&year=…` führt auf dasselbe Modal. Zurück und Schließen führen dorthin, woher man kam.
- Eine ersetzte Fassung zeigt „ersetzt durch …“ (bzw. „storniert durch …“) mit Link und hat keine Aktionen; läuft erst die Korrektur als Entwurf, steht „Korrektur in Arbeit“ und die alte Fassung gilt weiter.
- Vier Schritte mit je genau einem Hauptknopf (26.12.10): Berechnung prüfen, Anlagen, Freigeben, Verschicken. Der Schritt steht in der Adresse (`?step=check|attachments|approve|send`), „Zurück“ geht einen Schritt zurück. Gesperrte Schritte nennen den Grund. Entwurf beginnt bei der Prüfung, freigegebener Brief beim Verschicken, `?letter=new` bei der Freigabe; ersetzte und stornierte Fassungen haben keine Schritte. Vor der Freigabe ist „Verschicken“ eine Vorschau von Weg, Empfängern und E-Mail. Seltenes steht unter „Weitere“.
- Berechnung prüfen: links der Beleg (Hausgeldabrechnung, Heizkostenabrechnung, Grundsteuer) oder der Brief, rechts jede Zeile mit Betrag laut Beleg und „Im Beleg zeigen“ (Textsuche; eine Fundstelle heißt nicht „stimmt“). Die Belege liefert die App nur, wenn sie an diesem Mietverhältnis und Zeitraum hängen, sonst 404.
- Im Entwurf hat jede Zeile den Schalter „In der Abrechnung“ (`cost_item.allocatable`), wirkt sofort und rechnet den Entwurf neu; eingetippte Werte (gezahlte Vorauszahlungen, Ablesewerte) bleiben. Ausgeblendete Zeilen stehen grau unter „Nicht in der Abrechnung“ und nicht im Brief. Laut Mietvertrag ausgeschlossene Kostenarten haben keinen Schalter. Wird eine nach Betriebskostenverordnung nicht umlagefähige Art eingeschaltet, steht das dauerhaft an der Zeile; entschieden wird von der Person.
- Zeilen lassen sich im Entwurf umbenennen (ohne Doppelpunkt) und ändern, neue kommen in die Hausgeldabrechnung bzw. die eigenen Belege derselben Wohnung und desselben Zeitraums. Entfernen lassen sich nur dort hinzugefügte, andere werden ausgeblendet. Weicht Gesamtkosten × Anteil um mehr als 2 Cent vom Betrag ab, steht ein Hinweis da. Freigegebenes ändert sich nur über eine Korrektur. Werkzeuge `statement_item`, `statement_item_add`, `statement_item_remove`.
- „Freigeben“ gibt Abrechnung und Brief zusammen frei, erst wenn die Vorschau geladen und ohne Sperre ist. Kein zweites Fenster und keine Häkchen: Der Schritt zeigt Empfänger, Betrag, Zahlungsziel (nur Nachzahlung), Anlagen, bei Guthaben Auszahlung oder Verrechnung; Vorauszahlungen nach Soll, CO2-Anteil und geschätzte Heizkosten stehen als Hinweis da und gelten mit dem Klick als bestätigt (die Seite schickt die verlangten `confirm_*`-Felder mit, Protokoll bleibt); gefragt wird nur der Grund, wenn Kosten fehlen. Aus BH Versand mit wartender Sendung heißt der Knopf „Freigeben und in Sendung VS-… übernehmen“; versendet wird dabei nichts.
- Danach nacheinander: Abrechnung freigeben, Brief neu prüfen, Brief freigeben. Weicht der neu geprüfte Brief von der gesehenen Vorschau ab oder scheitert er, steht da „Die Abrechnung ist freigegeben, der Brief noch nicht“ und angeboten wird nur „Brief freigeben“. Ein Sperrgrund des Briefs (z. B. Anschrift oder Konto fehlt) sperrt darum schon „Freigeben“.
- „Jetzt verschicken“: Der Brief wird an BH Versand übergeben (beim Öffnen der Bestätigung), die Bestätigung zeigt, was BH Versand senden würde: Wege (E-Mail, Post, Einwurf-Einschreiben, dort änderbar), Empfänger, Betreff, Text, Anhang, Porto, Guthaben und Guthaben danach; sonst „In BH Versand bearbeiten“. „Verbindlich versenden“ markiert dort als geprüft und sendet, über die Browser-Adressen von BH Versand (`/dispatch/api/…`) in der Sitzung der Person, nie Server zu Server oder über ein Werkzeug. Alle Prüfungen dort gelten (Anschrift, Preis, Guthaben, genau einmal). Abbrechen sendet nichts; die übergebene Sendung bleibt und die Abrechnung zeigt weiter „Verschicken“. „Nur übergeben, später senden“ steht unter „Weitere“.
- Stand nach dem Versand aus BH Versand: „Wird versendet …“, „Versendet am …“ bzw. „Zugestellt am …“ je Weg, Fehler im Klartext mit nächstem Schritt, Link zur Sendung. Ein unklarer oder angehaltener Versand wird nur in BH Versand geklärt. Versandtag, Weg und Zugang (`sent_on`, `sent_via`, `received_on`) trägt BH Versand nach seiner Regel ein („Zugang“ dort), nie über ein eingetragenes Datum; der Vorgang geht nach dem eigenen Versand auf „Versendet“, wenn seine Art das kennt.
- Mehr als zwei Hinweise über der Rechnung sind eingeklappt („5 Hinweise“); was die Freigabe sperrt, bleibt offen.
- Ab 1100 px Breite (und 501 px Höhe) füllt das Fenster fast den Bildschirm: links das Dokument, rechts genau ein Schritt, unten „Zurück“, „Weitere“ und der Hauptknopf. Darunter eine Spalte mit dem Schritt, das Dokument öffnet „Dokument ansehen“, der Fortschritt ist eine Zeile mit Balken.

## Adressen

- Alle Pfade und Parameter sind ausgeschrieben und englisch; die Zuordnung Objekt → Pfad steht einmal in `public/components/prop-paths.js`: `/units/`, `/buildings/`, `/properties/` (Liegenschaft, `P-…`), `/agreements/`, `/deposits/`, `/contracts/`, `/accounts/`, `/meters/`, `/statements/` hinter `/properties`. Datensatznummern bleiben.
- Die kurzen Pfade früherer Versionen (`/u/`, `/p/`, `/ra/`, `/kt/`, `/sc/`, `/ba/`, `/z/`, `/nk/`) leiten dauerhaft (301) weiter, mit Suchteil, nur für Admins.

## E-Mail zur Abrechnung

- Eine Quelle: `lib/letter-data.compose` → `mail` (`lib/letter-mail.js`). Betreff aus der Vorlage; hat das Mietverhältnis einen Vorgang, steht seine Nummer einmal in eckigen Klammern am Ende.
- Text mit einfachem Markup (`**fett**`, „- “ als Liste, `lib/mail-markup.js`): Ergebnis, Betrag und Zahlungsziel fett; bei Nachzahlung Betrag, Zahlungsziel, Kontoinhaber, IBAN, Verwendungszweck als Liste, bei Guthaben Auszahlung oder Verrechnung; Hinweis auf das PDF. Platzhalter `{payment}`; eine eigene Vorlage ohne ihn bekommt den Block trotzdem.
- An BH Versand geht `body_format: markup`; Briefe, die vorher freigegeben wurden, gehen weiter als reiner Text.

## Brief zur Abrechnung (PDF)

- Nur zur freigegebenen, neuesten, nicht stornierten Fassung. Inhalt ausschließlich aus Abrechnung, Zeilen, Mietverhältnis, Konto und Kontakten; nichts wird neu gerechnet.
- „Brief freigeben“ (nur Mensch im Browser) erzeugt das PDF einmal (`utility_letter`, SHA-256, Datei `DATA_DIR/letters/<sha>.pdf`, die benutzten Texte mit dabei). Es wird nie neu erzeugt; Änderung = neue Brieffassung. Vorschau mit „ENTWURF“ speichert nichts. Die Freigabe verlangt den Stand der Prüfung (Hash über Inhalt, Anlagen, Seiten und Datei-SHA), kein Häkchen für die Seiten der Anlagen (26.12.5, ein altes `confirm_pages_checked` wird ignoriert) und sperrt, wenn Beginn, Ende oder Vereinbarungsart seit der Freigabe der Abrechnung anders sind. Ausgezogene Mieter: neue Anschrift nur, wenn sie sich von der Wohnung unterscheidet; ohne oder bei verschiedenen Anschriften gesperrt, außer beim reinen E-Mail-Versand.
- Anschrift: Nachsendeanschrift, nach Auszug sonst die neue Anschrift aus den Kontakten, sonst gesperrt. Zahlungsziel: Ende des Folgemonats. Mietkonto der Wohnung am Zahlungsziel, GiroCode wie in BH Finanzen.
- Anlagen: DMS-Dokument, Seiten, Bezeichnung, Reihenfolge; kopierte Seiten ohne Links und ohne Reste anderer Seiten; Seiten mit Anmerkungen werden abgelehnt. Höchstens 4 MB.
- Übergabe an BH Versand: genau die gespeicherte Datei, `external_key` `properties:NK-…`, Versandweg vom Mietverhältnis („E-Mail“ = nur E-Mail, über 250 € mit Hinweis; „Post“ = Einwurf-Einschreiben, E-Mail bleibt nach Regel von BH Versand; leer = Regel von BH Versand); zweite Übergabe legt nichts an, neue Brieffassung ändert dieselbe Sendung, eine verworfene wird neu angelegt. Storno und Übergabe des Nachfolgers verwerfen die frühere, noch nicht versendete Sendung. Die Kennung `properties:` gilt für alle Admins. Versendet wird dort. „Alle offenen Briefe übergeben“ fragt nach und nennt das Ergebnis je Mieter.

## Kleinreparaturen

Quelle der Kosten ist BH Vorgänge (`GET /api/external/costs?unit=&from=&to=&type=damage`); hier liegt nur die Entscheidung (`repair_decision`). Bewertung: Klar abrechenbar, Mit Risiko, Nicht vorgeschlagen. Die Person entscheidet, die Klausel sperrt nie. Harte Sperren: keine Rechnung, Zahlung durch uns nicht belegt, außerhalb der Mietzeit, schon abgerechnet, schon erstattet. Jahresgrenze: Prozent der im Bezugsjahr geschuldeten Nettokaltmiete bzw. Betrag nach Zeit, der niedrigere gilt. In der Abrechnung eigener Abschnitt nach dem Ergebnis, Gesamtbetrag daneben; der Hinweis zur Bewertung, Klausel und Jahresgrenze stehen nie in Abrechnung oder Brief (intern an der Entscheidung). Geänderter Betrag oder verschwundene Kostenzeile sperren die Freigabe, bis neu entschieden ist. Auch ohne Nebenkosten abrechenbar (`repairs_only`). Ist BH Vorgänge nicht erreichbar: „Reparaturen konnten nicht geprüft werden“, nie „keine Reparaturen“.

## Hausgeld, WEG-Konto, laufende Zahlungen

- Hausgeld ist ein Dienstleistungsvertrag (Unterart Hausgeld) je Wohnung; die Fassungen (`charge`) hängen daran, die erste legt ihn an. Zahlweise und Zahlkonto stehen am Vertrag, das Empfängerkonto ist das WEG-Konto zum Stichtag. Grundsteuer bleibt ein eigenes Objekt.
- Fassung: Vorlage oder Beschlossen (Datum und Protokoll Pflicht). Nur Beschlossenes zählt; eine Vorlage zeigt „voraussichtlich … Beschluss fehlt“. Rückwirkend: EINE Zahl je Vertrag, Monat für Monat geschuldet minus laut Dauerauftrag bezahlt bis heute. Ist davon eine Zahlung laut Buchungen ausgeblieben, zeigt „Laufende Zahlungen“ EINE Endsumme „Jetzt zu überweisen“ (Erhöhung + ausgebliebene Zahlung); „Erledigt am“ (`retro_settled_on`) setzt nur ein Mensch im Browser. Beschlussdatum nie in der Zukunft. Vertrag läuft ohne gültige Fassung: Hinweis. Aufträge an dieselbe Empfänger-IBAN werden gemeinsam gegen die Buchungen geprüft, jede Buchung zählt einmal; ein Rückgang ohne IBAN ist „möglicherweise zurück“.
- Hausgeldabrechnung: Spitze, Zahlungsdifferenz, Saldo (= Summe); gezahlt wird der Saldo, erwartet erst nach Beschluss.
- Konten haben immer „Gültig ab“ (unbekannt: geschätzt und so markiert). Je WEG und Zweck höchstens ein Konto je Tag, Lücke als Hinweis. Gewählt wird nach dem Zahlungstag, nie nach dem Abrechnungsjahr; ein beendetes Konto nicht für neue Zahlungen. Wechsel von Verwaltung oder Konto als ein Schritt, der Verlauf bleibt. Neue IBAN: „telefonisch bestätigen“; die Übernahme eines Vorschlags aus den Buchungen („Angerufen, neue IBAN übernehmen“) speichert Tag und Gesprächspartner am neuen Konto, nur im Browser; jede IBAN-Änderung löscht die Bestätigung. Die IBAN eines benutzten oder bestätigten WEG-Kontos wird nie überschrieben. Entschieden: Ein unbestätigtes, unbenutztes Konto bleibt korrigierbar, auch wenn für die Einheit schon Hausgeld beschlossen ist (kein Auftrag, keine Zahlweise, kein Zahlkonto am Vertrag). Die Seite zeigt `iban_locked` mit Grund nach derselben Bedingung wie die Sperre beim Speichern.
- Daueraufträge: Änderung nur als neue Fassung. Verglichen werden die Summen der zusammengehörenden Verpflichtungen und Aufträge; „In der Bank geändert“ sagt nur ein Mensch im Browser. Buchungen aus BH Finanzen: andere, ausgebliebene, zurückgekommene Zahlung; wiederkehrende als Vorschlag. Die App ändert nichts bei der Bank.

## Stammdaten

- Ein neuer Stand (Mietposition, Hausgeld, Grundsteuer) beendet den offenen. Wird er archiviert, bekommt der Vorgänger sein ursprüngliches Ende aus dem Verlauf zurück (höchstens bis vor den nächsten Stand); beim Wiederherstellen endet er wieder.
- Ändert sich die Kontaktnummer, entfällt die alte Bezeichnung.
- Ein an der Einheit angelegtes Konto wird im selben Schritt zugeordnet.
- Unbekannte Angaben werden abgelehnt.

## Miete

- Nebenkosten-Vereinbarung ist Pflicht. Nur „Vorauszahlung mit Abrechnung“ erzeugt eine Zeile in „Nebenkosten je Jahr“ samt Frist (bereits gespeicherte Abrechnungen bleiben sichtbar). Widerspruch zu den Positionen (Pauschale oder Inklusivmiete mit Vorauszahlung, Inklusivmiete mit Pauschale, Vorauszahlung mit nur einer Pauschale): Hinweis, keine Sperre.
- Nächster möglicher Erhöhungstermin: 15 Monate nach der letzten Änderung der Kaltmiete, sonst nach Beginn (Modernisierung und Nebenkosten zählen nicht); Index 12 Monate; Staffel die nächste Stufe, sonst keiner. Ein Termin in der Vergangenheit heißt: ab sofort möglich. Keiner bei Entwurf, Kündigung oder Ende. Die Kappungsgrenze wird nicht geprüft.
- Mietminderung wird als positiver Betrag erfasst und von der Gesamtmiete abgezogen.
- Positionen dürfen eine Einheit nennen; je Art und Einheit keine Überschneidung (zwei Stellplätze gleichzeitig).

## Mieterkonten

Code: `lib/ledger-*.js`, Tabellen `lib/model/ledger-sql.js`. Beträge in Cent; positiver Saldo = der Mieter schuldet. Es wird nie etwas verschickt, gemahnt oder überwiesen, kein Sprachmodell.

Sollstellung:
- Je Mietverhältnis, Monat, Positionsart und Einheit eine unveränderliche Zeile, nur aus den in diesem Monat gültigen Positionen, tagesgenau, je Zeile einmal gerundet. Mietminderung als eigene negative Zeile.
- Geführt wird ein Konto erst mit Buchungsbeginn; ohne ihn bucht nichts und das Konto heißt „Noch nicht eingerichtet“. Mietverhältnisse, die nach dem Einschalten der Mieterkonten beginnen, starten von selbst mit dem Vertragsbeginn. Der Probelauf (`dry_run`) schlägt je Mietverhältnis den ersten Monat mit Zahlungen vor, mit Soll, Ist und Saldo, und schreibt nichts.
- Vom Buchungsbeginn bis zum laufenden Monat, nie in der Zukunft; die nächsten 12 Monate sind nur Vorschau. Lauf beim Start und stündlich; ein zweiter bucht nichts. Scheitert ein Konto, laufen die anderen weiter und das Konto trägt einen Hinweis.
- Fällig am dritten Werktag (Montag bis Freitag ohne bundesweite Feiertage, § 556b Abs. 1 BGB, BGH VIII ZR 129/09), bei Beginn im Monat frühestens am ersten Tag des Vertrags.
- Geänderte Angaben: Gegenbuchung und neue Zeile mit Grund. Entwürfe und archivierte Mietverhältnisse bekommen nichts. Gekündigt ohne Ende: läuft weiter, mit Hinweis.
- Anfangssaldo (mit Notiz) zum Ersten des Buchungsbeginns. Es gilt ein Schnitt für Posten und Zahlungen: Liegt der Buchungsbeginn nach dem Vertragsbeginn (oder gibt es einen Anfangssaldo), stecken Abrechnungs- und Handbuchungen mit Datum davor sowie Zahlungen, die mehr als 10 Tage davor gebucht sind, darin und zählen nicht; Buchungen mit Datum davor werden abgelehnt. Läuft das Konto ab Vertragsbeginn ohne Anfangssaldo, zählen Zahlungen ab 90 Tage vor Beginn (oder ab Unterschrift).
- Freigegebene Abrechnung: Nachzahlung erst mit Zugangsdatum, fällig 30 Tage danach; Guthaben mit Versand oder Zugang; samt übernommener Reparaturen; je Fassung einmal, Korrektur und Storno buchen die Differenz (eine Fassung im Anfangssaldo zählt als gebucht). Nach Ablauf der Abrechnungsfrist wird keine Differenz zu Lasten des Mieters gebucht, nur gemeldet (§ 556 Abs. 3 S. 3 BGB). Ein geändertes Zugangsdatum bucht mit neuer Fälligkeit um. Buchung von Hand für dasselbe Jahr: nur Hinweis; was der Lauf zurückhält, ist mit Grund von Hand buchbar.
- Mit gezahlten Vorauszahlungen abgerechnet („Tatsächlich gezahlt“): die nicht gezahlten Vorauszahlungen des Zeitraums stehen schon im Ergebnis und werden je Monat gegengebucht (gebuchte Vorauszahlungen minus angerechnete, höchstens Soll minus angerechnete). Nach Soll abgerechnet: keine Gegenbuchung.
- Rückt der Buchungsbeginn hinter eine schon gebuchte Abrechnung, gilt sie als im Anfangssaldo enthalten und das Konto sagt es je Jahr („bitte prüfen“), bis eine Person den Betrag bestätigt (nur im Browser) oder ihn mit Grund von Hand bucht. Auch bei der Handbuchung werden nicht gezahlte Vorauszahlungen zurückgenommen bzw. gegen den Anfangssaldo vorgeschlagen. Stehen derselbe Betrag eines Jahres aus Abrechnung und von Hand im Konto, gibt es einen Hinweis.
- Eine Regel für Gutschriften, die nur eine Forderung zurücknehmen (Erlass, Gegenbuchung der Vorauszahlung, Gutschrift gegen den Anfangssaldo): sie zählen genau solange, wie ihr Bezug gebucht ist und mitzählt. Die Gegenbuchung lebt nur, solange ein Ergebnis des Zeitraums im Konto steht (von selbst oder von Hand gebucht); ein Erlass auf einen weggefallenen Posten zählt nicht und wird gemeldet.
- Stecken nicht gezahlte Vorauszahlungen im Anfangssaldo, wird eine Gutschrift mit Betrag nur vorgeschlagen (Hinweis); erst die Bestätigung einer Person bucht sie (`opening_offset`).

Buchung erfassen (unveränderlich, Storno mit Grund per Gegenbuchung):
- Forderungen (brauchen „Fällig am“): NKA-Nachzahlung mit Jahr, Kleinreparatur, Schaden, Strom, Reinigung, Schlüssel, Mahnkosten, Rücklastschriftgebühr, Sonstiges. Gutschriften: NKA-Guthaben mit Jahr, ausgelegte Reparatur, Erstattung, Kulanz, Erlass (Grund Pflicht, höchstens offen), Sonstiges, Verrechnung mit der Kaution.
- Mietminderung: Betrag je Monat oder Prozent der Bruttomiete (Kaltmiete, Vorauszahlungen, Pauschale; BGH XII ZR 225/03), tagesgenau, Grund Pflicht, „strittig“ möglich (wird gutgeschrieben, mit Hinweis). Nicht neben einer Position „Mietminderung“. Überschneiden sich erfasste Minderungen, nur mit zusätzlichem Grund und zusammen höchstens 100 % der Miete.
- Kleinreparatur: Beleg oder Vorgang; fehlende Klausel oder überschrittene Grenze nur mit Grund. Nicht, was schon in der Nebenkostenabrechnung übernommen ist.
- Kaution: nur auf eine Verrechnung im Kautionskonto, einmal; wird sie dort storniert, nimmt der Lauf sie zurück.
- Ratenzahlung: offener Betrag eines Postens in Raten, Summe gleich; überfällig nach den Raten. Über mehrere Posten (`items`) gilt eine Rate je Monat, die Posten werden nach Fälligkeit nacheinander gefüllt; alle Pläne entstehen und enden gemeinsam. Ein Betrag, der zufällig zu einer Rate passt, überspringt keine frühere: für Raten gilt „älteste zuerst“. Status im Mieterkonto: „Ausgeglichen“ nur bei Saldo 0, „Offen“ (oder mit laufendem Plan „Ratenplan“), solange nichts überfällig ist.

Zahlungen:
- Buchungen der Mietkonten aus BH Finanzen (lesend), jede einmal; Ausgänge nur, wenn sie an jemanden gehen, der hier zahlt oder mietet, „Rücklast“/„Rückgabe“ nennen oder den Betrag eines Eingangs der letzten 60 Tage haben. Fehlt eine gespeicherte Buchung bei einem Abruf oder ist sie geändert, gibt es einen Hinweis; kommt sie unter neuer Nummer wieder (gleicher Betrag, 3 Tage), wird die neue nicht von selbst zugeordnet. Stündlich geholte Buchungen gehören `system`. Von Hand: Plattform (mit Gebühr), bar, Überweisung; der Bankeingang dazu wird verknüpft.
- Automatisch nur bei genau einem Treffer: bestätigte Zahler-IBAN oder voller Name eines Mieters mit passendem Betrag (Monatssoll oder offene Summe). Nie bei Kaution (Text oder Betrag; solange die Kaution nicht voll ist, auch nicht über der Monatsmiete, außer genau die offene Summe), bei passender Plattformzahlung, zwei Treffern, wenn ein anderer Mieter des Kontos genannt ist oder der Betrag nur zu einem anderen passt, oder wenn der Text einen Monat vor dem Buchungsbeginn nennt. Beendete Verträge ohne offenen Betrag zählen nicht mit. Der Vorschlag nennt den Grund; Miete und Kaution in einem Betrag werden getrennt vorgeschlagen. „Miete und Nebenkosten“ ist Miete, Nebenkosten nur mit „Abrechnung“ oder „Nachzahlung“. Eine Zahlung von Hand mit gleichem Betrag innerhalb von 5 Tagen wird erst nachgefragt. „Zurückgegangen“ nur mit Gegenbuchung und Grund. Wer von Hand zuordnet, bestätigt den Zahler.
- Vorschläge: Zeigen Zahler oder Text auf ein Mietverhältnis, werden nur solche vorgeschlagen, auch eines ohne eingerichtetes Konto („Konto noch nicht eingerichtet“, erst einrichten). Ohne diesen Bezug zählt ein passender Betrag eines schon begonnenen Vertrags; „zahlt auf dieses Mietkonto“ allein nur, wenn am Buchungstag genau eines läuft. Am Konto als wartend zählen nur Zahlungen mit Bezug oder des einzigen laufenden Vertrags.
- Vorschlag für den Buchungsbeginn: der erste Monat mit zugeordneten Zahlungen oder in dem die Eingänge auf dem allein zugeordneten Mietkonto zusammen genau die Miete ergeben (egal wer zahlt). Nur ein Vorschlag, nichts wird dadurch zugeordnet.
- Gleicher Betrag innerhalb von 30 Tagen zurück an dieselbe IBAN: Zuordnung wird gelöst. Bei Guthaben oder Text zu Guthaben/Kaution/Erstattung nur Vorschlag (Auszahlung).

Verrechnung (§§ 366, 367 BGB; eine Liste in `lib/ledger-allocate.js`, berechnet, nicht gespeichert): Mietminderung auf den eigenen Monat (zuerst Kaltmiete), Korrektur auf ihre Forderung, Gutschrift auf die genannte, sonst die älteste; Zahlung: was der Zahler nennt (Monat, Zweck, Posten), sonst der genau passende Betrag genau eines offenen Monats oder Postens (unter den am Zahltag bestehenden; nur wenn sonst nichts offen ist, die des nächsten Monats), sonst die älteste fällige, im Monat erst Vorauszahlungen, dann Kaltmiete (BGH VIII ZR 84/17); Auszahlung nimmt freies Guthaben zurück. Rest bleibt Guthaben. Abweichend von § 367 Abs. 1 BGB werden Kosten (Mahnkosten, Rücklastschriftgebühr) nach der Miete getilgt, zugunsten des Mieters. „Nicht automatisch verrechnen“ und „nicht als überfällig melden (bis)“ je Forderung mit Grund.

Hinweise (nur Anzeige): dreimal dieselbe Abweichung; Rückstand ab einer Monatsmiete; Grenze des § 543 Abs. 2 Nr. 3 BGB (zwei aufeinanderfolgende Monate zusammen über einer Miete oder insgesamt zwei Mieten; gerechnet mit der vereinbarten vollen Monatsmiete); nichts bis zum 10.; Verjährung (3 Jahre ab Jahresende) in 90 Tagen; beim Anfangssaldo „Alter unbekannt“. Gezahlte Vorauszahlungen je Jahr stehen lesend im Konto; die Abrechnung nutzt sie noch nicht.

## Kaution

- Eigenes Objekt je Mietverhältnis, mehrere möglich. Geld bewegt sich nur durch Bewegungen; Ist und Bestand werden daraus berechnet.
- Einzahlung und Zinsen brauchen das Auf-Konto (vorgegeben: das Konto der Kaution), Umbuchung Von und Auf, Verrechnung und Rückzahlung das Von-Konto. Bei Sparbuch und Verpfändung ist das Konto freiwillig (Sparbuch des Mieters); ohne Konto braucht die Kaution Beleg oder Notiz.
- Die Kaution bestimmt, wo das Geld liegt. Eine Kontozuordnung für die Kaution füllt nur das Konto einer neuen Barkaution vor; weicht die Kaution von der Zuordnung am Mietverhältnis ab, gibt es einen Hinweis.
- Verrechnung nur auf einen festgestellten Einbehalt; bei der Bürgschaft ebenso die Bewegung „Bürgschaft in Anspruch genommen“. Eine Bürgschaft zahlt nichts aus: sie ist „Zurückzugeben“, wenn das Mietverhältnis beendet und nichts einbehalten ist.
- Buchungsdatum nie in der Zukunft. Zu keinem Buchungsdatum darf der Bestand negativ sein (keine Rückzahlung vor der Einzahlung). Falsch Gebuchtes wird storniert, nicht geändert; das Storno ist nicht vor der stornierten Buchung datiert, und das Paar zählt in der Reihenfolge nicht mehr mit.
- Eine Kaution oder ein Mietverhältnis mit nicht stornierter Bewegung lässt sich nicht archivieren.
- „Abgerechnet“ gibt es nur nach Ende des Mietverhältnisses. Läuft es und liegt nach Verrechnung oder Rückzahlung weniger als das Soll da: „Aufzufüllen“ mit offenem Betrag.
- Hinweise, die nichts sperren: Soll der nicht abgerechneten Kautionen über drei Nettokaltmieten (Wohnung, erste Kaltmiete, § 551 BGB); Soll fehlt; Kaution überfällig (laufend, fällige Raten ab „Fällig am“ monatlich nicht eingegangen); Barkaution auf einem Konto, das weder Kontoart Kautionskonto noch eine Kautionszuordnung hat; Barkaution ohne bekanntes Konto; anderes Konto als zugeordnet; ausgezahlt oder zurückgegeben trotz offenem Einbehalt, so dass der Rest ihn nicht deckt; beendet seit über 6 Monaten und nicht abgerechnet.
- Liste: „Soll nicht erreicht“ (auch „Aufzufüllen“ und „Soll fehlt“), „Vollständig“, „In Abrechnung“, „Mit Einbehalt“ (offener Betrag über 0), „Falsches Konto“, „Abgerechnet“. Summen Soll, Ist und Geldbestand über die Ansicht, Bürgschaften getrennt; je Konto zählen Soll und Ist beim Konto der Zeile, der Bestand dort, wo das Geld liegt.

- Nachforderung nur aus festgestellten offenen Einbehalten minus Bestand.
- Kautionsabrechnung (nicht bei Bürgschaft): hält beim Anlegen Bestand (mit Zinsen), offene Einbehalte je Grund, Auszahlung (Bestand minus alle offenen Einbehalte, nie unter 0) und Nachforderung (festgestellte über dem Bestand) fest. Bereits Verrechnetes ist im Bestand schon abgezogen. Mehrere je Kaution; unveränderlich, Storno mit Grund. Sie bucht kein Geld. Eine weitere erst, wenn die Auszahlung der vorigen gebucht oder diese storniert ist. Bewegungen nie auf ein am Buchungstag nicht gültiges Konto (geschätzter Beginn: nur Hinweis).
- Vorschlag Nebenkosten-Einbehalt (Hausregel, keine gesetzliche Vorgabe, immer änderbar): nur bei bekanntem Ende, „Vorauszahlung mit Abrechnung“ und an der Geldkaution mit dem höchsten Bestand. Je Jahr des Mietverhältnisses ohne freigegebene Abrechnung, ohne vorhandenen Nebenkosten-Einbehalt und mit noch offener Abrechnungsfrist: höchste Nachzahlung der letzten drei freigegebenen Abrechnungen × Monate/12 (Auszugsmonat voll), auf 50 € aufgerundet, mindestens 150 €; ohne Nachzahlung 150 €. Zusammen höchstens die Hälfte der Kaution (Bestand samt Verrechnetem) und nie mehr als der Bestand nach festgestellten Forderungen.
- Weitere Hinweise: „Abrechnung für das Jahr liegt vor, Einbehalt auflösen“, „Abrechnungsfrist vorbei, Einbehalt prüfen“ (12 Monate nach Jahresende). „Seit über 6 Monaten nicht abgerechnet“ nur, wenn etwas auszuzahlen oder zurückzugeben ist.

## Zähler

- Zähler an Einheit oder Gebäude; ein Stand wird nie geändert, eine Korrektur ersetzt ihn mit Grund (ohne Wert: zurückgenommen).
- Nachfragen, nicht sperren: kleiner als der Vorstand, höher als der Folgestand, Mieterwechsel ohne Stand (±7 Tage, seit der ersten Ablesung), Eichung abgelaufen oder in 6 Monaten.
- Verbrauch je Mietverhältnis: Stände am nächsten zum Beginn und Ende (±7 Tage; laufend: letzter Stand), über einen Tausch als Summe je Zähler. Fehlt ein Stand am Wechsel oder am Ein-/Ausbau dazwischen, gibt es keine Zahl.

## Lücken in der Einheitenliste

Vorjahr: Grundsteuerbescheid fehlt (Wohnung und Gewerbe; Stellplatz und Keller bei Teileigentum, nie bei Sondernutzungsrecht oder ohne eigenes Recht, ohne Angabe nur, wenn für sie schon ein Bescheid geführt wurde; gleich in der Nebenkosten-Vorschau); bei vermieteten Wohnungen und vermietetem Teileigentum Hausgeldabrechnung fehlt oder unvollständig. Außerdem: Mietverhältnis ohne Miete, Lücke in der Kaltmiete. „Vermietet“ ergibt sich nur aus Mietverhältnissen.

## Kündigungstermin eines Vertrags

Letzter Tag zum Kündigen = Ende der Laufzeit minus Frist; bei Verlängerung rollt die Laufzeit weiter. Ohne festes Ende und nach einer Kündigung („Kündigung am“) kein Termin. „Gekündigt“ heißt ein Vertrag nur mit „Kündigung am“; ohne Kündigung läuft ein Vertrag mit Verlängerung auch nach dem ersten Ende weiter.

## Kündigung erfassen

- Ein Schritt: zuerst das Mietverhältnis (Kündigung eingegangen am, Gekündigt von, Ende, mit Versionsprüfung), danach unabhängig voneinander die Vorgänge und die Bestätigung. Ein Fehler danach ändert am Mietverhältnis nichts; erneutes Speichern legt nur das Fehlende an.
- Ende, Vorschlag (§ 573c BGB): Zugang bis zum dritten Werktag (Samstag zählt, der letzte Tag ist nie ein Samstag) → Ablauf des übernächsten Monats; Vermieter: nach fünf und acht Jahren seit Überlassung je drei Monate länger. Abweichungen sind Hinweise, keine Sperren. Bei befristetem Vertrag wird höchstens das vereinbarte Ende vorgeschlagen.
- Vorgänge: Kündigung, Wohnungsabnahme (fällig zum Ende, Wiedervorlage sechs Wochen davor, drei Aktionen), Neuvermietung; Schritte der Vorlagen, die ein anderer der drei abdeckt, entfallen.
- Bestätigung: nur Entwurf; ohne E-Mail-Adresse „Bestätigung per Brief schicken“. Kam die Kündigung per E-Mail, wird nur der Eingang bestätigt und der unterschriebene Brief erbeten; ein Ende vor der Frist heißt im Text „einvernehmlich“. Ist dasselbe Ende im Vorgang schon bestätigt, entsteht kein Entwurf.
- Vorhandene Vorgänge: nur offene desselben Mietverhältnisses; ohne Mieterfeld nur mit Kontakt oder Mietername im Titel und angelegt nach Vertragsbeginn. Von Hand Gepflegtes bleibt (nur Leeres wird gefüllt). Vorgänge einer früheren Erfassung bekommen neue Titel und Termine; deren Gmail-Entwurf wird als zu löschen genannt. Abgeschlossene Aktionen zählen nur mit dem Entwurf dieser Erfassung.
- DMS-Vorauswahl nur, wenn Absender oder Titel einen Mieter nennt; sonst nur Hinweis.
- Eine Erfassung gilt nicht mehr, sobald „Kündigung eingegangen am“ von Hand geändert wurde. Zurücknehmen stellt die frühere Befristung wieder her (aus der Erfassung oder dem Verlauf), sonst wird das Ende geleert.

## Listenansichten

- Mietverhältnisse: Aktiv (begonnen, nicht beendet, auch gekündigt), Noch nicht begonnen, Gekündigt (noch nicht beendet), Befristet, Beendet, Alle. Entwürfe stehen nur unter Alle. „Letzte Mietänderung“ ist die jüngste Kaltmiete nach Vertragsbeginn.
- Nebenkosten je Jahr: eine Zeile je Zeitraum. Jede gespeicherte Abrechnung, die in das Jahr reicht (Entwurf oder Freigegeben), und jeder davon nicht gedeckte Teil des Jahres im Mietverhältnis als eigene, als offen gekennzeichnete Zeile; ohne gespeicherte Abrechnung das Kalenderjahr. Offene Zeilen: „Unterlagen fehlen“ mit Gründen (keine Einheit, Hausgeldabrechnung, Grundsteuerbescheid, Heizungsaufteilung) oder „Bereit“; die Wahl der Heizkosten-Methode steht als Anmerkung. Ein Storno zählt nicht. Frist: Ende des Zeitraums plus 12 Monate (Monatsende bleibt Monatsende).
- Verträge: „Kündigung in 90 Tagen“ nach dem nächsten Kündigungstermin; ein gekündigter Vertrag zählt nicht. „Prüfung fällig“: überfällig oder in 60 Tagen.
- Konten: nach heute gültiger Zuordnung; Kaution und Rücklage auch nach Kontoart.
- Gebäude: Verwaltung des Gebäudes, sonst der Liegenschaft; Soll-Kaltmiete = Kaltmiete und Stellplatzmiete der heute laufenden Mietverhältnisse, einmal am Gebäude der Haupteinheit.
- Die Zähler aller Ansichten gelten innerhalb der Suche.

## Vorgänge und Dokumente

Nur bei abgeglichener Finanz-Kennung: offene Vorgänge aus BH Vorgänge, Dokumente als Verweis auf die DMS-Seite der Wohnung. Abgleich: Wohnung aus Finanzen neu übernehmen oder mit einer vorhandenen Einheit verbinden.

## Rechte

Nur Admins. Von außen nur mit App-Schlüssel (act-as).

## Einzelposten der Hausgeldabrechnung

- Der Mieter muss jede umgelegte Kostenart mit Gesamtkosten, Verteilerschlüssel und Anteil sehen. Je Zeile der Hausgeldabrechnung ein Kostenposten, `title` = Bezeichnung im Original (ohne Doppelpunkt), Kostenart nach BetrKV.
- „Betriebskosten laut WEG-Abrechnung“ (`weg_operating`) bleibt zum Erfassen möglich, damit gibt es aber keinen Brief.
- Nicht umlagefähige Posten erscheinen nie beim Mieter. Die Hausgeldabrechnung selbst ist keine Anlage: Sie zeigt auch Kosten des Eigentümers. Anlage ist die Abrechnung des Messdienstes.

## Zeilen aus der Hausgeldabrechnung lesen

- Ein Entwurf mit hinterlegter Hausgeldabrechnung und ohne Zeilen liest sie von selbst, sonst „Zeilen neu einlesen“. Das Modell schreibt nur ab; die App rechnet jede umlagefähige Zeile (Gesamt × Anteil) und die Summe des Belegs nach.
- Die App prüft die Gesamtsumme und, wenn der Beleg sie nennt, umlagefähige und übrige Kosten je für sich. Geht etwas nicht auf, wird nichts eingetragen: Sie zeigt die Abweichung und alle gelesenen Zeilen. „Diese Zeilen trotzdem übernehmen“ gilt nur für genau diese Lesung. Was offen blieb, steht am Entwurf und bei der Freigabe, bis jemand „Verglichen, stimmt so“ wählt.
- Jede Zeile des Belegs wird ein Posten. Nicht umlagefähig sind Zeilen, die der Beleg so nennt, und Verwaltung, Instandhaltung, Rücklage, Miete der Rauchwarnmelder. Führt der Beleg eine Reparatur als umlagefähig, bleibt sie ausgeblendet und die App fragt nach; nur eindeutige Wartung und Prüfung zählen als sonstige Betriebskosten.
- Je Zeile bleiben Bezeichnung und Betrag des Belegs gespeichert (`paper_title`, `paper_cents`). Daran wird sie beim erneuten Einlesen erkannt; geänderte Namen, Beträge und Schalter bleiben. Die Zeile des Messdienstes entfällt, wenn dessen Abrechnung schon erfasst ist, und wird genannt.
- Die Zeilen gehören zur Wohnung. Haben zwei Mieter denselben Zeitraum, gilt eine Änderung für beide Abrechnungen; das Fenster sagt es.
- Schritt 1 gilt erst nach „Weiter“ als geprüft, und nach jeder Änderung an den Zeilen erneut nicht.
- Nur die Abrechnung mit eingeschalteten Zeilen zählt: Ausgeblendetes steht nicht im Brief und nicht in der Summe.

## Erinnerung vor jeder Staffel

- Schalter „Aus / An“ und Vorlauf in Tagen (1 bis 180, Standard 30) unter `/properties/rent-steps`. Nach dem Ausrollen „Aus“. Einschalten nur im Browser; aus dem Postfach der Person, die eingeschaltet hat, wird gesendet. Werkzeuge dürfen ausschalten und den Vorlauf ändern, solange aus.
- Lauf: einmal am Tag zwischen 9 und 18 Uhr (Berlin), nur bei „An“. Fällig ist eine Stufe ab „Beginn minus Vorlauf“, solange der Beginn in der Zukunft liegt (auch zu spät erfasste).
- Stufe: Vertragsposition mit Grund „Staffel“, nicht archiviert, deren Betrag von der vorherigen derselben Art (und Einheit) abweicht. Alle Stufen eines Mietverhältnisses mit demselben Beginn ergeben eine E-Mail. Index und andere Gründe lösen nichts aus.
- Keine E-Mail: Entwurf, archiviert oder vor dem Stichtag beendet (erscheinen nicht). Vor dem Stichtag gekündigt: keine E-Mail, Hinweis in der Liste und Aktion „Staffel prüfen“, aber keine Aktion am letzten Tag.
- Keine E-Mail, sondern Hinweis: Die Stufe oder eine frühere löst den Stand davor nach weniger als einem Jahr ab (§ 557a Abs. 2 BGB, gerechnet ab dem Tag, seit dem der Betrag galt); vor der Stufe ist kein Betrag erfasst; kein gültiges Mietkonto mit IBAN und Inhaber zum Beginn.
- Empfänger: die heutigen Mieter, die bei Stufenbeginn noch Mieter sind, mit E-Mail in BH Kontakte, gemeinsam in einer E-Mail. Hat keiner eine: Aktion „Brief schicken“.
- Inhalt: fester Text (`lib/rent-mail.js`), Beträge nur aus den Vertragspositionen (Vortag gegen Stichtag), Mietkonto aus der App, Verwendungszweck Wohnung und Name, Betreff mit der Mietverhältnis-Nummer.
- Genau einmal je Stufe: Schlüssel aus Position, Beginn und Betrag (`rent_notice`), in BH Versand eine Sendung je Mietverhältnis und Beginn. Ändern sich Betrag oder Datum nach dem Versand, gibt es keine zweite E-Mail, sondern einen Hinweis.
- Ein sicher fehlgeschlagener Versand wird am nächsten Lauf wiederholt, ein unklarer nie von selbst.
- Hinweise für eine Person werden beim Lauf zu einem Vorgang mit Aktion in BH Vorgänge, je Stufe und Grund einmal.
- Bestätigung: Eine Stufe geht nur raus, wenn eine Person im Browser genau ihren Inhalt bestätigt hat („Stimmt so“ unter dem vollen Text in der Vorschau, oder „E-Mails prüfen“ → Dialog `?modal=review` mit allen Texten → „Alle geprüft“). Der Fingerabdruck umfasst Betreff, vollständigen Text und Empfängeradressen; ändert sich davon etwas, wartet die Stufe wieder. Werkzeuge können nicht bestätigen. Wartet sie 14 Tage vor dem geplanten Versand noch: Aktion „Staffel-Erinnerung bestätigen“.
- Hinweis statt Versand auch bei: archiviertem Kontakt, zwei gültigen Mietkonten, keiner gültigen Miete am Vortag. Ohne erfassten Eigentümer unterschreibt der Kontoinhaber.
- BH Versand oder BH Kontakte nicht erreichbar: ein zweiter Versuch nach kurzer Pause, die Liste zeigt den Fehlversuch; Aktion nach zwei Tagen oder ab sieben Tagen vor Beginn. Am letzten Tag vor Beginn gibt es immer eine Aktion, wenn nichts raus ist.
- Nach dem Versand werden Gesamtbetrag und IBAN täglich verglichen; Abweichung: Hinweis und Aktion.

## Mietanpassungen (MA-…)

- Arten: Staffel (nur Anzeige, gilt laut Vertrag), Index, Vergleichsmiete, Modernisierung (Kosten von Hand), Nebenkostenvorauszahlung (Betriebs- und Heizkosten in einem Vorgang), Vereinbarung.
- Status: Vorschlag, Geprüft, Verschickt, Zugegangen, bei Vergleichsmiete und Vereinbarung Zugestimmt / Teilweise zugestimmt / Abgelehnt / Frist abgelaufen, dann Wirksam oder Verworfen (mit Grund). Je Mietverhältnis und Position höchstens eine offene Anpassung.
- Bundesweite Regeln (Fristen, Wirkung, Reform) stehen als Daten in `lib/adjust-rules.js`. Regeln eines Ortes (Kappungsgrenze 20 oder 15 %, Mietpreisbremse, Mietspiegel mit Gültigkeit und qualifiziert) trägt ein Admin unter „Werte und Regeln“ ein, jede mit Fundstelle und „geprüft am“, mit Verlauf; ändern mit dem Stift, archivieren statt löschen, nie zwei gleiche Regeln für denselben Tag. Fehlt oder endet eine Regel: kein Vorschlag, „Regeln für <Ort> fehlen“ mit Knopf „Regeln eintragen“. Reformregeln ohne „gilt ab“ sind nicht aktiv.
- Zustimmung brauchen Vergleichsmiete und Vereinbarung (`needs_consent`); Frist und Klage gibt es nur bei der Vergleichsmiete. Endet das Mietverhältnis vor der Wirkung, bleibt in jedem offenen Status nur der Weg „Verwerfen“ (und die Berichtigung des Eingetragenen).
- Beträge nur aus erfassten Daten: ortsübliche Miete aus einem von einer Person eingetragenen Mietspiegelwert mit Fundstelle, Index aus eingetragenen VPI-Werten mit Quelle und Abrufdatum. Ohne Wert kein Betrag. Gerundet wird zugunsten des Mieters.
- Vergleichsmiete: 15 Monate unverändert bei Wirkung, Schreiben frühestens ein Jahr nach der letzten Erhöhung, Kappung gegen die Miete drei Jahre vor Wirkung (höchstens ab Vertragsbeginn); Erhöhungen nach §§ 559 bis 560 zählen nicht. Der eingetragene Wert muss aus der gültigen Ausgabe des Mietspiegels stammen. Ausgeschlossen: Entwurf, Kündigung, Mietende, laufende Staffel, Index, Inklusivmiete, befristet ohne erfasste Vereinbarung, kein Wohnraum.
- Index: Die Erklärung darf schon innerhalb des Jahres zugehen (frühestens zwei Monate vor dem ersten Monatsersten nach Jahresablauf) und wirkt ab dem übernächsten Monat nach Zugang, nie vor Ablauf des Jahres. Neu = alt × Index neu / Index alt. Der Basismonat folgt der letzten Anpassung. Sinkt der Index, gibt es keinen Vorschlag, nur den Hinweis.
- Vorauszahlung: umlagefähige Kosten der letzten freigegebenen Abrechnung durch die Monate, auf volle Euro abgerundet, ein Schreiben. Zwei Vorauszahlungen: Heizung und Warmwasser abzüglich CO2-Anteil Vermieter zur Heizkostenseite, der Rest mit Grundsteuer zur Betriebskostenseite. Als Heizung zählt eine Kostenzeile, wenn eine CO2-Zeile sie nennt, ihre Kostenart Heizung oder Warmwasser ist oder ihr Text es sagt (`lib/heating-lines.js`, gemeinsam mit der Abrechnung). Ist kein Heizposten erkennbar: kein Betrag für beide Seiten. Nur eine Vorauszahlung vereinbart: alle Kosten samt Heizung abzüglich CO2 auf diese. Heizkosten unter 12 Monaten: die Heizseite bzw. die eine gemeinsame Vorauszahlung bleibt; Betriebskosten unter 12 Monaten mit Hinweis. Schranke: neue und unverändert laufende Vorauszahlungen zusammen nie über den Kosten je Monat, sonst gesperrt (bleibt eine Seite mangels Aussage stehen, gilt für die andere nur ihr eigener Betrag). Offene Vorschläge werden beim täglichen Lauf und beim Öffnen neu gerechnet oder verworfen (`lib/adjust-recheck.js`). Je Abrechnung einmal.
- Modernisierung: Pflichtangaben „ordnungsgemäß angekündigt?“ und angekündigter Betrag. Ohne ordnungsgemäße Ankündigung oder mehr als 10 % darüber neun statt drei Monate. Bei Indexmiete nur mit Ausnahmegrund (nur eine Person), er steht im Brief. § 560 Abs. 4 ist umstritten; als vorsichtige Festlegung gilt die neue Vorauszahlung mit Beginn des übernächsten Monats nach Zugang.
- Verschickt wird nur, was eine Person im Browser bestätigt hat (Fingerabdruck über den ganzen Inhalt): PDF wird einmal je Freigabe erzeugt und als Sendung an BH Versand übergeben. Zugang, Zustimmung und Rücknahme trägt nur eine Person ein.
- Der Brief nennt zuerst die gesetzliche Frist, Daten nur „bei Zugang noch im <Monat>“. Eine Freigabe aus einem früheren Monat wird neu freigegeben, die alte Sendung zurückgezogen. Die Sendung gilt in BH Versand bis zum Monatsende der Freigabe.
- Je Mietverhältnis ist nur ein Schreiben ohne Zugang unterwegs: vorher keine weitere Freigabe. Weicht beim Zugang die Wirkung vom Brief ab, warnt die App.
- Reihenfolge: Freigabe, Versand, Zugang, Antwort. Die Zustimmungsfrist endet am nächsten Werktag (§ 193 BGB), die Klagefrist wird nicht verlängert.
- Nach Kündigung durch den Mieter hält die App Erhöhungen nach §§ 558, 559 an und fragt, ob es die Sonderkündigung war (§ 561). Wird die Kündigung zurückgenommen oder berichtigt, legt der Lauf die Position wieder an (Grund im Verlauf). Wird eine Kündigung innerhalb der Frist erst nach „Wirksam“ erfasst, gibt es nur eine Aktion für eine Person. Eine Wirkung nach dem Mietende ist gesperrt.
- Verwerfen nach der Freigabe nur, wenn BH Versand die Sendung zurücknimmt.
- Neue `term`-Position genau einmal: bei Zustimmung, sonst bei Zugang; die alte endet am Vortag. Zurück nur, solange kein Soll darauf gebucht ist.
- Der Lauf (alle sechs Stunden) schlägt vor, setzt kalenderbedingte Status, nimmt bei Kündigung oder Mietende eine ungebuchte neue Position zurück und legt Aktionen an (Zustimmungsfrist, Klagefrist auch für den Rest nach Teilzustimmung, Kündigung prüfen, Regel läuft ab, Reform in Kraft?). Er verschickt nie etwas.

