# OpenPencil Market website

The standalone, Chinese-language marketplace at `https://kushui.shop/marketplace/`
uses the live signed marketplace snapshot. It offers search, category filters,
plugin details, and instructions for reviewing and installing a plugin in the
editor. Browsing the website does not install or enable plugins.

From the workspace root:

```sh
bun run marketplace:build:web
bun --filter @open-pencil/marketplace check:web
bun run marketplace:test:web
```

The static output is `packages/marketplace/web/dist`. Serve it under
`/marketplace/` on the same origin as `/v1/snapshot`; the marketplace API remains
the source of catalog metadata. The browser verifies snapshots with the pinned
public root key and rejects expired or invalid snapshots. A root-key rotation
requires an explicitly reviewed website rebuild.

Deploy static releases into `/var/www/openpencil-marketplace/releases/` and
switch its `current` symlink atomically. Keep the API service and its signing
keys, publisher data, and renewal process separate from these public files.

The independent email account UI lives at `/marketplace/account/`, backed by a
separate same-origin service at `/marketplace/api/accounts/`. Its administrator
configures SMTP at `/marketplace/admin/` using the
[account deployment guide](../deploy/accounts/README.md). The service can start
before SMTP is configured so that the first administrator can complete setup;
public registration and recovery explicitly report unavailability until mail is
configured and enabled.

The same administrator console includes searchable user lists and verification
records with delivery and usage states, pagination and a 30-day retention period.
Verification history starts when the version-3 ledger is enabled; older completed
sends cannot be recovered, and usable links and credential values are never shown.
Users can be disabled, enabled or moved into a recoverable recycle bin through
password-verified confirmation dialogs. Deleted users can be restored in disabled
state. Administrators are protected, stale confirmations are rejected, and every
state change revokes old sessions and pending verification links.

The user operation log at `#user-logs` lists successful user state changes with
their target, administrator and timestamp. Combine target or operator names,
emails or exact IDs with action and local start/end times; the end includes the
whole selected second. Queries support pagination and reset without requiring a
new password check. Logs remain available for deleted users, with ID fallbacks
when a profile no longer exists; displayed names and emails reflect current profiles.

The [curated tools](./curated-plugins.md) reuse built-in audits and exporters as
independent marketplace packages. Their editor host adapters ship with the app;
older editor builds report incompatible adapters until updated.

Administrators can manage published versions at `#plugins`: search, status
filters, pagination, immutable package details, confirmed suspension/restoration,
and the latest 50 successful operation records. Each change requires a reason,
typed version/channel confirmation and a recent session-bound password check.
Only administrators can use this interface; publisher ownership and signing
permissions remain separate.

The public website verifies the signed snapshot, then applies the same-origin
`/v1/plugins?view=availability` overlay. The overlay can only remove signed versions and never
supplies replacement metadata or unsigned packages. Existing installed plugins
and historical signed artifacts are retained. Restoring a version omitted by the
current signed snapshot becomes publicly visible after the next offline-signed
catalog publication.

The website administrator can also edit a plugin's public display name, summary
and categories, shared by all versions. These are website presentation fields,
served through a separate same-origin public endpoint after catalog verification.
They never add plugin IDs, publishers, releases, package URLs or digests. The
original signed metadata remains available in administrator details. Public cards,
search, category filters and details use the edited presentation immediately;
curated fallback copy cannot override administrator edits.
