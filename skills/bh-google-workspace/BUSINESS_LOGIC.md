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
- `docs.fitLetter` setzt dieselbe Lage bei Briefen, die es schon gibt, ohne ein Wort zu ändern (22.12.2026).
- Briefe (`docs.createLetter`) legen die Anschrift ins Fensterfeld (DIN 5008 Form B, 45 bis 90 mm von oben): Abstand über der Absenderzeile so, dass sie bei etwa 47 mm beginnt, Anschrift auf sechs Zeilen aufgefüllt, Betreff darunter. Anlass 08.12.2026: LetterXpress las vorher Betreff und Anrede als Anschrift.
- Aufgaben (`tasks.*`, 08.12.2026): Google Tasks, sichtbar in Google Kalender und der Tasks-App. Fälligkeit nur als Datum (die API speichert keine Uhrzeit). Erinnerungen mit Uhrzeit sind Termine mit `remindMinutes` (eigene Benachrichtigung, 0 = zum Beginn). Erledigen = `tasks.update` mit `done: true`, nicht löschen. Berechtigung `tasks` ist im Login enthalten; wer vor ihrer Aufnahme verbunden hat, bekommt den Hinweis „Google neu verbinden“.
- `drive.pdfBytes` (08.12.2026) gibt eine Drive-Datei als PDF in base64 zurück (Google Docs exportiert, höchstens 20 MB), nur für Apps wie Zottels Briefkarte, nicht für Chat-Antworten. Mit `images: true` kommen auch Fotos und Scans unverändert (JPG, PNG, WebP, HEIC, seit 21.12.2026 auch TIFF, mehrseitig); die App macht daraus ein PDF.
- Signatur (`lib/gmail-signature.js`, Matti 08.12.2026): Gmail hängt seine Signatur nur in der eigenen Oberfläche an, nicht bei Mails über die API. Deshalb hängen `gmail.send`, `gmail.createDraft` und `gmail.updateDraft` die Signatur des Standard-Absenders (`settings/sendAs`, Freigabe `gmail.modify` reicht) selbst unter den Text, bei Antworten vor das Zitat. Eine vom Modell getippte Signatur (Zeile `-- ` und alles darunter) fällt vorher weg; steht die Signatur schon im Text (geänderter Entwurf), kommt keine zweite. `signature: false` schaltet das ab. Ohne Signatur in Gmail oder bei Lesefehler geht die Mail unverändert raus.
- Mail-Anhänge (`gmail.send`, `gmail.createDraft`, `gmail.updateDraft`) dürfen eine Drive-Datei sein (`driveFileId`): Google Docs, Tabellen und Präsentationen gehen als PDF raus, andere Dateien unverändert; je Datei höchstens 20 MB, zusammen 24 MB (Matti 08.12.2026).

## Mail als Dokument und Labels (21.12.2026)

- `gmail.messagePdf` baut das PDF über ein kurzlebiges Google Doc im Drive der Person und löscht genau dieses Dokument wieder. Mail-Inhalt ist Daten: HTML wird auf eine feste Tag-Liste neu aufgebaut, keine externen Bilder, Links nur http(s).
- `gmail.setLabels` vergleicht Namen ohne Groß-/Kleinschreibung, rührt keine Gmail-Systemlabels an und ändert nur Labels (nie löschen, verschieben, als gelesen markieren). Freigabe `gmail.modify`.

## Immobilienordner in Drive (15.12.2026)

Vorgabe: „Das muss immer leicht gefunden werden für die Google-Drive-Integration.“ Jede Immobilie hat einen eigenen Ordner mit demselben nummerierten Aufbau. Diese Regeln stehen nur hier und im Code des Skills (`server/lib/filing-rules.js`); Apps (DMS, Zottel, Buddys) fragen sie über die Werkzeuge `drive_filing_rules` (Arten, Pfade, Namensregel) und `drive_filing_target` (der konkrete Ordner) ab und halten keine Kopie. Wo die Wurzelordner liegen, steht nur auf dem Server (`~/.config/bh-google-workspace/drive-places.json` je Login, Werkzeug `drive_places`), weil das Repo öffentlich ist.

**Wurzel:** Portfolio-Ordner mit `01_Multi-Family-Houses` (Häuser) und `02_Apartments` (Wohnungen). Darin je Immobilie ein Ordner `PLZ, Ort, Straße Nr, Lage, WE nn` (mehrere WE in einem Ordner möglich). Ordner mit `#` vorn sind keine Immobilien: `#_Vorlage` (Muster für neue Immobilien), `#_Leads` (Objekte in Prüfung), Sammelordner für Scans.

**Aufbau je Immobilie** (aus `#_Vorlage`; ältere Ordner weichen in Namen und Unterordnern leicht ab, deshalb wird nach Stichworten gesucht, nicht nach genauen Namen):

