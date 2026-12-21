#!/usr/bin/env bash
# BH Keys in its own container (idempotent, repeatable). Root on the VPS only. bh-apps is not touched.
# Why not bhapp: all apps in bh-apps run as the same user; one of them could read the key and the database of BH Keys.
# Keys in /srv/bh-platform/.env (created once if missing): BH_KEYS_KEY (encrypts the stored values: with a database and
# no key the script stops, it never makes a new one), BH_KEYS_BROWSER_KEY (also used by setup-browser.sh), BH_KEYS_EDGE_SECRET.
# Run again after setup-apps.sh changed the gateway token or the act-as secret (single files are mounted).
set -euo pipefail
R=${BH_REPO:-/opt/bh-skill-library}; A=$R/apps/keys
S=${BH_KEYS_DIR:-/srv/bh-keys}; ENV=${BH_ENV_FILE:-/srv/bh-platform/.env}; EDGE=${BH_EDGE_APPS:-/srv/edge/conf/apps}
APPS=${BH_APPS_DIR:-/srv/bh-apps}; LLM=${BH_APPS_LLM_DIR:-/srv/bh-apps-llm/llm}; SUBUID=${BH_SUBUID_FILE:-/etc/subuid}
BACKUP=${BH_BACKUP_BIN:-/usr/local/sbin/bh-backup}
die() { echo "Fehler: $*" >&2; exit 1; }
val() { sed -n "s/^$1=//p" "$ENV" | head -1; }

[ -f "$ENV" ] || die "$ENV fehlt"
for f in "$LLM/token" "$LLM/act-as-secret"; do [ -s "$f" ] || die "$f fehlt (platform/apps/setup-apps.sh)"; done
[ ! -f "$APPS/keys/app.json" ] || die "BH Keys laeuft schon in bh-apps, zuerst entfernen: bhapp remove keys"
finance_port=$(jq -r .port "$APPS/finance/app.json" 2>/dev/null) || die "Finanzen nicht ausgerollt ($APPS/finance/app.json)"
[[ $finance_port =~ ^[0-9]+$ ]] || die "Kein Port in $APPS/finance/app.json"

# Check everything before anything is written.
KEYS=(BH_KEYS_KEY BH_KEYS_BROWSER_KEY BH_KEYS_EDGE_SECRET)
missing=()
for k in "${KEYS[@]}"; do
  n=$(grep -c "^$k=" "$ENV" || true)
  if [ "$n" = 0 ]; then missing+=("$k"); continue; fi
  [ "$n" = 1 ] || die "$k steht mehrfach in $ENV"
  [[ $(val "$k") =~ ^[0-9a-f]{64}$ ]] || die "$k in $ENV ist leer oder keine 64 Hex-Zeichen (nichts wurde geaendert)"
done
if [ -f "$S/data/app.db" ] && [[ " ${missing[*]} " == *" BH_KEYS_KEY "* ]]; then
  die "Es gibt schon eine Datenbank ($S/data/app.db), aber BH_KEYS_KEY fehlt in $ENV. Den alten Schluessel aus Sicherung oder Passwortmanager eintragen; ein neuer wuerde alle Eintraege unlesbar machen."
fi
for k in ${missing[@]+"${missing[@]}"}; do
  [ -z "$(tail -c1 "$ENV")" ] || echo >>"$ENV"
  echo "$k=$(openssl rand -hex 32)" >>"$ENV"
done
chmod 600 "$ENV"

OFFSET=$(awk -F: '$1=="dockremap"{print $2; exit}' "$SUBUID" 2>/dev/null || true); OFFSET=${OFFSET:-0}
U=$((OFFSET + 1000))
NGINX_UID=$((OFFSET + $(docker exec bh-edge id -u)))

install -d -m 711 "$S"; install -d -m 700 -o "$U" -g "$U" "$S/data"

# Tests first, then the image with the code inside.
B=$(mktemp -d "$S/.build.XXXXXX"); trap 'rm -rf "$B"' EXIT; chmod 755 "$B"
tar -C "$A" --exclude=./node_modules --exclude=./data --exclude=./coverage --exclude=./.test-tmp --exclude=./.env -cf - . | tar -C "$B" --no-same-owner -xf -
chown -R "$U:$U" "$B"
docker run --rm -u 1000:1000 -e HOME=/tmp -e NODE_NO_WARNINGS=1 -v "$B:/w" -w /w --entrypoint bash devbox:current -c \
  'npm install --silent --no-audit --no-fund && npm test >/tmp/t 2>&1; rc=$?; tail -3 /tmp/t; exit $rc' </dev/null || die "Tests rot, nichts ausgerollt"
