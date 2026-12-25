# Zottel: Produktkontext und Entscheidungen

> Das **Warum**: UX-Prinzipien, Fachregeln, Lessons Learned.
> Das Wie steht in DEVELOPMENT.md, was fehlt in LIMITATIONS.md.

## 1. Produktvision
Zottel ist der persönliche Assistent je User. Er nimmt Arbeit ab, bereitet vor, erinnert und schlägt bessere Wege vor.

## 2. Zielgruppe
Alle angemeldeten User der BH Platform, auch ohne technische Vorkenntnisse.

## 3. UX-Prinzipien
Rückmeldung ist immer sichtbar: empfangen, läuft, fertig. Änderungen nur nach Bestätigung. Einfache Sprache, keine technischen Begriffe.

## 4. Fachregeln
_(Fachliche Invarianten, zum Beispiel „Rechnungen über 5000 € brauchen eine zweite Unterschrift“.)_

## 5. Integrationen
_(Mit welchen Systemen spricht die App?)_

## 6. Architektur-Entscheidungen
_(Nur Entscheidungen mit Auswirkung auf das Produkt.)_

## 7. Lessons Learned
_(Fehler, die uns überrascht haben. Jeder Eintrag bekommt einen `test/regression-<slug>.test.js`.)_

## 8. Bewusst nicht umgesetzt
_(Was wurde abgelehnt und warum, damit es nicht erneut vorgeschlagen wird.)_

## 9. Kontext je Modul
_(Geschäftslogik, Konstanten, Quellen je Modul.)_

## 10. Changelog der Produkt-Entscheidungen
<!-- 21.12.2026: Rechnungen erkennen (Posteingang + Drive-Ordner → Finanzen/Zahlungen), siehe skills/bh-zottel/BUSINESS_LOGIC.md -->
| Datum | Was | Warum |
|-------|-----|-------|
| 25.12.2026 | Zottel meldet, wenn der iCloud-Fotoabgleich steht | Der Dienst stand 16 Tage unbemerkt |
| 21.12.2026 | Jede Mail mit Anhang wird für das DMS geprüft; Gmail-Labels „DMS/Abgelegt“, „DMS/Zu prüfen“ (Rückmeldung) und „DMS/Ablegen“ (Auftrag); ersetzt „nur Rechnungsmails“ | Matti: jede E-Mail ins DMS, im Zweifel ablegen; eigene Scans immer |
| 21.12.2026 | „Immer ablegen von“ (Scanner- oder Firmenadresse) und „Doch ablegen“ | Scans kommen nicht von der Adresse des Kontos; ein Dateiname allein wäre ein Einfallstor |
|       |     |       |

## Seitenleisten (26.12.54)

- Links: Gespräche suchen, umbenennen, anpinnen (stehen oben) und löschen (zweiter Klick bestätigt).
- Rechts: Breite ziehbar und gemerkt; Schritte im Plan abhaken, Plan entfernen; Ergebnisse durchsuchen, jede Datei steht einmal.
- Dokumente aus dem Gespräch öffnen neben dem Chat im gemeinsamen Viewer (Adresse `/c/<id>?doc=<datei>`), geladen mit den Drive-Rechten der Person und nur, wenn die Datei zu diesem Gespräch gehört.
- Der Plan bleibt nach der Antwort stehen; Zottel sieht seinen Stand und führt ihn vor jeder Antwort nach.
