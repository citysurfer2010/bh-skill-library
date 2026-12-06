---
name: bh-faces
description: Lokaler Gesichtsindex über die Familienfotos und die iCloud-Mediathek auf der Synology (JPEG, PNG, HEIC). Grundlage für KI-Alben wie „Wie ein Kind aufgewachsen ist“. Nutzen, wenn es um Personen auf den Familienfotos oder den Stand des Index geht.
---

# Skill: BH Faces

## Zweck

Findet Gesichter auf den Fotos der Synology und legt je Gesicht einen Fingerabdruck ab, damit später nach Personen gesucht werden kann. Alles läuft auf dem eigenen Server.

Jedes Foto gehört zu einer **Quelle** (zum Beispiel `bilder` für die Alben, `icloud-<person>` für die iCloud-Mediathek einer Person). Darüber lassen sich Besitzer und Sichtbarkeit später trennen.

## Werkzeuge

| Tool | Zweck |
|---|---|
| `faces_index_step` | Ein kleiner Schritt: ein Album einlesen oder ein Bild analysieren |
| `faces_status` | Fortschritt als Zahlen, gesamt und je Quelle, dazu übersprungene Livefotos, Videos und sonstige Dateien |

Beide sind nur für die Beamer-App freigegeben.

## Betrieb

- Einrichten mit `setup/setup-faces.sh` (baut den Analyse-Container; der Build prüft, dass JPEG, PNG und HEIC lesbar sind).
- Quellen stehen in `BH_FACES_SOURCES` in der `.env` des Servers, Format `id:layout:root[:local]`, mehrere mit Komma. `layout` ist `albums` (Ordner mit Jahreszahl) oder `year-month` (`JJJJ/JJJJ-MM`). `local` ist ein Ordner auf dem Server mit Kopien der neuesten Dateien unter demselben Pfad, die dann nicht von der Synology geholt werden. Ohne Eintrag gilt nur `bilder` mit `BH_NAS_PHOTO_ROOT`. Nach einer Änderung `platform/gateway/setup-mcp-gateway.sh` ausführen.
- Den Takt gibt die Beamer-App vor (`apps/beamer/lib/face-indexer.js`).

Regeln und Grenzen: `BUSINESS_LOGIC.md`, `LIMITATIONS.md`.
