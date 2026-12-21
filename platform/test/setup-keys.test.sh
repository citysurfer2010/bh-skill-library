#!/usr/bin/env bash
# Local check of platform/keys/setup-keys.sh with a stand-in for docker and throwaway folders (no container, no server).
# Root only (the script sets owners). Usage: bash platform/test/setup-keys.test.sh
set -u
R=$(cd "$(dirname "$0")/../.." && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
PASS=0; FAIL=0
ok() { echo "  ok    $1"; PASS=$((PASS + 1)); }
bad() { echo "  FEHL  $1"; FAIL=$((FAIL + 1)); }
check() { local d=$1; shift; if "$@" >/dev/null 2>&1; then ok "$d"; else bad "$d"; fi; }

mkdir -p "$T/bin" "$T/edge" "$T/apps/finance" "$T/llm"
cat >"$T/bin/docker" <<'S'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_LOG"
case "$*" in
  "exec bh-edge id -u") echo 101 ;;
  "exec bh-edge nginx -t") [ -z "${NGINX_FAIL:-}" ] || { echo "emerg in keys.inc: $BH_KEYS_EDGE_SECRET"; exit 1; } ;;
esac
S
chmod +x "$T/bin/docker"
echo '{"slug":"finance","port":3302}' >"$T/apps/finance/app.json"
echo token >"$T/llm/token"; echo secret >"$T/llm/act-as-secret"
echo 'dockremap:100000:65536' >"$T/subuid"
export PATH="$T/bin:$PATH" FAKE_LOG="$T/docker.log" BH_REPO="$R" BH_KEYS_DIR="$T/keys" BH_ENV_FILE="$T/env" BH_EDGE_APPS="$T/edge" \
  BH_APPS_DIR="$T/apps" BH_APPS_LLM_DIR="$T/llm" BH_SUBUID_FILE="$T/subuid" BH_HEALTH_TRIES=1 BH_BACKUP_BIN="$T/bh-backup"
run() { : >"$FAKE_LOG"; bash "$R/platform/keys/setup-keys.sh" >"$T/out" 2>&1; }
val() { sed -n "s/^$1=//p" "$T/env"; }

printf 'OTHER=1' >"$T/env"; chmod 600 "$T/env" # no newline at the end
check "erster Lauf" run
check ".env: drei Schluessel mit je 64 Hex, alte Zeile heil" bash -c "grep -qx OTHER=1 '$T/env' && [ \$(grep -cE '^BH_KEYS_(KEY|BROWSER_KEY|EDGE_SECRET)=[0-9a-f]{64}\$' '$T/env') = 3 ]"
check ".env bleibt 600" test "$(stat -c %a "$T/env")" = 600
check "keys.inc: nur nginx liest (400, Besitzer 100101)" test "$(stat -c '%a %u' "$T/edge/keys.inc")" = "400 100101"
check "keys.inc setzt das Geheimnis" grep -q "X-Edge-Secret $(val BH_KEYS_EDGE_SECRET);" "$T/edge/keys.inc"
check "Datenordner 700 des Container-Nutzers" test "$(stat -c '%a %u' "$T/keys/data")" = "700 101000"
check "Container haertet ab" bash -c "grep '^run -d' '$FAKE_LOG' | grep -q -- '--read-only .*--cap-drop ALL .*no-new-privileges .*--memory 256m .*--cpus 0.3 '"
check "Finanz-Port aus app.json" grep -q "BH_FINANCE_URL=http://bh-apps:3302" "$FAKE_LOG"
check "nur zwei Dateien aus dem LLM-Ordner" bash -c "! grep '^run -d' '$FAKE_LOG' | grep -q -- '-v $T/llm:'"
check "Kachel angelegt" grep -q "register-app.js add Keys /keys/" "$FAKE_LOG"
check "keine Geheimnisse in Ausgabe oder Aufrufen" bash -c "! grep -qE '[0-9a-f]{64}' '$T/out' '$FAKE_LOG'"

check "Sicherungsskript eingespielt" cmp -s "$R/platform/host/bh-backup.sh" "$T/bh-backup"
check "keine Zwischendateien neben keys.inc" test "$(ls "$T/edge")" = keys.inc

before=$(sha256sum "$T/env"); inc=$(cat "$T/edge/keys.inc")
check "zweiter Lauf" run
check "wiederholbar: .env unveraendert" test "$(sha256sum "$T/env")" = "$before"

sed -i "s/^BH_KEYS_EDGE_SECRET=.*/BH_KEYS_EDGE_SECRET=$(printf 'a%.0s' $(seq 64))/" "$T/env"
NGINX_FAIL=1 run; rc=$?
check "nginx-Fehler: Abbruch" test "$rc" != 0
check "nginx-Fehler: alter Stand zurueck, kein Reload" bash -c "[ \"\$(cat '$T/edge/keys.inc')\" = \"\$1\" ] && ! grep -q 'nginx -s reload' '$FAKE_LOG'" _ "$inc"
check "nginx-Fehler: Geheimnis nicht in der Ausgabe" bash -c "! grep -qE '[0-9a-f]{64}' '$T/out'"

printf '#!/bin/sh\nexit 1\n' >"$T/bin/chmod"; sed -i 's/^exit 1$/case "$1" in 400) exit 1;; esac; exec \/bin\/chmod "$@"/' "$T/bin/chmod"; /bin/chmod +x "$T/bin/chmod"
run; rc=$?; rm -f "$T/bin/chmod"
check "Abbruch beim Schreiben: alter Eingang unveraendert" bash -c "[ $rc != 0 ] && [ \"\$(cat '$T/edge/keys.inc')\" = \"\$1\" ] && [ \"\$(ls '$T/edge')\" = keys.inc ]" _ "$inc"

touch "$T/keys/data/app.db"; sed -i '/^BH_KEYS_KEY=/d' "$T/env"; before=$(sha256sum "$T/env")
run; rc=$?
check "Datenbank ohne Schluessel: Abbruch mit Meldung" bash -c "[ $rc != 0 ] && grep -q 'schon eine Datenbank' '$T/out'"
check "Datenbank ohne Schluessel: nichts erzeugt" test "$(sha256sum "$T/env")" = "$before"
echo 'BH_KEYS_KEY=' >>"$T/env"; before=$(sha256sum "$T/env")
run; rc=$?
check "leere Zeile: Abbruch, .env unveraendert" bash -c "[ $rc != 0 ] && [ \"$(sha256sum "$T/env")\" = \"$before\" ] && ! grep -q '^run' '$FAKE_LOG'"

echo "$PASS ok, $FAIL Fehler"; [ "$FAIL" = 0 ]
