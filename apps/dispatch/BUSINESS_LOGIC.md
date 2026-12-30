# BH Versand: Regeln

## Senden

- Nur der Klick einer angemeldeten Person im Browser sendet. Apps und Werkzeuge bekommen auf `send`, `review`, `confirm`, `release`, `cancel` 403; ein Werkzeug dafür gibt es nicht. Einzige Ausnahme: die Staffel-Erinnerung (unten).
- Nur Sendungen mit „Geprüft“ (wer, wann, welche Datei), für genau diese Version. Einen eigenen Klick dafür gibt es nicht (26.12.4): „Versenden“ öffnet die Bestätigung mit der ganzen Vorschau, „Verbindlich versenden“ markiert jede gezeigte Sendung als geprüft und sendet sie dann, beides mit Versionsprüfung; „Abbrechen“ ändert nichts. Für mehrere zusammen wählt man sie in der Liste aus, die Bestätigung zeigt alle. Änderung an Inhalt, Empfänger oder Dokument hebt es auf, ebenso jede Änderung durch ein Werkzeug. Ein Klick der Person auf einen Weg hebt es nicht auf (der Dialog zeigt die Wege vor dem Senden).
- Hat eine Sendung des Laufs ein Problem (Anschrift, fehlende Angabe), geht vom ganzen Lauf nichts raus.
- Der Bestätigungsdialog zeigt Empfänger, Betreff, Text und Anhang so, wie sie rausgehen. Ein leerer E-Mail-Text ist ein Sperrgrund.
- Solange in der Ansicht Eingaben nicht gespeichert sind, ist „Versenden“ gesperrt („Erst speichern“). Wurden die Empfänger inzwischen auf dem Server geändert, werden getippte Empfängerfelder nicht übernommen, sondern mit ihrem Wert als Hinweis gezeigt.
- Die schnellen Prüfungen antworten sofort; dauern Anschrift, Preis oder Guthaben länger als 5 Sekunden, läuft der Versand im Hintergrund weiter und die Seite meldet das Ergebnis (`GET /api/run?id=`), ebenso bei „Anschrift prüfen“, bei einem Neustart dazwischen und bei übersprungenen Sendungen. Ist der Stand fünfmal hintereinander nicht abrufbar, hört die Seite auf zu fragen („Status nicht abrufbar, Seite neu laden“).
- Nach dem ersten (auch nur möglichen) Versand bleiben Inhalt, Empfänger und Dokumente unverändert.

## Staffel-Erinnerung (ohne Klick)

- Nur `POST /api/external/rent-notices` mit App-Schlüssel, als Angabe allein die Stufe (`RA-0001:2027-01-01`). Kein Werkzeug.
- Text, Empfänger und sendendes Postfach holt BH Versand selbst bei BH Immobilien. Die geben sie nur heraus, solange der Schalter dort „An“ ist, zwischen 9 und 18 Uhr und während ihr eigener Lauf die Stufe vorgemerkt hat. Der Aufrufer bestimmt nichts davon.
- Nur E-Mail, eine an alle Mieter gemeinsam, mit dem Text als PDF. Eine Sendung je Stufe (`external_key auto-rent:…`, nur so anlegbar); Werkzeuge ändern oder verwerfen sie nicht.
- Sie steht wie jede Sendung mit Verlauf, Versandnachweis und DMS-Ablage da. „Freigegeben“ trägt „Automatisch (Staffel-Erinnerung)“.
- Läuft gerade ein anderer Versand, wartet die Erinnerung kurz. Zählt „Versendet“ der Sendung, auch wenn eine Person die Adresse korrigiert und selbst gesendet hat.
- Versand wie immer genau einmal. Sicher fehlgeschlagen: neuer Versuch beim nächsten Lauf, nur wenn Betreff, Text und Empfänger unverändert sind. Unklar oder verworfen: nie von selbst.

## Wege

