# DMS: Produktkontext und Entscheidungen

> Das **Warum**: UX-Prinzipien, Fachregeln, Lessons Learned.
> Das Wie steht in DEVELOPMENT.md, was fehlt in LIMITATIONS.md.

## 1. Produktvision
Alle Dokumente der Familie an einer Stelle erfasst, wie in einem DMS (Vorbild d.velop): Jedes Dokument hat eine feste Nummer
(D000001), Metadaten und einen Link auf die Datei in Google Drive. Die Datei selbst bleibt in Drive. PDF, JPEG und PNG zeigt das Panel in der eigenen Dokumentenanzeige (Skill `bh-ui-modules`), andere Dateiarten im Drive-Rahmen; „In Drive öffnen“ bleibt.
Neue Dateien kommen über einen einzigen Ordner „DMS Eingang“; das DMS liest sie, ordnet sie ein und verschiebt sie an den richtigen Ort.

## 2. Zielgruppe
Admins der Plattform (Familie). Andere Nutzer sehen „Kein Zugang“.

## 3. UX-Prinzipien
- Die Datei sehen, ohne die App zu verlassen (Drive-Vorschau im Panel).
- Was das Modell nicht sicher erkannt hat, ist gelb markiert („bitte prüfen“); jedes Feld speichert beim Verlassen.
- Unklares bleibt nicht liegen, sondern steht unter „Zu prüfen“ mit Grund; nach dem Korrigieren „Ablegen“.

## 4. Fachregeln
- Metadaten (Festlegung und Codes: `docs/METADATA.md`): Hauptkategorie, Dokumentart (feste Liste je Kategorie, Tabelle `doc_types`), Bezeichnung nach Vorlage
  (Startwert `<Dokumentart> [<Nummer>] – <Bezug>`, `lib/title.js` + `lib/templates.js`), Richtung (Eingang, Ausgang, Intern), Datum, Zeitraum, Steuerjahr und -verwendung, vertraulich, Aufbewahrung bis,
  Absender (Name + Kontakt C000001 der Kontakte-App), Vertrags-/Kundennummer, Rechnungsnummer, Beträge (Brutto, Netto, Steuer, Satz, Lohnanteil § 35a), fällig am, Eingangskanal, Dateigröße, Drive-Link.
- Bezüge (Tabelle `document_links`, mehrere je Dokument, nur feste Kennungen): Wohnung (`unit_key` der Finanzen), Gebäude, Vertrag (V000001), Kontakt (C000001), Zahlung, Steuerjahr.
  Wo nur ein Name bekannt ist, entsteht kein Bezug, sondern ein „bitte prüfen“. „Alles zu Wohnung X“: `?link=unit:<unit_key>`.
