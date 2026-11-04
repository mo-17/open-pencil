---
title: Plugin Architecture
description: Marketplace control plane, signed trust chain, declarative lifecycle, WASM isolation, and host adapter boundaries.
---

# Plugin Architecture

OpenPencil uses startup-frozen host registries for trusted contributions that need coordinated
behavior across the document model, editor, Compiler, and AI/MCP tools. A separate application
service owns bundled and marketplace catalogs, installation, enablement, explicit update review,
rollback, exact-digest pinning, document dependency reporting, runtime grants, and local
persistence.

The platform keeps three trust domains distinct. Declarative manifests map only to reviewed host
adapters. The self-hostable marketplace control plane accepts signed publisher submissions and
publishes root-signed discovery state. The optional executable channel runs only separately signed,
root-indexed, import-free WASM compute packages after an exact local grant. No manifest path or URL
is dynamically imported as JavaScript, HTML, CSS, native code, or privileged host functionality.

The current **Unreleased** source line contains 92 reviewed plugins and 97 contributions: 42 module
contributions; 13 commands (four Clipboard Toolkit commands, Compiler Preview Popout, AI Popout,
Static Accessibility Audit, Static Design System Audit, Application Security Readiness, and safe
Vercel and Cloudflare deployment-plan reviews, plus Backend Provider audit and plan); 13 exporters (Tauri React, Next.js, Vue, Capacitor,
Electron, Expo React Native, Flutter, native WeChat Mini Program, Taro, uni-app, Mpx, Design Tokens
JSON, and Figma Editable Projection); 22 connectors; four storage providers; and three data-only
Backend Providers for Supabase, NestJS and experimental Prisma CRM. Map, all four storage providers, Supabase Backend Provider, NestJS Backend Provider, Compiler
Preview Popout, and AI Popout are installed and enabled by default. Catalog count is an application snapshot,
not a promise that a signed remote manifest can introduce a new host implementation.

## Package and trust model

The portable package is one bounded UTF-8 JSON manifest, not a ZIP archive. Schema v1 declares
identity, publisher identity, stable semantic version, OpenPencil `engineRange`, an empty
`capabilities` list, and declarative contributions. `contributions.modules` is a required array and
may be empty when a command or exporter is present; the manifest must contain at least one
contribution in total.

The runnable `examples/third-party-plugin/` collection contains four signable schema-v2 payload and
listing examples for read-only commands: Document Summary, Node Type Counter, Style Usage, and
Variable Overview. They become publisher-signed packages only after the documented signing step.
Together they cover empty and enumerated parameters, public-document traversal, selection and
variable permissions, bounded aggregate results, Marketplace listings, and the exact Publisher
request handoff. They are intentionally absent from the bundled catalog: a user receives one only
after a Marketplace release and explicit installation, while activation still requires the exact
reviewed host adapter shipped by OpenPencil. A visual Simplified Chinese walkthrough is available in
the [third-party plugin tutorial](/development/plugin-tutorial).

```ts
interface PluginManifestContributionsV1 {
  modules: Array<{
    moduleType: string
    name: string
    description: string
    adapterId: string
    configVersion: number
    defaultSize: { width: number; height: number }
    defaultConfig: JsonObject
    fields: DeclarativeModuleFieldV1[]
  }>
  commands?: Array<{
    commandId: string
    name: string
    description: string
    adapterId: string
  }>
  exporters?: Array<{
    exporterId: string
    name: string
    description: string
    adapterId: string
    fileExtension: string
  }>
}
```

These fields describe identity and presentation only. They do not contain implementation code,
URLs, permission grants, or arbitrary host calls. A command or exporter becomes usable only when
the application has registered the exact reviewed host adapter for that plugin and contribution.

### Manifest API v2 safety contract

Portable manifests, parameter and connector schemas, signed package/catalog formats, publisher
trust, runtime package/index contracts, and marketplace snapshot verification are public through
`@open-pencil/plugin-contracts`. The host-owned registry, built-in module definitions, persistence,
and execution remain in `@open-pencil/core/plugins` and the application.

Schema v2 keeps module contributions declarative and adds closed parameter/result JSON schemas,
declared host permissions, explicit output extension/MIME pairs to commands and exporters, and
bounded connector contracts under `contributions.connectors`. It also permits an optional,
data-only `contributions.backendProviders` declaration. That declaration binds provider and adapter
identity, the supported Backend model/contract versions, closed capability and output vocabularies,
and a bounded configuration schema; contract v1 permissions must be empty. It cannot carry an
endpoint, credential, URL, SQL, JavaScript, shell/native driver, deployment command, or executor.
The declaration is inert unless the App and Compiler resolve its exact identity and signed package
authority to a bundled, code-reviewed adapter. See [Backend Provider
Architecture](/development/backend-providers) for the IR, deterministic artifact, and release
controller boundaries. The
only permission strings are `document.read`, `document.selection.read`, `document.variables.read`,
and `file.save`. Object schemas must reject additional properties, result sizes are bounded,
and safe MIME values cannot include parameters. Unknown keys, permissions, automation targets, and
duplicate output extensions fail parsing. The top-level `capabilities` array remains empty in v2;
these contribution permissions are constrained inputs to a reviewed adapter, not ambient powers.

This is a contract and validation foundation, not a general executable plugin API. `file.save`
allows only the reviewed exporter path to publish its bounded output; there is no general
`document.write`. Schema v2 does not provide arbitrary JavaScript, generic network access,
unrestricted document mutation, custom UI, DOM/Tauri/process access, or an implementation supplied
by the package. Exact startup-frozen host adapter compatibility remains mandatory. The bundled
catalog is mixed-version: legacy contributions stay on schema v1, while the reviewed Static
Accessibility Audit, Unreleased Static Design System Audit, Design Tokens Exporter, and Figma
Editable Projection contributions exercise the v2 contract. Their implementation still ships only
in the host build.

### Phase 2 business connector Broker

Schema v2 can contribute a `PluginConnectorContractV1`. The strict, maximum-64-KiB descriptor binds
one `pluginId`/`connectorId` to an exact reviewed `adapterId`, one connector kind, a network
authority, named credential slots, and bounded operation parameter/result contracts. A descriptor is
still not executable by itself: activation also requires a matching adapter in the startup-frozen
`ConnectorHostAdapterRegistry`, and execution always passes through the host-owned Broker.

The vocabulary is intentionally closed:

- Connector kinds are `data-source`, `action`, and `asset-provider`.
- Operation kinds are `query`, `mutation`, `asset-search`, and `asset-read`; each connector kind may
  use only its compatible operations.
- Network authority contains one to 16 canonical public HTTPS origins or reviewed origin templates,
  allowed methods from `GET`, `POST`, `PUT`, `PATCH`, and `DELETE`, `credentials: 'omit'`, and
  `redirects: 'error'`. Each executable operation further binds one exact method and path template.
- Credential-slot kinds are `api-key`, `bearer-token`, and `oauth2`. OAuth policy requires canonical
  public HTTPS authorization/token origins and `pkceRequired: true`.
- At most 32 operations and 16 credential slots are accepted. Parameter and result shapes reuse the
  closed plugin object schema and byte limits; `document_id` and `page_id` remain reserved automation
  targets.

`PluginConnectorContractRegistry` parses, freezes, and compares the normalized authority exactly; it
still stores no executor. The separate Broker re-resolves the installed/enabled plugin, accepted
package digest, complete frozen contract, operation, and exact host adapter on every invocation. It
accepts only the declared bounded parameter object: document, manifest, MCP, and adapter data cannot
supply a free-form URL, method, header map, raw body, or callback.

The current execution boundary is:

1. **Settings → Plugins** stores only a stable `CredentialRef` in plugin settings. Replacement and
   clearing go through the central credential manager. `CredentialResolver` supplies a credential to
   the Broker only for one invocation. Request preparation never receives it; an optional reviewed
   host validator may inspect the ephemeral value and return only a decision. Raw values never enter
   the manifest, document, Compiler output, logs, MCP result, or adapter-owned state. The current five
   connectors use reviewed bearer or API-key injection; generic OAuth execution is not implemented.
2. The user explicitly authorizes the exact `pluginId`, `connectorId`, `adapterId`, and accepted
   package digest for the current process/session. Authorization does not survive as an ambient
   network capability, and revocation invalidates the exact grant.
3. The adapter prepares only the reviewed path variables, query values, and request fields. The
   Broker verifies the exact HTTPS origin or origin template, method, and path again, injects only the
   reviewed bearer or API-key header, sets `credentials: 'omit'` and `redirect: 'error'`, and enforces
   per-operation timeout and request/raw-response byte budgets. Desktop execution uses the bounded
   Tauri proxy.
4. The host adapter normalizes provider JSON into the operation's closed result schema, which is
   checked again with its own byte budget. Binary and streaming responses are not accepted.
5. A redacted audit sink records outcome, transport-dispatch state, duration, byte counts, and
   connector/operation identity, not parameters, request/response bodies, or credentials. Disable,
   uninstall, accepted-digest change, and authorization revocation abort matching local work. Once
   a mutation crosses the transport dispatch boundary, any later cancellation, timeout, or local
   response failure is recorded as `outcome-unknown`; callers must not treat it as a safe retry.
6. Connector `query` operations may enter the dynamic MCP catalog only after that exact session
   authorization. Mutations are never exposed through dynamic MCP; the installed-plugin UI requests
   a fresh human confirmation for every mutation invocation.

The bundled executable set is deliberately small: Supabase Schema Inspector, Airtable Records,
Supabase Tables, Stripe Checkout & Billing, and Resend Email. Supabase Schema Inspector and Airtable
Records provide bounded reads. Supabase Tables adds reviewed table read/write operations; Stripe adds
bounded product/price queries and checkout-session creation; Resend adds bounded email lookup and
send operations. Every write remains subject to the per-invocation mutation confirmation above.
Supabase Auth/Storage, OAuth, and binary streaming remain future work.

