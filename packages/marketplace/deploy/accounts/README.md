# Independent accounts and SMTP administration

This is the original marketplace at `https://kushui.shop/marketplace/`. Its email
accounts are separate from Sites ChatGPT SSO and the other application's `/login`.
The administrator page is `/marketplace/admin/`. The public catalog remains
anonymous, and the existing publisher signature, ownership, review and signing
contracts remain authoritative. An email account never grants publication rights.

Build and check from the workspace root:

```sh
bun run marketplace:build:accounts
bun run marketplace:build:web
bun test --tsconfig-override ./tsconfig.tests.json packages/marketplace/tests/accounts
```

The service bundle is `packages/marketplace/dist-accounts/accounts.js`; public
pages are in `packages/marketplace/web/dist`. Prepare a private release folder
containing `accounts.js`, `deploy/` (this directory), and `web/` with the updated
`index.html`, `account/`, `admin/`, and their built assets. Generate `SHA256SUMS`
covering those release files. Keep this staging folder outside the web root.

`activate.sh` is an interactive, administrator-only installer for the inspected
`kushui.shop` Nginx/systemd deployment. Review it before running with sudo. It
preserves current static classroom assets, creates a separate private account
database, generates a secret only when missing, applies migrations, prompts for
an initial administrator, starts the loopback service, validates the new Nginx
snippet, and switches the static release. It does not alter the other application's
login, signed marketplace database, publisher keys or renewal service.

The deployment account cannot activate Nginx or systemd without administrator
permission. Staging a bundle is not a production deployment. The installer records
original configuration and static symlink targets under
`/home/deploy/openpencil-marketplace/accounts-activation-backups/`.

For manual setup, use `config.example.json` as `accounts/config.json` and a private
`accounts.env`, both deploy-owned and mode 0600. The only required environment
secret is `OPENPENCIL_MARKET_ACCOUNT_SECRET`, generated randomly with at least 32
characters. `accounts/data/accounts.sqlite` is independent from marketplace
`data/state.sqlite`. The persistent SMTP settings are encrypted with a key derived
from that secret; retain the secret with a protected database backup. Changing it
also invalidates sessions and requires re-entering the SMTP credentials.

Load the private environment as `deploy`, run `accounts.js migrate config.json`,
then initialize the first administrator through the interactive
`bootstrap-admin.py /absolute/bun /absolute/accounts.js /absolute/config.json`.
The helper reads the password without echo and passes it through stdin, keeping
it out of arguments, files and shell history. Initialization is one-time, requires
an empty identity database, and has no public HTTP endpoint. The operator must
use an email address they own. No public registrant becomes an administrator.

Start the supplied service and expose only the supplied account API prefix.
`GET /marketplace/api/accounts/health` reports service readiness separately from
`mailReady`. The service can start before SMTP exists so that its administrator
can log in and configure delivery. Public registration/resend/reset return 503
until SMTP has been saved and enabled.

In the administrator page:

1. Sign in with the initialized administrator account.
2. Enter the SMTP hostname, login, sender, authorization password, and port 465
   (TLS) or 587 (required STARTTLS).
3. Enter the current administrator password and test the connection. This sends
   no email and does not save the draft.
4. Send a test email to the current administrator's verified address. A successful
   SMTP receipt still requires checking the inbox and spam folder.
5. Enter the current administrator password again and save. Enabling settings
   verifies the connection before committing; failed changes preserve the working
   settings. Changes take effect without a restart. Blank authorization-password
   fields preserve the saved secret only when host, port and login are unchanged.

Only administrators can read or change this configuration; every mutation also
requires password reauthentication and a trusted same-origin JSON request. SMTP
passwords are never returned to the browser, and raw transport errors are hidden.
Only public IPv4 mail-server addresses and the two TLS ports are supported;
loopback, private, link-local and reserved destinations are rejected. IPv6-only
SMTP providers require a future transport extension.

The background worker retains expiring mail and retries transient failures up to
five attempts. The page reports pending and retry-exhausted totals without exposing
recipient addresses or capability links. Settings changes and connection/test
attempts have a credential-free local audit trail. It provides no mailbox inbox
access, publication authority, or general administrator role-management API.

Acceptance requires a real administrator-owned mailbox: configure SMTP → receive
test message → register a separate user → verify email → sign in → reload → sign
out → reset password → confirm old password and old session fail. Local captured
mail and simulated SMTP tests establish application behavior, not real delivery.

Rollback: restore the previous static symlink and TLS configuration recorded in
the activation backup, validate and reload Nginx, then stop only the account
service. Preserve its private database and secret. Do not restore an old identity
database after public users have registered, and leave the signed market service
and the other application's authentication untouched.

## User directory and verification history

Administrators can open `#users` for user search, verification/role filters,
registration timestamps, current session counts and pagination. `#verifications`
shows verification-link metadata with email/purpose/delivery/usage filters and
pagination. Both APIs repeat the verified-session and administrator checks on
all reads; ordinary users and caller-supplied role headers cannot access them.

The user list supports active/disabled/deleted state filters and confirmed state
changes. Disabled and deleted users cannot sign in, use an existing session,
request new verification/recovery mail, or redeem old links. Every change revokes
sessions and pending capabilities; enabling requires a fresh sign-in. All
administrator accounts are protected from these controls, including the current
administrator. User controls do not grant or remove administrator/publisher roles.