- E-Mail ist Standard, wenn eine Adresse da ist. Ohne Adresse: Post. Nachzahlung über der Grenze (250 €, einstellbar): zusätzlich Post mit Einschreiben (Vorgabe Einwurf), mit Begründung, abwählbar.
- Wer die Wege selbst setzt (Klick, Schnittstelle, Werkzeug), schlägt die Vorauswahl; die Liste zeigt „Von Hand festgelegt“.
- Druck je Sendung: Schwarz-Weiß (Vorgabe) oder Farbe, einseitig (Vorgabe) oder beidseitig. Preis, Prüfung und Auftrag benutzen dieselbe Wahl; sie ändert die Vorauswahl der Wege nicht.
- Die Anschrift im Fenster des Briefs wird beim Öffnen der Sendung von selbst geprüft und vor dem Versand noch einmal verlangt. Bei Einschreiben zählt auch, ob der Code von LetterXpress Text im Fenster überdecken würde (Regel in `skills/bh-letterxpress`).
- Vorgang und Wohnung lassen sich ändern, solange nichts versendet ist; die Wohnung bestimmt die Ablage im DMS.

## Brief schreiben

- Der Brief entsteht per Skript aus „Brief Blanko“; ohne Vorlage oder bei fehlenden Angaben entsteht nichts. Gesendet wird wie immer erst nach dem Klick einer Person.
- Ändern ersetzt Google-Dokument und PDF zusammen, das alte Dokument kommt in den Papierkorb, „Geprüft“ fällt weg. Nach dem ersten Versand bleibt der Brief unverändert.
- Der E-Mail-Text folgt dem Brief, solange ihn niemand von Hand geändert hat.
- Wurde das Google-Dokument von Hand geändert und übernommen, warnt das Formular, dass Speichern dort diese Änderungen ersetzt.

## E-Mail-Text

`body_format` je Sendung: `text` (Standard, auch alle älteren Sendungen) geht unverändert als reiner Text raus. `markup` (BH Immobilien ab 26.12.3) wird beim Senden zu HTML (`lib/mail-markup.js`: `**fett**`, Zeilen mit „- “ als Liste; alles andere wird maskiert). Die Sendung zeigt „So kommt die E-Mail an“, der Bestätigungsdialog denselben Stand samt PDF je Anhang; der Versandnachweis enthält die Textfassung. Die Signatur hängt Gmail an.

## Betreff

Mit Vorgang steht seine Nummer in eckigen Klammern am Ende des Betreffs, nie doppelt (eine vorhandene Klammer wandert ans Ende, die blanke Nummer fällt samt „Zu“, „siehe“, „Vorgang“ und eigener Klammer weg, bei einem Vorgangswechsel auch die alte); beim Speichern und beim Senden (`lib/rules.js` `caseSubject`).

## Post

- Guthaben und Preis werden unmittelbar vor dem Senden frisch abgefragt. Reicht das Guthaben nicht oder ist etwas nicht abrufbar, geht kein Brief raus; E-Mails kann man getrennt senden.
- Vor dem Brief liest ein Testlauf die Anschrift aus dem PDF; weicht Name, Straße mit Hausnummer oder PLZ mit Ort ab, ist der Brief gesperrt.
- Nur `queue` und `done` des Anbieters heißen „Gesendet“. `hold` heißt „Angehalten beim Anbieter“, jeder andere Stand wird mit seinem Namen genannt; beides steht unter Offen/Fehler, bis der Anbieter weitermacht.
- Ein Brief ist 15 Minuten stornierbar, ein angehaltener so lange der Anbieter es annimmt. Sein Porto zählt beim Guthaben, solange er angehalten ist. Status und Sendungsnummer werden alle 30 Minuten nachgeladen (bis 45 Tage). Die Nummer führt zur gemeinsamen Sendungsverfolgung von DHL und Deutscher Post (`lib/tracking-link.js`); ein normaler Brief hat keine.

## Genau einmal