- Kategorien und Dokumentarten sind Daten (Tabellen `categories`, `doc_types`), keine Code-Liste. Die frühere Unterkategorie ist keine Eingabe mehr; der Drive-Ordner wird aus Kategorie, Dokumentart und Bezug berechnet.
- Vertraulich (Gesundheit, Steuer, Ausweise, Zeugnisse standardmäßig): nur Admins und der Eigentümer sehen das Dokument, sonst gibt es es nicht.
- Hochladen im DMS (Matti, 21.12.2026): auf der Dokumentenliste Knopf „Hochladen“ (mehrere Dateien), Ziehen auf die Seite, auf dem Handy „Foto aufnehmen“ (Kamera) und „Datei wählen“. Je Datei ein `POST /api/documents/upload` (roher Body, Header `x-file-name` URL-kodiert, nur Admins, gleiche Herkunft; PDF, JPG, PNG, HEIC, WebP, TIFF bis 30 MB, Typ aus den ersten Bytes). Die Datei kommt nach „DMS Eingang/Upload“ (`<16 Zeichen sha256>_<Name>`), Kanal „Hochgeladen“ (`upload`), `source_ref` `upload:<Schlüssel>`; die Antwort kommt, sobald sie im Drive ist, die Verarbeitung (lesen, aufteilen, einordnen, ablegen, Finanz-Übergabe wie im Ordnerlauf, Fotos als PDF) läuft sofort im Hintergrund (Stand „In Arbeit“, die Liste aktualisiert sich). Gleicher Inhalt schon im DMS: keine zweite Zeile, Antwort `duplicate` mit Nummer. Anders als bei Mail übergibt das DMS Uploads selbst an die Finanzen (einmal, `finance_sent`).
- Gmail ins DMS (Matti, 21.12.2026): Zottel gibt die Anhänge von Rechnungs-Mails (PDF, Foto) über `POST /api/external/documents` (App-Schlüssel, Nutzer, kein Bearer) ans DMS. Das DMS lädt die Datei in „DMS Eingang/Mail“ der Person (nie in den Eingang selbst), antwortet sofort und verarbeitet sie im Hintergrund wie den Ordner-Eingang (lesen, aufteilen, einordnen, ablegen), Kanal „E-Mail“, `source_ref` `gmail:<Nachricht>:<Datei>`, Betreff, Absender und Link „In Gmail öffnen“ am Dokument. Für Mail-Dokumente übergibt NUR Zottel an die Finanzen, das DMS nie (auch nicht Teile, Pakete, Wiederholungen); eine mitgegebene `payment_id` wird nur der Bezug „Zahlung“. Schlüssel: `source_ref` = `gmail:<Nachricht>:<16 Zeichen sha256 des Inhalts>` (die Anhangs-Id von Gmail ist nicht stabil), auch auf Teilen über `mail_part`. Der Platzhalter ist der Zustand des Anhangs und wird nie gelöscht; Dublette nur, wenn der Anhang schon eine Datei hat.
- Nachschlagen für andere Apps (BH Vorgänge, 21.12.2026): `GET /api/external/documents?q=` (höchstens 50 Treffer: Nummer, Titel, Absender, Datum; dazu `total`) und `GET /api/external/documents/buildings`, nur mit App-Schlüssel und Rolle admin, Vertrauliches nur für Berechtigte.
- Ausgehende Post aus BH Versand (22.12.2026): `POST /api/external/documents/filed` legt ein fertiges PDF mit fertigen Angaben ab (Richtung Ausgang, ohne KI-Lesung, nie in den Eingang, nie an die Finanzen), idempotent über `key` (`source_ref`) und Dateiinhalt; `GET /api/external/documents/<Nummer>` nennt die Drive-Datei eines Dokuments. Beides nur mit App-Schlüssel und Rolle admin (`lib/filed-intake.js`). Zeitraum (`period_from`/`period_to`) wird mitgenommen; eine ausgehende Nebenkostenabrechnung liegt beim Mieter unter Vermietung (`kind: mieter`, `tenant` aus dem Feld `tenant`, sonst alle Nachnamen der Empfänger bzw. die Firma ohne Rechtsform; ist der Mieterordner unklar, gilt „DMS Ablage/…“; im Mietverhältnis in den vorhandenen Unterordner Nebenkosten), Jahr aus dem Zeitraum. Mit `beside` (Dokumentnummer) liegt eine Datei im Ordner dieses Dokuments (Versandnachweis), aber nur, wenn es abgelegt ist und Drive es dort noch führt.
- Datei lesen für andere Apps (BH Immobilien, Anlagen des Abrechnungsbriefs, 22.12.2026): `GET /api/external/documents/:ref/file` → Nummer, Name, Bytes (Fotos als PDF), nur mit App-Schlüssel und Rolle admin, höchstens 25 MB, nur lesend.
- Neues für andere Apps (BH Vorgänge, 24.12.2026): `GET /api/external/documents/recent?days=4` → eigene, fertig abgelegte Dokumente der letzten Tage (höchstens 30) mit Zusammenfassung, Mail-Id und Text (höchstens 6.000 Zeichen), ohne ausgehende Post und ohne Übernahmen (Kanal „Übernahme“); nur mit App-Schlüssel und Rolle admin.
- Ganze Mails und Scans per Mail (Matti, 21.12.2026): `mail.whole` = die Mail selbst als PDF (Schriftverkehr). Betreff, Absender und Dateiname sind Hinweise fürs Lesen, der Inhalt geht vor. Bei einem eigenen Scan (`mail.own_scan` oder Mail an sich selbst) sind weder Adresse noch Name Absender oder Hinweis. Absender ist ein Name ohne Anschrift. `GET /api/external/documents/mail/<id>` nennt den Stand je Beleg.
- Scans für die Nebenkostenabrechnung der vermieteten Wohnungen (Matti, 21.12.2026): vollständig lesen, richtig auftrennen, der Wohnung zuordnen. Heizkostenabrechnung ist eine eigene Dokumentart. Die genannten Abrechnungen, Protokoll, Wirtschaftsplan und Grundsteuerbescheid sind immer eigene Dokumente; eine Heizkostenabrechnung als Anlage bleibt in der Hausgeldabrechnung und kommt zusätzlich als Auszug. Lieber „Zu prüfen“ als still falsch ablegen. Unterlagen der WEG ohne Wohnungsnummer: bei einer eigenen Wohnung im Haus diese, bei mehreren das Gebäude, wenn es einen eindeutigen Ordner gibt.
- Gleiche Datei zweimal (SHA-256): kein zweites Dokument, Hinweis am ersten, Kopie nach „DMS Eingang/Dubletten“.
- Ablage: Immobilien-Dokumente in den Ordner der Wohnung (Regeln aus `skills/bh-google-workspace/BUSINESS_LOGIC.md`,
  „Immobilienordner in Drive“; die Dokumentart wählt den Unterordner), alles andere nach „DMS Ablage/<Hauptkategorie>/<Dokumentart>/<Jahr>“. Dateiname nach Vorlage (Startwert `JJMMTT_Absender_Art Nummer_Objekt.pdf`).
