# BH Immobilien: Grenzen

- Keine Zahlungen (die Mieterkonten erfassen sie nur). Selbst versendet die App nichts; Briefe und die Staffel-Erinnerung gehen über BH Versand.
- Abrechnet werden nur Hausgeldabrechnungen mit genau dem Abrechnungszeitraum; abweichende Zeiträume werden nicht aufgeteilt.
- Posten werden je Einheit erfasst; die Verteilung eines Gesamtbetrags nach Schlüssel rechnet die App nicht (der Schlüssel ist Angabe).
- Stammdatenlisten (Kostenarten, Einheitenarten, Rollen, Vertragsarten) sind fest und haben keine Einstellungsseite.
- Die Ansicht Archiv zeigt je Objekt bis zu 200 Einträge: Liegenschaften, Gebäude, Einheiten, Mietverhältnisse, Verträge, Konten. Alles andere (z. B. Mietpositionen) nur über die Schnittstelle.
- Gradtage gelten nur für Heizung. Der Kaltwasser-Ablesewert ersetzt Wasser und Entwässerung gemeinsam (auch Niederschlagswasser, wenn es als Entwässerung erfasst ist).
- Pauschale und Inklusivmiete werden weder in der Vorschau noch in der Jahresliste nachberechnet; gespeicherte Abrechnungen bleiben sichtbar.
- Zählerstände fließen nicht in die Nebenkosten-Rechnung ein; die Ablesewerte dort sind Beträge. Kein Haupt- und Unterzähler.
- Der nächste Erhöhungstermin prüft weder Kappungsgrenze noch die Sperrfrist bei Staffel.
- Der Vorschlag zum Nebenkosten-Einbehalt nutzt nur Abrechnungen desselben Mietverhältnisses.
- Die Kautionsabrechnung hält den Stand beim Anlegen fest, nicht rückwirkend zum eingetragenen Datum.
- Rundung je Position: Teilen sich zwei Mieter ein Jahr und fällt ein Betrag genau auf einen halben Cent, können beide Anteile zusammen 1 Cent über dem Posten liegen.
- Ohne Hausgeldabrechnung keine Freigabe bei Wohnung und Gewerbe. Fehlende umlagefähige Posten oder Heizkosten sperren dort ebenfalls (mit Grund übergehbar); bei Stellplatz und Keller wird das nicht geprüft.
- Heizkosten aus zwei Quellen: es zählt genau eine für alle drei Arten (Heizung, Warmwasser, Sammelposten); sich ergänzende Posten beider Quellen müssen in einer erfasst werden.
- Rückwirkende Differenz: gerechnet gegen die Daueraufträge, nicht gegen die Buchungen; ohne Auftrag gilt bis zum Beschluss der alte Betrag als bezahlt. Nach „Erledigt am“ werden ältere Beschlüsse nicht erneut gerechnet; ein späterer Beschluss über dieselben Monate zählt die Einmalzahlung nicht mit.
- Das Ende des eigenen Auftragskontos wird drei Monate vorher gemeldet.
- Ein WEG-Konto gilt als benutzt, wenn es bestätigt ist, referenziert wird, ein Hausgeldvertrag der WEG Zahlweise oder Zahlkonto nennt oder ein Auftrag dafür läuft.
- Vorgänge und Dokumente erscheinen nur bei abgeglichener Finanz-Kennung.
- Die Liste „Nebenkosten je Jahr“ rechnet jede offene Zeile bei jedem Aufruf neu.
- Hausgeld und Grundsteuer sind eigene Objekte und stehen nicht in der Vertragsliste.
- Ein Konto, das als Zahlkonto eingetragen ist, lässt sich erst nach Ändern oder Archivieren dieser Einträge archivieren.
- Die Kautionsbewegungen buchen nichts in Finanzen; `payment_ref` ist nur ein Vermerk.
- Ein Konto oder eine Kaution mit Bewegungen, die nicht storniert sind, lässt sich nicht archivieren (Konto schließen: „gültig bis“).
- Verweise (`link`) zeigt die Oberfläche an Einheit und Mietverhältnis, an der Liegenschaft nur über die Schnittstelle.
- Laufender Bestand und Buchungsreihenfolge der Kaution folgen dem Buchungsdatum; eine Stornobuchung trägt das Datum des Stornos.
- Kontakte und Dokumente stehen als Nummer oder Name da, ohne Sprung in die Nachbar-App.
- Unter 1100 px und neben dem offenen Seitenpanel zeigt eine Liste eine Spalte; sortiert wird dann nur nach ihr, am Handy gar nicht (keine Kopfzeile).
- „Aus Finanzen übernehmen“ zählt nur, was die Vorschlagsliste liefert, beim Öffnen der App.
- Der Umstieg auf 26.12.2 gelingt nur ohne alte Kautionsangaben am Mietverhältnis; sie werden nicht übernommen. Zurück auf 26.12.1 geht nur mit einer Sicherung der Datenbank von vorher.
- Zeitliche Reihenfolge der Kaution: geprüft werden die wirksamen Buchungen; ein storniertes Paar zählt auch für die Zeit zwischen Buchung und Stornodatum nicht.
- „Nebenkosten je Jahr“: ein offener Teil des Jahres wird als eigener Zeitraum geprüft; Hausgeldabrechnungen des ganzen Jahres zählen dafür nicht.

