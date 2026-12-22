# BH Keys: Produktkontext und Entscheidungen

> Das **Warum**: UX-Prinzipien, Fachregeln, Lessons Learned.
> Das Wie steht in DEVELOPMENT.md, was fehlt in LIMITATIONS.md.

## 1. Produktvision
Ein kleiner Passwort-Tresor für die Portale rund um die Wohnungen, damit die Plattform sich dort selbst anmelden und Unterlagen holen kann. Ein Eintrag kann eine Bank sein (nur ansehen).

## 2. Zielgruppe
Die Familie. Jede Person nur für sich; Admins haben keine Sonderrechte.

## 3. UX-Prinzipien
Geheimnisse bleiben verdeckt, bis man sie antippt. Automatik ist aus, bis man sie einschaltet.

## 4. Fachregeln
Siehe `BUSINESS_LOGIC.md`. Ein Verwalterwechsel löscht nichts: das alte Portal bleibt mit Ende-Datum.

## 5. Integrationen
Finanzen (Wohnungsliste), MCP-Gateway (`browser_login`).

## 6. Architektur-Entscheidungen
Vorbild ist ein Schlüsseltresor, aber klein und nur mit den BH-Bausteinen. Kein Import aus Dateien, nur das Formular.

## 7. Lessons Learned
Noch keine.

## 8. Bewusst nicht umgesetzt
Teilen von Einträgen, Admin-Zugriff, Passwörter in Schnittstellen oder Werkzeugen.

## 9. Kontext je Modul
Siehe `BUSINESS_LOGIC.md`.

## 10. Changelog der Produkt-Entscheidungen
| Datum | Was | Warum |
|-------|-----|-------|
| 21.12.2026 | Eigener Container; ein gesendeter Versuch ohne Erfolg sperrt; weitere Adressen erst nach Klick | Ergebnis der Sicherheitsprüfung: Portalkonten und Passwörter schützen |
| 21.12.2026 | Erste Version 26.12.1 | Zugänge hinterlegen, automatisch anmelden |
| 22.12.2026 | 26.12.3: „Eine Anmeldung erlauben“ je Bank-Anmeldung, fester Bank-Schalter, Sperre nach zweimal nicht bestätigt | Sicherheitsprüfung: keine App meldet sich ohne den Besitzer bei einer Bank an |
| 22.12.2026 | 26.12.2: Schalter „Bank (nur ansehen)“ | Daueraufträge lesen; jede Anmeldung bestätigt die Person in der Banking-App |
