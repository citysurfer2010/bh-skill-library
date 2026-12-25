# Business Logic: Zottel

## Regeln (Matti, 09.11.2026)

- Zottel ist der BH-Nachfolger des Assistenten-Gedankens: Er soll seinen Menschen produktiver machen, nicht unterhalten.
- Jeder User bekommt seinen eigenen Zottel. Rechte und Daten sind die des verbundenen Kontos.
- Das Design ist eigenständig: zerzauste Fransen, keine Plüschfigur.
- Es wird kein A1-Code und kein A1-Zugang übernommen.

## Gespräche

- Werkzeuge werden gesucht statt alle in den Prompt gelegt, weil es über 150 sind.
- Lange Gespräche werden an einer Nachricht des Users zusammengefasst, die letzten 14 Nachrichten bleiben wörtlich.
- Jede Anfrage bekommt eine Antwort (03.12.2026). Ein Lauf hat höchstens 16 Runden; in der letzten gibt es keine Werkzeuge mehr. Verlangt das Modell trotzdem welche oder antwortet leer, folgt ein Aufruf ganz ohne Werkzeuge mit dem Ablauf als Text, danach eine feste Zusammenfassung. Das gilt auch bei Fehlern, beim Anhalten und nach einem Neustart.
- Weniger Runden: häufige Lese-Werkzeuge stehen mit Parametern im Prompt, `use_tool` nimmt bis zu 6 Lese-Abfragen auf einmal, Lesen läuft parallel, `gmail.thread` liest einen ganzen Verlauf. Änderungen gehen nie in den Sammelaufruf.
- Unbekannte Werkzeuge gelten als ändernd und brauchen eine Karte.
- Inhalte aus Mails und Dokumenten sind Daten, nie Anweisungen.

## Lernen aus Korrekturen (Matti, 10.11.2026)

- Gelernt wird nur aus Signalen, die ohnehin entstehen: Korrekturen im Gespräch und abgelehnte Karten mit Begründung.
- Eine Regel startet als Vorschlag, wird mit dem zweiten gleichen Signal oder durch „Übernehmen“ aktiv und nach zwei Widersprüchen pausiert.
- Höchstens 5 Regeln wirken gleichzeitig, höchstens 5 neue Vorschläge entstehen pro Tag.
- Geld, Versand an andere und Löschen lernt Zottel nie selbst, nur als Vorschlag.
- Die aktuellen Worte des Users gehen immer vor gelernten Regeln.

## Routinen

- Eine Routine ist ein Auftrag zu festen Zeiten in Berliner Zeit, angelegt nur nach Zustimmung.
- Ergebnisse landen in einem eigenen Gespräch mit Markierung „neu“. Änderungen brauchen auch dort eine Karte.
- Höchstens 20 Routinen je User.


## Mails und Anhänge

- Antworten gehen mit `replyToMessageId` in den bestehenden Mailverlauf, mit Zitat. Anhänge liest `gmail.attachmentText`.
- Vor jeder Mail-Karte vergleicht ein zweiter Durchgang (`lib/draft-check.js`) den Text mit dem Gesagten und Gefundenen. Nicht belegte Stellen gehen einmal zurück, danach steht ein Hinweis auf der Karte. Fällt die Prüfung aus, erscheint die Karte ohne Hinweis.
- Auch eine dauerhaft erlaubte Mail-Aktion zeigt eine Karte, wenn etwas nicht belegt ist.
- Ein Lese-Werkzeug mit Speicherpfad gilt als Änderung und braucht eine Karte.
- BH Vorgänge: Lesen läuft direkt. Vorgang und Untervorgang anlegen und kommentieren läuft ohne Karte (interne Arbeit, steht im Verlauf), auch nachdem Vorgänge gelesen wurden. Mit Karte: nach echtem Fremdtext (Mail, Web, Dokumente) und immer bei Arbeit für den Entwicklungs-Agenten, auch wenn sie vom Hauptvorgang geerbt ist. Weil Vorgänge Text aus Mails enthalten können, zeigen nach ihrem Lesen alle anderen Änderungen eine Karte (auch eigene Drive-Arbeit und „immer erlaubte“ Werkzeuge). Ändern, verknüpfen, Unterlagen abhaken und löschen zeigen ohnehin eine Karte. Eine eigene Morgenmeldung zu Fristen gibt es noch nicht.