## Stand Version 5

- Den Zugang trägt BH Versand nur ein, wenn die Sendung aus der Abrechnung stammt (`external_key properties:NK-…`) und deren aktuelle Sendung ist. Selbst Verschicktes wird von Hand eingetragen.
- An BH Versand geht das freigegebene Brief-PDF (höchstens 4 MB mit Anlagen). BH Immobilien legt nichts selbst im DMS ab: BH Versand legt den verschickten Brief selbst ab.
- Storno und Übergabe des Nachfolgers verwerfen die noch nicht versendete Sendung der früheren Fassung. Ist sie schon (vielleicht) versendet oder BH Versand nicht erreichbar, steht eine Meldung da („Achtung: …“); sie ist dann in BH Versand zu prüfen. Ein Nachfolger, der nie übergeben wird und ohne Storno entstand, lässt die alte Sendung bis dahin stehen.
- Brief-Freigabe: Sie verlangt den Stand der Prüfung. Beginn, Ende und Art der Vereinbarung werden gegen den Stand bei der Freigabe der Abrechnung geprüft (Verlauf); andere Änderungen am Mietverhältnis fallen dabei nicht auf.
- Ausgezogene Mieter: Ohne neue Anschrift geht der Brief nur bei festgelegtem Versandweg E-Mail raus; dann steht die Wohnung im Anschriftfeld.
- Reparaturen um den Jahreswechsel: BH Vorgänge wird mit genau dem Abrechnungszeitraum nach dem Rechnungsdatum gefragt. Eine im Zeitraum ausgeführte, erst danach berechnete Arbeit fehlt, solange BH Vorgänge den Ausführungstag nicht nennt.
- `GET /api/external/bookings` liefert nur Konten, die BH Finanzen selbst von der Bank abruft (CSV-Konten haben keine IBAN: „konnte nicht geprüft werden“).
- BH Vorgänge nennt `work_kind`, `frequent_use`, `location` und den Ausführungstag (`done_on`) noch nicht: keine Reparatur ist „klar abrechenbar“, als Tag gilt das Rechnungsdatum.
- Ist BH Vorgänge bei der Freigabe nicht erreichbar, werden übernommene Reparaturen nur mit Warnung, ohne Abgleich des Betrags, abgerechnet.
- Sonderumlagen erscheinen nicht in den laufenden Zahlungen. Der Versandweg kommt vom Mietverhältnis und lässt sich in BH Versand ändern.
- Die Oberfläche zeigt die neuen Ansichten und Schritte noch nicht vollständig.
- Abrechnungsbrief: Inhalte außerhalb des sichtbaren Seitenbereichs oder auf ausgeblendeten Ebenen eines Anhangs lassen sich nicht entfernen; dafür die geschwärzte Fassung neu drucken und als eigenes Dokument ablegen. Schrift: Liberation Sans. Zusammenfassung ohne Trennung in Betriebs- und Heizkosten: dafür fehlt an der gespeicherten Zeile ein Feld für die Seite (`utility_line.side`: operating oder heating).