This Broker is a reviewed host capability, not a generic plugin network API. Publisher manifests and
runtime packages still cannot add an origin, adapter, request shape, executable handler, arbitrary
JavaScript/native code, or background network access.

Publisher packages add a SHA-256 digest and Ed25519 signature. Verification requires a public key
selected by the host trust store; a key embedded in package content is never sufficient. Parsing is
exact-key and size bounded, rejects prototype-related property paths, checks default field values,
and compares engine compatibility before catalog activation.

The Phase 3 remote boundary has three linked verification levels:

1. One pinned marketplace root key verifies snapshot identity, monotonic sequence/version, validity
   window, publisher directory, plugin ownership, stable/beta catalog coordinates, signed listings,
   append-only audit head, and optional runtime-index coordinate.
2. The same root key verifies the exact catalog digest named by that snapshot and every
   plugin/version/digest/URL/publisher/key coordinate inside the selected channel.
3. A publisher key from the snapshot directory verifies the referenced manifest, binds its key to
   the publisher and owned plugin IDs, enforces validity/revocation, and authorizes rotation only
   through an explicit predecessor chain.

`verifyCatalogPluginPackage()` requires the exact verified catalog object produced in the current
process and verifies that the entry belongs to it. Do not deserialize, clone, or synthesize a
`VerifiedPluginCatalog`; pass the original verifier result through the ingestion pipeline.
`parseVerifiedPluginPackageSnapshot()` only validates shape and self-consistency and is never a
replacement for public-key verification.

`verifyMarketplaceSnapshot()` and `verifyPluginRuntimeIndex()` also brand their successful results
in process. Never clone or deserialize those results and then treat them as trusted. Network and
cache consumers must retain the original verifier objects, compare exact signed digests, and reject
snapshot rollback before replacing the accepted cache entry.

Bundled entries use the separate `app-bundle` trust source. They are hashed and pinned but are not
misrepresented as publisher-signed. Both trust sources must resolve to a host adapter already
present in the application.

The remote catalog is therefore a signed distribution and lifecycle control plane, not a dynamic
adapter loader. Catalog packages with an unknown module, command, or exporter identity/`adapterId`,
an unsupported module configuration version, or an invalid module default remain non-activatable
until a reviewed host release registers the exact compatible definition. Signature success never
relaxes this gate. The generic store receives this decision through an injected manifest-activation
compatibility policy; it does not import or understand app adapter registries. The application
policy evaluates every contribution against startup-frozen host registries.

## Remote ingestion and cache

The Phase 3 application path accepts one non-secret root from the build-time
`VITE_OPENPENCIL_MARKETPLACE_TRUST_CONFIG` JSON value. No remote marketplace is enabled when this
variable is absent. The strict v1 shape is:

```json
{
  "schemaVersion": 1,
  "url": "https://plugins.example.com/marketplace.json",
  "marketplaceId": "openpencil.marketplace",
  "keyId": "marketplace-root-2026",
  "publicKeyPem": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----",
  "channel": "stable"
}
```

`channel` may be `stable` or `beta` and defaults to `stable`. A marketplace configuration takes
precedence over the legacy Phase 2 catalog configuration because its signed publisher directory is
the current source of ownership, rotation, and revocation truth.

The legacy Phase 2 application path accepts its non-secret trust roots from
`VITE_OPENPENCIL_PLUGIN_TRUST_CONFIG`. Its strict v1 shape is:

```json
{
  "schemaVersion": 1,
  "catalog": {
    "url": "https://plugins.example.com/catalog.json",
    "catalogId": "example-catalog",
    "keyId": "catalog-root-2026",
    "publicKeyPem": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
  },
  "publisherKeys": [
    {
      "keyId": "publisher-2026",
      "publisherId": "example-publisher",
      "pluginIds": ["example-plugin"],
      "publicKeyPem": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----",
      "notBefore": "2026-01-01T00:00:00.000Z",
      "notAfter": "2027-01-01T00:00:00.000Z"
    }
  ]
}
```

For rotation, the successor may add `predecessorKeyId`. For revocation, the trust configuration may
add `revokedAt` and `revocationReason`. Trust configuration contains public keys only; never package
a publisher or catalog private key into Vite environment values.

The transport accepts canonical HTTPS sources, rejects redirects, URL credentials and fragments,
uses `credentials: 'omit'`, requires a JSON content type, and applies strict byte, timeout, package
count, and concurrency limits. Loopback HTTP exists only as an explicit injected test/development
transport option and is not enabled by the application configuration parser.

Marketplace, catalog, manifest, runtime-index, and runtime-package responses use a separate bounded
IndexedDB cache with ETag/Last-Modified validators. Cache presence is not trust: every cached
response is parsed and cryptographically reverified at the current time. An expired or invalid root
snapshot/catalog/runtime index never activates cached packages. Individual invalid declarative
packages are excluded with diagnostics; valid siblings may still load.

### Curated business workspace package

Generate only the business workspace marketplace payload and listing into a new directory:

```sh
bun run marketplace:build:curated --plugin-id marketplace.business-board \
  --output scratch/workspace-release/packages
```

The generator accepts repeated `--plugin-id` options and rejects unknown identities before writing.
Sign the generated payload with the registered publisher key, then use the ownership, submission,
review and offline publication workflow below. Package signing alone does not list a plugin remotely.
The separate `marketplace.business-board` identity is explicitly registered in the host module,
canvas, inspector and React/Vue compiler adapters. Older hosts without that adapter reject activation.
The built-in identity remains `open-pencil.business-board`; neither edition grants generic automation
authority to publisher packages. Both use the same bounded local records and runtime limitations.

### Local visual publication workbench

Repository operators can publish a new signed declarative plugin through a local browser interface:

```sh
install -m 600 tools/release/package-artifacts/src/marketplace-publish/profile.example.json \
  /absolute/operator/publish-profile.json
# Fill the profile's absolute paths and the existing marketplace/publisher authority.
bun run marketplace:publish:ui --profile /absolute/operator/publish-profile.json --port 1477
```

Open `http://127.0.0.1:1477/`. Select a publisher-signed `.manifest.json`, import its listing JSON or
edit the display fields, and choose **检查并生成发布计划**. The interface verifies the live Root
snapshot, registered publisher key and package signature before showing the exact plugin, version,
destination, preserved plugin count and immutable approval digest. **确认发布** runs ownership,
submission, review, publication request, local signer, import and public package verification through
the existing Marketplace CLI and service transactions. The progress view and recent operations
survive a page refresh; an interrupted operation resumes the same request and artifacts. Its public
operation receipt is downloadable from the interface.

This is an opt-in local operator tool for macOS/Linux with Bun, Python 3 and OpenSSH. It is separate
from the private Developer Portal and does not expose Marketplace Admin HTTP or hold keys in browser
code. The owner-only profile names existing local key files, signer policy, renewal locks and SSH
authority; it contains no key bytes. `operatorCliPath` points to a reviewed bundled Marketplace CLI;
it can be built with `bun build packages/marketplace/src/cli/index.ts --target bun --outfile
/absolute/operator/cli.js`. Point `verifierPath` and `artifactReviewPath` to this tool's `verify.ts`
and `artifact-digests.ts`. The remote layout uses `current/bun`, `current/cli.js`, `data/state.sqlite`,
`data/artifacts` and `config/root-public.pem` under the configured base directory.

The operator must already have an active publisher/key, a bootstrapped Root signer policy and the
existing shared renewal lock/state files. The local signer CLI reads its key only after the exact
reviewed plan passes verification; private keys are never uploaded. Host/Origin checks, an HttpOnly
SameSite session cookie and bounded JSON writes restrict the workbench to its loopback origin. It
currently handles a single new stable declarative plugin and rejects existing listings/ownerships;
version upgrades, runtime-index changes and new publisher enrollment retain their separate workflows.
Keep interrupted evidence and signer state: this interface does not cancel reservations or reset
signer policy automatically.

## Self-hosted marketplace control plane

`@open-pencil/marketplace` is a private Bun service package, not a dependency of the browser
bundle. Its repository contract owns publishers, keys, immutable plugin ownership, signed
submissions, accepted releases, publication checkpoints, and append-only audit events. The reference
implementation provides an in-memory repository for tests and SQLite for local/self-hosted
operation. Mutations are serialized in transactions; strict state parsing runs again before commit.

Submission lifecycle is explicit: a publisher signs a declarative manifest (and optional runtime
package), submits immutable bytes, and receives validation/review state. Publisher withdrawal ends
an unpublished submission; a published release can only be administratively yanked. Review approval
does not silently publish. Publication deterministically rebuilds stable/beta catalogs, an optional
runtime index, and the root snapshot, writes content-addressed artifacts, then records the exact
digests and audit checkpoint. The next snapshot incorporates the previous publication record to
avoid a circular snapshot-digest dependency.

Publisher HTTP mutations use Ed25519 request authentication over a canonical method, path,
timestamp, nonce, and body digest. Timestamps have a bounded clock window. Signed reads and
validation remain one-shot; the six Publisher mutations atomically commit their nonce, domain state,
audit effect, and exact private response. An identical envelope may read that committed result inside
the freshness window, while any same-nonce request mismatch fails closed. After authentication, a
bounded typed `400`, `401`, `404`, or `409` also commits the nonce and exact private error response
while rolling back domain and audit state, so later state changes cannot turn the same envelope into
a success. Parse/signature failures and unclassified `500`/`503` failures commit neither nonce nor
receipt. Administrative mutations require an explicit server-side authority. This is a reference
local authentication boundary, not OAuth, password recovery, organizations, or a public identity
service. Public discovery endpoints need no credential and return only already-published signed
artifacts/state.

The package installs the `openpencil-marketplace` operator CLI. From this repository, replace that
name with `bun run marketplace`. A minimal local control-plane workflow is:

