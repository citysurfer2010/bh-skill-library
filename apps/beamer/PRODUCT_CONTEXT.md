# Beamer: Produktkontext und Entscheidungen

> Das **Warum**: UX-Prinzipien, Fachregeln, Lessons Learned.
> Das Wie steht in DEVELOPMENT.md, was fehlt in LIMITATIONS.md.

## 1. Produktvision
Den Samsung-Beamer im Wohnzimmer ohne Fernbedienung und Terminal bedienen: Stimmungsvideos, Radio, YouTube, Text, Webseiten, Apps.

## 2. Zielgruppe
Alle angemeldeten BH-Nutzer (Familie, 2–3 Personen); keine Admin-Funktionen.

## 3. UX-Prinzipien
Ein Klick bis zum Bild. Jede Aktion zeigt sofort ihren Zustand (Lädt, Toast, aktive Kachel). Am Handy nutzbar wie eine Fernbedienung.

## 4. Fachregeln
Der Browser schickt nur Kennungen; Videos und Sender stehen in `lib/catalog.js`. Ausschalten nur über `/api/power`, nie als Taste.

## 5. Integrationen
Nur das zentrale MCP-Gateway (Server `beamer`, Skill `bh-beamer`, Token `app/bh-apps`). Dieselben Werkzeuge nutzt opencode.

## 6. Architektur-Entscheidungen
_(Nur Entscheidungen mit Auswirkung auf das Produkt.)_

## 7. Lessons Learned
Noch keine.

## 8. Bewusst nicht umgesetzt
Freie Stream-Adressen in der Radio-Liste (nur Katalog).

## 9. Kontext je Modul
_(Geschäftslogik, Konstanten, Quellen je Modul.)_

### Fotos sortieren (`/beamer/photos/topics`, nur Admin)
Berufliche Bilder und Dokumente sollen nicht in Familienschauen laufen (Matti 26.12.2026). Die Erkennung liegt im Skill `bh-faces`; die Seite zeigt die Ansichten Beruflich, Dokumente, Unsicher und Privat und lässt umstellen. In „Privat“ stehen Bilder ohne Gesicht mit dem höchsten Arbeitswert vorn, damit übersehene Arbeitsbilder gefunden werden. Während eine Änderung läuft, ist nichts anklickbar; danach bleibt man an derselben Stelle. „Alle auf dieser Seite wählen“ und „Groß ansehen“ ersetzen am Handy Umschalt-Klick und genaues Hinschauen. Die App speichert dazu nichts selbst. HTML-Seiten gibt es nur über ihre Route, nie als statische Datei.

### Personen (`/beamer/people`, nur Admin)
Personen einmal benennen, dann nur noch kurze Ja/Nein-Reihen, zuerst dort, wo eine Antwort die meisten Gesichter klärt. Jede Änderung ist zurücknehmbar, Löschen wird bestätigt. Gäste werden nie beschriftet, ihre Gruppen kann man überspringen. Solange weniger als zwei Personen benannt sind, rät die Seite, zuerst alle Kinder zu benennen; das Geburtsjahr ist freiwillig. Entwürfe und Personen-Nummern verlassen den Server nicht über die Liste der Schauen. „Film erstellen“ wählt Personen, Zeitraum, Titel und Musik und startet oder speichert. Die App speichert dazu nichts selbst; Gesichter, Namen und Regeln liegen in den Skills `bh-faces` und `bh-nas`.

## 10. Changelog der Produkt-Entscheidungen
| Datum | Was | Warum |
|-------|-----|-------|
|       |     |       |
