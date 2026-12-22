# BH Versand: Produkt

> Das **Was** und **Warum**. Regeln in BUSINESS_LOGIC.md, Aufbau in DEVELOPMENT.md, Grenzen in LIMITATIONS.md.

Die Versandzentrale der Familie: jede ausgehende Post wird angelegt, in einer Ansicht geprüft, **von einem Menschen per Klick** verschickt (E-Mail, Brief, Einschreiben) und im DMS archiviert. Erster Anlass: Nebenkostenabrechnungen, die bis zum 31.12. beim Empfänger sein müssen.

## Ansichten

- **Zu prüfen** (mit Zähler): je Sendung Empfänger, Betreff, Betrag, Umschalter E-Mail / Post / Einschreiben, Porto, Frist, „Auswählen“. Unten: was rausginge, Porto, Guthaben, fehlender Betrag, „Ausgewählte versenden“.
- **Versendet**, **Offen/Fehler**, **Alle**.
- **Eine Sendung:** PDF links, rechts in ziehbarer Spalte Wege, Nachricht (groß, wie sie ankommt; Felder zum Ändern eingeklappt), Empfänger, Anschriftprüfung, Kosten, „Versenden“, Versandstand, Ablage, Vorgang, Verlauf; blättern mit „Vorherige“/„Nächste“. Am Handy zwei Reiter.
- **Guthaben:** steht über jeder Seite mit Stand der Abfrage; Seite „Guthaben aufladen“ mit Bedarf, fehlendem Betrag und Anleitung.
- **Einstellungen:** Betragsgrenze, Standard-Einschreiben, Absender für den Versandnachweis.

## Wer

Nur Admins. Werkzeuge und andere Apps dürfen vorbereiten (Skill `bh-dispatch`, `/api/external`), nie senden.

## Änderungen

- 26.12.4: „Geprüft“ ist kein eigener Klick mehr, die Bestätigung beim Versenden setzt es; in der Liste wird ausgewählt, was zusammen rausgeht.
- 26.12.5: der gemeinsame Dokumenten-Viewer (skills/bh-ui-modules) zeigt die Anhänge einer Sendung.
