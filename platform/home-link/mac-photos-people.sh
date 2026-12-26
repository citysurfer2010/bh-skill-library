#!/usr/bin/env bash
# Optional, on the Mac: tells BH which faces Apple Photos keeps together (also unnamed persons). Reads the library
# only and writes one JSON file without any picture next to the iCloud copies on the Synology.
# Needs the home network and full disk access for the terminal (System settings, privacy). Installs nothing for good.
# Start: BH_NAS_IP=<address of the Synology> bash mac-photos-people.sh
set -euo pipefail

SHARE=photo; TARGET=iCloud-Matti; MOUNT="/Volumes/$SHARE"; OUT="$MOUNT/$TARGET/apple-people.json"
SPARE="$HOME/Downloads/apple-people.json"

OSXPHOTOS=0.78.3 # the version whose source was checked

die() { echo "Abbruch: $*" >&2; exit 1; }
mounted() { mount | grep -q " on $MOUNT ("; }
[ "$(uname)" = Darwin ] || die "Dieses Skript läuft nur auf dem Mac."

WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
echo "1/3 Lesewerkzeug laden (nur vorübergehend)"
UV=$(command -v uv || true)
if [ -z "$UV" ]; then
  curl -fsSL https://astral.sh/uv/install.sh | UV_INSTALL_DIR="$WORK/bin" UV_NO_MODIFY_PATH=1 sh >/dev/null 2>&1 || die "Das Lesewerkzeug ließ sich nicht laden. Ist das Internet erreichbar?"
  UV="$WORK/bin/uv"
fi
export UV_CACHE_DIR="$WORK/cache" UV_PYTHON_INSTALL_DIR="$WORK/python"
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
echo "2/3 Personen in Apple Fotos lesen (kann einige Minuten dauern)"
"$UV" run --quiet --no-project --python 3.12 --with "osxphotos==$OSXPHOTOS" python "$WORK/export.py" "$WORK/apple-people.json"

echo "3/3 Auf die Synology legen"
if ! mounted && [ -n "${BH_NAS_IP:-}" ]; then
  echo "Falls ein Fenster erscheint: mit dem Synology-Konto anmelden."
  open "smb://$BH_NAS_IP/$SHARE" || true
  for _ in $(seq 1 60); do mounted && break; sleep 2; done
fi
if mounted && [ -d "$MOUNT/$TARGET" ] && cp "$WORK/apple-people.json" "$OUT.part" && mv "$OUT.part" "$OUT"; then
  echo "Fertig. BH kann die Datei jetzt lesen."
else
  cp "$WORK/apple-people.json" "$SPARE"
  die "Die Synology ist nicht verbunden. Die Datei liegt in deinen Downloads (apple-people.json); bitte im Finder nach $SHARE/$TARGET kopieren."
fi
