#!/usr/bin/env bash
# Loads the list of place names for the picture shows (GeoNames, CC BY 4.0). Generic data; nothing about the family is sent.
set -euo pipefail
OUT=${1:-/srv/mcp-gateway/family/places.tsv}; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
curl -fsSL -m 120 https://download.geonames.org/export/dump/cities1000.zip -o "$T/c.zip"
python3 -I - "$T/c.zip" "$OUT.new" <<'PY'
import io, sys, zipfile
n = 0
with zipfile.ZipFile(sys.argv[1]) as z, z.open('cities1000.txt') as f, open(sys.argv[2], 'w', encoding='utf-8') as out:
    for line in io.TextIOWrapper(f, encoding='utf-8'):
        c = line.rstrip('\n').split('\t')
        if c[7] == 'PPLX': continue  # a district: the town says more
        out.write('\t'.join((c[1], c[4], c[5], c[8], c[14])) + '\n'); n += 1
assert n > 100000, 'list is too short'
print(f'{n} Orte')
PY
chown --reference="$(dirname "$OUT")" "$OUT.new"; chmod 600 "$OUT.new"; mv -f "$OUT.new" "$OUT"
