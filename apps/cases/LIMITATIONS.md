# BH Vorgänge: Bekannte Einschränkungen

## Priorität
- Kritisch: Datenverlust, Sicherheit, funktionaler Ausfall
- Wichtig: UX, Skalierung, Performance
- Später: nice-to-have

## Module

| Modul | Datei | Offene Punkte |
|-------|-------|---------------|
| Rechte | lib/people.js, lib/app-caller.js | Wichtig: Werkzeuge wirken erst nach der ersten Anmeldung der Person im Browser; ein entzogenes Admin-Recht merkt die App beim Gateway-Aufruf erst, wenn die Person die App wieder öffnet (Einschränkung der Personen über `users` in `servers.json`) |
| Nebenkosten | lib/type-data.js | Wichtig: Die Frist rechnet mit dem Kalenderjahr als Abrechnungszeitraum; bei abweichendem Zeitraum die Frist von Hand setzen. Kein Brief, keine Verteilung der Kosten |
| Auswahl | lib/targets.js | Später: finance hat keine Suche, seine Listen werden geholt und in der App gefiltert (finance gibt höchstens 500 Zahlungen) |
| Liste | lib/query.js | Später: höchstens 500 Zeilen in der Oberfläche, ohne Seitenabruf vom Server |
| Board | public/components/case-board.js | Später: Untervorgänge stehen als eigene Karten da („Nur Hauptvorgänge“ blendet sie aus); Ziehen nur mit der Maus. Auf dem Handy sind die Seitengrößen der Liste ausgeblendet |
| Einstellungen | public/components/case-settings.js | Später: Titelvorlage, Art der Untervorgänge und Fristregel nur im Startbestand, nicht in der Oberfläche |
| Zahlung | lib/payment.js | Wichtig: Bei einer verknüpften Rechnung zeigt BH Finanzen weiterhin ihren QR-Code; der Vorschlag aus Buchungen braucht Buchungen mit Gegenkonto-IBAN und erkennt die Wohnung nur am Straßennamen |
| Fristen | lib/holidays.js | Später: nur bundesweite Feiertage |
| Schreiben | lib/letters.js | Wichtig: BH Versand hat keinen Vorausfüll-Link, die Sendung wird dort direkt angelegt; ohne Schlüssel gegen doppeltes Anlegen (nur gesperrter Knopf) |
| E-Mails | lib/mail.js | Wichtig: nur das eigene Postfach, „Neue Antwort“ prüft die 80 zuletzt geänderten offenen Vorgänge; Vertragsnummern in BH Finanzen haben dasselbe Format V000001. MCP-Werkzeuge des Gateways nur für freigegebene Personen |
| E-Mail-Aktion | lib/task-mail.js, mail-text.js, case-mail-editor.js | Fett, kursiv, unterstrichen, Listen, Links; Farben, Schriften und Bilder im selbst geschriebenen Teil gehen verloren, wenn der Text geändert wird (ungeändert geht der Entwurf unverändert raus). Anhänge nur in Gmail. Ohne Antwort von Gmail bleibt die Aktion offen; ein gesendeter Entwurf ist dort weg und kann nicht doppelt gehen |
| E-Mails zuordnen | lib/mail-intake.js, mail-read.js | Je Lauf 15 E-Mails der letzten 4 Tage, ohne Werbung und Soziales; eine E-Mail mit weniger als 30 Zeichen Text (z. B. ein Scan) wird nur mit Nummer im Betreff oder im selben Verlauf zugeordnet. Anhänge werden nicht gelesen. Die Nummer im Betreff kann auch ein Fremder schreiben: deshalb nie Status, Zahlung oder Bankverbindung. Antwortet das Sprachmodell nicht, kommt die E-Mail im nächsten Lauf wieder |
| Vorschläge | lib/triage.js, proposals.js, doc-intake.js | Wichtig: Dokumente und E-Mails, die älter als 4 Tage sind, werden nicht nachträglich geprüft; bei einem Rückstau von mehr als 15 je Lauf dauert es mehrere Läufe. Vorschlag vor dem Anlegen nicht änderbar, danach im Vorgang mit dem Stift |
| Erinnerung | — | Wichtig: keine Morgenmeldung durch Zottel zu überfälligen Vorgängen |

## Prozess

Neue Einschränkung erkannt: sofort hier eintragen, nicht merken. Bei Umsetzung mit Datum nach „Erledigt“ verschieben.
- Privat: Die Zahlung eines privaten Vorgangs ist nur in der Zahlungsliste von BH Finanzen verborgen. In der Vertragsansicht, bei Rechnungsarten, bei Gegenseiten und in der Bankbuchung selbst bleibt sie sichtbar.
- Reparaturangaben (Art der Arbeit, häufiger Zugriff, Eigentum, Ausführungstag) gelten je Reparaturvorgang, nicht je Kostenzeile.