- Bezeichnung und Dateiname wie in d.velop aus Vorlagen mit Platzhaltern (Matti, 21.12.2026): Standard in den Einstellungen („Bezeichnungen“), je Kategorie und Dokumentart änderbar (leer = erbt); nach dem Speichern „Übernehmen“ benennt bestehende Dokumente um, von Hand geschriebene Namen (`title_manual`, `file_name_manual`) nie. Details: `docs/METADATA.md`.
- Fotos (auch iPhone-HEIC) werden als PDF abgelegt, das Foto kommt nach „DMS Eingang/Originalfotos“.
- Rechnungen (Immobilien, Arzt, Beitrag, Fahrzeug, Finanzen, Sonstiges) gehen zusätzlich an die Finanzen (Zahlungen); die Finanzen entscheiden selbst, ob noch zu zahlen ist.
- Absender als Kontakt: Treffer über IBAN oder Namen in der Kontakte-App; fehlt er, legt „Absender als Kontakt anlegen“ ihn dort an.
- Mehrere Dokumente in einer Datei (`lib/split.js`, Matti 21.12.2026). Grundlage sind die Seitenmarken „Seite N:“ aus `files.text`.
  - **Getrennte Dokumente** (Stapel-Scan, zwei Rechnungen): Jeder Teil wird ein eigenes Dokument. Das Original kommt nach „DMS Eingang/Originale (aufgeteilt)“.
  - **Paket**, vor allem die Einladung zur Eigentümerversammlung mit Hausgeldabrechnung, Wirtschaftsplan und Betriebskostenabrechnung:
    - Das Ganze bleibt erhalten und wird als ein Dokument unter „Eigentümerversammlung“ abgelegt.
    - Die wichtigen Teile werden zusätzlich als eigene Dokumente herausgelöst, jeweils mit Verweis auf das Paket und die Seiten.
    - Jeder Auszug gehört zur selben Immobilie wie das Paket.
  - **Im Zweifel:** ein Dokument, außer eine der Überschriften oben kommt klar vor; dann fragt der Code einmal nach und setzt sonst einen Hinweis.
  - **Prüfung:** Die Seitenbereiche aus der Antwort des Modells werden streng geprüft: keine Lücken, keine Überschneidungen, nicht die ganze Datei als Auszug.
- Immobilie: Die erkannte Wohnung wird ein Bezug (`unit`). „Nach Immobilie“ zeigt je Wohnung und Gebäude alle Dokumente, wie die Objektakte in d.velop. Ein Auszug aus einem Paket erbt die Bezüge zur Immobilie.
- Übernahme schon abgelegter Dokumente (`lib/imports.js`, Kontrollseite „Übernahme“, Matti 21.12.2026). Nichts wird ohne Freigabe verschoben:
  1. **Einlesen:** Jede Datei wird gelesen und eingeordnet. Geplant werden neuer Name und Zielordner, Drive wird dabei nur gelesen. Die Finanzen werden nicht erneut gefragt.
  2. **Prüfen:** Die Seite zeigt alt, neu und Ziel. Korrekturen im Panel ändern den Plan.
  3. **Freigeben:** Erst dann wird umbenannt und verschoben. „Nicht übernehmen“ lässt die Datei, wo sie ist.
