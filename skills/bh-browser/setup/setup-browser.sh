#!/usr/bin/env bash
# Builds and starts the central browser worker (idempotent). Runs permanently in the background (restart unless-stopped).
# Network: its own bh-browser-net, shared only with the MCP gateway. Outgoing traffic to the internet only (the host
# firewall drops the private ranges), private addresses are also refused by the worker itself.
# Key: BH_BROWSER_TOKEN in /srv/bh-platform/.env, handed to the worker and (via the gateway env) to the MCP bridge.
# BH_KEYS_BROWSER_KEY in the same .env (64 hex): BH Keys seals login orders with it (browser_login), the worker opens
# them. Created once if missing; only the worker and apps/keys get it, never the gateway.
# Optional: BH_BROWSER_WEBHOOK_NET=1 also connects the worker to bh-apps-net, so jobs can ping apps (webhookUrl).
set -euo pipefail
LIB=/opt/bh-skill-library/skills/bh-browser; ENV=/srv/bh-platform/.env; S=/srv/bh-browser; NET=bh-browser-net
val() { sed -n "s/^$1=//p" "$ENV" | head -1; }
[ -z "$(tail -c1 "$ENV")" ] || echo >>"$ENV" # a last line without newline would swallow the new key
[ -n "$(val BH_BROWSER_TOKEN)" ] || (umask 077; echo "BH_BROWSER_TOKEN=$(openssl rand -hex 32)" >>"$ENV")
[ -n "$(val BH_KEYS_BROWSER_KEY)" ] || (umask 077; echo "BH_KEYS_BROWSER_KEY=$(openssl rand -hex 32)" >>"$ENV")
docker build -q -t bh-browser:current "$LIB/worker" >/dev/null
# Docker runs with user namespace remapping here: uid N in the container is OFFSET+N on the host (like bh-amazon).
OFFSET=$(awk -F: '$1=="dockremap"{print $2; exit}' /etc/subuid 2>/dev/null); OFFSET=${OFFSET:-0}
PW=$(( OFFSET + $(docker run --rm --entrypoint id bh-browser:current -u) ))
install -d -m 711 "$S"; install -d -m 700 -o "$PW" -g "$PW" "$S/data" "$S/run"
printf '%s' "$(val BH_BROWSER_TOKEN)" >"$S/run/token.new"; chown "$PW:$PW" "$S/run/token.new"; chmod 400 "$S/run/token.new"; mv "$S/run/token.new" "$S/run/token"
printf '%s' "$(val BH_KEYS_BROWSER_KEY)" >"$S/run/login-key.new"; chown "$PW:$PW" "$S/run/login-key.new"; chmod 400 "$S/run/login-key.new"; mv "$S/run/login-key.new" "$S/run/login-key"
docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
docker rm -f bh-browser >/dev/null 2>&1 || true
docker run -d --name bh-browser --network "$NET" --restart unless-stopped \
  --read-only --tmpfs /tmp:rw,nosuid,nodev,size=256m --shm-size 256m -e HOME=/tmp \
  --cap-drop ALL --security-opt no-new-privileges --memory 900m --memory-swap 900m --cpus 0.8 --pids-limit 512 \
  -v "$S/data:/data" -v "$S/run:/run/bh-browser:ro" bh-browser:current >/dev/null
[ "$(val BH_BROWSER_WEBHOOK_NET)" != 1 ] || docker network connect bh-apps-net bh-browser 2>/dev/null || true
# The gateway reaches the worker as http://bh-browser:3810 (BH_BROWSER_URL in its env, set by setup-mcp-gateway.sh).
docker network connect "$NET" mcp-gateway 2>/dev/null || true
for i in $(seq 1 20); do docker exec bh-browser node -e "fetch('http://127.0.0.1:3810/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null && break; sleep 1; done
echo "bh-browser laeuft"
