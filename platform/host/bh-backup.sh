#!/usr/bin/env bash
# Nightly backup of the BH platform data (21.12.2026). Root on the VPS; installed as /usr/local/sbin/bh-backup.
# SQLite databases are copied with the SQLite backup API inside their container (consistent while the app runs),
# checked with PRAGMA integrity_check, then packed together with the config folders, compressed and encrypted
# (gpg AES256, key file below; without the key the archive is useless). Keeps KEEP_DAYS archives.
# Restore: gpg -d --batch --passphrase-file "$KEY" <archive> | zstd -d | tar -x -C <dir>
set -euo pipefail
DEST=${BH_BACKUP_DIR:-/srv/bh-backup}
KEY=${BH_BACKUP_KEY:-/root/.config/bh-backup/key}
KEEP_DAYS=${BH_BACKUP_KEEP_DAYS:-14}
FOLDERS=(/srv/mcp-gateway /srv/llm-gateway/config /srv/edge/conf /srv/bh-platform /srv/bh-amazon/state /srv/bh-terminal/data /srv/bh-auth/data/avatars /srv/bh-apps/properties/data/letters)
stamp=$(date -u +%Y-%m-%dT%H%MZ)
work=$(mktemp -d "$DEST/.work-XXXXXX" 2>/dev/null || { mkdir -p "$DEST"; chmod 700 "$DEST"; mktemp -d "$DEST/.work-XXXXXX"; })
trap 'rm -rf "$work"' EXIT
mkdir -p "$(dirname "$KEY")"; chmod 700 "$(dirname "$KEY")"
[ -s "$KEY" ] || { umask 077; head -c 48 /dev/urandom | base64 -w0 > "$KEY"; }

# $1 container, $2 database path inside, $3 temp path inside (same volume), $4 host path of $3, $5 name in the archive
snap() {
  docker exec -u node "$1" node -e '
    const { DatabaseSync, backup } = require("node:sqlite");
    const [src, dst] = process.argv.slice(1);
    (async () => {
      require("fs").rmSync(dst, { force: true });
      const db = new DatabaseSync(src, { readOnly: true }); await backup(db, dst); db.close();
      const ok = new DatabaseSync(dst, { readOnly: true }).prepare("PRAGMA integrity_check").get();
      if (Object.values(ok)[0] !== "ok") { console.error("integrity_check failed: " + src); process.exit(2); }
    })().catch((e) => { console.error(e.message); process.exit(1); });' "$2" "$3" || return 1 # set -e is off inside „snap || …“
  mkdir -p "$work/db"; mv "$4" "$work/db/$5"
}

failed=()
for dir in /srv/bh-apps/*/; do
  app=$(basename "$dir")
  [ -f "$dir/data/app.db" ] || continue
  snap bh-apps "/apps/$app/data/app.db" "/apps/$app/data/.nightly-backup.db" "$dir/data/.nightly-backup.db" "$app.db" || failed+=("$app")
done
# BH Keys runs in its own container with its own data folder (platform/keys/setup-keys.sh); its key is in /srv/bh-platform/.env.
if [ -f /srv/bh-keys/data/app.db ]; then
  snap bh-keys /data/app.db /data/.nightly-backup.db /srv/bh-keys/data/.nightly-backup.db keys.db || failed+=(keys)
fi
snap bh-auth /data/auth.db /data/.nightly-backup.db /srv/bh-auth/data/.nightly-backup.db auth.db || failed+=(auth)

present=(); for f in "${FOLDERS[@]}"; do [ -e "$f" ] && present+=("${f#/}"); done
out="$DEST/bh-backup-$stamp.tar.zst.gpg"
# Film clips and music can be built again at any time, they would only fill the archives.
tar -C / --exclude=srv/mcp-gateway/family/film-cache --exclude=srv/mcp-gateway/family/music -cf - "${present[@]}" -C "$work" db \
  | zstd -q -T0 -10 \
  | gpg --batch --yes --quiet --symmetric --cipher-algo AES256 --passphrase-file "$KEY" -o "$out.part"
mv "$out.part" "$out"; chmod 600 "$out"
find "$DEST" -maxdepth 1 -name 'bh-backup-*.tar.zst.gpg' -mtime +"$KEEP_DAYS" -delete

size=$(stat -c %s "$out")
status=$([ ${#failed[@]} -eq 0 ] && echo ok || echo partial)
printf '{"at":"%s","status":"%s","file":"%s","bytes":%s,"failed":"%s"}\n' "$stamp" "$status" "$(basename "$out")" "$size" "${failed[*]:-}" > "$DEST/last.json"
echo "bh-backup $status: $(basename "$out") ($((size / 1024 / 1024)) MB)${failed:+, fehlgeschlagen: ${failed[*]}}"
[ "$status" = ok ]
