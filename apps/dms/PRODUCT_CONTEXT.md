# DMS: Produktkontext und Entscheidungen

> Das **Warum**: UX-Prinzipien, Fachregeln, Lessons Learned.
> Das Wie steht in DEVELOPMENT.md, was fehlt in LIMITATIONS.md.

## 1. Produktvision
Alle Dokumente der Familie an einer Stelle erfasst, wie in einem DMS (Vorbild d.velop): Jedes Dokument hat eine feste Nummer
(D000001), Metadaten und einen Link auf die Datei in Google Drive. Die Datei selbst bleibt in Drive und wird im Panel direkt angezeigt.
Neue Dateien kommen über einen einzigen Ordner „DMS Eingang“; das DMS liest sie, ordnet sie ein und verschiebt sie an den richtigen Ort.

## 2. Zielgruppe
Admins der Plattform (Familie). Andere Nutzer sehen „Kein Zugang“.

## 3. UX-Prinzipien
- Die Datei sehen, ohne die App zu verlassen (Drive-Vorschau im Panel).
- Was das Modell nicht sicher erkannt hat, ist gelb markiert („bitte prüfen“); jedes Feld speichert beim Verlassen.
- Unklares bleibt nicht liegen, sondern steht unter „Zu prüfen“ mit Grund; nach dem Korrigieren „Ablegen“.

## 4. Fachregeln
- Metadaten: Hauptkategorie, Unterkategorie, Dokumentart, Titel, Datum, Absender, Kreditor (Kontakt C000001 aus der Kontakte-App),
  Immobilie, Person, Vertrag (V000001 aus der Finanz-App), Vertrags-/Kundennummer, Rechnungsnummer, Brutto, Netto, Steuer, Steuersatz,
  Lohnanteil (§ 35a EStG), fällig am, Eingangskanal, Dateigröße, Drive-Link.
- Kategorien sind Daten (Tabelle `categories`), keine Code-Liste. Die Unterkategorien unter „Immobilien“ sind die Ablage-Arten
  im Immobilienordner, gleiche Schlüssel wie in Zottel (`lib/property-folder.js`).
- Ablage: Immobilien-Dokumente in den Ordner der Immobilie (Regeln aus `skills/bh-google-workspace/BUSINESS_LOGIC.md`,
  „Immobilienordner in Drive“), alles andere nach „DMS Ablage/<Hauptkategorie>/<Jahr>“. Dateiname `JJMMTT_Absender_Art Nummer_Objekt.pdf`.
- Fotos (auch iPhone-HEIC) werden als PDF abgelegt, das Foto kommt nach „DMS Eingang/Originalfotos“.
- Rechnungen und Mahnungen gehen zusätzlich an die Finanzen (Zahlungen); die Finanzen entscheiden selbst, ob noch zu zahlen ist.
- Kreditor: Treffer über IBAN oder Namen in der Kontakte-App; fehlt er, legt „Als Kreditor anlegen“ ihn dort an.
- Nie löschen: das DMS verschiebt und benennt um, mehr nicht.

## 5. Integrationen
- Google Drive über das MCP-Gateway, immer im Namen der Person (lesen, Text mit OCR, umbenennen, verschieben, Ordner anlegen).
- LLM-Gateway (`tier:balanced`) für die Metadaten.
- Kontakte-App (`/api/external/contacts`) und Finanz-App (`/api/external/payments`, `/api/external/contracts`) mit act-as.
- Immobilien-Wurzelordner: beim ersten Speichern aus Zottels `drive-places.json` (nur auf dem Server).

## 6. Architektur-Entscheidungen
- Ein gemeinsamer Eingang für alle Dokumente (Matti, 21.12.2026): der frühere Ordner „Rechnungen Eingang“ heißt „DMS Eingang“,
  Zottel überwacht ihn nicht mehr (Zottel prüft weiter Gmail auf Rechnungen).
- Eigene App statt Teil der Finanz-App (Matti, 21.12.2026): Kontakte, DMS und Verträge (in den Finanzen) getrennt.

## 7. Lessons Learned
_(noch keine)_

## 8. Bewusst nicht umgesetzt
- Kein eigener Dateispeicher: Drive bleibt die Ablage, das DMS hält nur Metadaten und Links.

## 9. Kontext je Modul
- `lib/intake.js` Eingang · `lib/extract.js` Lesen · `lib/filing.js` und `lib/property-folders.js` Ablage · `lib/documents.js` Daten · `lib/apps.js` andere Apps.

## 10. Changelog der Produkt-Entscheidungen
| Datum | Was | Warum |
|-------|-----|-------|
| 21.12.2026 | App angelegt: Eingang, Metadaten, Ablage, Kreditor, Vertrag, Zahlung | Mattis Auftrag: alle Dokumente erfassen, mit Link in Drive |
