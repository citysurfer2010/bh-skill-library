# Kontakte: Bekannte Einschränkungen

## Priorität
- Kritisch: Datenverlust, Sicherheit, funktionaler Ausfall
- Wichtig: UX, Skalierung, Performance
- Später: nice-to-have

## Module

| Modul | Datei | Offene Punkte |
|-------|-------|---------------|
| Kontakte | `lib/contacts.js` | Wichtig: keine Dubletten-Prüfung beim Anlegen von Hand (nur bei Vorschlägen); kein Zusammenführen zweier Kontakte. Später: Abgleich mit Google-Kontakten, Import von vCards. |
| Anschriften | `lib/addresses.js` | Wichtig: noch keine MCP-Werkzeuge (für die Kontakte gibt es keinen Skill); Zottel und andere Apps lesen frühere Anschriften nur über die App-Schnittstelle. Suche und `match` kennen nur die aktuelle Wohn-/Hauptanschrift bzw. Name/IBAN. Wichtig: Rückfall auf eine ältere App-Version: Sie liest nur die Spalten am Kontakt. Dort fehlen Verlauf und andere Arten, eine inzwischen geltende geplante Anschrift steht erst nach einem Schreibvorgang darin, und was die alte Version ändert, wird beim erneuten Aktualisieren nicht in den Verlauf übernommen (Übernahme läuft nur einmal) und beim nächsten Schreiben überschrieben. Vorher die Datenbank sichern. Später: Ein Zwischenwohnsitz nach einer beendeten Anschrift entsteht in der Oberfläche über „Neue Anschrift“ und danach „Korrigieren“ mit „Gültig bis“. Später: Die Art eines Eintrags lässt sich nicht ändern (entfernen und neu anlegen). |
| Vorschläge | `lib/suggestions.js` | Wichtig: Art (Person/Firma) wird nur geraten; Buchungen liefern keine IBAN. Gegenparteien mit nur einer Buchung erscheinen nicht. |
| Zugriff | `routes/contacts.js` | Nur Admins; eine Freigabeliste für weitere Personen fehlt. |

## Prozess

Neue Einschränkung erkannt: sofort hier eintragen, nicht merken. Bei Umsetzung mit Datum nach „Erledigt“ verschieben.
Details zu einem Modul: `docs/limitations/<modul>.md`.
