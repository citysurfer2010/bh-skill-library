# Finanzen: Produktkontext und Entscheidungen

> Das **Warum**: UX-Prinzipien, Fachregeln, Lessons Learned.
> Das Wie steht in DEVELOPMENT.md, was fehlt in LIMITATIONS.md.

## 1. Produktvision
Ersetzt die Tabelle „Finanzreport“: Kontoauszüge importieren, Kategorien zuordnen, Monat für Monat auswerten, Investments und Rücklagen verfolgen.

## 2. Zielgruppe
Admins und freigegebene Familienmitglieder. Admins sehen die Daten immer, alle anderen nur nach Freigabe.

## 3. UX-Prinzipien
_(Welche Leitlinien gelten, zum Beispiel „ein Klick bis zur Einreichung“?)_

## 4. Fachregeln
_(Fachliche Invarianten, zum Beispiel „Rechnungen über 5000 € brauchen eine zweite Unterschrift“.)_

- Steuern: Ablauf, Belege und Regeln für Anlage V und private Kosten stehen in [TAX.md](TAX.md) (22.11.2026).
- Zahlungen (21.12.2026): Die App bezahlt nie selbst. Sie bereitet einen Zahlungsauftrag vor (Empfänger, IBAN, Betrag, Verwendungszweck, Fälligkeit) und zeigt einen GiroCode (EPC069-12, Version 002, UTF-8, Fehlerkorrektur M, höchstens 331 Bytes). Bezahlt wird in der Banking-App per Foto-Überweisung, danach markiert man den Auftrag mit dem Tag der Zahlung als bezahlt.
- Kontoabgleich (21.12.2026): Ein offener Auftrag gilt als bezahlt, sobald im Konto genau eine Buchung mit demselben Betrag ausgeht, gebucht frühestens 10 Tage vor dem Rechnungsdatum, und dazu die IBAN des Empfängers, die Rechnungsnummer oder der Verwendungszweck im Buchungstext oder der Name des Empfängers passt. Betrag allein reicht nicht; zwei passende Buchungen auch nicht. Jede Buchung bezahlt nur einen Auftrag. Festgehalten werden Tag und Konto („Bezahlt von“, mit Bereich Privat/Immobilien/Treuhand); von Hand wählt man das Konto beim Markieren.
- Rechnungsarten und Anträge (21.12.2026): Eine Rechnung kann einer Art angehören (Tabelle `invoice_kinds`, zuerst „Krankenkasse“). Jede Art hat Stellen, bei denen sie eingereicht wird (`claim_targets`: PKV, Beihilfe). Je Rechnung und Stelle gibt es einen Antrag (`claims`): Einzureichen → Eingereicht (Tag, Aktenzeichen) → Erstattet (Betrag, Tag) oder Abgelehnt; „Nicht einreichen“ für Kleinbeträge. Personen (`claim_people`) haben je Stelle einen Anteil (`claim_shares`, z. B. Beihilfe 50 %, PKV 50 %); daraus erwartete Erstattung und Eigenanteil. Die Art erkennt das Modell beim Lesen (mit Hinweistext je Art) samt Patient; sonst Stichworte (GOÄ, GOZ, Zahnarzt, Apotheke …). Ändert sich die Art, gehen nur offene Anträge; eingereichte bleiben. Neue Art = neue Zeile in `invoice_kinds`/`claim_targets` (oder `SEED` in `lib/invoice-kinds.js`), kein neuer Code.
- Verwendungszweck (21.12.2026): Rechnungsnummer bzw. Zweck der Rechnung, dann Patient (sonst Thema) und bei Immobilienrechnungen die Wohnung, mit Komma getrennt, höchstens 140 Zeichen; steht so auch im QR-Code. Eine eigene Wohnung (`estate_units`) wird erkannt und an der Zahlung vermerkt (`unit_key`).
- Verträge (21.12.2026): Modul „Verträge“ mit Nummer `V` + 6 Ziffern (V000001), Vertragspartner aus der Kontakte-App (`C` + 6 Ziffern, Name und andere Schreibweisen werden am Vertrag mitgeführt), Art, Beitrag und Zahlweise (daraus der Monatswert), Beginn, Ende, Kündigungsfrist, „Kündigen bis“, Konto, Drive-Link. Bankbuchungen (nur Ausgänge) und Zahlungsaufträge gehören zu einem Vertrag, wenn Empfänger oder Text den Partner (ganze Wörter) oder die Vertragsnummer nennen und der Betrag höchstens 15 % abweicht; einmal zugeordnete bleiben, von Hand lösbar. Liste: Aktiv, Kündbar in 90 Tagen, Gekündigt/beendet.
- Vertragsvorschläge (26.12.11): Reiter „Vorschläge“ in den Verträgen. Aus Ausgängen der letzten 36 Monate (ohne Treuhandkonten, ohne Tankstellen/Supermärkte/Möbelhäuser) werden Rhythmus (monatlich bis jährlich), Betrag (Median, bei Erhöhung der letzte Wert), Beginn und letzte Zahlung erkannt; Steuererklärungen (Link je Steuerjahr oder Drive-Datei, KI über den LLM-Proxy) ergänzen sie. Angelegt wird erst nach Freigabe (Auswahl, „Als Vertrag anlegen“), Verwerfen merkt sich den Schlüssel. Personen als Gegenpartei sind ausgeblendet („Auch Personen“). Laufzeit und Kündigungsfrist bleiben leer und stehen als „fehlt“ in Liste und Vertrag.
- Scans: PDFs ohne Text werden über das größte Bild der ersten zwei Seiten mit dem Bild-Modell gelesen.
- Ein QR-Code entsteht nur mit Empfänger, gültiger IBAN (Prüfziffer mod 97) und Betrag in Euro. Felder, die das Modell nicht sicher lesen konnte, sind gelb markiert, bis jemand sie ändert.
- Dubletten: dieselbe Mail oder Drive-Datei (Quelle + Verweis) oder dieselbe IBAN mit gleichem Betrag und gleicher Rechnungsnummer bzw. gleichem Verwendungszweck wird nicht zweimal angelegt. „Nicht zahlen“ gibt die Rechnung wieder frei.
- Rechnungen, die schon bezahlt sind oder abgebucht werden (Lastschrift, Kreditkarte, PayPal), und Schreiben ohne Zahlungsaufforderung werden über die API übersprungen; beim Hochladen wird trotzdem ein Auftrag mit Hinweis angelegt, damit nichts verschwindet.

