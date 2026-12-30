# BH Vorgänge: Produktkontext und Entscheidungen

> Das **Warum**. Die Regeln im Einzelnen stehen in BUSINESS_LOGIC.md, das Wie in DEVELOPMENT.md, was fehlt in LIMITATIONS.md.

## 1. Produktvision
Ein gemeinsames Board: was ist abzuarbeiten, wer ist dran, bis wann. Vorbild sind die Vorgänge gewachsener Verwaltungssysteme: Vorgangsarten mit Unterarten, Haupt- und Untervorgang, Kosten, Verknüpfungen und Verlauf.

## 2. Zielgruppe
Admins der Plattform, oft am Handy, dazu Zottel und der Entwicklungs-Agent über Werkzeuge.

## 3. UX-Prinzipien
- Neu anlegen mit drei Angaben: Titel, Art, wer ist dran.
- Startseite ist „Aktionen“. „Alle Vorgänge“ öffnet Board oder Tabelle, je nachdem, was zuletzt benutzt wurde.
- Überfällig ist rot, in sieben Tagen fällig gelb.
- Ein Vorgang öffnet sich als Fenster über der Ansicht, Angaben werden erst nach Klick auf den Stift geändert und mit „Speichern“ übernommen; Ungespeichertes geht nie ohne Rückfrage verloren.

## 4. Fachregeln
- Alles Besondere einer Art (Felder, Status, Vorbedingungen, Fristregel, Unterlagen, Vorlage) sind Daten in `case_types`, der Kern kennt keine Art beim Namen.
- Der Verlauf wird nur ergänzt. Abgeschlossen wird nichts von allein, ein Vorschlag bleibt ein Vorschlag.
- Verknüpft wird nur mit eindeutiger Kennung, nie geraten.
- Die App verschickt nichts und bewegt kein Geld: Sendungen gehen in BH Versand, Zahlungen löst ein Mensch in der Banking-App aus.
- Reparaturkosten stehen nur hier (Kostenzeilen am Vorgang), andere Apps lesen sie.