```sh
# Create SQLite state and the immutable artifact directory.
openpencil-marketplace init \
  --database .marketplace/state.sqlite --artifacts .marketplace/artifacts

# Register a pending publisher/key, approve both, and assign immutable plugin ownership.
openpencil-marketplace publisher create \
  --id example-publisher --name "Example Publisher" \
  --key-id example-2026 --public-key publisher-public.pem \
  --not-before 2026-08-01T00:00:00.000Z --not-after 2027-08-01T00:00:00.000Z
openpencil-marketplace publisher status example-publisher --status active
openpencil-marketplace publisher key-status example-2026 --status active
openpencil-marketplace publisher ownership-request \
  --plugin example-plugin --publisher example-publisher
openpencil-marketplace publisher ownership-status example-plugin --status active

# Import signed immutable bytes, approve them, then create the release explicitly.
openpencil-marketplace submission import \
  --id example-plugin-1-0-0 --publisher example-publisher --channel stable \
  --manifest plugin.json --listing listing.json --runtime runtime.json
openpencil-marketplace review example-plugin-1-0-0 --status approved
openpencil-marketplace submission publish example-plugin-1-0-0

# Online: freeze the exact state/review and persist a mutation-quiescing reservation.
openpencil-marketplace publication request \
  --database .marketplace/state.sqlite --artifacts .marketplace/artifacts \
  --public-key marketplace-root-public.pem --root-key-id marketplace-root-2026 \
  --output .marketplace/publication-1.handoff.json

# Offline: inspect the digest and review diff. Initialize the owner-only policy only for the
# first publication, after independently comparing the printed state digest.
openpencil-marketplace publication inspect \
  --handoff publication-1.handoff.json
openpencil-marketplace publication signer-init \
  --handoff publication-1.handoff.json --policy root-signer-policy.json \
  --approve-state-digest '<stateDigest from the reviewed handoff>' \
  --public-key marketplace-root-public.pem
openpencil-marketplace publication sign \
  --handoff publication-1.handoff.json --artifacts immutable-artifact-mirror \
  --policy root-signer-policy.json \
  --approve-request-digest '<requestDigest from publication inspect>' \
  --private-key marketplace-root-private.pem --public-key marketplace-root-public.pem \
  --output publication-1.signed.json

# Online: verify Root authorization, exact state/plan/artifacts, then record the publication and
# clear the matching reservation in one SQLite commit.
openpencil-marketplace publication import \
  --database .marketplace/state.sqlite --artifacts .marketplace/artifacts \
  --bundle publication-1.signed.json --public-key marketplace-root-public.pem
openpencil-marketplace audit --json

# The long-running server is public/read-only by default and loads no root private key or token.
openpencil-marketplace serve \
  --public-key marketplace-root-public.pem --root-key-id marketplace-root-2026 \
  --host 127.0.0.1 --port 43121
```

Key rotation is explicit: register the successor with
`publisher key-register --predecessor <old-key-id>`, then approve it with `publisher key-status`.
Loopback administrative HTTP routes require
`serve --enable-admin --admin-token-env <ENV_NAME>`. Direct `publish`, HTTP online signing, and
private keys on `serve` all fail closed; the online process accepts only the Root public key.
Production deployments should put only the public server behind a reviewed TLS reverse proxy and
back up SQLite plus the artifact directory together.

`publication request` writes the handoff before establishing the reservation so an output failure
cannot leave the Marketplace quiesced. The command syncs the handoff file, its parent directory, and
every newly created directory entry back to an existing ancestor before reserving; a durability
failure durably removes the new handoff or reports that cleanup could not be confirmed. Do not
transfer or sign the handoff until the command reports `reservation: reserved` or
`reservation: replayed`. If the process exits in the narrow
write-before-reserve window, recover with
`publication reserve --handoff <file> --database <db> --artifacts <dir>` and require its success.
Once active, the reservation has no automatic expiry and blocks every ordinary domain or Publisher
mutation. Preserve the handoff durably, retry only its exact digest after signer/import failures, and
do not try to create a replacement request. Import rejects a missing or mismatched reservation before
writing artifacts and clears the exact reservation only in the same commit that records the reviewed
publication. A failed database commit may leave only unreferenced immutable CAS bytes; exact import
retry remains safe. If the publication committed but its success response was lost, importing the
same canonical bundle reads its durable completion receipt before current-state, reservation, or
artifact checks and returns the original publication without another write. Reusing the request digest
with different bundle bytes fails closed.

If the exact handoff cannot be recovered or signed, cancellation is deliberately manual and local:

```sh
openpencil-marketplace publication cancel \
  --database .marketplace/state.sqlite --artifacts .marketplace/artifacts \
  --approve-request-digest '<requestDigest from the retained handoff or operator record>' \
  --reason 'Documented operator recovery reason'
```

Cancellation requires the active reservation's exact request digest, appends a correlated audit
event, and clears the reservation in the same SQLite commit. It does not revoke or alter an already
completed publication receipt, and there is no timeout-based cancellation path.

For emergency revocation, create a separately reviewed shrink-only projection and pass
`publication request --purpose emergency-revocation --emergency-plan <projection.json>`. Restoring
authority later requires a distinct `--purpose revocation-recovery` request; routine publication
cannot silently clear the signer's durable revocation floor. Copy the handoff and a read-only mirror
of every referenced immutable artifact to the offline machine. The Root private key and signer policy
must never be copied to the online host; keep both owner-only, backed up, and preferably
hardware-backed.

The artifact store is immutable content-addressed storage. `manifestDigest` always means the digest
inside the publisher-signed manifest; `artifactDigest` means the SHA-256 address of its exact stored
JSON bytes. Runtime index byte length is the canonical package length, not the size of pretty-printed
operator input. Publication URLs must be immutable canonical HTTPS coordinates in signed production
artifacts.

Publisher submission mutations defer artifact writes until the repository has validated the exact
response and receipt-capacity boundary. A callback failure or deterministic capacity rejection
therefore leaves no new artifact, state, audit, nonce, or receipt. The content-addressed write still
must finish before the SQLite commit so committed state never points at missing bytes. SQLite and the
filesystem cannot form one atomic transaction: a process crash, disk fault, or failed SQLite commit
after a successful create-only artifact write can leave an unreferenced immutable blob. It must never
be deleted inline by a request, because a concurrent or retained generation may reference the same
digest. Production release therefore requires a bounded artifact-volume quota plus a quiesced,
backup-aware mark-and-sweep runbook that derives the live closure from every retained state,
publication, and backup generation. Until that rehearsal exists, “rollback” means Marketplace
state/audit/nonce/receipt rollback and does not claim physical rollback of an unreferenced CAS blob.

### Public distribution layout

Keep source, review history, version tags, and release notes in a GitHub repository and GitHub
Releases. Publish signed manifests, catalogs, runtime indexes, and other immutable artifacts at
content-addressed HTTPS paths. The recommended public layout uses Cloudflare R2 for immutable bytes
and Cloudflare Pages for the public index, documentation, and stable discovery endpoint. GitHub
Pages is sufficient for a small static deployment.

Do not point production catalog coordinates at direct GitHub Release asset URLs: those URLs commonly
redirect, while the OpenPencil transport deliberately rejects redirects. Releases remain the
source/version/history record; R2 plus Pages, or GitHub Pages for a small deployment, supplies the
redirect-free artifact and index endpoints. Keep any current-snapshot discovery pointer small and
signed, and keep every referenced package coordinate immutable.

## Compatibility contract

All contribution behavior is host-owned. The manifest may select only an adapter that the current
build registered for the exact identity:

- Modules bind `pluginId`, `moduleType`, `adapterId`, and `configVersion` to a core definition plus
  Canvas and Compiler adapters.
- Commands bind `pluginId`, `commandId`, and `adapterId` to a reviewed application action.
- Exporters bind `pluginId`, `exporterId`, and `adapterId` to a reviewed application export action;
  `fileExtension` is validated metadata, not filesystem authority.

Unknown or mismatched identities fail closed. Remote JSON cannot add an adapter, change the host
action behind an adapter, inject code, or expand its inputs. The host supplies only the bounded
context required by its own implementation and retains control of selection reads, file saving,
clipboard writes, and all error reporting.

A module is represented by a native `FRAME`. Its configuration lives in
`interactiveProps.module`:

```ts
interface ModuleInstanceV1 {
  version: 1
  pluginId: string
  moduleType: string
  configVersion: number
  config: JsonObject
}
```

Using a frame instead of adding a `MAP` or `MODULE` SceneGraph node type has three useful properties:

- Figma and older OpenPencil versions can retain the frame and its shared plugin data.
- Unknown or temporarily unavailable modules degrade to ordinary editable frame geometry.
- Clipboard, collaboration, component, save, and `.fig` round-trip paths reuse the existing node
  model.

The envelope has strict identity, depth, entry-count, array-count, string-length, and byte limits.
Each definition validates its own configuration version and rejects unknown executable or provider
fields.

## Runtime lifecycle and updates

Module definitions in `@open-pencil/core/plugins` provide identity, metadata, default size and
config, property fields, validation, and frame creation. Trusted app code registers definitions
during startup and then calls `freeze()`. Duplicate plugin and module identities fail before the
registry becomes active. Canvas and Compiler registries independently dispatch on the same
`pluginId/moduleType` identity, so adding an adapter does not add branches to their main walkers.
Application-owned command and exporter registries are frozen under the same exact-identity policy;
their implementation functions never come from manifest or marketplace content.

The application service loads strict versioned records from IndexedDB and cryptographically
reverifies accepted, historical, and pending publisher snapshots. Legacy v1 app records migrate to
v2 without silently accepting new remote content. A newer semantic version is staged with its
module/key/digest diff; only an explicit accept operation promotes it. Reject removes the pending
snapshot, and rollback can select a retained verified history entry. Same-version content changes,
untrusted key changes, expired or revoked keys, and unsupported engine ranges fail closed.

