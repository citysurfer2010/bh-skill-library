# Zottel: Bekannte Einschränkungen

## Priorität
- Kritisch: Datenverlust, Sicherheit, funktionaler Ausfall
- Wichtig: UX, Skalierung, Performance
- Später: nice-to-have

## Module

| Modul | Datei | Offene Punkte |
|-------|-------|---------------|
| _(noch keine Module)_ | | |

- Der Live-Modus fehlt noch, er braucht einen eigenen Gemini-Schlüssel (`BH_GEMINI_API_KEY`).
- Hochgeladene Dateien: höchstens 4 je Nachricht, 10 MB je Datei. Gespeichert wird nur der gelesene Text (20.000 Zeichen je Datei).
- Die Faktenprüfung vor Mail-Karten ist eine Hilfe, kein Beweis. Entwürfe vor dem Ausführen lesen.
- `scripts/eval.js` läuft von Hand im App-Container, weil es ein echtes Sprachmodell braucht.
- Die Einstufung von Werkzeugen in Lesen und Ändern läuft über Wortlisten. Im Zweifel gilt Ändern, also eine Karte.
- Gespräche lassen sich noch nicht verzweigen oder zurücknehmen.
- Fotos als PDF richten nur Drehung und Schräglage gerade, keine Perspektive: ein stark schräg von oben fotografiertes Blatt bleibt leicht trapezförmig. Die Ecken schätzt das Sprachmodell, bei unruhigem Hintergrund liegen sie bis zu 2 % daneben (gemessen 08.12.2026); ein Rand von 2,5 % gleicht das aus, deshalb bleibt ein schmaler Streifen Hintergrund stehen.
- Fotos bleiben 7 Tage im Gespräch, ältere müssen für ein PDF neu geschickt werden.

## Prozess

Neue Einschränkung erkannt: sofort hier eintragen, nicht merken. Bei Umsetzung mit Datum nach „Erledigt“ verschieben.
Details zu einem Modul: `docs/limitations/<modul>.md`.
- Überblick-Spalte: Ergebnisse nur aus bestätigten Karten und Google-Links in Antworten; Dateien, die ein Werkzeug ohne Karte anlegt und Zottel nicht verlinkt, fehlen. Hintergrund zeigt nur die letzten 2 Tage.
