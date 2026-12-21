# Kontakte: Bekannte Einschränkungen

## Priorität
- Kritisch: Datenverlust, Sicherheit, funktionaler Ausfall
- Wichtig: UX, Skalierung, Performance
- Später: nice-to-have

## Module

| Modul | Datei | Offene Punkte |
|-------|-------|---------------|
| Kontakte | `lib/contacts.js` | Wichtig: keine Dubletten-Prüfung beim Anlegen von Hand (nur bei Vorschlägen); kein Zusammenführen zweier Kontakte. Später: Abgleich mit Google-Kontakten, Import von vCards. |
| Vorschläge | `lib/suggestions.js` | Wichtig: Art (Person/Firma) wird nur geraten; Buchungen liefern keine IBAN. Gegenparteien mit nur einer Buchung erscheinen nicht. |
| Zugriff | `routes/contacts.js` | Nur Admins; eine Freigabeliste für weitere Personen fehlt. |

## Prozess

Neue Einschränkung erkannt: sofort hier eintragen, nicht merken. Bei Umsetzung mit Datum nach „Erledigt“ verschieben.
Details zu einem Modul: `docs/limitations/<modul>.md`.
