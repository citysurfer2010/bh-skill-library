# BH Versand: Produkt

> Das **Was** und **Warum**. Regeln in BUSINESS_LOGIC.md, Aufbau in DEVELOPMENT.md, Grenzen in LIMITATIONS.md.

Die Versandzentrale der Familie: jede ausgehende Post wird angelegt, in einer Ansicht geprüft, **von einem Menschen per Klick** verschickt (E-Mail, Brief, Einschreiben) und im DMS archiviert. Erster Anlass: Nebenkostenabrechnungen, die bis zum 31.12. beim Empfänger sein müssen.

## Ansichten

- **Zu prüfen** (mit Zähler): je Sendung Empfänger, Betreff, Betrag, Umschalter E-Mail / Post / Einschreiben, Porto, Frist, „Auswählen“. Unten: was rausginge, Porto, Guthaben, fehlender Betrag, „Ausgewählte versenden“.
- **Versendet**, **Offen/Fehler**, **Alle**.
- **Eine Sendung:** PDF links, rechts in ziehbarer Spalte Versandstand, Empfänger (die Anschrift im Brief wird von selbst geprüft), Versandeinstellungen (E-Mail, Post, Versandart, Schwarz-Weiß/Farbe, ein-/beidseitig, Porto), E-Mail (groß, wie sie ankommt), Zuordnung (Vorgang, Wohnung, DMS), Verlauf; unten fest „Sendung verwerfen“ und „Versenden“; blättern mit „Vorherige“/„Nächste“. Am Handy zwei Reiter.
- **Brief schreiben** (`/dispatch/new`, `?contact=C000001`): Empfänger und Absender aus BH Kontakte oder getippt, Betreff, Anrede, Text, E-Mail und/oder Post. Daraus wird aus der Vorlage „Brief Blanko“ (Google Drive, `03_Vorlagen`) ein Google-Dokument und dessen PDF die Sendung. Ändern unter `/dispatch/s/VS-0001/letter`; was jemand in Google ändert, wird per Knopf übernommen.
- **Guthaben:** steht über jeder Seite mit Stand der Abfrage; Seite „Guthaben aufladen“ mit Bedarf, fehlendem Betrag und Anleitung.
- **Einstellungen:** Betragsgrenze, Standard-Einschreiben, Absender für den Versandnachweis.

## Wer

Nur Admins. Werkzeuge und andere Apps dürfen vorbereiten (Skill `bh-dispatch`, `/api/external`), nie senden. Ausnahme mit festem Zweck: die Erinnerung an Mieter vor einer Staffel (BUSINESS_LOGIC.md).

## Änderungen

- 26.12.14: Sendungen können „gültig bis“ tragen (BH Immobilien: Mietanpassungen bis Monatsende der Freigabe); danach wird nicht mehr gesendet.
- 26.12.13: Staffel-Erinnerung von BH Immobilien geht ohne Klick raus, nur bei dort eingeschaltetem Schalter; kein freier Text, keine freien Empfänger.
- 26.12.4: „Geprüft“ ist kein eigener Klick mehr, die Bestätigung beim Versenden setzt es; in der Liste wird ausgewählt, was zusammen rausgeht.
- 26.12.5: der gemeinsame Dokumenten-Viewer (skills/bh-ui-modules) zeigt die Anhänge einer Sendung.
- 26.12.12: Sendungsnummer mit Link zur Sendungsverfolgung in Liste, Sendung, Versandnachweis; die Nummer auch in der Notiz am Vorgang. Einschreiben ohne Nummer sagt, dass sie noch kommt.
- 26.12.11: Betragsfeld in den Einstellungen mit Euro-Zeichen (`bh-field-kinds`). „Vorgang auf Versendet setzen“ holt den Schritt „Freigegeben“ nach, wenn der Vorgang ihn noch nicht hatte.
- 26.12.10: Die Vorschau nennt den Aufpreis des Einschreibens einzeln (`registered_cents`).
- 26.12.9: Brief schreiben mit Land; derselbe Brief zweimal abgeschickt (Verbindung weg) bleibt eine Sendung.
- 26.12.8: Brief schreiben (`lib/letters.js`, `lib/letter-doc.js`), Werkzeuge `letter` und `letterUpdate`; Briefe aus Vorlagen von BH Immobilien kommen über `POST /letters/document`.
- 26.12.7: Kosten des Briefs mit eigener Überschrift; das Prepaid-Konto bei LetterXpress in einem Satz erklärt; gesperrter Brief einer Abrechnung führt mit einem Klick zur neuen Brieffassung (`renew_url`); beim Empfänger der Kontakt aus BH Kontakte mit Link, Telefon und Hinweis auf eine andere Anschrift (`lib/contact-links.js`); gewählte Auswahlfelder sind blau hinterlegt.
- 26.12.6: Seite einer Sendung neu geordnet; Farbe und beidseitig wählbar; Vorgang und Wohnung änderbar; Einschreiben nur, wenn der Code ins Fenster passt.

- 26.12.15: Der Zugang wird mit dem Verschicken eingetragen (Wunsch des Nutzers; ohne ihn bucht das Mieterkonto keine Nachzahlung). Regel in BUSINESS_LOGIC.md, „Zugang“.
