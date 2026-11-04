#!/usr/bin/env bash
# Reviewed in-place upgrade of the existing account service; SMTP secrets stay on the server.
set -Eeuo pipefail
umask 077
if [[ $(id -u) != 0 ]]; then
  echo 'The server administrator must run this upgrade with sudo.' >&2
  exit 1
fi
stage=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
base=/home/deploy/openpencil-marketplace
accounts="$base/accounts"
web=/var/www/openpencil-marketplace
release=20261027-admin-directory
bun="$base/current/bun"
(cd "$stage" && sha256sum --check --status SHA256SUMS)
test -L "$accounts/current"
test -L "$web/current"
test -f "$accounts/data/accounts.sqlite"
test ! -e "$accounts/releases/$release"
test ! -e "$web/releases/$release"
python3 - "$accounts/config.json" "$accounts/data/accounts.sqlite" <<'PY'
import json,sys
if json.load(open(sys.argv[1]))['databasePath'] != sys.argv[2]:
    raise SystemExit('Database path differs from this host configuration; manual review required.')
PY
backup="$accounts/backups/$(date -u +%Y%m%dT%H%M%SZ)-directory"
install -d -o deploy -g deploy -m 0700 "$accounts/backups" "$backup" "$accounts/releases/$release"
install -o deploy -g deploy -m 0600 "$stage/accounts.js" "$accounts/releases/$release/accounts.js"
readlink "$accounts/current" > "$backup/accounts-current"
readlink "$web/current" > "$backup/web-current"
install -d -o deploy -g deploy -m 0755 "$web/releases/$release"
cp -a "$(readlink -f "$web/current")/." "$web/releases/$release/"
cp -a "$stage/web/." "$web/releases/$release/"
chown -R deploy:deploy "$web/releases/$release"
find "$web/releases/$release" -type d -exec chmod 0755 {} +
find "$web/releases/$release" -type f -exec chmod 0644 {} +
phase=before-start
rollback_before_start() {
  local failure=$?
  trap - ERR
  if [[ "$phase" == before-start && -f "$backup/accounts.sqlite" ]]; then
    rm -f "$accounts/data/accounts.sqlite-wal" "$accounts/data/accounts.sqlite-shm"
    install -o deploy -g deploy -m 0600 "$backup/accounts.sqlite" "$accounts/data/accounts.sqlite"
    ln -s "$(cat "$backup/accounts-current")" "$accounts/.rollback-$$"
    mv -Tf "$accounts/.rollback-$$" "$accounts/current"
    systemctl start openpencil-marketplace-accounts.service || true
    echo 'Upgrade stopped before accepting requests; the original database and service were restored.' >&2
  else
    echo "Upgrade requires operator review. Database backup: $backup. Do not restore an old database after new requests." >&2
  fi
  exit "$failure"
}
trap rollback_before_start ERR
systemctl stop openpencil-marketplace-accounts.service
runuser -u deploy -- python3 - "$accounts/data/accounts.sqlite" "$backup/accounts.sqlite" <<'PY'
import os,sqlite3,sys
source=sqlite3.connect(sys.argv[1]);target=sqlite3.connect(sys.argv[2]);source.backup(target);target.close();source.close();os.chmod(sys.argv[2],0o600)
PY
runuser -u deploy -- /bin/bash -c 'set -a; source "$1"; set +a; exec "$2" "$3" migrate "$4"' accounts-upgrade \
  "$accounts/accounts.env" "$bun" "$stage/accounts.js" "$accounts/config.json"
python3 - "$backup/accounts.sqlite" "$accounts/data/accounts.sqlite" <<'PY'
import hashlib,sqlite3,sys
def retained(path):
    connection=sqlite3.connect('file:'+path+'?mode=ro',uri=True)
    identities=[connection.execute('SELECT * FROM '+table+' ORDER BY id').fetchall() for table in ('user','account','session','verification')]
    roles=connection.execute('SELECT userId FROM marketplace_account_administrators ORDER BY userId').fetchall()
    smtp=connection.execute('SELECT revision,encrypted FROM marketplace_smtp_settings ORDER BY id').fetchall()
    connection.close()
    return hashlib.sha256(repr((identities,roles,smtp)).encode()).digest()
if retained(sys.argv[1]) != retained(sys.argv[2]):
    raise SystemExit('Identity, administrator or SMTP state changed unexpectedly; aborting upgrade.')
PY
ln -s "releases/$release" "$accounts/.current-$$"
mv -Tf "$accounts/.current-$$" "$accounts/current"
phase=started
systemctl start openpencil-marketplace-accounts.service
curl --fail --silent --retry 5 --retry-connrefused --retry-delay 1 http://127.0.0.1:43123/marketplace/api/accounts/health > "$backup/health.json"
ln -s "releases/$release" "$web/.directory-current-$$"
mv -Tf "$web/.directory-current-$$" "$web/current"
trap - ERR
echo 'Updated: https://kushui.shop/marketplace/admin/#users'
echo 'Verification records: https://kushui.shop/marketplace/admin/#verifications'
echo "Protected backup: $backup"