## 5. Integrationen
Finanzen (Wohnungen, Verträge, Buchungen, Zahlungen mit QR-Code), Kontakte, DMS (Dokumente, Gebäude), Versand (Sendung anlegen) über deren `/api/external` mit dem App-Schlüssel; E-Mails lesend über das MCP-Gateway als die angemeldete Person; MCP-Gateway über den Skill `bh-cases`.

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
| 22.12.2026 | 26.12.2: Zahlung mit Konto „Zahlen von“, früher verknüpfte Zahlungen übernommen, Abschließen mit offener Zahlung nur nach Rückfrage | Nichts doppelt oder vom falschen Konto zahlen |
| 22.12.2026 | 26.12.2: Vorgangsarten in Gruppen mit Unterarten, Kosten, Zahlung mit QR-Code, Schreiben und E-Mails mit Vorgangsnummer | Vorgänge sollen ohne zweite Liste abgearbeitet werden |
| 22.12.2026 | Vor dem QR-Code bestätigt ein Mensch Empfänger, IBAN und Betrag; kein Werkzeug kann das | Falsche IBAN ist nicht rückholbar |
| 22.12.2026 | Empfänger und IBAN aus früheren Buchungen nur als Vorschlag mit Herkunft | Weniger Tippen, ohne blind zu übernehmen |
| 23.12.2026 | 26.12.6: Eingabefelder nach Art: Datum mit Kalender, Beträge mit Euro-Zeichen, IBAN in Viererblöcken | Datum wählen statt tippen, Beträge überall gleich |
| 23.12.2026 | 26.12.7: E-Mails werden Vorgängen zugeordnet und als interne Notiz zusammengefasst; Unsicheres nur als Vorschlag | Antworten kamen ohne Nummer im Betreff und blieben unbemerkt |
| 23.12.2026 | 26.12.8: Scans und E-Mails ohne Text werden nicht vorgeschlagen | Der erste Lauf schlug eigene Scans vor |
| 23.12.2026 | 26.12.9: Eine unbrauchbare Antwort des Sprachmodells hält sichere E-Mails nicht mehr auf | Ein Lauf brach daran ab |
| 23.12.2026 | 26.12.10: Startseite „Aktionen“, „Was ist zu tun?“ im Vorgang, E-Mails direkt senden, Vorgang als Modal | Matti sah nicht, was er in einem Vorgang wie tun muss |
| 23.12.2026 | 26.12.11: Fehlende Daten heißen „Datum eintragen: …“ | Der Titel war holprig |
| 23.12.2026 | 26.12.12: E-Mail erscheint formatiert, wie sie ankommt, mit Leiste für Fett, Listen und Link; Verwerfen fragt nach | Sternchen statt Formatierung waren nicht lesbar |
| 23.12.2026 | 26.12.12: „Nicht machen“ mit Pflicht-Begründung an jeder Aktion, im Verlauf und zurücknehmbar | Nicht jede vorgeschlagene Aktion ist richtig |
| 23.12.2026 | 26.12.13: Verknüpfungen in kompakten Zeilen, kleines × mit Rückgängig, Hinzufügen über ein Suchfeld für alle Apps, eingefügte Links werden erkannt | Große Knöpfe verdeckten den Inhalt |
| 23.12.2026 | 26.12.13: Beschreibung oben als „Worum geht es?“; neue Notiz und Verlauf getrennt, Verlauf mit Suche und „Nur Notizen“ | Eingabe und Historie waren nicht zu unterscheiden, der Anlass stand weit unten |
| 23.12.2026 | 26.12.13: Leiste „Kosten / Schreiben“ aufgelöst; jede Aktion steht in ihrem Bereich, einheitlich mit Symbol und Verb; Schreiben führt direkt nach BH Versand | Gleiche Knöpfe taten Verschiedenes: springen, Fenster öffnen |
| 23.12.2026 | 26.12.14: „Mehr anzeigen“ nur noch, wenn wirklich mindestens drei Zeilen fehlen (gemessen, nicht geschätzt) | Der Knopf erschien, ohne dass mehr kam |
| 23.12.2026 | 26.12.16: Bearbeiten als Stift ohne Rahmen, Aktionen im Bereichskopf ohne Fläche bis zum Überfahren, E-Mail-Liste mit Absendernamen und mehr Luft | Zu viele Kästen, das Fenster wirkte altmodisch |
| 23.12.2026 | 26.12.16: „Aktionen“ nach Zeit geordnet (links wann, in der Mitte was und wie, rechts der Knopf), gleiche Aufgaben ab drei Vorgängen in einem Block; `/actions` lässt sich direkt öffnen | 31 fast gleiche Zeilen, unklar was wie wann zu tun ist |
| 23.12.2026 | 26.12.16: „Alle Vorgänge“ mit Umschalter Board/Tabelle, der die Filter behält und sich die letzte Ansicht merkt; Filter linksbündig, Unterart erst nach der Art, „Zurücksetzen“ | Filter standen rechts, waren unübersichtlich und immer alle da |
| 23.12.2026 | 26.12.15: Ansehen und Bearbeiten getrennt (Status und Termine, Angaben, Beschreibung, Titel), Rückfrage bei Ungespeichertem; Erklärung hinter dem „i“ je Bereich; „Kosten erfassen“ in Abschnitten; „Thema“ nur, wo es etwas bedeutet | Felder speicherten sofort, ein falscher Klick änderte den Vorgang; das Kostenfenster zeigte nicht, was nötig ist |
| 24.12.2026 | 26.12.17: Regel, wofür ein Vorgang angelegt wird; neue E-Mails und Dokumente werden zugeordnet oder als neuer Vorgang vorgeschlagen | Zu einem Schaden gab es Dokumente, aber keinen Vorgang |
| 27.12.2026 | 27.12.1: Dokumente (DMS und Drive) haben am Vorgang einen eigenen Bereich mit „Hinzufügen“, getrennt von den übrigen Verknüpfungen | Dokumente waren unter „Verknüpfungen“ nicht zu finden |
| 27.12.2026 | 27.12.2: `skip_steps` beim Anlegen; Kündigungstermin: dritter Werktag am Samstag zählt bis zum nächsten Werktag; eigene Aktionen nennen ihre Entwurfsnummer | „Kündigung erfassen“ in BH Immobilien und dieselbe Fristregel in beiden Apps |
| 29.12.2026 | 27.12.3: Das Feld der Abrechnung heißt „Zugegangen am“ | BH Versand trägt den Zugang beim Verschicken ein; bei E-Mail und Brief ist er angenommen, nicht nachgewiesen |
