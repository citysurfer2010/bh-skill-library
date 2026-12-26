#!/usr/bin/env bash
# Optional, on the Mac: tells BH which faces Apple Photos keeps together (also unnamed persons). Reads the library
# only and writes one JSON file without any picture next to the iCloud copies on the Synology.
# Needs the share mounted by mac-icloud-photos.sh, and full disk access for the terminal (System settings, privacy).
set -euo pipefail

SHARE=photo; TARGET=iCloud-Matti; MOUNT="/Volumes/$SHARE"; OUT="$MOUNT/$TARGET/apple-people.json"

OSXPHOTOS=0.78.3 # the version whose source was checked

die() { echo "Abbruch: $*" >&2; exit 1; }
[ "$(uname)" = Darwin ] || die "Dieses Skript läuft nur auf dem Mac."
mount | grep -q " on $MOUNT (" || die "Die Synology ist nicht verbunden (siehe mac-icloud-photos.sh)."
command -v brew >/dev/null || die "Homebrew fehlt, siehe https://brew.sh"
command -v uv >/dev/null || brew install uv

WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
cat >"$WORK/export.py" <<'PY'
import json, sys
import osxphotos

try:
    pictures = osxphotos.PhotosDB().photos(movies=False)
except Exception as error:  # no library, or macOS does not let the terminal read it
    sys.exit("Abbruch: Die Mediathek von Apple Fotos ist nicht lesbar. Bitte dem Terminal Festplattenvollzugriff geben "
             "(Systemeinstellungen, Datenschutz und Sicherheit, Festplattenvollzugriff), das Terminal neu öffnen und "
             f"noch einmal starten. ({type(error).__name__})")

faces = []
for photo in pictures:
    taken = photo.date_original
    for face in photo.face_info:
        person = face.person_info
        if face.is_pet or not person or not person.uuid or not photo.orientation:
            continue
        area = face.mwg_rs_area  # centre and size as fractions of the upright picture
        if not area.w:
            continue
        name = "" if person.name == "_UNKNOWN_" else person.name
        faces.append({"file": photo.original_filename, "taken": taken.strftime("%Y:%m:%d %H:%M:%S"),
                      "group": person.uuid, "name": name,
                      "x": round(area.x, 4), "y": round(area.y, 4), "w": round(area.w, 4)})
with open(sys.argv[1], "w", encoding="utf-8") as out:
    json.dump({"version": 1, "faces": faces}, out, ensure_ascii=False)
print(f"{len(faces)} Gesichter in {len({f['group'] for f in faces})} Gruppen, davon {len({f['group'] for f in faces if f['name']})} mit Namen.")
PY
uv run --quiet --python 3.12 --with "osxphotos==$OSXPHOTOS" python "$WORK/export.py" "$WORK/apple-people.json"
cp "$WORK/apple-people.json" "$OUT.part" && mv "$OUT.part" "$OUT"
echo "Fertig. BH liest die Datei in der nächsten Nacht."
