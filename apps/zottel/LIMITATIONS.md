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
- Ablage in Drive (15.12.2026): `property_folder` fragt den Google-Skill (`drive_filing_target`), der nur den festen Ordneraufbau der Immobilien kennt; abweichende Unterordner in älteren Immobilien findet es über Stichworte, sonst meldet es, was fehlt. Jahresordner legt Zottel nicht von selbst an (`create` wird nicht gesetzt); die Wurzelordner stehen im Skill (`drive_places`), nicht mehr in Zottels `drive-places.json`. `file_attachment` legt nur Mail-Anhänge ab (bis 25 MB), keine Uploads aus dem Chat; Dateien in Drive verschiebt Zottel weiter mit einer eigenen Karte.
- Karten allgemein (UI-Prüfung 15.12.2026, später): „Immer erlauben“ ist ein kleiner Textlink nah an den Hauptknöpfen; die Bereichszeile unter dem Titel wiederholt ihn oft; Beschriftungen und Karte heben sich im Dunkelmodus schwach ab; lange Pfade brechen mitten im Wort statt an „/“.
- Online-Formulare (20.12.2026): `submit_form` zeigt die Karte nach dem Lesen der Seite; wer die Seite zwischen Karte und Klick im Browser-Dienst ändert (zweite Aufgabe im selben Konto), bekommt beim Absenden eine Ablehnung statt eines Versands. Das Bildschirmfoto reicht bis 2.400 Pixel Höhe. Uploads nur aus Drive, nur PDF und Google-Dokumente.
- Fotos bleiben 7 Tage im Gespräch, ältere müssen für ein PDF neu geschickt werden.
- Rechnungen erkennen (21.12.2026, `lib/invoices.js`): HEIC-Fotos und Office-Dateien im Drive-Ordner werden nicht gelesen (PDFs, Google-Dokumente, JPG, PNG und WebP schon). Gmail-Link führt bei mehreren angemeldeten Konten über `authuser`. Ein Lauf liest höchstens 15 Mails und 50 Dateien; mehr kommt im nächsten Lauf. Keine Meldung im Gespräch, nur das Ergebnis auf „Mein Zottel“. Anhänge ans DMS (`lib/mail-dms.js`): nur PDF, JPG, PNG, HEIC bis 20 MB, höchstens 6 je Mail, nur bei Mails, die die Finanzen als Rechnung (auch schon bezahlt) angenommen haben; ein Merker je Anhang (Schlüssel = Inhalt, nicht die Gmail-Anhangs-Id; dafür wird jeder noch offene Anhang je Lauf geladen); „kein Eingangsordner“ im DMS: höchstens einmal täglich neu geprüft; DMS-Fehler werden je Anhang 3-mal versucht, „kein Eingangsordner“ oder „Durchgang läuft“ (409) nicht gezählt und beim nächsten Lauf wieder versucht; je Lauf höchstens 10 Dateien oder 120 s, der Rest folgt im nächsten Lauf. Das DMS erreicht Zottel über `BH_DMS_URL` (Standard `http://127.0.0.1:3304`, Port prüfen).

## Prozess

Neue Einschränkung erkannt: sofort hier eintragen, nicht merken. Bei Umsetzung mit Datum nach „Erledigt“ verschieben.
Details zu einem Modul: `docs/limitations/<modul>.md`.
- Überblick-Spalte: Ergebnisse nur aus bestätigten Karten und Google-Links in Antworten; Dateien, die ein Werkzeug ohne Karte anlegt und Zottel nicht verlinkt, fehlen. Hintergrund zeigt nur die letzten 2 Tage.
- Anhänge, die schon in einem gespeicherten Gmail-Entwurf stecken, lassen sich auf der Karte nicht öffnen; nach dem Senden gilt das auch für neu hochgeladene Dateien.