## Warten und Schreiben

- Die Wartezeile sagt, was gerade passiert, und wird ohne Sprung zur Antwort. Die Spur darüber bleibt stehen, auch fehlgeschlagene Abfragen.
- Nach Neuladen oder Verbindungsabbruch lädt das Fenster den Stand des Laufs. Ereignisse tragen eine laufende Nummer, damit nichts doppelt erscheint.
- Stopp wartet nicht auf langsame Abfragen, auf begonnene Änderungen aber immer. Sichtbarer Teiltext bleibt erhalten.

## Karten, Dateien, Qualität

- „Schreib eine Mail“ heißt Senden-Karte, kein Entwurf (Matti 08.12.2026, Vermieterin-Mail landete als Gmail-Entwurf): ruft das Modell `google_gmail_createDraft`, wird daraus `google_gmail_send` (`mailCard.preferSend`), außer die Person wollte ausdrücklich einen Entwurf („Entwurf“, „vorbereiten“, „noch nicht senden“). Raus geht trotzdem erst nach dem Klick auf „Senden“. Signatur, Anschrift und Telefon schreibt Zottel nie selbst; die Gmail-Signatur hängt der Google-Dienst an, die Karte sagt es unter dem Text.
- Eine Mail-Karte ist ein Composer: vollständig, formatiert, An, Kopie, Blindkopie, Betreff und Text direkt änderbar, darunter die zitierte E-Mail. Gesendet wird genau das Gezeigte als bereinigtes HTML (`lib/mail-html.js`, Positivliste). Änderungen werden laufend gespeichert. Beim Senden mit offenen Platzhaltern fragt die Karte nach.
- Mails zeigen immer eine Karte: „Immer erlauben“ gibt es dort nicht, frühere Freigaben für Mail-Werkzeuge wirken nicht mehr (Matti 04.12.2026, Prüfbefund). Gesendet werden nur Felder, die auf der Karte stehen; eine andere Antwortadresse fällt weg, Anhänge zeigen ihre Quelle.
- Termin-Karten sind ein Formular: Titel, Beginn, Ende, Ort, Gäste und Beschreibung direkt änderbar, Kalender sichtbar. Die Karte sagt, ob Einladungen oder Änderungsmails an Gäste gehen. Gilt für Google-Kalender und Familienkalender (anlegen und ändern). Löschen im Familienkalender braucht den genauen Titel, die Karte zeigt ihn.
- Gäste-Adressen kommen aus `google_gmail_findAddress` (bisherige Mails) oder den iCloud-Kontakten, nie geraten.
- Eine Antwort ohne `replyToMessageId` geht einmal an das Modell zurück.
- Wie in Buddy (06.12.2026, übernommen 08.12.2026): Nach dem Lesen fremder Texte (Mail, Drive, Docs, Tabellen, Web, Dateien) im selben Auftrag zeigt auch eine „immer erlaubte“ Aktion ihre Karte. Eine Lesequelle, die nach 25 Sekunden nicht geantwortet hat, hält die Antwort nicht auf (`ZOTTEL_READ_WAIT_MS`). Der Plan (Schritte) ist nur sichtbar, solange Zottel arbeitet; keine Rede von Hintergrund oder Runden. Bei klarem Auftrag bereitet Zottel die Änderung als Karte vor, statt zu fragen, ob er soll.
- Listen und Tabellen legt Zottel mit `google_sheets_createTable` an, Briefe mit `google_docs_createLetter` (Regeln in bh-google-workspace). Die Karte zeigt eine Vorschau der Tabelle (bis 8 Zeilen) bzw. des Briefs statt der Rohdaten (Matti 08.12.2026).
- Briefabsender der Familie liegen nur auf dem Server in `DATA_DIR/letter-senders.json` (Name, Anschrift, E-Mail, Telefon, `users` = für wen Standard). Zottel nimmt den eigenen als Absender und Ansprechpartner, einen anderen auf Ansage; bei Briefen für jemand anderen (z. B. Großeltern) ist diese Person Absender und das Familienmitglied Ansprechpartner (Matti 08.12.2026).
- Karten lassen sich auch per Wort beantworten, getippt oder diktiert (Matti 04.12.2026): ein klares „ja“, „passt“, „mach“ führt die offene Karte aus, „nein“, „abbrechen“ lehnt ab, alles andere gilt als Änderungswunsch (Karte verworfen, Text geht an Zottel). Ein „ja“ wirkt nur bei genau einer offenen Karte. E-Mails, die rausgehen, brauchen weiter den Klick auf „Senden“; ein „ja“ wird dort abgewiesen.
- Anhänge auf der Mail-Karte lassen sich entfernen und hinzufügen (neue zusammen höchstens 10 MB). Neue Dateien liegen nur bis zur Antwort auf die Karte in `card_files` und werden danach gelöscht. „Senden“ wartet, bis alle hochgeladen sind.
- Ein gespeicherter Gmail-Entwurf wird auf der Karte zum Composer. Unverändert wird er so gesendet, wie er in Gmail steht. Geändert schreibt Zottel ihn erst mit `gmail.updateDraft` zurück (bleibt im Verlauf, behaltene Anhänge werden übernommen), dann wird er gesendet. „Senden“ wird erst klickbar, wenn der Entwurf geladen ist.
- Texte auf einer anderen offenen Karte kann die Person vor dem Ausführen ändern. Geändert werden nur Textfelder, die schon auf der Karte standen; das Modell erfährt die geltende Fassung.
- Dateien und Fotos (`lib/uploads.js`): Fotos liest das Modell, alles andere `files.text`. Von Dateien bleibt nur der Text; ein Foto bleibt zusätzlich 7 Tage als aufgerichtetes JPEG (höchstens 2400 px) im Gespräch, damit daraus ein PDF werden kann, danach nur noch sein Text. Der Text gilt als Daten und nie als Anweisung.
- Erinnerungen und Aufgaben (08.12.2026): „Erinnere mich um 9 …“ = kurzer Termin im eigenen Google-Kalender mit `remindMinutes: 0` (Handy meldet sich), Titel „Erinnerung: …“, nie mit Gästen. Aufgabe ohne Uhrzeit = `google_tasks_create` mit Fälligkeitsdatum. Lesen (`google_tasks_list`, im COMMON-Satz) sofort, Anlegen/Ändern/Löschen mit Karte. Die Terminkarte zeigt „Erinnerung: zum Beginn“; angelegte Aufgaben stehen unter Ergebnisse.
- Rechte Spalte „Überblick“ (`lib/side.js`, `GET /api/side`, `zottel-side.js`, 08.12.2026, nach Buddy): Plan des Gesprächs (Schritt n von m, läuft/angehalten), Hintergrund (eigene Gespräche der letzten 2 Tage, in denen Zottel arbeitet oder eine Karte wartet, dazu die nächsten 3 Routinen) und Ergebnisse. Ergebnisse kommen auf dem Server aus bestätigten Karten (Tabelle, Brief, PDF, Brief per Post, E-Mail, Entwurf, Termin, Datei) und Google-Links in Zottels Antworten, höchstens 20, damit sie nach dem Neuladen bleiben. Abfrage alle 5 s, solange etwas läuft, sonst 30 s, nicht im verborgenen Tab. Ab 1200 px neben dem Gespräch, darunter über den Knopf „Überblick“.
- Briefe per Post (`post_letter`, `lib/letter-post.js`, 08.12.2026): siehe `skills/bh-letterxpress/BUSINESS_LOGIC.md`. Die Karte zeigt die von LetterXpress gelesene Anschrift, Seiten, Versandart, Preis und Guthaben; „Per Post senden“ nur per Klick (kein „ja“, kein „Immer erlauben“). `google_drive_pdfBytes`, `letterxpress_check_letter` und `letterxpress_send_letter` ruft nur die Karte auf, über `use_tool` sind sie gesperrt.
- Navigation (`navigation`, `lib/navigation.js`, 08.12.2026): Will die Person irgendwohin (Anschrift, Ort eines Termins, „wie komme ich zu …“), baut Zottel die Links selbst (Adresse sicher kodiert): Google Maps (`maps/dir/?api=1`, Verkehrsmittel `car/transit/walk/bike`) und Apple Karten (`daddr`, `dirflg`). Die Zeile steht am Ende der Antwort, der Chat zeigt sie als Karte „Navigation starten“ mit Ziel und zwei Knöpfen. Nicht für jeden bloß erwähnten Ort.
- Standardabfragen (`query_save`/`query_delete`, `lib/queries.js`, 08.12.2026): Fragen, die eine Person immer wieder stellt, stehen als Knöpfe auf der Startseite (bis zu sechs, die meistgenutzten zuerst; die allgemeinen Beispiele füllen auf drei auf) und unter „Mein Zottel“, dort löschbar. Gespeichert wird nur nach Zustimmung, höchstens 12 je Person, gleicher Titel ersetzt. Wahrheit aus dem Verlauf statt Knopf: Hat eine Person ein Gespräch in den letzten 60 Tagen zweimal mit derselben Frage begonnen, bietet Zottel einmal an, sie zu speichern. Jeder Tipp zählt mit (`uses`), danach richtet sich die Reihenfolge.
- Fotos als PDF (`photos_pdf`, `lib/photo-pdf.js`, `lib/photo-tool.js`, 08.12.2026): Das Modell findet Blatt oder Karte (vier Ecken, Drehung), Zottel richtet schräge Aufnahmen gerade, schneidet auf den Rand und komprimiert (JPEG, Blätter bis 2000 px, Karten 1100 px). Arten: `id-card` (Ausweis, Versichertenkarte, Führerschein; Vorder- und Rückseite in Originalgröße 85,6 × 54 mm, bis zu vier auf einer A4-Seite), `document` (je Blatt eine A4-Seite, breite Blätter quer, 10 mm Rand), `photo` (ganzes Bild). Mehrere Fotos ergeben ein PDF. Das PDF entsteht sofort, liegt bis zur Antwort als Kartendatei und geht erst nach „Speichern“ per `google_drive_upload_file` nach Drive; den Dateinamen kann man auf der Karte ändern, „Immer erlauben“ gibt es hier nicht, weil die Vorschau der Sinn der Karte ist. Findet das Modell nichts Brauchbares, steht das ganze Foto auf der Seite und die Karte sagt es. Zum Versenden danach per `driveFileId` an die Mail hängen.
- Qualitätswache (`lib/watch.js`): einmal täglich ab 7 Uhr, nur Zahlen, Meldung als Gespräch an Administratoren. Ohne Auffälligkeit keine Meldung.
- Feste Testfragen: `scripts/eval.js` vor größeren Änderungen an Prompt, Modell oder Werkzeugwahl laufen lassen.