## Modal der Abrechnung (26.12.10)

- „Im Beleg zeigen“ sucht den Betrag als Text (1.234,56, ersatzweise 1234,56). Gescannte Belege ohne Text ergeben keinen Treffer; ein Treffer kann auch Teil einer größeren Zahl oder eine andere Position sein und belegt nichts.
- Die Zuordnung einer Rechenzeile zu ihrem Posten läuft über Bezeichnung und Betrag; zwei gleich benannte Posten mit gleichem Betrag sind nicht unterscheidbar.
- Die Kostenzeilen einer freigegebenen Fassung sind ihr fester Stand; „Nicht in der Abrechnung“ zeigt daneben den heutigen Stand der Posten.
- Umbenennen, Ändern und Ausblenden schreibt den Posten der Wohnung und wirkt damit auf jede noch nicht freigegebene Abrechnung desselben Zeitraums, auch die eines Mieterwechsels.
- Die Wege unter „Weg und Empfänger“ sind der Vorschlag (Versandweg vom Mietverhältnis, Vorgaben von BH Versand: 250 €, Einwurf-Einschreiben). Maßgeblich ist, was die Bestätigung „Jetzt verschicken“ aus BH Versand zeigt.
- „Jetzt verschicken“ übergibt schon beim Öffnen der Bestätigung (Porto und Text kommen aus BH Versand); Abbrechen lässt die ungesendete Sendung dort liegen. Braucht BH Versand unter `/dispatch` auf derselben Web-Adresse, mindestens 26.12.4.
- Scheitert die Prüfung in BH Versand (Anschrift, Guthaben) und wird die Seite währenddessen neu geladen, steht die Meldung nicht mehr da: die Abrechnung zeigt wieder „Jetzt verschicken“.
- Die E-Mail geht als HTML raus; eine zusätzliche Textfassung kann das Gmail-Werkzeug nicht. BH Versand muss vor BH Immobilien ausgerollt sein, sonst stehen die Sterne im Text.
- Die Pfeile gehen durch die Liste „Nebenkosten je Jahr“, wie sie beim Öffnen war; aus einem Datensatz heraus gibt es keine.
- Ein offener Teil eines Jahres neben einer gespeicherten Abrechnung hat keine eigene Adresse: `/statements/<RA>/<Jahr>` rechnet das ganze Jahr (wie zuvor).
- Einlesen der Hausgeldabrechnung: nur die ersten 12 Seiten, höchstens 6 davon mit Inhalt; Scans dauern bis zu zwei Minuten. Was gelesen, aber nicht übernommen ist, geht beim Neustart verloren und wird neu gelesen.

## Mieterkonten (26.12.16)