Before promotion, the application also checks every pending module contribution against the frozen
host registry. A candidate that changes to an unknown adapter, identity, configuration version, or
invalid default stays pending and cannot be accepted. Rollback and new-module creation re-evaluate
the current publisher keyring rather than trusting a startup-time status.

Compatibility is enforced inside the store—not only by Settings UI rendering—during installation,
enablement, update acceptance, rollback, and runtime module lookup. Publisher installation requires
a current verified catalog entry. Acceptance additionally requires the pending digest to exactly
match the current catalog package. If that entry carries remote-catalog provenance, installation and
acceptance recheck `catalogExpiresAt` at mutation time and require a refresh after expiry. Existing
accepted packages and retained rollback history do not become unusable merely because the catalog
expires; rollback still rechecks the retained snapshot's active key and host compatibility.

App-bundle digest changes migrate automatically only when the entry is unpinned. A missing pinned
digest fails closed. A digest pin must be removed before accepting or rolling back. A blocked
publisher entry cannot be enabled for new creation, while existing document nodes and trusted
adapters remain available for non-destructive recovery.

## Executable runtime trust and isolation

Executable provenance is intentionally independent from the declarative manifest:

1. The accepted publisher-signed declarative package establishes plugin identity, version, engine
   compatibility, and reviewed host contributions.
2. A publisher-signed `PluginRuntimePackageV1` binds that exact declarative digest to one embedded
   runtime asset, capability list, and resource limits.
3. A root-signed `PluginRuntimeIndexV1`, whose exact digest is named by the verified marketplace
   snapshot, binds plugin/version/publisher/key/declarative digest/runtime digest/URL/byte length.
4. `verifyIndexedPluginRuntimePackage()` rechecks the current marketplace keyring and exact accepted
   declarative package. No individual signature is sufficient by itself.
5. A local user grant binds the exact declarative digest, runtime digest, and complete capability
   list. Any change makes the old grant unusable.

The Phase 4 executable ABI is `openpencil.compute.v1` with UTF-8 JSON input/output:

```text
openpencil_alloc(length:i32) -> pointer:i32
openpencil_compute(inputPointer:i32, inputLength:i32,
                   outputPointer:i32, outputCapacity:i32) -> outputLength:i32
openpencil_dealloc(pointer:i32, length:i32) -> void
```

Production execution accepts only statically validated WASM with no imports, table, start function,
shared/memory64 memory, or unbounded memory. It requires the four ABI exports and a declared maximum
within the signed limit. Each invocation creates a new module Worker, transfers a private copy of the
verified bytes, enforces signed input/output/time limits, validates all linear-memory ranges and
UTF-8 JSON, and terminates on success, failure, timeout, or cancellation.

The only Phase 4 capabilities are `document.nodes.read` and `document.selection.read`. The host
projects a bounded immutable JSON summary: IDs, hierarchy, geometry, visibility/lock state, bounded
names, and bounded text. Raw SceneGraph objects, image bytes, arbitrary plugin data, credentials,
host functions, and mutation APIs never enter the Worker. Runtime inputs/outputs are not persisted.
The local audit record stores only sequence, time, action, runtime digest, and a bounded reason code.

JavaScript runtime packages are parsed and signature-verified so operators can diagnose provenance,
but their fixed execution status is `runtime-unavailable`. A browser Worker is not a security
boundary for hostile JavaScript in the privileged Tauri application. Native code, DOM, network,
filesystem, shell, background processes, document writes, dynamic permissions, and cross-plugin
communication remain unsupported.

This compute boundary does not make the whole desktop renderer a hostile-code sandbox. Keep plugin
HTML and JavaScript out of the main WebView, never grant Tauri capabilities to remote origins, and
treat production CSP, local-origin navigation enforcement, debug-capability separation, and
filesystem/shell scope reduction as host-hardening release work independent of the WASM ABI.

## Portable document dependency lock

Module frames remain the source of dependency discovery. The application can write a strict
`openpencil-plugin-lock` v1 value to the document root under plugin data ID
`open-pencil.plugins` and key `document-lock`. Each sorted entry contains only:

```ts
interface PluginDocumentLockEntryV1 {
  pluginId: string
  version: string
  manifestDigest: string
  publisherKeyId: string
}
```

Resolution compares referenced plugin IDs with installed/enabled accepted snapshots and reports a
missing installation, missing lock/entry, version mismatch, digest mismatch, or key mismatch. It is
diagnostic and fail-safe: opening never blocks, and invalid dependency data never becomes code.
Scanning distinguishes an absent module envelope from a malformed one, reports malformed node IDs
with a bounded diagnostic list, and refuses to write a lock while any are present. Every structurally
valid instance is also resolved through the reviewed host `ModuleDefinition`; rejected instance
configuration is reported and fails lock creation instead of being silently summarized by version.
Root plugin data round-trips through `.fig`. The source-preserving `.pen` writer still rejects
non-Motion edits, so do not claim general `.pen` plugin-lock authoring.

## Rendering and compilation

Canvas previews must be deterministic, offline, and compatible with CanvasKit. They cannot require
DOM, WebGL, remote tiles, or credentials. The Map module therefore draws a bounded schematic preview
on the design canvas.

Compiler adapters may emit a trusted package runtime. The Map module emits a local MapLibre GL React
component, fixed tile style presets, a non-editable link to the OpenStreetMap copyright page, safe
text markers, initialization fallback, and complete listener/map cleanup. Authored frame children
compile as overlays after the map layer without disabling interaction in uncovered map regions.
Module configuration cannot supply raw script, style, HTML, token, arbitrary attribution, or URL
execution.

The Chart reference module exercises the same registries without adding another conditional branch. Its version-1 five-field envelope accepts bar, line, area, pie and donut, while retaining old bar data. `buildChartLayout` owns deterministic bounded geometry and text boxes for Canvas and both web targets. Compiler IR includes the layout computed at the authored dimensions; generated SVG scales it proportionally and exposes the full source data in an accessible table. This is a static single-series contract, not reactive business-data binding. The chart editor atomically submits paired labels and values with an owner snapshot, preserves invalid drafts and cancels them when the selection or configuration changes. Circular data rejects negative values and treats a zero total as an empty state. Canvas and generated React/Vue charts require no chart runtime dependency. The Rich Text module follows the same pattern with a deterministic Canvas preview and
reviewed Compiler adapter. Its generated editor keeps the editable DOM outside React's managed child
tree so browser editing cannot corrupt reconciliation during a parent render. Initial and edited
content is projected through bounded semantic nodes rather than raw HTML; paste/drop is plain-text
only, links repeat the core protocol/control-character checks, and runtime changes are exposed as a
hidden form value plus `openpencil:rich-text-change`. This is an application-data boundary, not a
write-back channel to the source design document.

The HTML, Video, Table, Slide Menu, Modal, Dropdown Menu, and Upload Button modules keep the same
reviewed-adapter boundary. HTML uses a
script-free, opaque-origin iframe with strict CSP. Video accepts only empty or canonical public HTTPS
source and poster URLs, requires muted autoplay, draws an offline Canvas placeholder, and requires an
explicit load action in dev-mode Compiler Preview before attaching either remote URL. Generated
React/Tauri apps use the browser's native `<video>` element. Table accepts bounded rectangular string
data and renders cells through React text nodes in a semantic `<table>`; cell content is never
interpreted as markup.

Modal content slots resolve a unique visible direct-child name; absent legacy configuration keeps
its authored trigger children, while an explicit `contentChildName` (including the empty text mode)
keeps body children off the normal canvas trigger. The renderer, chunk planner and hit testing share
that presentation boundary. Trigger labels use the font-demand and fallback path with the real host
node identity so late font loading invalidates cached drawing.

The app's `lowcode/modal-content` service creates ordinary frames and updates the slot mapping in
one undo batch. Content editing uses an editor-owned ephemeral view of the original subtree, not a
copy or a temporary document page. The scope bounds canvas drawing and input, restores the previous
viewport on return, and is cleared when the target, page, graph or active pane changes. It is absent
from document data, collaboration and compiler output. Content roots still follow the exact-name
contract; renaming a root requires selecting its new name in the module inspector.

Slide Menu accepts only bounded plain-text content plus document paths, anchors, or canonical public
HTTPS link targets. Its React and Vue adapters emit dependency-free portal runtimes with two reviewed
presentation modes and four entrance directions. Escape dismissal, focus trapping, trigger-focus
restoration, scroll locking, reduced-motion handling, and the configured backdrop policy live in
those generated host adapters; declarative plugin data cannot provide code or arbitrary styles.
Expo and Flutter retain the authored static frame and emit an unsupported-module warning instead of
introducing a WebView.

Dropdown Menu v1 is a flat-only discriminated union of bounded item and separator entries. Items
carry plain-text labels, optional safe destinations, shortcut hints, and explicit disabled/danger
booleans; configuration cannot supply submenus, DOM, callbacks, or business actions. The reviewed
React and Vue adapters own keyboard focus, Escape/outside dismissal, click or hover activation, and
12 fixed placements. App catalog and MCP registration remain opt-in: only a currently installed and enabled
plugin contributes the add-module tool, and disable or uninstall revokes both lookup and execution.
Expo and Flutter retain the authored static frame with an explicit unsupported-module warning.

Upload Button v1 stores only bounded declarative selection constraints. Its generated browser
runtime may use a local file input and drop target, but it validates accepted type tokens, count,
and per-file size after selection because the HTML `accept` attribute is only a chooser hint. It
does not transfer or persist contents, expose progress, or claim upload success. Server storage
continues to use the separate low-code `INPUT` plus Supabase upload path. Dynamic MCP contributes
only the add-module tool while the plugin is installed and enabled; neither selected file names nor
file bytes are valid MCP arguments or results. Native targets keep a clearly non-interactive static
fallback until a reviewed local picker exists.