docker build -q -t bh-keys:current "$A" >/dev/null

export BH_KEYS_KEY="$(val BH_KEYS_KEY)" BH_KEYS_BROWSER_KEY="$(val BH_KEYS_BROWSER_KEY)" BH_KEYS_EDGE_SECRET="$(val BH_KEYS_EDGE_SECRET)"
docker rm -f bh-keys >/dev/null 2>&1 || true
docker run -d --name bh-keys --network bh-apps-net --restart unless-stopped \
  --read-only --tmpfs /tmp:rw,nosuid,nodev,size=64m --cap-drop ALL --security-opt no-new-privileges \
  --memory 256m --memory-swap 256m --cpus 0.3 --pids-limit 128 \
  -e NODE_ENV=production -e HOST=0.0.0.0 -e PORT=3305 -e TRUST_PROXY_AUTH=1 -e DATA_DIR=/data \
  -e "BH_FINANCE_URL=http://bh-apps:$finance_port" -e BH_MCP_URL=http://mcp-gateway:18800/mcp \
  -e BH_KEYS_KEY -e BH_KEYS_BROWSER_KEY -e BH_KEYS_EDGE_SECRET \
  -v "$S/data:/data" -v "$LLM/token:/etc/devbox/llm/token:ro" -v "$LLM/act-as-secret:/etc/devbox/llm/act-as-secret:ro" \
  bh-keys:current >/dev/null
ok=""
for _ in $(seq 1 "${BH_HEALTH_TRIES:-30}"); do
  if docker exec bh-keys node -e "fetch('http://127.0.0.1:3305/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null; then ok=1; break; fi
  sleep 1
done
[ -n "$ok" ] || die "bh-keys kommt nicht hoch: docker logs bh-keys"

# Web entry: the file holds the secret, only nginx may read it. Written under a name nginx does not load, then swapped in
# one step: an unreadable or half file would stop nginx for all apps at its next start. Until the check has passed, any
# way out of the script brings the old state back.
new=$EDGE/keys.inc; old=$EDGE/keys.inc.old; next=$EDGE/keys.inc.new
rm -f "$next" "$old"; [ ! -f "$new" ] || cp -p "$new" "$old"
undo() { rm -f "$next"; if [ -f "$old" ]; then mv -f "$old" "$new"; else rm -f "$new"; fi; }
trap 'undo; rm -rf "$B"' EXIT
(umask 077; cat >"$next" <<C
location = /keys { return 302 /keys/; }
location /keys/ {
  auth_request /_auth;
  auth_request_set \$u_email \$upstream_http_x_auth_email;
  auth_request_set \$u_name \$upstream_http_x_auth_name;
  auth_request_set \$u_role \$upstream_http_x_auth_role;
  error_page 401 = @login;
  set \$app http://bh-keys:3305;
  rewrite ^/keys/(.*)\$ /\$1 break;
  proxy_pass \$app;
  proxy_set_header Host \$host;
  proxy_set_header Cookie "";
  proxy_set_header X-Edge-Secret $BH_KEYS_EDGE_SECRET;
  proxy_set_header X-User-Email \$u_email;
  proxy_set_header X-User-Name \$u_name;
  proxy_set_header X-User-Role \$u_role;
  proxy_set_header X-Forwarded-Proto https;
  client_max_body_size 1m;
}
C
)
chown "$NGINX_UID:$NGINX_UID" "$next"; chmod 400 "$next"; mv -f "$next" "$new"
if ! check=$(docker exec bh-edge nginx -t 2>&1); then
  echo "${check//$BH_KEYS_EDGE_SECRET/***}" >&2
  die "nginx-Pruefung fehlgeschlagen, alter Stand wiederhergestellt"
fi
trap 'rm -rf "$B"' EXIT; rm -f "$old"
docker exec bh-edge nginx -s reload >/dev/null

# Tile in the app overview, like every app.
docker exec bh-auth node bin/register-app.js add "Keys" "/keys/" "Zugänge zu Portalen" </dev/null

# The nightly backup runs from an installed copy: an old one would leave out the vault and still say ok.
cmp -s "$R/platform/host/bh-backup.sh" "$BACKUP" || install -m 755 "$R/platform/host/bh-backup.sh" "$BACKUP"
echo "bh-keys laeuft: /keys/"