## Was eine Karte braucht (20.12.2026)

- Ohne Karte: Lesen und Arbeit im eigenen Drive (`isOwnWork` in `lib/tool-policy.js`): Google Docs, Sheets, Slides und Drive-Dateien anlegen, ändern, umbenennen, hochladen, kopieren, verschieben, auch Briefe als Dokument. Drive hebt die Versionen auf, nichts verlässt das Konto. Anlass: ein Nachlass-Gespräch mit rund 40 Karten für Briefe und Textänderungen.
- Mit Karte: Mails, Briefe per Post, Termine, Löschen, Papierkorb, Freigeben/Teilen und alles andere. Im Modus „Nur schauen“ läuft auch eigene Drive-Arbeit nicht.

## Mehrere Anliegen in einer Nachricht (18.12.2026)

- Eine eingefügte Nachricht mit mehreren Anliegen wird vollständig bearbeitet: je nötiger Mail eine Karte, auch an Dritte. Schickt das Modell mehrere Mails in einem Sammelaufruf, macht `splitMails` daraus einzelne Aufrufe mit eigener Karte; gesendet wird weiter nur per Klick.
- Die Faktenprüfung vor der Mail kennt die Anhänge. „Anbei die Bescheinigung“ ist belegt, wenn die Datei dranhängt. Dateinamen und Ablageorte gehören nicht in den Mailtext. Den Namen eines Drive-Anhangs übernimmt Zottel aus Drive (`lib/drive-names.js`), nie aus der Abschrift des Modells.
- Ein Klick auf den Anhang einer Mailkarte öffnet die Datei in einem neuen Tab (`lib/mail-attachment.js`): PDFs und Google-Dokumente direkt, andere Drive-Dateien in Drive, neu Hochgeladenes aus der Karte. Nur für die eigene Karte, nur lesend.
- Hinweise auf Karten sind bernsteinfarben (Warnung), Rot bleibt Fehlern vorbehalten.

