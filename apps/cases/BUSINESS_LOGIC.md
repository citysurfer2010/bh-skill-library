# BH Vorgänge: Geschäftsregeln

## Rechte
- Board, Seiten und Schnittstelle nur für Admins, sonst 403.
- „Privat“ sieht nur, wer den Vorgang angelegt hat. Untervorgänge eines privaten Vorgangs sind privat. Umschalten kann nur die anlegende Person. Unter einem privaten Vorgang lässt sich „Privat“ nicht aufheben. Privat schalten geht nicht, wenn darunter Vorgänge anderer Personen liegen; eigene Untervorgänge werden mit privat und im Verlauf vermerkt. Der Verlauf nennt anderen weder Titel noch Nummer eines privaten Vorgangs, auch wenn er erst später privat wird.
- Werkzeuge und andere Apps kommen nur mit dem App-Schlüssel herein (`lib/app-caller.js`).

## Vorgang
- Nummer `V000001`. Pflicht: Titel, Art, wer ist dran.
- Wer ist dran: Ich, Zottel, Entwicklungs-Agent, eine Person der App, Extern mit Name.
- Phasen: Offen, In Arbeit, Wartet auf andere, Erledigt, dazu Abgebrochen (nur mit Grund). Jeder Status einer Art gehört zu genau einer Phase.
- Wiederöffnen (Haken am Untervorgang, `reopen`, oder zurück in dieselbe Phase) stellt den Status von vor dem Abschluss wieder her.
- Ziehen im Board in eine Phase mit mehreren Status fragt, welcher gemeint ist. Über die Schnittstelle reicht `phase` dann nicht (außer der Vorgang ist schon in der Phase), `status` ist anzugeben.
- Auch nach dem Löschen eines privaten Vorgangs zeigt der Verlauf anderen nur „Eintrag zu einem privaten Vorgang“; gespeichert bleibt er unverändert.
- Ein Untervorgang ohne eigene Angabe übernimmt, wer beim Hauptvorgang dran ist.
- Bei einem Artwechsel folgen automatische Daten der neuen Art; Zusatzfelder, die sie nicht kennt, werden entfernt und im Verlauf vermerkt.
- Jede Änderung braucht die aktuelle `version`, sonst 409.
- Löschen nur eigene Vorgänge ohne Untervorgang, Verknüpfung, Unterlage, Kommentar und fremde Änderung. Sonst abbrechen.

## Wann ein Vorgang angelegt wird
Der Wortlaut der Regel steht nur in `lib/case-rule.js`; die Prüfung neuer E-Mails und Dokumente fragt damit, Zottel liest sie als `guide` in `cases_types`.
- Vorgang: Schaden, Unfall, Versicherungsfall, Rechtsstreit; Kündigung, Mieterwechsel, Mangel, Widerspruch, Rückstand; Forderung, Bescheid oder Frist mit mehreren Schritten oder Schriftwechsel.
- Kein Vorgang: Rechnung, die nur zu bezahlen ist; einmalige Kleinigkeit; Termin; Werbung, Bestellung, Kontoauszug, Ablage, reine Information.
- Gibt es die Sache schon, gehört alles dorthin.
- Inhalt: sprechender Titel, passende Art, kurze Beschreibung mit Beträgen und Aktenzeichen, alle Dokumente und E-Mails, nächste Aktion mit Frist.

## Vorschläge aus E-Mails und Dokumenten
- Nur für Personen, die im Vorgang unter „E-Mails“ das automatische Zuordnen eingeschaltet haben; geprüft werden ihr Postfach und ihre eigenen Dokumente in BH DMS (ohne ausgehende Post), alle 15 Minuten, je Lauf höchstens 15 von jedem, aus den letzten 4 Tagen.
- Ein Dokument wird ohne Rückfrage verknüpft, wenn es mit einer E-Mail des Vorgangs kam, die Vorgangsnummer in Klammern nennt oder ein Aktenzeichen enthält, das genau ein offener Vorgang in seinen Feldern hat (mindestens 8 Zeichen, 5 Ziffern). Nur die Verknüpfung, keine Notiz, kein Status.
- Alles andere beurteilt das Sprachmodell, und das ist immer nur ein Vorschlag unter „Aktionen“: „Dokument zuordnen“ oder „Neue Vorgänge vorgeschlagen“. Mehrere E-Mails und Dokumente derselben Sache ergeben einen Vorschlag.
- „Anlegen“ legt den Vorgang mit Beschreibung, nächstem Schritt, Frist, E-Mails und Dokumenten an. „Zu vorhandenem Vorgang“ hängt alles dort an. „Nein“ verwirft (gleich danach „Rückgängig“); derselbe E-Mail-Verlauf fragt nicht erneut.
- Vorschläge sieht und entscheidet nur die Person, für die sie sind. Bankverbindungen werden nie übernommen.

