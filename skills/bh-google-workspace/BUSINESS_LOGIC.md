# Business Logic: BH Google Workspace

## Verbinden

- Jeder User verbindet Google selbst im BH-Profil unter „Verbundene Dienste“. Quelle: Matti, 09.11.2026.
- Die Zustimmung läuft über die vorhandene Anmelde-Adresse, ein Abschreiben von Adressen entfällt.
- Anmeldung mit Google und Datenzugriff sind getrennte Zustimmungen.
- Die Freigabe umfasst Kalender, Drive, Gmail, Docs, Tabellen, Präsentationen und Aufgaben.
- Sie liegt je User auf dem Gateway und läuft nie durch ein Modell.
- „Trennen“ entzieht die Freigabe bei Google und löscht sie auf dem Gateway.

## Tabellen und Briefe für Menschen (Matti 08.12.2026)

- Tabellen immer im Gebietsschema Deutschland (`de_DE`, Zeitzone Europe/Berlin): Dezimalkomma, Datum TT.MM.JJJJ, Euro. Das gilt für `sheets.createTable`, `sheets.create` und Uploads mit `convertTo=spreadsheet`.
- Listen und Tabellen entstehen mit `sheets.createTable`, nie als CSV-Upload: Kopfzeile fixiert, farbig und mit Filter, Zeilen im Wechsel hinterlegt, Spaltenbreiten nach Inhalt (70 bis 360 Pixel), Text umbricht. Spaltentypen: euro, number, percent, date als echte Werte; choice als Auswahlliste (z. B. Status offen/gekündigt); check als Kästchen; link klickbar. Beträge als Zahl in eigener Spalte, der Rhythmus (monatlich, quartalsweise) in einer weiteren. Text, der mehr als eine Zahl ist („ca. 71 €“), bleibt Text. Optional eine Summenzeile.
- Briefe entstehen mit `docs.createLetter` als Google Doc im Aufbau nach DIN 5008 (vereinfacht): Absenderzeile klein über der Anschrift, Empfänger, Ort und Datum rechts (TT.MM.JJJJ, Standard heute), Betreff fett, Kundennummern darunter, Anrede, Text, Gruß, Name, Anlagen. Ränder 25 mm links, 20 mm rechts, A4. Auf Wunsch zusätzlich ein PDF im selben Ordner. Mit `contact` (Name, Telefon, E-Mail) steht rechts neben der Anschrift ein Infoblock „Ansprechpartner / Telefon / E-Mail“ mit dem Datum darunter.
- Briefe (`docs.createLetter`) legen die Anschrift ins Fensterfeld (DIN 5008 Form B, 45 bis 90 mm von oben): Abstand über der Absenderzeile so, dass sie bei etwa 47 mm beginnt, Anschrift auf sechs Zeilen aufgefüllt, Betreff darunter. Anlass 08.12.2026: LetterXpress las vorher Betreff und Anrede als Anschrift.
- Aufgaben (`tasks.*`, 08.12.2026): Google Tasks, sichtbar in Google Kalender und der Tasks-App. Fälligkeit nur als Datum (die API speichert keine Uhrzeit). Erinnerungen mit Uhrzeit sind Termine mit `remindMinutes` (eigene Benachrichtigung, 0 = zum Beginn). Erledigen = `tasks.update` mit `done: true`, nicht löschen. Berechtigung `tasks` ist im Login enthalten; wer vor ihrer Aufnahme verbunden hat, bekommt den Hinweis „Google neu verbinden“.
- `drive.pdfBytes` (08.12.2026) gibt eine Drive-Datei als PDF in base64 zurück (Google Docs exportiert, höchstens 20 MB), nur für Apps wie Zottels Briefkarte, nicht für Chat-Antworten.
- Signatur (`lib/gmail-signature.js`, Matti 08.12.2026): Gmail hängt seine Signatur nur in der eigenen Oberfläche an, nicht bei Mails über die API. Deshalb hängen `gmail.send`, `gmail.createDraft` und `gmail.updateDraft` die Signatur des Standard-Absenders (`settings/sendAs`, Freigabe `gmail.modify` reicht) selbst unter den Text, bei Antworten vor das Zitat. Eine vom Modell getippte Signatur (Zeile `-- ` und alles darunter) fällt vorher weg; steht die Signatur schon im Text (geänderter Entwurf), kommt keine zweite. `signature: false` schaltet das ab. Ohne Signatur in Gmail oder bei Lesefehler geht die Mail unverändert raus.
- Mail-Anhänge (`gmail.send`, `gmail.createDraft`, `gmail.updateDraft`) dürfen eine Drive-Datei sein (`driveFileId`): Google Docs, Tabellen und Präsentationen gehen als PDF raus, andere Dateien unverändert; je Datei höchstens 20 MB, zusammen 24 MB (Matti 08.12.2026).
