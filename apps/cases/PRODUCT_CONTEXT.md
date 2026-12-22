# BH Vorgänge: Produktkontext und Entscheidungen

> Das **Warum**. Die Regeln im Einzelnen stehen in BUSINESS_LOGIC.md, das Wie in DEVELOPMENT.md, was fehlt in LIMITATIONS.md.

## 1. Produktvision
Ein gemeinsames Board: was ist abzuarbeiten, wer ist dran, bis wann. Vorbild sind die Vorgänge (Cases) in Salesforce mit Vorgangsarten, Haupt- und Untervorgang, Verknüpfungen und Verlauf.

## 2. Zielgruppe
Admins der Plattform, oft am Handy, dazu Zottel und der Entwicklungs-Agent über Werkzeuge.

## 3. UX-Prinzipien
- Neu anlegen mit drei Angaben: Titel, Art, wer ist dran.
- Am Handy startet „Meine“, am Desktop das Board.
- Überfällig ist rot, in sieben Tagen fällig gelb.
- Ein Vorgang öffnet sich als Seitenpanel über der Ansicht, gespeichert wird je Feld sofort.

## 4. Fachregeln
- Alles Besondere einer Art (Felder, Status, Vorbedingungen, Fristregel, Unterlagen, Vorlage) sind Daten in `case_types`, der Kern kennt keine Art beim Namen.
- Der Verlauf wird nur ergänzt. Abgeschlossen wird nichts von allein, ein Vorschlag bleibt ein Vorschlag.
- Verknüpft wird nur mit eindeutiger Kennung, nie geraten.
- Die App verschickt nichts.

## 5. Integrationen
Finanzen (Wohnungen, Verträge, Zahlungen), Kontakte, DMS (Dokumente, Gebäude) über deren `/api/external` mit dem App-Schlüssel; MCP-Gateway über den Skill `bh-cases`.

## 6. Architektur-Entscheidungen
- Eine Routentabelle (`routes/table.js`) für Oberfläche und Werkzeuge, die Regeln stehen nur in `lib/`.
- Der Gateway kennt nur den Benutzernamen: er zählt, wenn genau ein Admin mit diesem Namen die App schon geöffnet hat.

## 7. Lessons Learned
- Ein Kontaktfeld ist ein Objekt: im Verlauf nach Name und Kennung vergleichen, sonst steht „[object Object]“ da (`test/utility.test.js`).

## 8. Bewusst nicht umgesetzt
- Versand, Briefe und Betragsberechnung der Nebenkosten: kommen in eine eigene App „BH Immobilien“.
- Eigene Morgenmeldung in Zottel: braucht mehr als eine kleine Änderung.

## 9. Kontext je Modul
Nebenkostenabrechnung: ein Hauptvorgang je Jahr, darunter je Mietverhältnis ein Untervorgang (eine Wohnung kann im Jahr zwei Mieter haben).

## 10. Changelog der Produkt-Entscheidungen
| Datum | Was | Warum |
|-------|-----|-------|
| 21.12.2026 | Erste Fassung 26.12.1 | Ein Ort für alles, was bis zu einer Frist erledigt werden muss |
| 21.12.2026 | Nebenkostenabrechnung als vollwertiger Vorgang | Wunsch des Auftraggebers |
