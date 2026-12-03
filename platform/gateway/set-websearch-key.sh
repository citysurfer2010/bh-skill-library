#!/usr/bin/env bash
# Stores the key of the web search (Tavily) in .env and restarts the MCP gateway. The key is typed in hidden and never shown.
set -euo pipefail
ENV=/srv/bh-platform/.env
read -rsp 'Tavily-Schluessel (Eingabe bleibt unsichtbar): ' key; echo
[[ $key =~ ^tvly-[A-Za-z0-9_-]{16,}$ ]] || { echo 'Das ist kein Tavily-Schluessel (beginnt mit tvly-).' >&2; exit 1; }
# Key via stdin, so it does not appear in the process list.
code=$(printf 'header = "Authorization: Bearer %s"\n' "$key" | curl -s -K - -o /dev/null -w '%{http_code}' -m 20 -H 'content-type: application/json' -d '{"query":"Wetter Berlin","max_results":1}' https://api.tavily.com/search)
[ "$code" = 200 ] || { echo "Tavily nimmt den Schluessel nicht an (Status $code). Nichts geaendert." >&2; exit 1; }
umask 077
tmp=$(mktemp "$ENV.XXXXXX")
grep -v '^BH_TAVILY_API_KEY=' "$ENV" >"$tmp" || true
printf 'BH_TAVILY_API_KEY=%s\n' "$key" >>"$tmp"
chown --reference="$ENV" "$tmp"; chmod --reference="$ENV" "$tmp"; mv "$tmp" "$ENV"
bash "$(dirname "$0")/setup-mcp-gateway.sh"
echo 'Websuche ist eingerichtet.'
