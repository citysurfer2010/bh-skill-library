#!/usr/bin/env bash
# Loads the music of the memory films (list: server/music.json, CC BY 4.0, artist and title are shown on screen).
# Every original is checked against its checksum, then shortened to at most 250 s. Nothing about the family is sent.
set -euo pipefail
OUT=${1:-/srv/mcp-gateway/family/music}
HERE=$(dirname "$(readlink -f "$0")")
LIST=$HERE/../server/music.json
install -d -m 700 "$OUT"; chown --reference="$(dirname "$OUT")" "$OUT"
MAX_S=250
jq -r '.[] | [.file, .sha256, .url] | @tsv' "$LIST" | while IFS=$'\t' read -r file sum url; do
  # The mark names the original this file was made from; the stored file itself may be shortened.
  [ -f "$OUT/$file" ] && [ "$(cat "$OUT/$file.sum" 2>/dev/null)" = "$sum:$MAX_S" ] && continue
  curl -fsSL -m 600 "$url" -o "$OUT/$file.new"
  echo "$sum  $OUT/$file.new" | sha256sum -c --quiet - || { rm -f "$OUT/$file.new"; echo "Pruefsumme falsch: $file" >&2; exit 1; }
  python3 -I "$HERE/trim-mp3.py" "$OUT/$file.new" "$OUT/$file.cut" "$MAX_S"
  rm -f "$OUT/$file.new"; echo "$sum:$MAX_S" > "$OUT/$file.sum"
  chown --reference="$OUT" "$OUT/$file.cut" "$OUT/$file.sum"; chmod 600 "$OUT/$file.cut" "$OUT/$file.sum"; mv -f "$OUT/$file.cut" "$OUT/$file"
done
echo "Musik liegt in $OUT"
