#!/usr/bin/env bash
# Freezes the iCloud download before the VPS disk runs full and lets it go on once the upload has made room.
# Pause, not stop: the Apple password lives only in the container's memory.
set -uo pipefail
free_kb=$(df --output=avail -k / | tail -1)
paused=$(docker inspect -f '{{.State.Paused}}' bh-icloud-photos 2>/dev/null) || exit 0
if [ "$free_kb" -lt $((6 * 1024 * 1024)) ] && [ "$paused" = false ]; then
  docker pause bh-icloud-photos >/dev/null && logger -t bh-icloud "Download angehalten, nur noch $((free_kb / 1024)) MB frei"
elif [ "$free_kb" -gt $((10 * 1024 * 1024)) ] && [ "$paused" = true ]; then
  docker unpause bh-icloud-photos >/dev/null && logger -t bh-icloud "Download geht weiter, $((free_kb / 1024)) MB frei"
fi

# Login watch: <inbox>/.login-needed exists while Apple wants a new login. The gateway sees only this file.
# Log lines and the status page hold names of the account and of files: they are only matched, never printed.
[ "$paused" = false ] || exit 0
flag=${BH_ICLOUD_HOST_INBOX:-/srv/icloud-photos/inbox}/.login-needed
owner=${BH_ICLOUD_OWNER_UID:-101000}
# Exit 0: the status page shows a password or code form. 3: it shows none. Anything else: not reachable.
docker exec bh-icloud-photos python3 -c 'import sys, urllib.request as u
page = u.urlopen("http://127.0.0.1:8080/status", timeout=10).read()
sys.exit(0 if b"hx-post=\"/password\"" in page or b"hx-post=\"/code\"" in page else 3)' >/dev/null 2>&1
page=$?
logs=$(docker logs --tail 5000 bh-icloud-photos 2>&1) || exit 0
failed='Authentication required|(Two-factor|Two-step) authentication is required'
worked='All (photos|videos|photos and videos) have been downloaded| Downloaded /|Great, you.re all set up'
last=$(grep -E "$failed|$worked" <<<"$logs" | tail -n 1)
if [ "$page" = 0 ] || grep -qE "$failed" <<<"$last"; then
  # install replaces whatever the download container may have put there instead of writing through it.
  [ -f "$flag" ] && [ ! -L "$flag" ] || install -m 640 -o "$owner" -g "$owner" /dev/null "$flag"
elif [ "$page" = 3 ] || [ -n "$last" ]; then
  rm -f "$flag"
fi