- Bestand erfassen, ohne zu verschieben (`lib/adopt.js`, 25.12.2026): Unterlagen, die in Drive schon im richtigen Immobilienordner mit gutem Namen liegen, werden nur erfasst (Metadaten, Textauszug, Bezug). Drive wird nur gelesen: kein Umbenennen, Verschieben, Kopieren, Aufteilen, keine Übergabe an die Finanzen. Die mitgegebene Wohnung oder das Gebäude gilt sicher und ersetzt jede erratene. Das Dokument ist sofort abgelegt (Kanal „Übernahme“, Name aus Drive), Unsicheres bleibt als Hinweis am Dokument. Altunterlagen starten keine Vorgänge: `GET /api/external/documents/recent` lässt den Kanal „Übernahme“ weg.
- Nie löschen: das DMS verschiebt und benennt um, mehr nicht.

- Zugeordnete Wohnung (Matti, erster Echtlauf 21.12.2026): das Modell nennt dasselbe Objekt oft mehrfach. Ist genau eine Wohnung verknüpft, ist sie sicher, solange kein nicht zugeordneter Text eine andere Straße, Hausnummer oder Wohnungsnummer nennt („07“ = „7“ = „0007“; Nummern von Verwaltungen und Messdiensten zählen nicht). Nie die einzige eigene Wohnung annehmen, wenn eine andere Nummer genannt ist.
- Titel von Hausgeld-, Heizkosten-, Betriebskostenabrechnung, Wirtschaftsplan, Protokoll und Einladung zu Immobilien: ohne Verwalter- und Objektnummern, dafür Jahr bzw. Zeitraum.
- Kein Zweifel an einer Abrechnung, die schon als eigener Teil angelegt ist (gleiche Art, Jahr, Wohnung); Informationsblätter sind keine Abrechnung, Seiten mit Beschlussanträgen kein Protokoll. Die Einzelblätter zur Rücklage heißen „Abrechnung Rücklage“ bzw. „Plan Rücklage“.
- Keine Überschrift sind Summenzeilen (Eurobetrag am Ende) und Erwähnungen („lt.“, „laut“, „gemäß“, „nach“, „aus“). Die Seiten eines Messdienstes in einer Hausgeld-/Wohngeldabrechnung werden immer zusätzlich als eigene Heizkostenabrechnung angelegt, auch wenn das Modell sie nicht abtrennt.
- Schriftverkehr: nennt der Inhalt kein eigenes Objekt, zählt der Mail-Betreff, wenn er genau ein eigenes Haus nennt; die Empfängeranschrift ist nie das Objekt, eine fremde Liegenschaft bleibt „Zu prüfen“.
- Technische Ursachen (Zeitüberschreitung, unvollständiger Text) kommen erst nach den automatischen Wiederholungen auf „Zu prüfen“.
- „Erneut prüfen“ (`POST /api/documents/:id/retry`, nur eigene unter „Zu prüfen“ oder mit Fehler, Knopf im Panel): dieselbe Zeile wird neu gelesen (nie gelesene Dateien gehen wie neu durch den Eingang), von Hand Gesetztes bleibt, keine Doppel, Mail-Belege nie an die Finanzen.

- KI-Pause (27.12.2026): Ist das Guthaben leer oder die KI nicht verfügbar, zählt kein Leseversuch, nichts wird aufgegeben, halb oder ungeteilt abgelegt. Eingang, Mail- und Upload-Dateien bleiben liegen, eine laufende Übernahme wartet an derselben Datei. Danach geht alles von selbst weiter, auch nachts; alte Dokumente mit „LLM-Gateway antwortet 429“ werden erneut gelesen. Admins sehen über der Liste einen Hinweis; „Guthaben ist leer“ steht dort nur, wenn die Antwort das hergibt. „Erneut prüfen“ ist während der Pause gesperrt.

## 5. Integrationen
- Google Drive über das MCP-Gateway, immer im Namen der Person (lesen, Text mit OCR, umbenennen, verschieben, Ordner anlegen).
- LLM-Gateway (`tier:balanced`) für die Metadaten.
- Kontakte-App (`/api/external/contacts`) und Finanz-App (`/api/external/payments`, `/api/external/contracts`, `/api/external/units`) mit act-as.
- Immobilien-Wurzelordner und Ablage-Regeln: im Google-Skill (`google_drive_places`, `google_drive_filing_target`), nicht in der DMS-Datenbank.