## Haupt- und Untervorgang
- Höchstens drei Ebenen, keine Zyklen.
- Fortschritt zählt die direkten, nicht abgebrochenen Untervorgänge; „nächste Frist“ die offenen darunter.
- Schließen mit offenen Untervorgängen fragt nach und schließt dann alle mit. Ausnahme: eigenständige Arten (Widerspruch) bleiben offen, nach eigener Rückfrage.

## Vorgangsarten (Daten in `case_types`)
Einstellbar: Bezeichnung, Symbol, Reihenfolge, Zusatzfelder (Text, Datum, Jahr, Zahl, Betrag, Kontakt, Auswahl, Summe), Status mit Phase, „nur nach“, Pflichtfeldern und „ohne Grund nur nach“, Vorlage (Untervorgänge), Unterlagen. Ein benutzter Status kann weder entfernt noch in eine andere Phase gelegt werden. Art der Untervorgänge, Titelvorlage, Fristregel und Status für vollständige Unterlagen kommen aus `lib/type-seed.js` und bleiben beim Speichern erhalten.
`skip_steps` (Liste von Titeln) beim Anlegen lässt genau diese Schritte der Vorlage aus; für Aufrufer, die sie mit eigenen Vorgängen abdecken (BH Immobilien, „Kündigung erfassen“).
Kündigungstermin eines Mieters (Vorschlag „Mietende“): Zugang bis zum dritten Werktag (Samstag zählt; fällt er auf einen Samstag, gilt der nächste Werktag) → Ablauf des übernächsten Monats.
Die Nummer eines E-Mail-Entwurfs (`draft_id`) an einer Aktion sieht nur, wer sie angelegt hat.

## Nebenkostenabrechnung
- „Nebenkostenabrechnungen <Jahr>“ (Art mit Titelvorlage), darunter je Mietverhältnis eine „Nebenkostenabrechnung“.
- Status: Unterlagen fehlen, Unterlagen vollständig, In Erstellung, Zur Freigabe, Freigegeben, Versendet, Zahlung offen, Abgeschlossen. Begonnen wird mit „Unterlagen fehlen“.
- „Versendet“ geht nur nach „Freigegeben“ (oder zurück aus „Zahlung offen“) und mit Versandart und Versanddatum. „Freigegeben“ geht nur nach „Zur Freigabe“. „Zahlung offen“ geht nur nach „Versendet“ und behält Versandart und Versanddatum. „Abgeschlossen“ ohne vorher „Versendet“ oder „Zahlung offen“ verlangt einen Grund, auch beim Mitschließen mit dem Jahresvorgang.
- Frist: 31.12. des Folgejahres (Zugang beim Mieter, § 556 Abs. 3 BGB), Wiedervorlage 60 Tage vorher. Von Hand gesetzte Daten bleiben. Mit „Zugang nachgewiesen am“ bis zur Frist gilt sie als gewahrt, der Vorgang wird nicht mehr rot.
- Beträge in Cent. Ergebnis = Heizkosten + Sonstige Betriebskosten + Grundsteuer + weitere Kosten − CO2-Anteil Vermieter − Vorauszahlungen. Größer null ist eine Forderung, kleiner ein Guthaben. Ohne Vorauszahlungen und mindestens einen Kostenwert gibt es kein Ergebnis.
- Unterlagen: Hausgeldabrechnung, Heizkostenabrechnung, Grundsteuerbescheid, Mietvertrag, Vorauszahlungen geprüft. Abhaken oder mit DMS-Dokument, Drive-Datei oder Adresse belegen. Sind alle da, schlägt die App „Unterlagen vollständig“ vor.

