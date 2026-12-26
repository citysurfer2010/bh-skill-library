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
| `faces_status` | Fortschritt als Zahlen, gesamt und je Quelle, dazu übersprungene Livefotos, Videos und sonstige Dateien, gefundene Doppelte (`lookalikes`) und noch fehlende Hashes (`hashOpen`) |
| `faces_topic_status` | Zahlen je Art (privat, beruflich, Dokument, unsicher) und Stand des Laufs |
| `faces_topic_list`, `faces_topic_thumb` | Für die Seite „Fotos sortieren“: Bilder als Kennungen, kleine Vorschau |
| `faces_topic_set`, `faces_topic_undo` | Art umstellen (Bilder oder ganzer Tag) und zurücknehmen |

| `faces_people_list`, `faces_people_set`, `faces_people_face` | Für die Seite „Personen“: benennen, Ja/Nein, zusammenlegen, verbergen, löschen; Gesichtsausschnitte |

Die Werkzeuge `faces_*` sind nur für die Beamer-App freigegeben.

## Betrieb

- Einrichten mit `setup/setup-faces.sh` (baut den Analyse-Container; der Build prüft, dass JPEG, PNG und HEIC lesbar sind).
- Quellen stehen in `BH_FACES_SOURCES` in der `.env` des Servers, Format `id:layout:root[:local]`, mehrere mit Komma. `layout` ist `albums` (Ordner mit Jahreszahl) oder `year-month` (`JJJJ/JJJJ-MM`). `local` ist ein Ordner auf dem Server mit Kopien der neuesten Dateien unter demselben Pfad, die dann nicht von der Synology geholt werden. Ohne Eintrag gilt nur `bilder` mit `BH_NAS_PHOTO_ROOT`. Nach einer Änderung `platform/gateway/setup-mcp-gateway.sh` ausführen.
- Den Takt gibt die Beamer-App vor (`apps/beamer/lib/face-indexer.js`).
- Der Analyse-Container wandelt für die Slideshow (Skill `bh-nas`) HEIC in ein aufrechtes JPEG in Beamergröße um (`POST /jpeg`). Die Quellen-Liste (`BH_FACES_SOURCES`) teilen sich Index und Slideshow; der Parser liegt in `bh-nas/server/lib/photo-sources.js`.

Regeln und Grenzen: `BUSINESS_LOGIC.md`, `LIMITATIONS.md`.

## Modell zur Bildart

CLIP ViT-B/32 von OpenAI, Lizenz MIT, als ONNX-Export `Xenova/clip-vit-base-patch32`, Stand `6b7c523703ae26e39be4b03774966f8571c7f523`, Datei `onnx/vision_model_uint8.onnx`, SHA-256 `b95448754a6ae56964ec80c570c80bb9863787ee85f51b664abed8c0e5f22a7a`. Der Build lädt und prüft sie; sie liegt nicht im Repo. Nach einer Änderung an `topic-classes.json` die Wortvektoren mit `setup/topic-vectors.py` neu erzeugen.