- Ein Ratenplan über mehrere Posten füllt die Posten nacheinander und wird nur als Ganzes storniert.
- „Erledigt“ und „Aussortiert“ unter „Zuzuordnen“ zeigen die neuesten 100 Zahlungen; „Mehr laden“ holt je 100 weitere (höchstens 2000).
- Die Oberfläche zeigt nicht: Kennzeichen „nicht automatisch“ und „nicht überfällig“, Zahlerverwaltung, Vorschau der nächsten 12 Monate, die Ansicht „Mit Hinweis“ (nur Schnittstelle und Werkzeuge).
- Bestehende Mietverhältnisse stehen nach dem Ausrollen als „Noch nicht eingerichtet“, bis je Konto der Buchungsbeginn übernommen oder gesetzt ist.
- Die Verrechnung wird bei jedem Aufruf neu berechnet: eine nachträglich gebuchte ältere Forderung kann ein bezahltes Konto anders aufteilen (der Saldo bleibt gleich).
- Werktage: nur bundesweite Feiertage. Verjährung ohne Hemmung oder Neubeginn. Der Hinweis zu § 543 BGB ist vereinfacht und zählt strittige Minderungen als Gutschrift.
- Mietkonto: gelesen werden die Konten, die zu Beginn, zum Buchungsbeginn oder heute zugeordnet sind; dazwischen gewechselte nicht. Konten, die BH Finanzen nicht von der Bank abruft, fehlen.
- Eine Rücklastschrift ohne IBAN wird nicht von selbst gebucht; sie steht unter „Zuzuordnen“ und wird von Hand gegengebucht.
- Eine vertraglich abweichende Fälligkeit (z. B. zum 15.) gibt es nicht: fällig ist immer der dritte Werktag.
- Zahlung für einen noch nicht gebuchten Monat: bis zur Sollstellung geht sie an die älteste offene Forderung. Beispiel: Dezember offen, am 28.12. kommt „Miete Januar“: bis 31.12. steht der Dezember als bezahlt da, ab 01.01. ist der Januar bezahlt und der Dezember wieder offen. Der Saldo stimmt immer; Rückstandshinweis, Erlass und Ratenplan sehen in diesen Tagen den falschen offenen Betrag.
- Gegenbuchung nicht gezahlter Vorauszahlungen: erkannt nur an „Tatsächlich gezahlt“; Monate vor dem Buchungsbeginn stecken im Anfangssaldo. Werden mehr Vorauszahlungen angerechnet als vereinbart, gibt es nur einen Hinweis.
- Verschwundene Bankbuchungen werden nur im abgerufenen Zeitraum erkannt. Die Nachfrage bei doppelter Zahlung gilt nur beim Erfassen von Hand.
- Kaution: erkannt wird nur eine im Kautionskonto angelegte.
- Abrechnung und Buchung von Hand schließen sich je Jahr (Ende des Zeitraums) aus. Ein Ratenplan gilt für einen Posten.
- Ein neues Mietverhältnis bekommt sein Soll mit dem nächsten stündlichen Lauf oder mit „Lauf starten“.

## Staffel-Erinnerung

- Kein Nachfassen bei ausgebliebener neuer Miete: Mieteingänge lassen sich nicht verlässlich einem Mietverhältnis zuordnen (keine bestätigte Zahler-IBAN je Mietverhältnis, abweichende Zahler, Teil- und Sammelzahlungen; Konten aus CSV ohne Buchungsabruf).
- Die Jahresregel rechnet mit den erfassten Positionen. Wurde eine Miete mit späterem „Gültig ab“ nacherfasst als sie tatsächlich galt, kann sie zu Unrecht sperren.
- Eine am Tag vor dem Beginn nach dem Lauf erfasste Stufe bekommt keine E-Mail mehr.
- Bekommt ein Mieter erst nach der Aktion „Brief schicken“ eine E-Mail-Adresse, geht nach der Bestätigung zusätzlich eine E-Mail raus.
- Wird die App mitten im Tageslauf neu gestartet, ist der Tag verbraucht: Der Rest geht erst am nächsten Tag raus (am letzten Tag vor Beginn also gar nicht).
- Die Liste zeigt je Mietverhältnis die nächste Stufe; spätere werden bestätigt, sobald sie die nächste sind.
- „Versendet“ heißt: Gmail hat angenommen; Rückläufer stehen nur im Postfach.

## Mietanpassungen

- Berichtigen lassen sich Versandtag und Zugang nur, solange keine Antwort eingetragen, für die neue Miete kein Soll gebucht und die angelegte Position nicht von Hand geändert oder überholt ist.
- Ist ein Teil einer Sendung raus und der Monat der Freigabe vorbei, bleibt die offene Sendung in BH Versand liegen: dort nicht mehr versenden.