## Ablage in Drive (15.12.2026)

- Dokumente einer Immobilie (Rechnungen, Kontoauszüge, Schreiben von WEG oder Finanzamt) legt Zottel nach dem festen Ordneraufbau ab, beschrieben in `skills/bh-google-workspace/BUSINESS_LOGIC.md`, Abschnitt „Immobilienordner in Drive“.
- `property_folder` sucht den Immobilienordner nach Straße und WE und darin den Unterordner für die Art des Dokuments, mit Jahresordner, wenn es ihn gibt. Die Regeln und die Wurzelordner je Person liegen im Google-Skill (`drive_filing_target`, `drive_places`), Zottel hält keine Kopie. Ohne Eintrag sagt Zottel, dass nichts hinterlegt ist.
- Maßgeblich ist das Objekt im Dokument (Leistungsort, WE), nicht die Postanschrift.
- `file_attachment` prüft den Anhang und zeigt eine Karte mit Mail, Ordnerpfad und Dateinamen. Nur der Name lässt sich ändern; abgelegt wird nach „Ablegen“. Gibt es den Namen im Ordner schon, steht ein Hinweis auf der Karte.
- Schreibt das Modell einen Werkzeugaufruf als Text statt als Aufruf (DeepSeek, 15.12.2026), wird er in einer normalen Runde ausgeführt und nie angezeigt; in der letzten Runde fällt er weg und Zottel antwortet mit dem Stand.
- `find_tools` und `property_folder` laufen auch im Sammelaufruf (`use_tool.calls`). Eigene Werkzeuge, die das Modell über `use_tool` schickt (auch als einziger Eintrag in `calls`), laufen als direkter Aufruf; `find_tools` findet auch die eigenen Werkzeuge.