Lottie, Carousel, and Advanced Data Grid extend the same module set. Lottie Canvas rendering is
offline and deterministic. Its React adapter accepts bounded embedded vector JSON or performs a
bounded canonical-public-HTTPS fetch only after explicit user activation; expressions, external
images/audio/fonts, oversized payloads, and unsupported structures fail closed. Carousel accepts
bounded slides, safe destinations, and optional canonical public HTTPS media; its generated React
adapter owns accessible controls, autoplay pause/resume, reduced-motion behavior, and explicit remote
media activation. Advanced Data Grid accepts bounded typed cells and host-validated sort/filter/page/
selection settings; the generated React adapter owns its accessible table behavior and does not add a
remote-data capability.

Data Grid CSV is a helper over that same static module configuration, not a connector. Core parses
bounded UTF-8 comma-delimited input while retaining the existing typed column schema. Headers must
match each column label or ID, every row must have the exact column count, and number/boolean/date
cells use strict locale-independent representations. Editor imports commit through the existing
undoable module-property path. Export returns read-only text for manual copying, requests neither
file nor clipboard authority, emits CRLF records, and prefixes formula-like text fields. The generated
React/Vue runtimes implement the same bounds, but imported rows are component-local session state only
and are not written to the design or persisted across reloads.

Data Grid config v1 accepts the additive optional `showCsvTools` boolean and normalizes missing
values to `false`. All previously required fields, unknown-key rejection and byte limits remain
enforced. The normalized config includes this flag; it controls only generated CSV UI, independently
of dev mode, and must not reset imported rows or grant file/network authority. Empty selection and
query reset actions are hidden while selection descriptions remain available to assistive technology.
Canvas grid labels share paragraph shaping and font fallback with other module labels; font
requirements are collected from the bounded visible grid summary using the host node identity.

Seven bounded content modules form a reviewed group within the current module set:

- Tabs and Accordion keep bounded plain-text item arrays in the module contract. Their React adapters
  implement the expected ARIA relationships and keyboard focus behavior without accepting DOM or
  callbacks from configuration.
- QR / Barcode Canvas rendering is explicitly a deterministic placeholder, not an encoder. The
  React adapter performs actual local QR and Code 128 generation through pinned `qrcode` and
  `jsbarcode` dependencies and performs no fetch.
- Markdown Canvas rendering uses paragraph font fallback and bounded heading/list/code projections; it is a static summary, not a full Markdown layout engine. The React adapter uses
  `react-markdown` with optional `remark-gfm`, skips raw HTML, and applies a fail-closed link transform
  for anchors, root-relative paths, and canonical public HTTPS URLs. Markdown image syntax renders an
  inert alt-text placeholder instead of attaching a remote `src`, so Compiler Preview cannot make an
  implicit tracking request. Vue uses the same unified/remark CommonMark/GFM parser family and an allowlisted HAST-to-VNode renderer, without `v-html`. Generated projects declare their parser dependencies; the host resolves the already installed, locked react-markdown parsers without installing packages.
- Code Block renders source as text. The language value is a bounded presentation label; there is no
  syntax engine or code execution. Clipboard access exists only in the generated React/Vue copy button
  and fails visibly when unavailable. Both runtimes keep line numbers with wrapped source lines and invalidate pending copy outcomes on config change/unmount. The multiline inspector reuses owner-snapshot commit guards and cancels drafts synchronously before retained deactivation.
- PDF Viewer and Audio Player accept only an empty source, a safe canonical root-relative path, or a
  canonical public HTTPS URL. Canvas draws inert metadata placeholders and never loads bytes. Dev-mode
  Compiler Preview requires explicit activation before attaching a source; production React output
  delegates to a sandboxed browser PDF iframe or native `<audio>` element. Autoplay audio must be
  muted.

Slider/Range, Rating, Stepper and Breadcrumb add four opt-in, version-1 FRAME modules. Their
closed configuration parsers reject unknown fields, unsafe link values and unsupported versions;
Canvas reads authored initial state and uses the shared font-fallback path without network access.
React/Vue adapters share numeric, navigation and presentation helpers. Slider values snap to a
min-based step grid with up to six decimal places and do not allow handles to cross. Rating supports
whole/half steps and optional clearing. Slider/Range and Rating support typed writable state and independent FORM bindings; unbound values remain local. Binding does not configure persistence. Stepper optionally selects a local step; it does not submit, validate or
advance a business workflow. Breadcrumb accepts reviewed safe paths, anchors and public HTTPS URLs,
keeps labels as plain text and renders the final item as the current page without a link.

Alert, Progress and Chip use the same versioned, bounded FRAME module contract. Semantic palettes, geometry and text projection are shared by offline canvas and React/Vue output. Alert dismissal and Chip selection/removal are instance-local; equivalent configuration objects retain runtime state, while changed configurations/remounts reset it. Close/remove controls remain keyboard accessible and move focus to an instance-owned continuation or status. Progress is configured presentation, without backend task or FORM binding. Its indeterminate mode omits percentage and `aria-valuenow`; runtime animation respects reduced motion and canvas previews remain deterministic.

Avatar, Badge and Timeline share that FRAME contract. Avatar consumes only local PNG/JPEG/WebP image fills and falls back to authored text or initials when an image is absent or fails. Badge presents an authored count or decorative dot on a text host; it has no live unread-count or arbitrary child-slot contract. Timeline preserves authored event order, plain-text time labels and status markers; its retained inspector invalidates pending choices when the current configuration changes. These display modules neither request remote data nor add form or backend bindings.

Tooltip, Skeleton and Empty State use strict version-1 FRAME configurations and shared presentation geometry. Tooltip keeps its plain-text bubble instance-owned, closes on Escape, cleans up delayed work and positioning observers, and remains in the microfrontend overlay rejection set. Canvas paints only its trigger. Skeleton has bounded lines/shapes, no progress percentage and reduced-motion-aware runtime animation. Empty State has fixed host-owned illustrations and no automatic data detector or action contract. Neither module starts network requests.

Cascader uses a strict v1 FRAME envelope with up to 128 local items and six levels. A shared hierarchy parser rejects duplicate keys, cycles and invalid initial leaf paths. Canvas shows authored selection; React/Vue runtimes own progressive columns, full-path search and keyboard navigation. `moduleValueFields` provides optional writable array state and FORM bindings. Slider/Range, Rating and Date Range use the same contract with independent endpoint validators and reset invalidation. Explicit cross-FORM reassignment is unsupported and fails closed.

Walktour uses a strict v1 FRAME envelope with 1–12 steps and optional unique direct-child names. Compiler-only slot metadata preserves all child content exactly once and keeps authored placement. The same DOM controller owns React/Vue native-dialog presentation, target measurement, focus, reset and cleanup; missing targets become centered explanations. Canvas draws the inert start trigger and ordinary children, with no live overlay. No CSS selectors, arbitrary HTML, remote data, auto-clicks or business writes are accepted; microfrontend output is blocked.

Org Chart uses a strict v1 FRAME envelope with 1–64 items, at most eight levels and checked parent references. Shared deterministic layout places cards and connectors in Canvas and both web targets. The retained item editor commits valid hierarchies atomically; folding is instance-local runtime state. Plain-text labels/descriptions grant no remote-data or FORM authority.

Pagination uses a strict v1 FRAME envelope and shares deterministic page/width projections between Canvas and React/Vue. Only its exact reviewed identity receives numeric currentPage read/write bindings and total/pageSize read expressions. The runtime bounds controls independently of total, keeps invalid bound data explicit, and never writes merely to clamp a projection. The local paginated-list recipe consumes the same page state; no network or FORM authority is granted.

Descriptions keeps 1–24 bounded plain-text label/value pairs in a normal FRAME envelope. Shared width rules determine one to three columns for canvas and generated React/Vue description lists. The retained panel commits the paired list atomically and invalidates drafts on owner changes. Ordinary color INPUT controls instead use string state and FORM validation; a nameless native chooser never serializes its fallback black value as business data. Neither component adds remote access.

The Assets catalog has 62 component templates: 54 basic components and eight compositions. Single
Slider and Range slider recipes share one module identity. Insertion rechecks that the required
plugin is installed, enabled and compatible; recipes do not silently grant or install it.
The ordinary FRAME envelope preserves `.fig` geometry and metadata, not Figma execution of these
interactive behaviors.

Web/React and Tauri output use the complete reviewed interactive adapter set. Vue registers 35 of
the 42 bundled modules: Accordion, Alert, Avatar, Badge, Breadcrumb, Carousel, Chart, Chip, Code Block, Markdown, DataGrid, Date Range, Tree/TreeSelect, Popover/Confirmation, Descriptions, Pagination, Org Chart, Walktour, Cascader, Dropdown Menu, Modal, Progress, Rating,
Slide Menu, Slider/Range, Stepper, Table, Tabs, Timeline, Tooltip, Skeleton, Empty State, Upload Button, Video and VR Tour. Upload Button
validates local file selection without transferring or persisting bytes. The other seven modules keep
their authored shell and an explicit `vue-module-unsupported` warning. Expo and Flutter retain
unsupported-module warnings and static fallbacks for these modules. VR Tour has a separate,
reviewed WebView source adapter for configured scenes; it does not make other modules executable.

Compiler Preview Popout is a default-installed and default-enabled command-only built-in for the
Tauri desktop application. Its toolbar action re-enters the exact reviewed host command with an empty
Schema v2 parameter object; the plugin cannot provide a URL, window label, or native window options.
The host derives the URL from the active loopback Compiler Preview server and current route, then uses
its fixed window identity and native options. The command is UI-only and explicitly excluded from MCP.
Disabling or uninstalling the plugin removes the Pop out entry and closes an open compiler-preview
window.