## Gruppen, Unterarten, Folgevorgänge
- Jede Art gehört zu einer Gruppe (Wohnung & Haus, Mieter, Geld, Sonstiges) und kann Unterarten haben (Reparatur: Gewerke). Unterarten werden angelegt, umbenannt, sortiert, ausgeblendet; eine benutzte wird nie entfernt.
- Folgevorgänge per Knopf übernehmen Wohnung, Mieter und Bezug: Kündigung → Wohnungsübergabe, Vermietung, Kaution; Reparatur → Versicherungsschaden, Zahlung; Widerspruch → Zahlung. Gibt es schon einen offenen verknüpften, wird dieser geöffnet.
- Beim Update aus 26.12.1 werden fehlende Felder, Status und Unterarten einmal ergänzt; eigene Änderungen und laufende Vorgänge bleiben.

## Kündigung
- Kündigung durch den Mieter: Zugang bis zum 3. Werktag (Samstag zählt, Sonn- und Feiertage nicht) → Ende des übernächsten Monats, sonst einen Monat später. Immer nur ein Vorschlag zum Übernehmen.
- Eingang per E-Mail: Hinweis auf die Schriftform (§ 568 BGB). Kündigung durch den Vermieter: keine Fristrechnung, nur „rechtlich prüfen“.

## Widerspruch Nebenkosten
- Hängt an der Nebenkostenabrechnung des Mieters (Pflicht), Mieter und Jahr werden übernommen; je Abrechnung höchstens ein offener.
- Einwendungsfrist: Zugang der Abrechnung + 12 Monate, danach „verspätet“. Vertreten durch Mieterverein oder Anwalt: Priorität hoch.
- „Beantwortet“ verlangt Entscheidung und Antwortdatum, „Abgeschlossen“ die Entscheidung.

## Kosten
- Nötig sind nur Zweck und Betrag. „Schon bezahlt: Ja“ braucht ein Datum; wieder „Nein“ löscht Datum, Konto und Zahler. Kosten erfassen bezahlt nichts. „Auf Mieter umlegen“ ist nur ein Merker; bei Reparaturen liest BH Immobilien Betrag, Zahlung und Kostenträger.
- Zeilen je Vorgang (alle Arten), Betrag brutto in Cent, Erstattung negativ; Summen Gesamt, Bezahlt, Offen, Erstattet, beim Hauptvorgang zusätzlich mit Untervorgängen (nie doppelt).
- Buchung aus BH Finanzen: nur Vorschläge, ein Mensch ordnet zu (Konto und Datum kommen aus der Buchung). Eine Buchung kann auf mehrere Zeilen verteilt werden, nie über ihren Betrag hinaus.
- `/api/external/costs` ist die eine Quelle für Reparaturkosten (BH Immobilien).

## Zahlung
- Gründe: Auszahlung Guthaben, Kaution, Rechnung, Nachzahlung Hausgeld, Grundsteuer, Erstattung, Sonstiges. Die Zahlung liegt in BH Finanzen (je Vorgang eine), der Verwendungszweck beginnt mit der Vorgangsnummer.
- Vorschlag für Empfänger und IBAN aus der letzten Buchung („wie Buchung vom TT.MM.JJJJ“): zum genannten Empfänger, sonst bei Hausgeld und Grundsteuer passend zur Straße der Wohnung.
- Eine offene Rechnung aus BH Finanzen kann verknüpft statt neu angelegt werden; sie behält ihren Verwendungszweck, wird nur dort geändert, „Lösen“ lässt sie offen.
- Ablauf: Vorbereiten → Zur Freigabe → Mensch bestätigt → QR-Code (auch als Bild) → Bezahlt mit Datum oder durch den Bankabgleich erkannt; Kostenzeile und Status folgen. Ändern von Betrag, IBAN oder Empfänger hebt die Bestätigung auf.
- „Zahlen von“ steht beim Betrag, ist vorausgewählt (Mietkonto der Wohnung, sonst Konto der letzten Zahlung an den Empfänger, sonst Standardkonto) und änderbar, solange offen. Ein Wechsel ändert nichts anderes, hebt die Bestätigung nicht auf und steht im Verlauf. Ohne Konto kein QR-Code. Nach „bezahlt“ nur durch Wieder-Öffnen in BH Finanzen; bucht die Bank von einem anderen Konto, gilt das tatsächliche und wird genannt. Der QR-Code enthält das Konto nicht: in der Banking-App auswählen.
- Früher nur verknüpfte Zahlungen eines Vorgangs werden beim ersten Lesen übernommen (unbestätigt); bei mehreren jede mit eigenem QR-Code, erledigt erst, wenn alle bezahlt sind. Das gilt bei jeder Vorgangsart. Eine zweite mit gleichem Betrag und gleicher IBAN oder gleichem Empfänger wird abgelehnt; jede andere weitere Zahlung legt nur ein Mensch im Browser nach Rückfrage an. Alte Angaben „Betrag“ und „Gegenseite“ füllen das Formular.
- Abgleich mit dem Konto: nur Buchungen ab Anlagetag; eine V-Nummer im Buchungstext entscheidet, eine fremde schließt aus; passen mehrere Zahlungen oder ist nicht bestätigt, nur „Passende Buchung gefunden“; keine Buchung zählt zweimal.
- Gelöscht oder „Nicht zahlen“ in BH Finanzen zählt wie keine Zahlung. Kostenzeile einer Buchung zuordnen erledigt die offene Zahlung dazu. Abschließen mit offener Zahlung nur nach Rückfrage im Browser, danach kein QR-Code. „Bezahlt am“ setzt nur ein Mensch oder die Buchung. Zahlungen privater Vorgänge sieht in BH Finanzen nur, wer sie angelegt hat.
- Weicht die IBAN von der zuletzt benutzten ab, gilt die Bestätigung nur mit „IBAN telefonisch bestätigt“ (auch auf dem Server geprüft, steht im Verlauf).
- Eine Zahlung wird nur im Zahlungsblock vorbereitet; „Zahlen“ oben erscheint erst, wenn etwas offen ist.
- Hinweise: IBAN weicht von der letzten beim Empfänger ab („Bitte telefonisch bestätigen“); gleiche IBAN und gleicher Betrag in den letzten 60 Tagen.