| Ordner | Unterordner | Was hinein gehört |
|---|---|---|
| `01_Objektunterlagen` | `01_Teilungserklärung`, `02_Eigentümerversammlungsprotokolle`, `03_Hausgeldabrechnungen, Wirtschaftspläne`, `04_Energieausweis`, `05_Grundbuchauszug`, `06_Grundriss`, `07_Grundsteuer`, `08_Bilder`, `09_Immobilienbewertung`, `10_Sonstiges` | Unterlagen zum Objekt selbst |
| `02_Finanzierung` | `01_Persönliche Dokumente`, `02_Finanzierungsvertrag`, `03_Kontoauszüge` (je Jahr) | Darlehen, Bankunterlagen, Selbstauskünfte |
| `03_Notar` | `01_Kaufvertrag` | Kaufvertrag, Notarschreiben, Kaufpreisfälligkeit |
| `04_Finanzamt_Steuer` | | Schreiben des Finanzamts, Grunderwerbsteuer |
| `05_WEG-Verwaltung` | | Schreiben der Hausverwaltung: Einladungen, Hausgeld-Lastschrift, Rundschreiben |
| `06_Vermietung` | je Mietverhältnis `JJMMTT[_JJMMTT]_Nachname, Vorname` mit `01_Mieterakte`, `02_Mietvertrag`, `03_Übergabeprotokolle`, `04_Nebenkostenabrechnung`, `05_Sonstiges`; bei WG-Zimmern erst `0n_Zimmer n`, bei mehreren Wohnungen in einem Ordner erst `WE n` bzw. `Stellplatz` | Alles zu einem Mieter; Vorlage `YYMMTT_Mieter` |
| `07_Buchhaltung` | `01_Rechnungen` (teils mit Jahresordnern), `02_Kontoauszüge` (je Jahr), teils `03_Verträge` | Rechnungen aller Art (auch zu Sanierungen), Mietkonto, laufende Verträge (Internet, Strom, Rundfunkbeitrag) |
| `08_Sanierung` (teils `08_Sanierung, Instandhaltung`) | | Angebote, Planung, Fotos von Arbeiten |
| `09_Sonstiges` | | Was sonst nirgends passt |

**Welche Immobilie:** die, um die es im Dokument geht (Leistungsort, Objekt, WE), nicht die Postanschrift des Empfängers. Rechnungen gehen oft an die Wohnadresse, die Leistung war aber in einer anderen Wohnung (Fall 15.12.2026).

**Jahre:** Gibt es im Zielordner einen Jahresordner (`2026`), kommt das Dokument dort hinein. Sonst direkt in den Ordner; das Datum vorn im Dateinamen trägt das Jahr. `drive_filing_target` legt Jahres- und fehlende Unterordner nur mit `create: true` an, nur wenn die Person es will; sonst liest es nur. Ein Jahresordner wird nur unterhalb einer gefundenen Unterebene genommen, nie direkt im Immobilienordner; fehlt die Unterebene (und gibt es keinen Ausweichordner), landet das Dokument im Immobilienordner selbst.

**Arten (`kind`):** `rechnung`, `kontoauszug`, `vertrag` (fehlt `03_Verträge`: `sonstiges`), `darlehen`, `darlehen_kontoauszug`, `notar`, `steuer`, `weg`, `etv_protokoll`, `hausgeld` (auch Wirtschaftsplan, Betriebskostenabrechnung der WEG und Heizkostenabrechnung des Messdienstes), `teilungserklaerung`, `energieausweis`, `grundbuch`, `grundriss`, `grundsteuer`, `bilder`, `bewertung`, `mieter` (mit `tenant`), `sanierung`, `sonstiges`; Pfade und Stichworte je Art in `filing-rules.js`. Die Zuordnung einer Dokumentart eines Fachsystems zur Art bleibt dort (DMS: `lib/property-folders.js`, Zottel: das Modell wählt die Art).

**Treffer:** Straße und Hausnummer müssen gleich sein (Stadt, PLZ oder eine gleiche Straße mit anderer Nummer genügen nie). Liegen mehrere Ordner im selben Haus, entscheidet nur die Wohnungsnummer (WE), ohne sie ist es `unclear`; ein Ordner einer anderen WE kommt nie in Frage. Der Immobilienordner muss eindeutig sein; bei keinem Treffer (`not_found`, mit Liste der vorhandenen) oder mehreren (`unclear`, mit Kandidaten) liefert `drive_filing_target` ein `problem`, nie einen geratenen Ordner. Ohne hinterlegte Wurzeln: `no_roots`.

**Mieterordner:** Alle Namensteile aus `tenant` müssen im Ordnernamen stehen (ganze Wörter, jeder Buchstabe zählt: „Böse“ ist nicht „Bö“); Namenszusätze wie „von“, „van“, „de“, „zu“ allein sind kein Treffer. Passen mehrere Ordner, oder nennt ein Ordner nur einen Teil (z. B. einen von zwei Nachnamen), antwortet das Werkzeug `unclear_tenant` mit den Kandidaten und wählt nie selbst, auch nicht den neuesten. Passt gar keiner, bleibt das Dokument in `06_Vermietung`, mit Hinweis.

**Dateinamen:** `JJMMTT_Absender_Art Nummer_Objekt.pdf`, Datum = Datum des Dokuments (Rechnungsdatum, nicht Eingang), z. B. `261106_Beispiel GmbH_Rechnung 4711_WE 05, Musterstraße 1, Berlin.pdf`. Bezahlte Rechnungen bekommen `_Paid`, unterschriebene Verträge `_Signed`.

**Ablegen aus Gmail:** `gmail.saveToDrive` legt einen Anhang direkt in einen Ordner, ohne dass die Datei durch den Chat geht. Mit `check: true` prüft es nur (Anhang, Ordnerpfad, gleicher Name schon vorhanden). In Zottel: `property_folder` fragt `drive_filing_target`, `file_attachment` zeigt die Karte; das DMS legt über dasselbe Werkzeug ab.