AI Popout follows the same default-installed, command-only plugin model, but uses an independent
app-owned window and native capability. The main WebView remains the sole owner of AI transports,
ACP processes, credentials, editor context, approvals, and tool execution. The popup receives only a
strict, bounded, redacted projection of the active conversation and returns a closed set of typed
actions through a popup-only command; it cannot mount a second Chat runtime or invoke filesystem,
shell, credential, proxy, opener, or Compiler Preview commands. AI text is carried in a base64 JSON
envelope before it reaches native initialization or eval scripts. Disabling the plugin closes the
window without clearing or stopping the main AI session, and the command is excluded from MCP.

The Clipboard Toolkit is a command-only built-in. Its reviewed host adapters copy the active
selection as text, SVG, JSX, or PNG and reject invocation when no selection is active. The manifest
does not receive the selected nodes or clipboard API; the application action performs the bounded
read and write. PNG uses the browser image-clipboard API. The current Tauri capability set does not
grant native image writes, so that path fails visibly until a reviewed native image conversion and
IPC permission are added.

The Tauri React Exporter is an exporter-only built-in. Its reviewed host adapter packages generated
React source plus a Tauri scaffold into a `.zip` source archive through the application's save
flow. It never runs `npm`, `bun`, `cargo`, generated code, or a native build, and the plugin receives
no filesystem or process access.

The Expo React Native Exporter follows the same source-only boundary but dispatches through its own
exact trusted `adapterId` into the Compiler's Expo target. It emits native React Native source and an
Expo Router scaffold rather than post-processing DOM React output. Unsupported web-only IR must
produce a deterministic warning or an explicit authored-frame fallback; it must not be hidden behind
React Native Web or a generic WebView fallback. The explicit VR Tour adapter is the bounded
exception described below. The host archives and saves the generated files but never installs
dependencies, launches Expo, or invokes Android/iOS build tools.

The Unreleased Next.js, Capacitor, and Electron exporters instead transform a copy of the reviewed
React Compiler file map and then pass it through the same bounded archive/save boundary. Next.js
removes the Vite entry, adapts public environment names, and mounts the authored runtime client-side
inside an App Router catch-all route; it does not claim a Server Component or SSR translation.
Capacitor retains the Vite React output, switches multi-page navigation to hash routing, and uses a
relative asset base for a native WebView origin; it does not create Android/iOS platform projects.
Electron also uses hash routing/relative assets and emits a minimal main process with context
isolation and sandboxing enabled, Node integration disabled, and external navigation constrained to
HTTP(S). None of the three installs dependencies, starts its runtime, invokes native tooling, packages
binaries, or configures signing. Their synchronous Compiler stage is not cooperatively cancellable,
so their reviewed host registry keeps MCP exposure disabled and makes them UI/menu exporters only.

The opt-in Vue Exporter dispatches the shared IR through the dedicated Vue adapter and the common
path-safe, 64-MiB source archive boundary. It emits Vite + Vue 3 + TypeScript + Tailwind source,
editable SFC pages/components, Vue Router v4 for multiple pages, basic reactive state/bindings/events,
route/query expressions backed by `useRoute()`, safe optional/repeated/splat navigation parameters,
query/hash suffixes, the 34 reviewed module runtimes above, and byte-preserved assets. The exporter
does not install dependencies or execute generated code. Routerless single-page exports keep route
and query context empty and warn instead of inventing browser state.

The opt-in WeChat Mini Program, Taro, uni-app, and Mpx exporters use the same source-project host
boundary but dispatch the shared compiler IR through four dedicated platform adapters. A validated,
bounded SceneGraph snapshot enters a disposable compiler Worker; a separate bounded archive Worker
creates the ZIP. Generated projects preserve native pages and reviewed local raster assets; omit
AppID, credentials, custom font bytes, arbitrary remote code, and local file paths; and record every
unsupported web, module, Motion, provider, or server feature in `EXPORT_WARNINGS.md`. These targets
are source-only: they do not join Compiler Preview, dev-server, Deploy, CodePen, or CLI build flows,
and the exporters never install dependencies or launch a platform toolchain.

The reviewed Vue lowcode runtime includes bounded Toast and Confirm actions plus local form
validation. Toast supports `info`/`success`/`error`, six viewport positions, authored duration,
duplicate suppression, dismissal, a five-item cap, timer cleanup, and `aria-live`/`alert`/`status`
semantics. Confirm preserves authored confirm/cancel labels and consequent/alternate branches, treats
the backdrop and Escape as cancel, traps Tab, restores focus, and emits a named `role="dialog"`.
Local validation covers `required`, `pattern`, `minLength`, `maxLength`, `min`, `max`, and
`customExpr`; input/blur updates drive `aria-invalid`, `aria-describedby`, inline errors, and an
optional summary. Invalid submit prevents every authored submit handler. Remote asynchronous
validation deliberately emits no URL or `fetch`: it returns a generic unavailable error, blocks
submission, and records `vue-validation-async-unsupported`. Other modules, Motion,
prototypes/overlays, Supabase/auth/query/mutation/upload, server workflows, Stripe, i18n, analytics,
theme switching, React UI kits, and persistent document state remain omitted or reduced with
explicit `vue-*-unsupported` warnings. Authored `rawHtml` is a separate fail-closed boundary: Vue
emits an empty static shell plus `vue-raw-html-unsupported`, never the payload or a `v-html` binding.

Its trusted adapter observes cancellation through the atomic write boundary, so the MCP export
descriptor exists only while the plugin is installed and enabled. UI and MCP both run the same
no-fallback Worker pipeline: compilation and ZIP compression use separate disposable module Workers,
and abort terminates the active isolate. The main thread snapshots only public `SceneGraph` data
without transferring or detaching live buffers, and fails closed above 25,000 nodes, 4,096 images, or
a conservative 32-MiB structured-clone budget that counts every complete unique binary backing
buffer. The Worker bounds its response to 4,096 files, 4,096 warnings, and 64 MiB before posting it
back; the archive independently rechecks its path safety, file count, and 64-MiB source ceiling before
the atomic write. The installed-plugin UI reports choosing, preparing, compiling, archiving, saving,
and cancelling as text-backed live status, provides an accessible cancellation action, permits only
one active plugin export, and blocks disabling, updating, rolling back, or uninstalling the exporting
plugin until the session finishes. Leaving and reopening Settings reads the same host-owned session.

The plugin exporter's Vue font stage is intentionally local and bounded: it may reuse exact bytes
already retained by the renderer, present in the imported/downloaded cache, or shipped as reviewed
bundled assets, but it never starts an online provider or a new system-font request. Each candidate is
audited against its OpenType embedding flags and the reviewed family/style SHA-256 manifest. Only an
exact `verified_open` match with complete copyright, license, and notice material is copied; the ZIP
then receives `FONT-LICENSES.txt`. Restricted, mismatched, unknown, or incomplete faces are omitted
with explicit warnings while generated CSS retains the authored family names.

The CLI exposes the same adapter on `compile`, `build`, and `deploy` through `--target vue` (React
remains the default), and the compiler Preview **Target** switch restarts a framework-specific
React/Vue sidecar. Vue static builds use `@vitejs/plugin-vue`; multi-page builds and deployments still
require the host's SPA fallback. React-only shadcn and i18n controls are disabled in Preview and their
CLI flags fail closed for Vue instead of being ignored.

The framework-neutral preview bridge gives both React and Vue selection overlays, Alt/Option-click
selection back to the canvas, echo-suppressed bidirectional page navigation, bidirectional
collaborative document-state updates, and immediate Light/Dark synchronization across `data-theme`,
the `light`/`dark` classes, and `color-scheme`. It is emitted only under compiler `devMode` for the
editor Preview and is absent from source/static exports. Vue still emits no Motion runtime; enabling
Motion Debug receives `unavailable` immediately instead of leaving the panel waiting.

For either web target, the static builder writes only to a nonexistent/empty output directory or
replaces a directory whose valid, regular-file `.openpencil-build-output.json` marker came from a
preceding OpenPencil build and whose complete path set still exactly matches that manifest. An
unmarked non-empty directory, untrusted marker, or any missing/extra path fails closed; never weaken
this check or rely on Vite's destructive `emptyOutDir` default.

### Generated microfrontend composition

Microfrontend packaging is a compiler/build concern, not a new executable plugin surface. An
explicit `CompilerOptions.packaging.kind === 'microfrontend'` adds a self-contained lifecycle entry
to React or Vue output; an absent packaging option keeps the historical standalone file map. The
compiler owns the resulting app identity, framework, and route descriptor, and the library-mode
builder consumes that descriptor directly so caller overrides cannot make the runtime manifest lie
about the bundled lifecycle.

`@open-pencil/compiler/microfrontend` owns the v1 ABI, strict runtime/composition manifest parsers,
digest helpers, build, and composition Shell. The Shell verifies bytes before evaluating them,
mounts each app into an open Shadow Root, provides a Shadow-local portal target, and reconciles named
slots by longest static route prefix. Generated runtime globals and lifecycle cleanup must remain
app-scoped: a second mounted bundle may never dispose the first bundle's Motion, prototype,
generated-effect, state, theme, focus, or scroll-lock state. Default-output hash tests and a real
mixed React/Vue browser composition are release gates for changes in this area.

The direct ESM ABI is same-realm trusted composition, not iframe/process isolation or Module
Federation. Digest pinning detects changed bytes but is not publisher authentication. Remote v1
coordinates are public HTTPS, no-credential, redirect-free, bounded and CORS-dependent; private
registries and publisher signatures need a later trust protocol. The current verified Blob import
also requires a deployment CSP that permits `blob:` scripts.

The Static Accessibility Audit command runs the host accessibility lint preset and returns a bounded
report. It is not complete WCAG conformance or certification: screen-reader naming/alternatives,
runtime focus order, form announcements/dynamic state, and contrast that depends on variables,
images, gradients, or complex compositing remain explicitly unevaluated.