- Vergleichsmiete nur mit Mietspiegel begründet, nicht mit Mietdatenbank, Gutachten oder Vergleichswohnungen.
- Die Kappung vergleicht nur die Kaltmiete. Ausnahmen nach § 549 BGB werden nicht geprüft.
- Mietpreisbremse bei Staffeln nur als Hinweis.
- Befristete Mietverhältnisse gelten für die Vergleichsmiete als ausgeschlossen, bis eine Vereinbarung eingetragen ist (ein Merkmal „Zimmer“ gibt es nicht).
- Vorauszahlungen: Die Seiten folgen der Art der Abrechnungszeilen; stecken Heizkosten in einem Posten der Betriebskosten, zählt er dort.
- Vorauszahlungen: Heizposten werden an CO2-Zeile, Kostenart oder Text (Heiz…, Warmwasser, Fernwärme) erkannt. Ein Posten ohne all das (z. B. „Erdgas“ unter „Sonstige Betriebskosten“) zählt zu den Betriebskosten. Schon freigegebene, verschickte oder zugegangene Anpassungen rechnet die App nicht neu: solche aus der Zeit vor 26.12.19 bitte von Hand prüfen.
- § 560 Abs. 4 nennt keinen Zeitpunkt (umstritten); vorsichtig festgelegt ist der übernächste Monat. Regeln eines Ortes trägt ein Admin in der App ein (ohne Vorbelegung, auch nicht nach dem Ausrollen): bis dahin ist dort jede Vergleichsmiete gesperrt. Ein Werkzeug dafür gibt es nicht. Orte werden über den Namen am Gebäude gefunden (Groß- und Kleinschreibung egal, sonst genau).
- Feiertage für § 193 BGB: nur die bundesweiten.
- Eine Sendung gilt in BH Versand bis zum Monatsende der Freigabe. Was außerhalb von BH Versand verschickt wird, prüft niemand; die Daten im Brief sind deshalb bedingt formuliert.
- Modernisierung: die Ankündigung wird nur abgefragt, nicht geprüft; kein vereinfachtes Verfahren, keine Sondergrenzen beim Heizungstausch.
- Index-Reform: Sobald sie „gilt ab“ bekommt, wird gesperrt statt gerechnet.
- Zugang vor Ablauf der Jahresfrist wird abgelehnt; die Anpassung ist dann zu verwerfen und neu anzulegen.
- Verschickt und zugegangen trägt eine Person ein; „Verschickt“ liest der Lauf auch aus BH Versand.


## Kündigung erfassen (27.12.1)

- Vorauswahl aus dem DMS und Weiterverwenden offener Vorgänge nur bei mit Finanzen abgeglichener Wohnung. Ein Vorgang ohne Bezug zur Wohnung wird nicht gefunden. Die DMS-Vorauswahl vergleicht den Nachnamen; abweichende Schreibweisen nur per Hand auswählen.
- Die E-Mail-Warnung kommt vom Eingangskanal des DMS-Dokuments; ohne Dokument gibt es sie nicht.
- Die Fristen gelten für Wohnraum (bundesweite Feiertage).
- Vermieterkündigung: kein E-Mail-Entwurf, nur die Aktion zur anwaltlichen Prüfung und Zustellung.
- Zurücknehmen lässt Vorgänge offen (Notiz) und den Entwurf in Gmail liegen; er wird nur als zu löschen genannt. Ob er schon gesendet wurde, prüft die App nicht.
- „Schon bestätigt“ richtet sich nach dem Vorgang (Datum oder Status). Steht dort ein anderes Mietende, entsteht ein neuer Entwurf; fehlt es dort, gilt die Kündigung als bestätigt.
- Nach einer Änderung am Mietverhältnis von Hand legt „Fortsetzen“ mit dessen aktuellen Daten an; schon angelegte Vorgänge werden nicht angepasst.