Deletion is a recoverable move to the recycle bin: it retains identity and the
reserved email and hides the user from the default list. The deleted filter
offers recovery into disabled state, followed by a separate confirmed enable.
There is no permanent purge endpoint. Each dialog names its target and impact,
requires an acknowledgment, and deletion also requires typing the target email.
The API binds the confirmation to the target email and expected state version;
stale confirmations fail without applying another action. Successful changes
have a credential-free actor/target/action/version audit record.

Open `#user-logs` for the read-only user operation history. Filter by target
user or operating administrator (name, email or exact ID), action, and either or
both local time bounds. The end bound includes the entire chosen second; invalid
or reversed ranges are rejected. Results are paginated in descending time order,
and reset clears all filters. The API repeats the verified-administrator check;
reading logs does not require a fresh password grant.

Only successful committed user state changes appear. Cancelled confirmations and
failed requests add no rows. Deleted users retain their logs; missing profiles
show an ID fallback. Names and emails come from current profiles, rather than
historical identity snapshots. This view reads the version-4 audit ledger and
needs no additional database migration.

User changes require a verified administrator session and same-origin JSON.
The administrator first re-enters their password; the server grants that single
session five minutes of user-management reauthentication. Passwords are cleared
from the page and never stored in the grant or audit. Other sessions and expired
grants must verify again. Version 4 adds status, session-bound reauthentication,
and user audit tables without changing existing identities or SMTP settings.

The version-3 additive migration creates a separate metadata ledger. Sent and
successfully used records survive deletion of their capability and mail-queue
entries for 30 days. Raw tokens, hashes that identify the capability, usable
links, password hashes, session tokens and SMTP credentials are excluded from
these API responses. SMTP acceptance means the receiving mail server accepted
the send; the website cannot determine whether Gmail placed it in Inbox or Spam.

Historical sends already removed by version 2 cannot be recovered. Existing
pending queue entries are copied as legacy records with unknown issue times;
subsequent records retain issue, send-attempt, SMTP-acceptance and successful-use
timestamps. A consumed link rejected by the authentication provider is marked
invalidated, rather than successfully used. Local administrator bootstrap mail
is cancelled. Metadata is pruned after retention even when SMTP is disabled.

For routine updates of an installed service, configure the fixed
[release command](release/README.md) once. Afterwards `deploy` runs
`openpencil-marketplace-release publish <release-id>` without an interactive sudo
prompt or a new installer. It verifies the release, trial-runs migrations, backs
up the private database and checks retained identities and SMTP state before
promoting the public pages. The one-time authorization permits only stop/start
of this existing account service. `activate.sh` remains the first-install path,
and `upgrade.sh` is the legacy manual upgrade fallback before fixed publication
is configured; neither should be used for routine releases afterwards.

## Published plugin management

The `#plugins` administrator page manages individual published versions. It
supports search, listed/suspended/permanently-withdrawn filters, pagination,
package details and successful suspension/restoration history. Mutations require
the current verified administrator session, five-minute password verification,
a reason, typed `pluginId@version#channel` confirmation and the reviewed audit
head. Stale or concurrent confirmations fail without a second commit. Restoring
rechecks publisher/ownership/key trust and immutable package signatures.

To enable it, create a private `marketplace.json` alongside the account config:
`databasePath`, `artifactsPath`, `marketplaceId`, `publicBaseUrl`,
`rootPublicKeyPath` and `rootKeyId`. Use the existing signed marketplace database,
artifact directory and public trust key. The account backend calls the owning
Marketplace service/repository transactions; it never writes its state with raw
SQL and never needs the offline Root private key or a browser Admin Token. Admin
HTTP routes remain disabled on the public catalog process.

Keep the existing `config.json` unchanged so older account bundles can roll back
without rejecting new configuration fields. An optional `marketplace` object in
that config remains supported. The account service also needs its systemd
`ReadWritePaths` to include the existing marketplace `data` directory in addition
to `accounts/data`; `ProtectSystem=strict`, `ProtectHome=read-only`, the `deploy`
identity and the fixed stop/start sudo policy stay in place. Use the reviewed
one-time `release/plugin-access.py` update for the pinned production unit; it
checks staged tool hashes, backs up root-owned files, verifies health and actual
service mounts, and restores the original unit/tools on failure. Ordinary
publication refuses missing plugin-data write scope before stopping or migrating.

Upgrade the public catalog CLI and all publication/signing/operator tools before
enabling this feature. Audit actions `release.suspended` and `release.restored`
are rejected by older readers. The public process needs `/v1/plugins?view=availability`;
public search and future offline publication projections exclude held versions.
Reversible holds preserve released bytes and historical signed artifacts.
Permanently yanked versions remain terminal. Restored releases omitted by the
current signed snapshot appear after the next offline-signed catalog update.

Version 5 adds `marketplace_catalog_display` and its independent edit audit ledger
to the existing private account database. An edit applies across the plugin's
versions and requires administrator authentication, recent password verification,
a reason, typed version confirmation, the reviewed marketplace audit head and an
expected display revision. A stale draft is rejected; values and audit snapshots
commit atomically. The original signed Marketplace state and package bytes remain
unchanged. This website presentation update needs only the account/web release;
no catalog-process restart or offline Root private key is required.

`GET /marketplace/api/accounts/catalog-display` exposes only bounded public
presentation values. It excludes administrator identities, reasons and history.
The website applies those values only to an existing verified plugin/publisher
pair and cannot change installation authority. Database backups include both
presentation tables. Upgrade verification must check their preservation alongside
users, sessions and encrypted SMTP settings.