The Unreleased Static Design System Audit walks the current graph cooperatively with an
`AbortSignal`. It reports token collection/mode/reference/alias/binding inconsistencies; component-set
variant definition, option, and combination issues; advisory four-pixel spacing-scale drift; text
style divergence; and broad font-family/font-size scales. Hard limits include 25,000 nodes, 10,000
variables, 1,000 collections, 1,000 issue details, and a 512-KiB report. The result marks truncation and
lists what was not evaluated. It does not certify semantic naming/governance, runtime theme values,
visual interaction states, nested overrides, font licensing/availability/glyph coverage, responsive
typography, or final rendering. The engine alone is not availability: the command must also be present
in the bundled manifest and startup-frozen host command registry.

The Design Tokens exporter emits deterministic, bounded JSON for published variables. Variables with
`hiddenFromPublishing` are excluded, while aliases between exported variables are preserved as alias
IDs. Aliases to hidden or missing variables, cycles, and missing mode values fail closed. The Figma
Editable Projection exporter runs the `figma-compatible` export profile into a derived `.fig` without
mutating the source graph. The result favors native editable Figma layers; OpenPencil interactions and
plugin runtime behavior are not executable in Figma and are not a lossless round-trip guarantee.

## AI and MCP

Use the generic operations for every registered module:

- `list_modules` discovers enabled definitions and property schemas.
- `create_module` creates a native frame with validated defaults or overrides.
- `read_module` validates and returns a frame's module identity and config.
- `update_module` requires the current plugin/module identity and validates the merged config before
  one undoable mutation.

Unknown or invalid module data remains preserved for repair instead of being silently rewritten.
Do not add a separate tool family for each module unless it performs a genuinely different bounded
operation.

The application projects each installed, enabled, host-compatible declarative contribution that the
host explicitly marks MCP-safe into the MCP catalog: modules become add tools, commands become run
tools, cancellable exporters become export tools, and explicitly session-authorized connector
queries become query tools. Connector mutations stay out of MCP and require a fresh confirmation in
the installed-plugin UI. With all bundled plugins installed and enabled but no connector session
grant, the current catalog exposes reviewed module add, command run and exporter tools according to
their registered MCP policy. Authorized connector queries can add temporary query tools. Vue source export is
MCP-visible only while its opt-in plugin is installed
and enabled. The Tauri, Next.js, Capacitor, Electron, Expo,
Flutter, and Figma source/projection exporters remain UI-only until their synchronous
Compiler/encoder stages support cooperative cancellation. WeChat Mini Program, Taro, uni-app, and
Mpx also remain UI/menu-only despite cooperative Worker cancellation because platform build,
permission, package, and signing review stays outside the source-export contract. Static Design
System Audit can become a
run tool only after its cancellable implementation and exact v2 manifest are both centrally
registered. Tool names contain a canonical contribution SHA-256 identity. Store changes trigger
`notifications/tools/list_changed`; disablement, removal, or host disconnect removes the descriptor,
and execution rechecks live state so a client-cached name cannot bypass revocation. Manifests cannot
supply arbitrary MCP handlers, and an installed-but-disabled contribution remains absent. Revoking a
connector grant removes its query descriptor and aborts matching in-flight calls.

The default-enabled Supabase Backend Provider contributes only the exact-reviewed
`audit-backend-provider` and `plan-backend-provider` run tools. Their closed input is `target` plus
`mode`; execution re-resolves live package, command, contribution, provider, and adapter authority,
then calls Backend planning without artifact emission. Results are bounded secret-free metadata.
The tools cannot accept or resolve credentials, emit files or SQL, Apply a migration, change RLS,
deploy a function or frontend, or invoke a provider network API.

## Publisher and catalog workflow

The CLI operates only on explicit local files. It never downloads a catalog entry or executes plugin
code:

```sh
# Validate an unsigned payload or signed manifest.
openpencil plugin manifest validate plugin-payload.json

# Sign with an Ed25519 PKCS8 private key, then verify with the SPKI public key.
openpencil plugin manifest sign plugin-payload.json \
  --private-key publisher-private.pem -o plugin.json
openpencil plugin manifest verify plugin.json \
  --public-key publisher-public.pem --key-id publisher-2026

# Build and verify the separately signed catalog index.
openpencil plugin catalog build catalog-payload.json \
  --private-key catalog-private.pem --key-id catalog-root-2026 -o catalog.json
openpencil plugin catalog verify catalog.json \
  --public-key catalog-public.pem --catalog-id example-catalog \
  --key-id catalog-root-2026

# Validate/sign the separate compute package, pinning it to the accepted manifest digest.
openpencil plugin runtime validate runtime-payload.json
openpencil plugin runtime sign runtime-payload.json \
  --private-key publisher-private.pem -o runtime.json
openpencil plugin runtime verify runtime.json \
  --public-key publisher-public.pem \
  --plugin-id example-plugin --plugin-version 1.0.0 \
  --publisher-id example-publisher --key-id publisher-2026 \
  --manifest-digest <manifest-sha256-base64url> \
  --digest <runtime-sha256-base64url> --byte-length <canonical-byte-length>

# Build/verify the root-signed index; these commands do not fetch or run its entries.
openpencil plugin runtime-index build runtime-index-payload.json \
  --private-key marketplace-root-private.pem --key-id marketplace-root-2026 \
  -o runtime-index.json
openpencil plugin runtime-index verify runtime-index.json \
  --public-key marketplace-root-public.pem \
  --index-id openpencil.marketplace.runtime --key-id marketplace-root-2026 \
  --digest <runtime-index-sha256-base64url>
```

CI may pass the **name** of an environment variable through `--private-key-env` or
`--public-key-env`. The CLI resolves that variable only for the command and does not print or write
the key. `runtime verify` and `runtime-index verify` require all release coordinates, digest pins,
and the runtime package's canonical byte length; obtain them from the accepted root-signed index,
not from the downloaded artifact being checked. Use `--json` for structured validation output.
Reproducible publication should verify every
artifact, host immutable URLs, and update the marketplace root through reviewed source control before
rotation. The reference marketplace CLI provides the separate serve/publisher/review/publication
workflow; use `bun run marketplace --help` from this repository for the exact deployment commands.

## Adding a trusted adapter or compute runtime

Adding a usable module still requires all of the following in the application release:

1. A strict `ModuleDefinition` with bounded defaults, exact config validation, property metadata,
   and native frame creation.
2. A deterministic Canvas adapter registered by `pluginId/moduleType`.
3. A framework-neutral Compiler lowerer and target adapter under the same identity.
4. A bundled or publisher-signed manifest whose `adapterId` maps to that exact trusted definition.
5. Canvas, Compiler, AI/MCP, store lifecycle, compatibility, and fail-closed regression tests.

Adding a usable connector similarly requires a strict schema v2 contract, an exact reviewed host
adapter, central registry/Broker wiring, credential-slot and Settings controls, normalized bounded
results, redacted audit behavior, lifecycle cancellation, and fail-closed tests. Query operations are
eligible for dynamic MCP only when the host marks them safe and the user authorizes the exact current
package identity; mutation operations remain UI-only with per-call confirmation.

Do not dynamically import a path or URL taken from a manifest. A compute runtime additionally needs
a publisher-signed runtime package, exact declarative digest, root-index entry, static WASM safety
validation, explicit local capability grant, and runtime manager/audit tests. It cannot register a
Canvas/Compiler adapter.

The reference control plane supplies submissions and moderation, but public identity recovery,
teams, payments, ratings/reviews, abuse operations, external transparency witnesses, production key
custody, backups, production deployment, JavaScript/native execution, write/network/filesystem
capabilities, and automatic update acceptance remain outside the verified Phase 3/4 boundary.

## Manual production handoff

The following steps intentionally require an operator and are not automated by the repository:

1. Generate the marketplace root Ed25519 key in an offline or hardware-backed environment, define a
   reviewed rotation/recovery ceremony, initialize the owner-only signer policy from an independently
   approved first-state digest, and package only the public SPKI key in application/server trust
   configuration. Back up the signer policy with anti-rollback controls; same-user filesystem modes
   alone do not provide hardware-backed rollback resistance.
2. Choose the final HTTPS origin before signing the first release. Configure DNS, TLS termination,
   immutable artifact caching, request-size/rate limits, and proxy rules that expose only public
   routes. Keep admin routes on loopback, reject every online private-key input, and run Root signing
   on a separate offline machine.
3. For every sequence, durably create and reserve one exact online handoff, move the handoff plus a
   read-only immutable-artifact mirror offline, compare the human review and digest out of band, sign,
   then import only the exact Root-authorized bundle. Rehearse write-before-reserve recovery, signer
   crash replay, import lost-ack replay, explicit reservation cancellation, emergency shrink-only
   revocation, and explicit revocation recovery. A reservation intentionally has no automatic expiry.
4. Back up SQLite and the content-addressed artifact directory as one consistency unit. Exercise
   restore from every supported schema generation, verify the complete audit hash chain and active
   publication reservation/completion receipts, and publish signed or independently witnessed audit
   heads if external rollback detection is required. The current online audit reader has no separate
   no-key attestation by itself.
5. Rebuild the fork with `VITE_OPENPENCIL_MARKETPLACE_TRUST_CONFIG`, then perform real Tauri
   restart/offline/update/revocation tests on macOS, Windows, and Linux. Separately add the production
   CSP, local-origin navigation policy, debug-only capabilities, and narrower filesystem/shell
   scopes described above.
6. Select and integrate any public account/OAuth, organization, email recovery, billing, tax,
   ratings/reviews, abuse-reporting, sanctions, refund, and support systems. None of those systems is
   implied by the local publisher-signature/admin-token reference service.

## VR Tour module

`open-pencil.vr-tour` is an opt-in trusted host module stored as a versioned FRAME envelope.
Core owns the bounded room/hotspot contract and deterministic offline Canvas drawing. App room
forms commit room deletion, incoming-link cleanup and initial-room reconciliation atomically.
The React and Vue compiler adapters share a reviewed Photo Sphere Viewer runtime with exact
package pins and explicit cleanup. No document-provided code or iframe URL is executed.