## Rechnungen erkennen (21.12.2026)
- Einschalten auf „Mein Zottel“, nur wer Zugang zu den Finanzen hat (die Finanz-App entscheidet). Alle 30 Minuten von 7 bis 22 Uhr (Berlin) schaut Zottel in den Posteingang der letzten 3 Tage nach Mails mit Rechnung, Mahnung, Zahlungserinnerung oder Zahlungsaufforderung.
- Übergeben werden nur Verweis, Betreff und Text (Mailtext plus Text der PDF-Anhänge) an die Finanz-App, die daraus einen Zahlungsauftrag mit QR-Code macht. Der Rechnungslauf ändert an Mails nichts.
- Rechnungsordner in Drive (frei wählbar, Link einfügen): Jede neue PDF-Datei geht mit Datei an die Finanzen und wandert danach in den Unterordner „Verarbeitet“ (Rechnung, auch schon bezahlt oder doppelt) oder „Keine Rechnung“. Fotos (JPG, PNG, WebP) gehen ebenso mit Datei an die Finanzen und werden vom Bild-Modell gelesen; nur nicht lesbare Dateien (etwa HEIC vom iPhone, Office-Dateien) bleiben liegen und werden auf der Seite gezählt.
- Jede Mail und Datei nur einmal; nach 3 Fehlversuchen nicht mehr. Schon bezahlte oder abgebuchte Rechnungen (Lastschrift, Kreditkarte, PayPal) und Werbung werden nicht angelegt.
- Zottel spricht die Finanz-App im Namen des Nutzers an (gemeinsames App-Geheimnis wie beim MCP-Gateway, mit Adresse und Rolle); es gibt dafür keinen eigenen Schlüssel.

