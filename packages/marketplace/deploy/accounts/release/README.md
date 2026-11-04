# Fixed marketplace account releases

This publisher updates the existing standalone marketplace account service and
its public static pages. It runs as `deploy` with Python 3.9 or later and the
already installed Bun. It does not change Nginx, the signed plugin catalog
service, publisher keys, classroom video storage, private environment or SMTP
credentials. A website administrator session does not grant deployment access.

The server administrator installs the command **once** using the reviewed
`setup.py`, invoked with `sudo python3 -I`. Stage it with `command.py`, `engine.py`,
`model.py`, a `tool-hashes.json` mapping those three filenames to SHA-256 hashes,
and `expected.service` containing the reviewed existing account service unit.
The setup refuses a changed unit or service drop-ins, checks root ownership,
validates sudoers with `visudo`, and installs root-owned tooling. It grants only:

```sudoers
deploy ALL=(root) NOPASSWD: /usr/bin/systemctl stop openpencil-marketplace-accounts.service, /usr/bin/systemctl start openpencil-marketplace-accounts.service
```

There are no wildcard commands, arbitrary sudo scripts, environment preservation,
unit editing or general root access. Application bundles, migrations, database
backups and static-file promotion all run as the existing deployment user.
The inspected web and account release directories must already belong to that
user; setup does not broaden directory permissions. Keep the systemd unit
root-owned and free of privileged command hooks when maintaining it.

After the one-time setup, ordinary releases use the fixed command without sudo:

```sh
openpencil-marketplace-release status
openpencil-marketplace-release check 20261027-admin-directory
openpencil-marketplace-release publish 20261027-admin-directory
```

`status` shows release IDs, schema version, health and the last credential-free
receipt. `check` validates host state, the package's hashes, free space and exact
stop/start authorization without restarting the service. `publish` serializes
updates, snapshots the verified payload, trial-runs the actual migration against
a private database copy, and checks retained users, sessions, administrator roles
and encrypted SMTP settings. Only then does it stop the account service, back up
the database, migrate, start and check readiness, and atomically switch the public
static release. Existing classroom/static files are copied into the new release.
An enabled mail configuration must remain ready. Releases targeting an old base,
schema downgrades, symlinks and concurrent releases are rejected.

Published-plugin management additionally requires the account service's
`ReadWritePaths` to include `/home/deploy/openpencil-marketplace/data`. Its
root-owned unit otherwise retains its existing identity and sandbox. The
reviewed `plugin-access.py` performs this one-time, checksum-pinned update and
refreshes the fixed release modules with scope and data-retention checks. Default
invocation is read-only; `--apply` requires root and validates the exact existing
sudo policy, backs up the unit/modules, checks health and actual service mounts,
and rolls back on failure. It does not modify sudoers or execute application
bundles as root. Ordinary releases keep using the fixed command without sudo.

Backups, snapshots, phase checkpoints and receipts remain private under
`accounts/release-state/`. A failure before startup restores the previous database
and release. After startup, restoration is permitted only when every database row
is unchanged from the post-migration snapshot. If a user or mail worker has
written anything, it preserves those changes, retains the new backend, attempts
to restart it, and records `needs-review-database-changed`. Pending/uncertain
operations block further publication until an operator reviews the saved phase
and health; do not delete `pending.json` or restore an old database blindly.
An interrupted machine or process is similarly an operator recovery case.
Backups and old releases are never automatically deleted.

Build the account and web artifacts with the existing workspace commands. Prepare
a release directory with the exact observed backend/static base IDs and schema
version, listing only the updated public files:

```sh
python3 packages/marketplace/deploy/accounts/release/prepare.py \
  --release 20261027-admin-directory \
  --base-release 20261027-email-smtp-admin \
  --base-web-release 20261027-email-smtp-admin \
  --database-version 3 \
  --bundle packages/marketplace/dist-accounts/accounts.js \
  --web packages/marketplace/web/dist \
  --web-file admin/index.html --web-file account/index.html \
  --web-file assets/admin.js --web-file assets/admin.css \
  --output scratch/accounts-release/20261027-admin-directory
```

Upload that directory privately to
`/home/deploy/openpencil-marketplace/accounts-staging/<release-id>/`, then run
`check` and `publish` as `deploy`. Every release has `release.json` with format
`openpencil.marketplace.accounts-release`, version `1`, its three release IDs,
`databaseVersion`, and a map of relative `files` paths to SHA-256 hashes. Only
`accounts.js` and supported public `web/` assets are accepted. No package-supplied
installation script is executed. A release directory is immutable once promoted;
use a new ID after a rejected attempt that already created release directories.

Acceptance tests: `python3 -B -m unittest discover -s
packages/marketplace/tests/deploy -p 'test_*.py' -v`. Also validate on an isolated
Linux service with a disposable identity database before granting production
service control. Removing the fixed sudoers file revokes routine service control;
retain account data, private configuration and backups.