## 6. Architektur-Entscheidungen
- Ein gemeinsamer Eingang für alle Dokumente (Matti, 21.12.2026): der frühere Ordner „Rechnungen Eingang“ heißt „DMS Eingang“,
  Zottel überwacht ihn nicht mehr (Zottel prüft weiter Gmail auf Rechnungen und gibt deren Anhänge ans DMS, siehe oben).
- Eigene App statt Teil der Finanz-App (Matti, 21.12.2026): Kontakte, DMS und Verträge (in den Finanzen) getrennt.

## 7. Lessons Learned
- Sobald ein Text nicht zugeordnet ist, heißt das nicht „unsicher“: erst ein Widerspruch zählt (`test/regression-first-real-run.test.js`).

## 8. Bewusst nicht umgesetzt
- Kein eigener Dateispeicher: Drive bleibt die Ablage, das DMS hält nur Metadaten und Links.

## 9. Kontext je Modul
- `lib/intake.js` Eingang · `lib/extract.js` Lesen · `lib/ai-pause.js` KI-Pause und Guthaben-Check · `lib/filing.js` und `lib/property-folders.js` Ablage · `lib/documents.js` Daten · `lib/adopt.js` Bestand erfassen ohne Verschieben · `lib/apps.js` andere Apps · `lib/mail-intake.js` + `routes/app-documents.js` + `lib/app-caller.js` Übergabe von Zottel (Gmail) · `lib/upload-intake.js` + `routes/upload.js` + `lib/file-kinds.js` Hochladen · `lib/drop-queue.js` + `lib/mail-status.js` Hintergrundlauf und Stand je Mail · `lib/read-text.js` alle Seiten · `lib/headlines.js` + `lib/review-gate.js` + `lib/place-match.js` Abrechnungen und Wohnung · `lib/drop-folders.js` + `lib/mail-cleanup.js` Unterordner „Mail“/„Upload“ und Aufräumen.

## 10. Changelog der Produkt-Entscheidungen
| Datum | Was | Warum |
|-------|-----|-------|
| 27.12.2026 | KI-Pause mit selbsttätigem Weitermachen und Guthaben-Check | Leeres Guthaben ließ Dokumente nach drei Versuchen als nicht lesbar liegen |
| 25.12.2026 | Bestand erfassen, ohne zu verschieben (`/api/imports/adopt`) | Objektunterlagen liegen in Drive schon richtig und sollen dort bleiben |
| 21.12.2026 | Erster Echtlauf: weniger unnötig „Zu prüfen“, lange Scans bis 120 Seiten, „Erneut prüfen“ | Richtige Dokumente lagen wegen Mehrfachnennungen, Fehlalarm und fehlender Seiten zur Prüfung |
| 21.12.2026 | App angelegt: Eingang, Metadaten, Ablage, Kreditor, Vertrag, Zahlung | Mattis Auftrag: alle Dokumente erfassen, mit Link in Drive |
| 22.12.2026 | Hochladen im DMS (Kanal Hochgeladen, Unterordner Upload, Sofortverarbeitung) | Matti: Dokumente direkt in der App hochladen, auch per Handy-Kamera |
| 21.12.2026 | Gmail-Anhänge ins DMS (Kanal E-Mail, Route für Plattform-Apps) | Matti: Gmail-Rechnungen auch ins DMS; die Dateien liegen ohnehin im Drive |
| 21.12.2026 | Mehrteilige PDFs teilen, ETV-Pakete ganz behalten plus Auszüge, Ansicht je Immobilie | Matti: nachvollziehen, welche Dokumente zu WE 10 gehören |
| 21.12.2026 | Ganze Mail ins DMS, Scans per Mail, Heizkostenabrechnung, sicheres Auftrennen | Matti: Scans werden für die Nebenkostenabrechnung der vermieteten Wohnungen gebraucht |
| 27.12.2026 | 27.12.1: Mietvertrag, Nachtrag, Mietanpassung, Kündigung und Übergabeprotokoll kommen in den Ordner des Mietverhältnisses (Mieter = verknüpfter Kontakt oder Absender); ohne eindeutigen Ordner weiter `06_Vermietung` | Eine Kündigung lag lose neben den Mieterordnern |
| 27.12.2026 | 27.12.2: Dokumentsuche für Apps auch nach Bereich, Art und Verknüpfung, mit Kanal und Eingang | „Kündigung erfassen“ in BH Immobilien schlägt das Schreiben vor |