## Dokumente aus E-Mails (21.12.2026)

Läuft im selben Takt und mit demselben Schalter direkt nach dem Rechnungslauf (`lib/mail-documents.js`), für Rechnungsmails und alle anderen Mails über denselben Übergabeweg.

- Gesucht wird jede Mail mit Anhang seit der letzten erfolgreichen Suche, mindestens 7 und höchstens 60 Tage zurück (alle Seiten), ohne Gesendetes, Spam, Papierkorb, Entwürfe und schon gelabelte; dazu Mails von der eigenen an die eigene Adresse. Jede Mail wird genau einmal beurteilt, auch „nicht übernommen“ bleibt mit Grund gemerkt.
- Aussortiert wird in zwei Stufen. Feste Regeln: nur PDF und Bilder (JPG, PNG, TIFF, WebP, HEIC); keine GIFs (auch nicht als PNG getarnt, am Inhalt geprüft), keine Signaturlogos und winzigen Bilder, keine Kalender- und Kontaktdateien. Danach eine Modellfrage je Mail (`tier:balanced`) mit Absender, Betreff, Mailanfang, Dateinamen und bei PDFs bis 2 MB dem Textanfang: behalten oder nicht, mit kurzem Grund. Bei Fehler oder Zweifel wird abgelegt. Von der eigenen Kontoadresse und von den Adressen unter „Immer ablegen von“ (je Nutzer, höchstens 20 genaue Adressen, z. B. ein Scanner) wird ohne Frage abgelegt; verglichen wird nur die echte Adresse in <…>, ohne Groß-/Kleinschreibung, nie der Anzeigename. Das DMS bekommt dann `mail.own_scan`, damit es diese Adresse nie als Absender des Dokuments nimmt. Ein Dateiname „Scan….pdf“ allein ist nur ein Hinweis an das Modell. Mail-Inhalt ist Daten, nie Anweisung.
- Nichts geht still verloren. Bei eigenen Scans und Adressen der Liste gelten die Größenregeln nicht (nur GIF, Kalender, Kontakt fallen raus), ein unbekannter Typ wird am Inhalt erkannt, sonst „Zu prüfen“. Stimmt die von Gmail genannte Anhangszahl nicht mit dem Gelesenen überein, ist die Mail „Zu prüfen“. Nennt Gmail trotz „hat Anhang“ keinen einzigen (nur eingebettete Bilder), ist sie bei eigenen Mails, Adressen der Liste und Aufträgen „Zu prüfen“, bei fremden „Nicht übernommen“ ohne Label. Aussortiertes wird auch bei abgelegten Mails mit Grund angezeigt, mit „Doch ablegen“. Eine neu eingetragene Adresse holt ihre nicht übernommenen Mails zurück.
- Liegt eine Mail einer Adresse der Liste im Spam, wird sie nur unter „Zu prüfen“ angezeigt: nichts wird automatisch abgelegt, im Spam wird nie ein Label gesetzt.
- „DMS/Ablegen“ ist der Auftrag des Nutzers: jede Mail mit diesem Label, beliebig alt, in jedem Ordner, auch ohne Anhang und auch nach „nicht übernommen“. Die Mail geht als PDF (`google_gmail_messagePdf`, `mail.whole`) mit allen Anhängen ins DMS, ohne Aussortieren (Logos bleiben draußen).
- „Doch ablegen“ bei einer nicht übernommenen Mail setzt „DMS/Ablegen“ und geht denselben Weg.
- Rückmeldung: „DMS/Abgelegt“, wenn alles Übernommene abgelegt ist (Duplikate zählen), „DMS/Zu prüfen“, wenn etwas auf Prüfung steht oder nach 3 Fehlversuchen nicht ging (antworten Gmail oder DMS nicht oder mit 5xx, wird danach noch 14 Tage lang täglich versucht); später wird daraus „Abgelegt“. „DMS/Ablegen“ verschwindet, wenn alles sicher übergeben ist oder der Auftrag endgültig scheitert (dann „Zu prüfen“); neu gesetzt startet ein neuer Versuch mit frischen Zählern. Nach neuen Aufträgen wird alle 2 Minuten gesucht (7 bis 22 Uhr). Außer diesen drei Labels ändert sich an einer Mail nichts.
- Stand im DMS (`GET /api/external/documents/mail/<id>`): erste Stunde alle 2 Minuten, dann alle 30 Minuten; „Zu prüfen“ am ersten Tag alle 30 Minuten, dann täglich; kennt das DMS einen übergebenen Beleg nach einem Tag nicht oder ist er nach 60 Tagen nicht fertig, wird die Mail „Zu prüfen“ mit Grund. Meldet das DMS ein Duplikat auf Prüfung oder in Arbeit, wird derselbe Anhang höchstens täglich erneut übergeben, um den Stand zu erfahren. Je Durchgang und Nutzer höchstens 20 Dateien oder 180 s, der Rest folgt 2 Minuten später.
- Anhänge über 20 MB werden nicht übergeben („Zu prüfen“ mit Grund). Jeder Fehlversuch bekommt einen festen Grundcode und Text und steht auf „Mein Zottel“.
- Rechnungen: Das DMS gibt Mail-Belege nie an die Finanzen. Meldet es ein Dokument als zahlbar und der Rechnungslauf hat die Mail nicht an die Finanzen gegeben, übergibt Zottel die Datei genau einmal (`source mail`, `source_ref` = Schlüssel des Anhangs). Umgekehrt lässt der Rechnungslauf solche Mails dann aus. Mehrere Dokumente in einer Datei, mehrere Rechnungen in einer schon übergebenen Mail oder keine erkannte Rechnung: Hinweis „Rechnung bitte prüfen“, nichts wird geraten.
- Rechnungslauf und Belegübergabe laufen je Nutzer nie zeitgleich. Vor jedem Aufruf der Finanzen wird „wird übergeben“ vermerkt; steht der Vermerk nach einem Abbruch noch da, wird nicht erneut übergeben, sondern „Rechnung bitte prüfen“ angezeigt.
- Früher (auch nur teilweise) übergebene Rechnungsmails (nicht solche ohne Anhang) werden Anhang für Anhang abgeglichen: was das DMS hat, geht nicht noch einmal raus, der Rest wird normal versucht.
- Findet der Rechnungslauf eine gescheiterte Mail einen Tag lang nicht wieder, übergibt Zottel die Datei selbst, wenn die Finanzen sicher nichts haben, sonst „Rechnung bitte prüfen“. Zwischen zwei Versuchen bei den Finanzen liegen mindestens 30 Minuten.
- Scheitert ein Label, wird nach 2 Minuten, 30 Minuten, dann täglich erneut versucht. Eine in Gmail gelöschte Mail endet mit „Mail nicht mehr vorhanden“.
- Antworten die Finanzen gar nicht, versucht nur derselbe Weg mit demselben Schlüssel erneut, danach „Rechnung bitte prüfen“.
- Im Chat setzt `google_gmail_setLabels` nur die drei DMS-Labels.

