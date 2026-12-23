# Kontakte: Produktkontext und Entscheidungen

> Das **Warum**: UX-Prinzipien, Fachregeln, Lessons Learned.
> Das Wie steht in DEVELOPMENT.md, was fehlt in LIMITATIONS.md.

## 1. Produktvision
Ein Adressbuch für die ganze Plattform: jede Firma und jede Person, mit der die Familie zu tun hat, genau einmal, mit fester Nummer. Dokumente (DMS: Kreditor), Verträge (Finanzen: Vertragspartner) und Zahlungen verweisen auf diese Nummer statt auf frei getippte Namen.

## 2. Zielgruppe
Admins der Plattform (die Eltern). Andere Apps lesen und legen über die App-Schnittstelle an.

## 3. UX-Prinzipien
Liste mit Suche über Name, Nummer, Ort, IBAN; Kontakt im Seitenpanel, jedes Feld speichert beim Verlassen; Rollen als Schalter; Handy: Name und Nummer in der Liste, alles Weitere im Panel.

## 4. Fachregeln
- Nummer `C` + 6 Ziffern aus der id (C000001), nie neu vergeben, nie geändert.
- Art: Person oder Firma (wie Wowiport). Name einer Person = Vor- und Nachname, solange kein eigener Name gesetzt wird.
- Verknüpfungen: arbeitet bei / Ansprechpartner bei / Familie / verbunden mit; einmal gespeichert, von beiden Seiten lesbar.
- Nie löschen, nur archivieren: andere Apps verweisen auf die Nummer.
- Andere Schreibweisen (Aliasse) machen den Abgleich mit Rechnungen und Kontobuchungen sicher; IBAN zählt vor dem Namen.
- Anschriften haben einen Verlauf (Art: Wohn- bzw. Hauptanschrift, Post, Rechnung), je Art höchstens eine aktuelle. Aktuell ist, was nach dem Datum in Europe/Berlin gilt, ohne Nachtjob. „Neue Anschrift“ beendet die bisherige am Vortag (auch mit Datum in der Zukunft); „Korrigieren“ ändert ohne Verlauf; „Entfernen“ ist nur für Fehleinträge und öffnet die vorherige wieder; „Beenden“ für Auszug ohne neue Anschrift, immer mit letztem Tag. Ein von Hand gesetztes Ende bleibt, auch wenn die Nachfolgerin verschoben oder entfernt wird. Ist der Beginn der bisherigen unbekannt (Altdaten) und die neue rückdatiert, fragt derselbe Dialog: „Umzug“ (vorausgewählt, die bisherige endet am Vortag, ein früheres Ende von Hand bleibt) oder „Frühere Anschrift nachtragen“ („Gültig bis“ Pflicht, die bisherige beginnt am Tag danach). API: Feld `entry` = `move` | `former`; fehlt es in der Admin-API, 409 mit `reason: unknown_start`; andere Apps meinen ohne Angabe einen Umzug.
- Vorschläge aus den Finanzen werden nie von selbst Kontakte; übernehmen setzt die Rolle Kreditor, verwerfen bleibt verworfen.

## 5. Integrationen
- Finanzen `GET /api/external/counterparties` (Zahlungsempfänger, Gegenparteien ab zwei Buchungen) für die Vorschläge, als der angemeldete Admin (act-as).
- Für andere Apps: `/api/external/contacts` (Suche, `/:nummer`, `/match?name=&iban=`, anlegen; `/:nummer/addresses` lesen und eine neue Anschrift hinzufügen) mit dem App-Schlüssel der Plattform, nur für Admins. Korrigieren, Beenden und Entfernen gibt es nur in der Oberfläche (Admin-API). `street/zip/city/country` eines Kontakts sind immer die aktuelle Wohn-/Hauptanschrift; wer sie über Anlegen oder Ändern schreibt, korrigiert diese (ohne Verlauf) oder legt sie an; Straße, PLZ und Ort leeren beendet sie zum Vortag, auch bei ausländischem Land (eine erst heute begonnene entfällt).

## 6. Architektur-Entscheidungen
Eigene App statt Teil der Finanzen (Matti 21.12.2026): Kontakte brauchen DMS, Finanzen und Zottel gleichermaßen. Ablage in SQLite der App, Abgleich der Vorschläge über einen Schlüssel ohne Rechtsform.

## 7. Lessons Learned
Noch keine.

## 8. Bewusst nicht umgesetzt
Kein Löschen; kein automatisches Anlegen aus Vorschlägen; keine Synchronisation mit Google-Kontakten (noch).

## 9. Kontext je Modul
- Kontakte: `lib/contacts.js`, `routes/contacts.js`, Oberfläche `pages/home-page.js` + `contact-form.js`.
- Anschriften: `lib/addresses.js` (einzige Quelle: Tabelle `contact_addresses`), Oberfläche `contact-addresses.js`.
- Vorschläge: `lib/suggestions.js`.

## 10. Changelog der Produkt-Entscheidungen
| Datum | Entscheidung | Grund |
|---|---|---|
| 21.12.2026 | Kontakte als eigene App, Nummern C + 6 Ziffern, Person/Firma verknüpfbar | Gemeinsame Grundlage für DMS (Kreditor) und Verträge (Vertragspartner) |
| 21.12.2026 | Vorschläge aus den Finanzen nur zum Bestätigen | Keine Dubletten, Matti entscheidet |
| 22.12.2026 | Mehrere Anschriften je Kontakt mit Verlauf, „Neue Anschrift“ jederzeit möglich | Mieter ziehen aus: die alte Anschrift bleibt erhalten, die neue muss eintragbar sein |
| 23.12.2026 | 26.12.7: Datumsfelder mit Kalender, IBAN in Viererblöcken | Datum wählen statt tippen |
