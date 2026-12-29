#!/usr/bin/env bash
# bh-backup.sh against a scratch tree with a stand-in for docker: what is copied, what is left out, what a failure does.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/srv/mcp-gateway/family/sub" "$T/srv/bh-auth/data" "$T/srv/bh-platform"
F=$T/srv/mcp-gateway/family
for f in faces.db faces.db-wal birthdays.db faces.db.bak places.tsv sub/x.db; do echo raw > "$F/$f"; done
cat > "$T/bin/docker" <<'D'
#!/usr/bin/env bash
src=${@: -2:1}; dst=${@: -1}
[ "$(basename "$src")" != "${FAIL:-}" ] || exit 1
case $dst in /data/*) dst=$ROOT/srv/bh-auth$dst;; *) dst=$ROOT/srv/mcp-gateway/${dst#/var/lib/mcp-gateway/};; esac
echo copy > "$dst"
D
chmod +x "$T/bin/docker"
sed -e "s#/srv/#$T/srv/#g" -e "s#srv/mcp-gateway/family/#${T#/}/srv/mcp-gateway/family/#g" -e "s#/${T#/}/${T#/}/#/${T#/}/#g" "$here/../host/bh-backup.sh" > "$T/run.sh"
go() { rm -rf "$T/out"; PATH="$T/bin:$PATH" ROOT=$T BH_BACKUP_DIR=$T/out BH_BACKUP_KEY=$T/key bash "$T/run.sh" >/dev/null; }
list() { gpg -d --batch --quiet --passphrase-file "$T/key" "$T"/out/*.gpg | zstd -dq | tar -t | sed "s#^${T#/}/##"; }
has() { grep -qx "$1" <<<"$L" || { echo "FEHLT: $1"; exit 1; }; }
not() { ! grep -qx "$1" <<<"$L" || { echo "ZU VIEL: $1"; exit 1; }; }

go; L=$(list)
for f in db/auth.db db/family-faces.db db/family-birthdays.db srv/mcp-gateway/family/{faces.db.bak,places.tsv,sub/x.db}; do has "$f"; done
for f in srv/mcp-gateway/family/{faces.db,faces.db-wal,birthdays.db}; do not "$f"; done
grep -q '"status":"ok"' "$T/out/last.json"

if FAIL=faces.db go; then echo 'Fehlgeschlagene Kopie nicht gemeldet'; exit 1; fi
L=$(list); has srv/mcp-gateway/family/faces.db; not db/family-faces.db; has db/family-birthdays.db
grep -q '"status":"partial".*family-faces' "$T/out/last.json"
[ -z "$(ls "$T"/out/*.part 2>/dev/null)" ]
echo 'bh-backup: ok'