Jeder Versandschritt steht vor dem Aufruf auf „läuft“; die Datenbank lässt je Sendung, Weg und Empfänger nur einen offenen oder erfolgreichen Schritt zu; je Prozess läuft ein Versand. Abbruch oder Zeitüberschreitung: „Unklar“, nie automatische Wiederholung. Erst „Beim Anbieter nachsehen“, dann „Als gesendet bestätigen“ oder „Erneut senden“. Eine gefundene E-Mail oder ein Brief zählt nur mit einer Kennung dieser Sendung: der eigenen oder der eines früheren, freigegebenen Versuchs mit gleichem Weg und Empfänger (gesucht ab dem ersten Versuch). Im zweiten Fall heißt es „Ein früherer Versuch ist doch angekommen“: nur bestätigen, kein weiterer Versand. Eine E-Mail ohne Kennung ist „ähnlich“ und gilt nur nach ausdrücklicher Wahl als gesendet. „Erneut senden“: frühestens 10 Minuten nach dem Versuch und nur, wenn eine Suche unmittelbar davor nichts findet (E-Mail: nach der Kennung im Dateinamen und nach Empfänger und Betreff).

Ein Fehlversuch zählt nur, solange Weg und Empfänger noch gewollt sind.

## Archiv und Vorgang

Nach dem Versand kommen PDF (als ausgehende Post) und Versandnachweis ins DMS, wiederholbar und nie doppelt; ist das DMS weg, steht „Archivierung offen“ und es wird nachgeholt. Ein Dokument, das aus dem DMS stammt, wird nur verknüpft. Bei Zustellung entsteht ein neuer Nachweis. Ans DMS geht der Zeitraum (`period_from`, `period_to`) mit; eine Nebenkostenabrechnung liegt dort beim Mieter (`tenant`), nur wenn genau ein Mieterordner alle Namen trägt, sonst unter „DMS Ablage/…“; der Versandnachweis liegt daneben, solange das Dokument wirklich dort liegt. Der Vorgang bekommt je Stand des Nachweises Verweise und Kommentar; sein Status ändert sich nur durch die Person: über den Knopf „Vorgang auf Versendet setzen“ oder mit ihrem „Verbindlich versenden“ in BH Immobilien (ab 26.12.5).

## Zugang

Eine Regel (`lib/receipt.js`), frühester Tag über alle gesendeten Wege: E-Mail am Versandtag; Einschreiben erst am Tag der gemeldeten Zustellung; normaler Brief am gemeldeten Zustelltag, sonst drei Kalendertage nach Versand, sobald dieser Tag erreicht ist. Fehlgeschlagene und stornierte Wege zählen nicht.

Eingetragen wird nur in leere Felder (`lib/receipt-entry.js`): im Vorgang (`received_on`, nur bei Vorgangsarten mit `sent_on` und `received_on`, und nur für das Schreiben ihrer Briefart; bei Kündigung und Widerspruch meint „Eingegangen am“ ein Schreiben des Mieters und bleibt unberührt) und in der Nebenkostenabrechnung, zu der die Sendung gehört (dort auch Versandtag und Weg). Wurde der Zugang einmal eingetragen und danach geändert oder geleert, wird dort gar nichts mehr geschrieben. Ist die Abrechnung storniert oder durch eine neue Fassung ersetzt, bleiben Abrechnung und Vorgang unberührt; solange BH Immobilien nicht erreichbar ist, wartet auch der Vorgang. Läge der Zugang vor „Versendet am“, steht das einmal im Verlauf der Sendung. Ein angehaltener Brief gilt erst ab dem Wechsel auf „gesendet“ als verschickt. Ist die andere App nicht erreichbar, gilt der Versand trotzdem; der Lauf alle 30 Minuten holt es nach, bis 14 Tage nach dem Zugangstag.

## Versand aus BH Immobilien

Das Abrechnungsfenster benutzt im Browser der angemeldeten Person dieselben Adressen wie diese App (`/dispatch/api/…`: Vorschau, Wege, `review`, `send`, Laufstatus, Vorgang, Zugang). Es gibt keinen weiteren Weg: Apps und Werkzeuge bekommen dort weiter 403.

## Gültig bis

- Eine App kann beim Anlegen `valid_until` (JJJJ-MM-TT) setzen; ändern lässt es sich nicht.
- Nach diesem Tag (deutsche Zeit) wird nichts mehr gesendet, weder beim Klick noch in einem laufenden Versand. Die Meldung verweist auf eine neue Freigabe in der App, aus der das Schreiben kommt.