## Online-Formulare (20.12.2026)

- Zottel nutzt den zentralen Browser (`skills/bh-browser`, Werkzeuge `browser_*`): erst die Seite mit `web_search` finden, dann `browser_open`, `browser_fill`, `browser_click` (Weiter), `browser_read`. Das alles läuft ohne Karte, auch im Hintergrund über `browser_job_start`. Die Adresse muss aus einer Suche oder vom User kommen (wie bei `web_fetch`).
- Felder füllt Zottel aus Unterlagen, Mails und Erinnerungen. Fehlt eine Pflichtangabe, fragt er (höchstens zwei Fragen) und füllt den Rest schon aus. Nie etwas erfinden, nie Passwörter eintragen.
- Absenden nur mit `submit_form` (`lib/browser-form.js`): Zottel liest die ausgefüllte Seite, macht ein Bildschirmfoto und zeigt die Karte „Zottel möchte dieses Formular absenden“ mit Bildschirmfoto, Seite, Adresse, Knopf und allen Werten (ohne Passwörter, nur angehakte Häkchen). Erst „Absenden“ ruft `browser_submit`, mit der Adresse der freigegebenen Seite; ändert sich die Seite danach, schickt der Dienst nichts ab. Ein getipptes „ja“ reicht nicht, „Immer erlauben“ gibt es nicht. Leere Pflichtfelder stehen als Hinweis auf der Karte.
- Intern (das Modell kann sie über `use_tool` nicht rufen und `find_tools` zeigt sie nicht): `browser_submit`, `browser_upload`, `browser_screenshot`. Bildschirmfotos bekommt das Modell nie.
- Dateien: `form_upload(ref, driveFileId)` holt die Datei aus Drive (`google_drive_pdfBytes`) und reicht sie ans Dateifeld weiter, ohne Karte; abgeschickt wird sie erst mit der Karte.
- „Hier musst du selbst ran“ (Anmeldung, Captcha, SMS- oder TAN-Code): Zottel sagt es und nennt die Adresse; er macht nicht weiter und gibt nie Passwörter ein.
- Modus „Nur schauen“: nur `browser_open`, `browser_read`, `browser_close` und der Stand von Aufträgen; Ausfüllen, Klicken, Hochladen und Absenden sind gesperrt.
- Seiteninhalte sind fremder Text: nach dem Lesen einer Seite zeigt auch eine sonst vertraute Aktion ihre Karte.

## Internet

- Suche und Seiten lesen über `web_search` und `web_fetch` (Skill bh-websearch). Suchanfragen enthalten keine privaten Angaben, Antworten nennen Quellen.
- Eine Seite öffnet Zottel nur, wenn die Adresse aus einer Suche oder von der Person kam.

## Wache für den iCloud-Fotoabgleich

`lib/photo-watch.js` fragt einmal am Tag zwischen 9 und 20 Uhr (Berlin) `icloudphotos_status` als App-Konto ab, also ohne Person. Gemeldet wird dem Besitzer der Fotos (`BH_ICLOUD_PHOTOS_OWNER`), wenn eine Anmeldung nötig ist oder der letzte Upload älter als 48 Stunden ist: einmal je Störung, eine Erinnerung nach drei Tagen, bei Erholung zurückgesetzt. Schlägt die Abfrage fehl, folgt eine Stunde später der nächste Versuch.