Only this exact module identity accepts the `panoramaUrl` expression binding. The compiler tracks
its expression dependencies; runtime values are checked against the same closed image-URL policy
and never become arbitrary config. An invalid bound value does not fall back to static rooms.
Changing the URL disposes the previous viewer, aborts loading and clears load authorization.
The rental starter uses this field for selected-property integration and rechecks plugin
installation/enablement before creating or applying module pages.

Ordinary browser preview reports the dedicated unsupported capability without expanding its CSP.
Desktop preview and generated source projects carry the pinned local runtime and CSS. Mobile
source targets retain their existing explicit unsupported-module fallback.

### Reviewed 8K sample pack

The optional sample pack contains the unchanged **8192 × 4096 Tonemapped JPG** originals of
[Cayley Interior](https://polyhaven.com/a/cayley_interior) and
[Lebombo](https://polyhaven.com/a/lebombo), by Greg Zaal under
[Poly Haven's CC0 license](https://polyhaven.com/license). Together they occupy 6,456,319 bytes
(about 6.5 MB). The files and source manifest live in `packages/demos/vr-tour/`; they are not
imported into the editor bundle or loaded at startup. These are independent residential
samples. Hotspot links demonstrate navigation, not adjacent rooms in one verified property.

`packages/core/src/plugins/vr-tour/sample-assets.ts` owns the reviewed metadata. The app installer
in `src/app/plugins/vr-tour/assets/` accepts only those fixed metadata objects and downloads only
their pinned public source URLs. Requests omit credentials and referrers, reject redirects and
unexpected final URLs, and enforce the JPEG response type, bounded byte length, SHA-256 digest
and SceneGraph image hash. The upstream encoded-space download URLs are a narrow installer
exception; they do not widen the runtime's closed panorama-URL policy.

`installAppPlugin()` prepares the pack only after checking the exact `app-bundle` plugin, then
rechecks its identity before marking installation complete. The complete pack must pass durable
cache readback first. A failed download, invalid image or failed write leaves installation
incomplete with a localized retry message. Explicit retries reuse verified files and repair only
missing or invalid entries. Cache reads and opening existing documents never initiate downloads.

Browser storage uses the dedicated `open-pencil-vr-tour-samples-v1` IndexedDB database. Tauri uses
the existing native app cache under a pack-digest namespace. Uninstall invalidates active and
queued repairs, waits for an in-flight cache write, and removes only plugin-owned cache bytes.
It does not remove images embedded in documents. Previously installed VR plugins are not silently
reinstalled or repaired after an upgrade: users select a VR module and explicitly choose **Use
real residential samples** to prepare any missing cache and apply the pack.

### Document assets and interface language

The sample button requires the installed, enabled bundled module. It captures the concrete editor,
graph and selected node before preparing assets, and checks them again before applying changes.
Disposing the panel cancels its request. A viewer bound to a selected rental property's
`panoramaUrl` cannot have its binding replaced through this sample action.

Applying samples embeds their bytes in `graph.images` and updates the scene configuration in one
undo step. It preserves the user's tour title and interface language. Undo and redo retain the
original editor instance even after switching tabs. The images survive `.fig` save/reopen; the
OpenPencil clipboard also carries referenced sample images from exact, valid VR FRAME modules,
including descendants, without copying unrelated images or fetching missing ones.

React and Vue exports include only referenced, persisted samples whose bytes still match the pins,
at `public/assets/vr-tour/`. Missing or modified samples produce actionable compiler warnings.
`public/assets/vr-tour/SOURCES.json` records the samples actually exported, their author, source
and license URLs, hashes, byte lengths and dimensions, plus the independent-residences explanation.
Documents with no sample references emit neither the pack nor its attribution file. Runtime image
loading still requires an explicit **Load panorama** action, including after a scene change.

The version 1 config accepts `locale: 'en' | 'zh-CN'`. Legacy configs without this field retain
English. New app insertions use the editor language, and the property panel offers an explicit
interface-language selection. Generated runtimes use that setting rather than browser language
detection: loading, errors, retry guidance, controls, accessible names, PSV hints and image-header
validation messages share the selected language. Authored room and hotspot labels remain document
content. Applying samples respects an explicitly English tour inside a Chinese editor.

### Expo, Flutter and Taro hybrid source exports

Configured static VR modules now emit a shared `vr-tour-web/` source project. Its pinned local
esbuild preparation bundles PSV, CSS, the authored configuration and referenced saved samples into
self-contained HTML. The compiler itself performs no installation, network request or code execution.
Source images are split into at most 1-MiB binary chunks, reassembled and SHA-256 checked during
preparation; the normal source/archive budgets still apply. `SOURCES.json` preserves sample provenance.

The mini-program host admits this source project only for a known Taro export request. It validates
the closed manifest and complete chunk digests, regenerates the source project, and requires every
file to match exactly. Authored data still receives credential and local-path checks. Only the two
reviewed public samples, matched by their actual full-byte SHA-256 and length, bypass binary-text
metadata scanning; other images and other mini-program targets retain the existing checks.

- Expo adds the SDK-compatible WebView dependency only when a static VR module is present. Normal
  npm start/android/ios scripts prepare `src/vr-tour-html.ts`; direct tool invocations must run
  `npm run prepare:vr-tour` first. The native component blocks external navigation and releases its
  WebView when backgrounded or its Expo Router screen loses focus.
- Flutter adds `webview_flutter`, explicit HTML assets and `OpenPencilVRTourWebView`. Run
  `npm install --prefix vr-tour-web` and `node vr-tour-web/build.mjs` before Flutter commands.
  The generated README records Flutter/Dart and platform requirements. Unsupported platforms show
  a message; native lifecycle transitions release the WebView and recreate it when resumed.
- Taro leaves images and browser code outside `src/`. A native launch button opens a dedicated
  full-page WebView route. Build and deploy `vr-tour-web/dist/` to HTTPS, then configure the exported
  base URL and the WeChat business domain. Missing configuration or an unknown tour key cannot
  navigate. Personal-type WeChat accounts cannot use web-view. Export never publishes a website.

The shared player preserves explicit image loading and room-selection semantics. It downsizes the
display image to at most 4096 pixels wide for mobile GPU use while retaining original source bytes;
initial decoding can still require substantial memory. The local asset loader accepts only emitted
image locators; external image fetches keep the existing URL, CORS, byte, timeout and image-header
checks. Player JavaScript comes only from the generated local bundle. `pagehide` and native wrapper
cleanup dispose the active PSV instance and revoke its Blob URL.

Dynamic `panoramaUrl` bindings produce target-specific unsupported warnings and a blocked viewer,
never an authored fallback image. Live rental-backend bindings remain React/Vue-only. Gyroscope,
headset support, native mobile compilation/signing and WeChat hosting/account/device acceptance
are separate from this source export capability.

### Verification entry points and boundaries

The checked-in originals make asset, persistence and export unit tests independent of the network:

```sh
bun test tests/engine/app/plugins/vr-tour/ \
  tests/engine/clipboard/openpencil/vr-tour.test.ts \
  tests/engine/clipboard/openpencil/images.test.ts \
  tests/engine/compiler/vr-tour/
```

These include fixed-source and integrity checks, cancellation, cache readback, scoped removal,
cross-document undo/redo, language preservation, clipboard transport, real-image `.fig` roundtrip
and React/Vue output bytes and provenance. They do not exercise a native cache on a real device.

After building the workspace packages, use Node 24 and isolated ports for the canonical browser
suite. The runner uses Bun to generate fixtures and the public built compiler sidecar to serve them:

```sh
OPENPENCIL_TEST_PORT=15436 OPENPENCIL_TEST_MCP_PORT=17616 \
OPENPENCIL_TEST_REUSE_SERVER=0 \
OPENPENCIL_VR_REAL_ASSETS="$PWD/packages/demos/vr-tour" \
node node_modules/@playwright/test/cli.js test \
  tests/e2e/properties/modules/vr-tour-samples.spec.ts \
  tests/e2e/compiler/vr-tour/samples.spec.ts \
  tests/e2e/compiler/vr-tour/locale.spec.ts \
  tests/e2e/compiler/vr-tour/runtime.spec.ts \
  tests/e2e/compiler/vr-tour/rental.spec.ts \
  --project=openpencil
```

The properties sample test uses locally intercepted, pinned originals by default; setting
`OPENPENCIL_VR_SAMPLE_LIVE=1` explicitly opts into the official CDN download. The compiler sample
test serves generated images and `SOURCES.json` through real local HTTP without intercepting image
responses. Set `OPENPENCIL_VR_SAMPLE_EXPORT_ROOT` to a directory containing matching `react/dist`
and `vue/dist` builds to add production-static coverage; generate these projects with
`generatedVRTourSampleFixture()` from `tests/helpers/compiler/vr-tour/samples.ts` and use their
emitted package manifests. No external image download is required for the default suite.

The locale and photographic rental tests require `OPENPENCIL_VR_REAL_ASSETS`; the general tour
test retains a synthetic fallback. The older component-export harness,
`tests/e2e/compiler/vr-tour/export.spec.ts`, separately requires `OPENPENCIL_VR_EXPORT_ROOT` and
the real-assets directory. It uses `runtimeFiles(target, true)` fixtures with test control buttons,
not a complete rental backend.

Chromium checks exercise PSV, Three, JPEG decoding, WebGL, mouse/keyboard navigation, Chinese
controls, failure/retry, cancellation and resource cleanup. Screenshots wait for the PSV canvas
container's opacity to reach 1. Rental API reads and authentication remain fixtures. Keep individual
run logs and screenshots in the local validation report; these test entry points do not imply
native Tauri installation/restart/WebView, headset, live OIDC, live database or production CDN/CORS
acceptance.