## Schreiben und E-Mails
- „Schreiben“ legt eine Sendung in BH Versand an (Empfänger, Betreff, Vorgang); gesendet wird nur dort.
- Betreff endet mit „[V000123]“; bei privaten Vorgängen nie der Titel.
- „Aktionen“ (Startseite) zeigt über alle eigenen Vorgänge, was zu tun ist, wie und bis wann, mit dem Knopf dafür. Im Vorgang steht dieselbe Liste oben unter „Was ist zu tun?“ (`lib/tasks.js`). Gespeicherte Aktionen: E-Mail senden, Seite öffnen, abhaken. Abgeleitet: E-Mail zuordnen, Zahlung, fehlendes Datum (z. B. Zugang der Abrechnung), nächster Schritt; fehlt alles, „Nächsten Schritt festlegen“. „Nicht machen“ geht bei jeder Aktion nur mit Grund; er steht im Vorgang und im Verlauf, und die Aktion lässt sich wieder öffnen. Eine nicht gemachte Zahlung bleibt in BH Finanzen offen. Solange gespeicherte Aktionen offen sind, tritt der nächste Schritt zurück.
- Eine E-Mail-Aktion ist ein Entwurf im Gmail der Person (`lib/task-mail.js`). Nur sie kann ihn im Browser senden, nie ein Werkzeug. Gesendet wird genau, was sie gesehen hat; wurde der Entwurf inzwischen geändert, muss sie neu öffnen. Die Vorgangsnummer steht immer im Betreff.
- Der Vorgang öffnet als großes Modal unter `/c/V000001`, die E-Mail darin unter `?task=<Nummer>`.
- „E-Mails“ zeigt die Nachrichten der angemeldeten Person mit der Nummer im Betreff und die automatisch zugeordneten. „Neue Antwort“ erscheint in Liste und Vorgang; Suche alle 15 Minuten.
- Automatisch zuordnen (`lib/mail-intake.js`): nur für das eigene Postfach und nur, wenn die Person es im Vorgang unter „E-Mails“ einschaltet. Sicher ist eine E-Mail mit der Nummer im Betreff, aus demselben Gesprächsverlauf oder von einem Absender mit genau einem offenen Vorgang, wenn das Sprachmodell denselben nennt. Alles andere ist ein Vorschlag mit „Zuordnen“ und „Nein“.
- Eine sichere E-Mail schreibt eine interne Notiz (Inhalt, was zu tun ist, Termin), setzt den nächsten Schritt und eine Frist nur, wenn noch keine da ist. Nie Status, Zahlung, Bankverbindung oder Antwort. Abgeschlossene Vorgänge bekommen nur die Notiz. Alles steht im Verlauf als „automatisch aus E-Mail“.
- Interne Notizen sieht nur, wer den Vorgang in BH Vorgänge sehen darf; sie gehen nie an Mieter oder Firmen.
