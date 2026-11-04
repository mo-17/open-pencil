#!/usr/bin/env bash
# Run interactively as the server administrator after reviewing this release.
set -Eeuo pipefail
umask 077
if [[ $(id -u) != 0 ]]; then
  echo 'Activation requires the server administrator (sudo); no configuration changed.' >&2
  exit 1
fi
stage=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
base=/home/deploy/openpencil-marketplace
accounts="$base/accounts"
release=20261027-email-smtp-admin
web=/var/www/openpencil-marketplace
tls=/etc/nginx/conf.d/chatai-deep-tls.conf
snippet=/etc/nginx/snippets/openpencil-marketplace-accounts.conf
unit=/etc/systemd/system/openpencil-marketplace-accounts.service
bun="$base/current/bun"
(cd "$stage" && sha256sum --check --status SHA256SUMS)
test -x "$bun"
test -L "$web/current"
test -f "$tls"
test -d "$stage/web/account"
test -d "$stage/web/admin"
if [[ -e "$web/releases/$release" ]]; then
  echo 'Static release already exists. Review its contents instead of overwriting it.' >&2
  exit 1
fi
backup="$base/accounts-activation-backups/$(date -u +%Y%m%dT%H%M%SZ)"
install -d -m 0700 "$backup"
cp -a "$tls" "$backup/tls.conf"
for item in "$snippet" "$unit"; do
  if [[ -e "$item" ]]; then cp -a "$item" "$backup/$(basename "$item")"; fi
done
readlink "$web/current" > "$backup/web-current"
install -d -o deploy -g deploy -m 0700 "$accounts" "$accounts/data" "$accounts/releases" "$accounts/releases/$release"
install -o deploy -g deploy -m 0600 "$stage/accounts.js" "$accounts/releases/$release/accounts.js"
if [[ ! -e "$accounts/config.json" ]]; then
  install -o deploy -g deploy -m 0600 "$stage/deploy/config.example.json" "$accounts/config.json"
fi
if [[ ! -e "$accounts/accounts.env" ]]; then
  task_secret=$(openssl rand -hex 32)
  printf 'OPENPENCIL_MARKET_ACCOUNT_SECRET=%s\n' "$task_secret" > "$accounts/accounts.env"
  unset task_secret
  chown deploy:deploy "$accounts/accounts.env"
  chmod 0600 "$accounts/accounts.env"
fi
if [[ -L "$accounts/current" ]]; then readlink "$accounts/current" > "$backup/accounts-current"; fi
ln -s "releases/$release" "$accounts/.current-$$"
mv -Tf "$accounts/.current-$$" "$accounts/current"
runuser -u deploy -- /bin/bash -c 'set -a; source "$1"; set +a; exec "$2" "$3" migrate "$4"' accounts-migrate \
  "$accounts/accounts.env" "$bun" "$accounts/current/accounts.js" "$accounts/config.json"
if ! runuser -u deploy -- "$bun" -e 'import {Database} from "bun:sqlite"; const db=new Database(process.argv[1],{readonly:true}); const row=db.query("SELECT COUNT(*) AS count FROM marketplace_account_administrators").get(); db.close(); process.exit(row.count > 0 ? 0 : 1)' "$accounts/data/accounts.sqlite"; then
  runuser -u deploy -- /bin/bash -c 'set -a; source "$1"; set +a; exec python3 "$2" "$3" "$4" "$5"' accounts-bootstrap \
    "$accounts/accounts.env" "$stage/deploy/bootstrap-admin.py" "$bun" "$accounts/current/accounts.js" "$accounts/config.json"
fi
install -m 0644 "$stage/deploy/openpencil-marketplace-accounts.service" "$unit"
systemctl daemon-reload
systemctl enable --now openpencil-marketplace-accounts.service
systemctl restart openpencil-marketplace-accounts.service
curl --fail --silent --retry 5 --retry-connrefused --retry-delay 1 http://127.0.0.1:43123/marketplace/api/accounts/health > "$backup/service-health.json"
install -m 0644 "$stage/deploy/openpencil-marketplace-accounts.conf" "$snippet"
python3 - "$tls" <<'PY'
import pathlib
import sys
path = pathlib.Path(sys.argv[1])
text = path.read_text()
anchor = '    include /etc/nginx/snippets/openpencil-marketplace-web.conf;'
line = '    include /etc/nginx/snippets/openpencil-marketplace-accounts.conf;'
if text.count(line) == 0:
    if text.count(anchor) != 1:
        raise SystemExit('Expected exactly one marketplace TLS include; manual review required.')
    path.write_text(text.replace(anchor, anchor + '\n' + line))
elif text.count(line) != 1:
    raise SystemExit('Duplicate account includes; manual review required.')
PY
if ! nginx -t; then
  cp -a "$backup/tls.conf" "$tls"
  echo "Nginx validation failed; the TLS config was restored. Review $backup before retrying." >&2
  exit 1
fi
install -d -o deploy -g deploy -m 0755 "$web/releases/$release"
cp -a "$(readlink -f "$web/current")/." "$web/releases/$release/"
cp -a "$stage/web/." "$web/releases/$release/"
chown -R deploy:deploy "$web/releases/$release"
find "$web/releases/$release" -type d -exec chmod 0755 {} +
find "$web/releases/$release" -type f -exec chmod 0644 {} +
systemctl reload nginx
ln -s "releases/$release" "$web/.account-current-$$"
mv -Tf "$web/.account-current-$$" "$web/current"
echo 'Activated: https://kushui.shop/marketplace/admin/'
echo 'Sign in with the administrator you created, then configure SMTP and send a test email.'
echo "Rollback reference: $backup"