## 5. Integrationen
_(Mit welchen Systemen spricht die App?)_

- Zahlungen: `POST /api/external/payments` (API-Schlüssel mit Scope `payments`) nimmt Rechnungen aus Zottel an (Posteingang und Drive-Eingangsordner): Quelle `mail` oder `drive`, Verweis, Titel, Link und der Text; gelesen wird hier mit `tier:balanced` über das LLM-Gateway. Zottel ruft im Namen des Nutzers auf (`lib/app-caller.js`: gemeinsames App-Geheimnis der Plattform, Adresse und Rolle; danach gelten die normalen Finanz-Rechte). Mails kommen als Verweis + Text, PDFs aus dem Drive-Rechnungsordner mit Datei (base64, bis 15 MB), damit das Original hier geöffnet werden kann.
- Buchungen: `GET /api/external/bookings?iban=&from=&to=` (nur lesend, für BH Immobilien): Buchungen des eigenen Bankkontos mit dieser IBAN, je Buchung die IBAN der Gegenseite; Zugang wie bei den Zahlungen. Ein nicht abgerufenes Konto ist ein Fehler, keine leere Liste.

## 6. Architektur-Entscheidungen
_(Nur Entscheidungen mit Auswirkung auf das Produkt.)_

## 7. Lessons Learned
_(Fehler, die uns überrascht haben. Jeder Eintrag bekommt einen `test/regression-<slug>.test.js`.)_

## 8. Bewusst nicht umgesetzt
_(Was wurde abgelehnt und warum, damit es nicht erneut vorgeschlagen wird.)_

## 9. Kontext je Modul
_(Geschäftslogik, Konstanten, Quellen je Modul.)_

- Zahlungen: `lib/payments.js` (Aufträge, Dubletten, Status), `lib/payment-extract.js` (PDF-Text mit unpdf, Fotos über das Bild-Modell), `lib/epc.js` + `lib/qr-svg.js` (GiroCode), Seiten `fin-payments.js`/`fin-payment-detail.js`, Adressen `/finance/payments`, `/payments/paid`, `/payments/cancelled`, `/payments/<id>`.

## 10. Changelog der Produkt-Entscheidungen
| Datum | Was | Warum |
|-------|-----|-------|
| 21.12.2026 | Verträge in der Finanz-App, Partner aus der Kontakte-App | Zu jeder Zahlung soll klar sein, zu welchem Vertrag sie gehört (Matti) |
| 21.12.2026 | Rechnungsarten mit Anträgen, zuerst Krankenkasse (PKV, Beihilfe) | Arztrechnungen müssen bei PKV und Beihilfe eingereicht und die Erstattung geprüft werden; dasselbe Muster für weitere Arten |
| 21.12.2026 | Modul Zahlungen mit GiroCode, Hochladen, „Als bezahlt markieren“ mit Datum | Rechnungen aus Post, Mail und Drive an einem Ort bezahlen und nachhalten |
