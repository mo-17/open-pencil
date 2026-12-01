# OpenPencil

[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![npm](https://img.shields.io/npm/v/@open-pencil/cli?label=%40open-pencil%2Fcli)](https://www.npmjs.com/package/@open-pencil/cli)
[![Discord](https://img.shields.io/badge/Discord-join-5865F2?logo=discord&logoColor=white)](https://discord.gg/4wXc9fuZfm)
[![GitHub Discussions](https://img.shields.io/github/discussions/open-pencil/open-pencil?logo=github&label=Discussions)](https://github.com/open-pencil/open-pencil/discussions)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-support-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/dannote)

Open-source design editor. Opens `.fig` and `.pen` design files, includes built-in AI, and ships as a programmable toolkit with a headless Vue SDK for building custom editors.

> **Status:** Active development. Usable today, with some rough edges as features evolve.

**[Try it online →](https://cloud.openpencil.dev/demo)** · [Download](https://github.com/open-pencil/open-pencil/releases/latest) · [Documentation](https://openpencil.dev) · [Roadmap](https://openpencil.dev/development/roadmap) · [llms.txt](https://openpencil.dev/llms.txt)

![OpenPencil](packages/docs/public/screenshot.png)

## Installation

**macOS (Homebrew):**

```sh
brew install --cask openpencil
```

Or download from the [releases page](https://github.com/open-pencil/open-pencil/releases/latest), or [use the web app](https://cloud.openpencil.dev) — no install needed.

Requires macOS 13 or later with current Safari updates, Windows 10 or later, or Linux with WebKitGTK 2.40+; the web app needs Chrome 111, Edge 111, Firefox 128, or Safari 16.4 or later. See [system requirements](https://openpencil.dev/getting-started#system-requirements).

Official builds send one anonymous ping a day and share usage stats only if you agree. The [privacy page](https://openpencil.dev/overview/privacy) lists every field, everything else the app sends, and how to turn it off.

## What it does

- **Opens `.fig` and `.pen` files** — read and write native Figma files, open supported pen.dev documents from the app or OS file browser, copy & paste nodes between apps
- **Visible local status** — distinguish original-file saves, local recovery snapshots and cloud synchronization, with timestamps and retry actions. Inspect managed-preview environment checks on each computer, and see agent-reported ACP context usage in chat. See the [repeatable acceptance checklist](packages/docs/development/stability-acceptance.md) for browser, desktop and second-computer verification.
- **AI builds designs** — describe what you want in chat with a curated set of common design operations, including real buttons, inputs, forms, lists, and other lowcode controls. Connect OpenRouter, Anthropic, OpenAI, Google AI, DeepSeek, Z.ai, MiniMax, or compatible endpoints; optionally enable cited web search, hosted code execution, or Remote MCP tools per model (per-call approval for Direct chat; agent-owned policy for ACP)
- **Fully programmable** — headless CLI, XPath queries, Figma Plugin API plus an `openpencil` API via `eval`, MCP server for AI agents, and desktop agent integrations for Claude Code, Codex, Antigravity CLI, Gemini CLI, Cursor, Grok Build, and Pi
- **Lint, convert, and extract tokens** — inspect documents, lint naming/layout/accessibility, convert between supported formats, analyze colors/typography/spacing/clusters, and extract design tokens
- **Components and variants** — create reusable components, group variants into component sets, insert local assets as instances, and switch variants from the inspector
- **Design workbench** — find components and enabled plugin modules by source, category or description, keep favorites, and insert them into the canvas. Import optional variable presets without changing existing designs; review a generated design brief and add it to AI input when ready. See [components](packages/docs/user-guide/components.md), [variables](packages/docs/user-guide/variables.md) and [AI handoff](packages/docs/programmable/ai-chat.md#review-a-design-brief).
- **Working controls** — give a component a Reka UI behaviour (switch, slider, tabs, text field, …) and preview it live over the canvas, with real inputs, focus, and keyboard
- **Image vectorization** — convert image layers into editable vector layers with Recraft or fal.ai
- **Canvas origin navigation** — move origin `(0, 0)` to the active canvas view's top-left beside the zoom control, keeping the current zoom and selection.
- **Adaptive canvas performance** — use Automatic mode or choose resource saving, balanced, or
  smoothness-first rendering. Ordinary pointer, drag, pan, and zoom interaction stays on the native
  display cadence; the selected level dynamically budgets generated effects, collaboration cursors,
  retained scene work, decoded-image wrappers, font loading, FIG parsing, and background layout.
  Longer page font/fallback preparation reports non-blocking canvas progress instead of appearing
  stuck, while short operations complete without flashing a status
- **Design-to-code export** — export selections as JSX/Tailwind, generate token outputs, and map designs into component-oriented code workflows
- **Code-based motion** — author bounded MotionSpec v1/v2/v3 timelines, structured channels, and
  cubic paths; choreograph page/frame scenes; build multi-node recipes, continuous drivers,
  prototypes, and Smart Match transitions; use personal, shared, or signed Team libraries; trigger
  tracks from lowcode workflows; compile to CSS/WAAPI with live reduced-motion handling; export
  deterministic PNG sequences or GIF plus capability-gated WebM/MP4; embed the public SSR-safe
  Motion Runtime SDK; and generate a fail-closed Figma Motion Plugin API adapter for the verified
  native subset
- **Lowcode app publishing** — turn pages into React/Tailwind apps with state, bindings, form validation, Supabase schema inspection and RLS guidance, authenticated client/server workflows, environment-scoped runtime configuration, i18n, shadcn/ui output, preview diagnostics, build, and deploy flows. Optional Application mode selects business pages and an entry Frame per page while keeping reference designs and component pages editable. An optional shared shell reuses a desktop sidebar/header or mobile navigation layout with an empty content region, without moving authored entries. Application pages can opt into session-only recovery of bound page state and window scroll in React/Vue; navigation supports push, replace and safe back with an internal fallback. Optional entry conditions and unsaved-change confirmation protect Web navigation while business workflows remain responsible for saving and server permissions. Design mode remains the default and retains the existing export range. Switch Compiler Preview and the `compile`/`build`/`deploy` CLI between the full React target and the bounded Vue 3 target; preview refresh supports Auto (default), On save, Manual and Real-time policies with single-flight latest-change scheduling
- **Backend Provider boundary** — normalize data, auth, workflow, capability, and migration intent into
  provider-neutral IR; resolve only data-only declarations backed by trusted static adapters; emit
  deterministic local artifacts; and keep Inspect/Review/Confirm/Apply/Verify plus strict production
  evidence in a separate host-owned release controller. Supabase is the first bundled Provider;
  Desktop review supports React and Vue, with the chosen framework retained through staging
  Apply, capability verification, and migration export. Compilation and preview never modify a
  remote database or deploy a server runtime
- **Business application templates** — create and combine CRM, commerce, booking, publishing and collaboration workflows. Add procurement/inventory, two-stage enterprise approvals, fixed-question surveys, text courses with instructor grading, moderated communities, asset custody, quote/contract fulfillment, or recruitment and employee transitions; export editable React/Vue pages and a NestJS backend. All 25 starters include compact web layouts with mobile navigation, single-column cards and grouped form fields. The embedded preview offers device presets, custom dimensions, continuous width adjustment, larger-text and keyboard-obstruction simulations without resetting form state. Opt-in adaptation diagnostics locate overflow and text-clipping risks on the canvas. See [the template guide](packages/docs/development/backend-business-templates.md).
- **Responsive editing** — edit one breakpoint at a time, inspect inherited branch values, pin or restore individual overrides and preview the matching Web width. Preserve base canvas geometry and undoable `.fig` settings; overlapping compact rules take precedence below 1280px.
- **Optional Prisma CRM export** — install the experimental NestJS + Prisma 8 CRM provider, select it for an existing CRM application, and export React/Vue sources with Prisma customer queries and retained `pg` transactions. The default NestJS provider and its desktop preview remain separate. See [the CRM guide](packages/docs/development/backend-nestjs.md#experimental-prisma-8-crm-export).
- **Editable dialog content** — create a custom Modal body, edit its original nodes on a focused canvas, and return to a trigger that shows its configured icon and label. Content creation and edits support Undo.
- **Built-in plugin marketplace** — manage 92 reviewed plugins with 97 module, command, exporter,
  connector, storage-provider, and backend-provider contributions: 39 editable modules, 13 bounded commands, 13
  source/data exporters, 22 host-reviewed connectors, three Backend Providers (Supabase, NestJS and experimental Prisma CRM), and four default-enabled Google Drive,
  OneDrive, Aliyun Drive, and Baidu Netdisk Storage declarations. The opt-in additions include 17 read-only external-service connectors, local
  Application Security Readiness, and safe deployment-plan reviews for Vercel and Cloudflare Pages
- **Local-first cloud documents** — connect the Tauri desktop app to Google Drive, OneDrive, Aliyun
  Drive, or Baidu Netdisk through reviewed OAuth flows. Google uses the narrow `drive.file` scope;
  OneDrive uses the service-enforced `Files.ReadWrite.AppFolder` boundary for `Apps/OpenPencil`;
  Aliyun Drive uses its service-enforced folder-style root; Baidu Netdisk stays under
  `/apps/OpenPencil`. After the local document
  index and Outbox pass live durable IndexedDB probes, OpenPencil saves
  locally before queuing background uploads, resumes pending work after restart, uses resumable
  transfers, uses incremental change cursors for Google Drive, and preserves concurrent edits as
  conflict copies. A production memory fallback blocks cloud operations and directs users to export
  open work as a local `.fig`; it never claims offline or restart safety. Resumable session URLs are process-local,
  so an ambiguous remote success followed by an app crash is preserved as a conflict copy instead of
  risking a silent overwrite. Self-managed S3-compatible storage remains an advanced alternative
- **Vue SDK for custom editors** — headless components and composables for embedding OpenPencil into other apps or building workflow-specific editing surfaces. [Read the SDK docs →](https://openpencil.dev/programmable/sdk/)
- **Real-time collaboration** — share a peer-to-peer room over WebRTC with no server or account, or edit Cloud documents together. Cursors, presence, follow mode, voice calls, and fine-grained MotionSpec v3 timeline merging
- **Optional Cloud** — keep documents on your team's own [OpenPencil Cloud](https://openpencil.dev/cloud/) server, or on the hosted service once it opens, and share them by invitation
- **Auto layout & CSS Grid** — flex and grid layout via Taffy WASM, with gap, padding, alignment, track sizing
- **~20 MB desktop installers** — Tauri v2 for macOS, Windows, Linux. Also runs in the browser as a PWA

## CLI

```sh
npm install -g @open-pencil/cli
# or: bun add -g @open-pencil/cli
```

### Inspect design files

Browse node trees, search by name or type, dig into properties — all without opening the editor:

```sh
openpencil tree design.fig
openpencil find design.pen --type TEXT
openpencil node design.fig --id 1:23
openpencil info design.fig
```

```
[0] [page] "Getting started" (0:46566)
  [0] [section] "" (0:46567)
    [0] [frame] "Body" (0:46568)
      [0] [frame] "Introduction" (0:46569)
        [0] [frame] "Introduction Card" (0:46570)
          [0] [frame] "Guidance" (0:46571)
```

### Query with XPath

Find nodes by type, attributes, and structure:

```sh
openpencil query design.fig "//FRAME[@width < 300]"  # Frames under 300px
openpencil query design.fig "//SECTION//TEXT"        # Text inside sections
```

### Export, convert, and import

Render to PNG, JPG, WEBP, SVG, PDF, PPTX, HTML, JSX, Storybook stories, or `.fig`, convert between document formats, and turn HTML/CSS into editable layers:

```sh
openpencil export design.fig                           # PNG
openpencil export design.fig -f jpg -s 2 -q 90        # JPG at 2x, quality 90
openpencil export design.fig -f fig --page "Page 1"   # Export a page as .fig
openpencil export design.fig -f pdf                     # PDF
openpencil export design.fig -f tailwind-jsx   # Tailwind JSX
openpencil export design.fig -f html --css tailwind    # Tailwind HTML fragment
openpencil export design.fig -f html --html standalone --assets external # HTML + assets
openpencil convert design.pen -f fig -o output.fig     # Convert between document formats
openpencil convert animated.pen -f pen -o updated.pen # Source-preserving Motion metadata write
openpencil motion export animated.fig --node 1:23 --fps 30 -o motion-frames # PNG sequence
openpencil motion export animated.fig --node 1:23 --format gif -o motion.gif # Built-in GIF89a
openpencil motion export animated.fig --node 1:23 --format webm -o motion.webm # FFmpeg capability
openpencil export design.fig -f storybook --framework vue # Storybook stories per component
openpencil import page.html --css styles.css -o page.fig # HTML/CSS → editable .fig
```

The `.pen` writer currently updates MotionSpec metadata only on documents originally read from
`.pen`; it preserves untouched foreign/future metadata and rejects conflicting unknown-schema,
structural, or visual changes instead of emitting a lossy Pencil document. Use `.fig` for general
editing and conversion.

DOM/CSS input flows through `@open-pencil/dom-css`, so HTML, authored CSS, and Tailwind utility CSS can become editable OpenPencil layers:

```sh
openpencil lint design.fig --preset strict  # Naming, layout, accessibility
openpencil analyze colors design.fig        # Also typography, spacing, clusters
openpencil variables design.fig             # Variables and collections
```

```
#1d1b20  ██████████████████████████████ 17155×
#49454f  ██████████████████████████████ 9814×
#ffffff  ██████████████████████████████ 8620×
#6750a4  ██████████████████████████████ 3967×
```

### Script with the Figma Plugin API

`eval` exposes Figma's Plugin API and OpenPencil's `openpencil` API. Modify the file, write it back:

```sh
openpencil eval design.fig -c "figma.currentPage.selection.forEach(n => n.opacity = 0.5)" -w
```

### Adapt Motion to Figma (Beta)

Generate a self-contained Figma plugin script for a node whose `MotionSpec` fits the verified
[official Motion API](https://developers.figma.com/docs/plugins/api/Motion/) subset:

```sh
openpencil motion inspect figma-motion-snapshot.json --json
openpencil motion apply design.fig --node 1:23 --emit script -o apply-motion.js
openpencil motion clear figma-motion-snapshot.json --emit snapshot -o clear-motion.json
```

The safe default targets one selected Figma node, replaces only Motion previously owned by the
OpenPencil adapter, and refuses unsupported triggers, timing, properties, or conflicting native
state. Use `--target-node`, `--conflict-policy replace-all`, or `--allow-timeline-growth` only when
that broader target or mutation is intentional. This bridge applies through Figma's official
Plugin API; OpenPencil still does not synthesize undocumented native timeline payloads directly
inside `.fig` archives.

### Share Motion preset libraries

Publish a personal preset JSON file as a readonly, versioned shared manifest, then import, check,
and explicitly accept updates from its declared file or HTTP(S) source:

```sh
openpencil motion presets publish personal.json --publisher-id design-team --publisher-name "Design Team" --library-id product-motion --library-name "Product Motion" --source-version v1 -o product-motion.json
openpencil motion presets import product-motion.json -o accepted.json
openpencil motion presets check accepted.json -o checked.json
openpencil motion presets accept checked.json -o accepted-v2.json
```

`check` records that a source version is available without replacing the accepted preset snapshots.
Only `accept` replaces them. Add `--json` to any command for machine-readable output.

### Control the running app

Omit the file argument and the CLI works on the document open in the editor:

```sh
openpencil tree                                 # Inspect the live document
openpencil documents list                       # Also open, new, save, close, activate
openpencil tool call get_selection              # Run any MCP tool
openpencil undo                                 # Undo the newest automation change
openpencil settings set appearance.theme light  # Change editor settings
```

Applicable inspect and report commands support `--json` for machine-readable output.

### Generate backend artifacts locally

Backend Provider commands consume a strict local `BackendApplicationSpecV1` JSON file and can
validate, plan, emit, and audit deterministic artifacts without connecting to a database or reading
credentials:

```sh
openpencil backend validate backend-application.json --json
openpencil backend plan backend-application.json --backend-provider supabase --target react --json
openpencil backend emit backend-application.json -o local-backend-artifacts --json
```

There is no Backend Apply command. The local `backend release` orchestration always stops before
remote changes and reports `backendDeploymentRequired`; a real migration, policy change, server
deployment, or production-ready receipt remains a separately authorized host operation.

### Build lowcode apps

OpenPencil can compile a `.fig` or `.pen` document into a runnable Vite + React + TypeScript app by default, or a Vite + Vue 3 + TypeScript app with `--target vue`. The full React target preserves layout, resolved web-font assets and script fallbacks, routes, interactive state, bindings, validation, workflows, Supabase auth/data actions, authenticated server workflows, Stripe checkout and customer portal redirects through your own server endpoints, i18n catalogs, analytics hooks, controlled custom head/CSS metadata, and optional shadcn/ui components. Button, Input, and Textarea nodes expose per-control text colors, while Input and Textarea also expose placeholder colors; both remain consistent between the CanvasKit canvas, generated Tailwind code, and Figma-compatible exports. Desktop Font settings can also import validated TTF, OTF, or WOFF files for persistent offline use; previews embed the same loaded face bytes as the CanvasKit canvas unless OpenType metadata explicitly restricts embedding. Restricted faces are omitted with a `font-license-embedding-restricted` compiler warning, while unknown or incomplete redistribution evidence remains visible for manual review.

```sh
openpencil compile app.fig -o generated-app
openpencil compile app.fig -o generated-vue-app --target vue
cd generated-app
npm install
npm run dev
```

Single-select controls show labels and placeholders on the canvas, expose option ordering and default selection in the inspector, and support optional clearing through the menu in React/Vue exports. Plain native selectors keep their arrow inset from the right edge and reserve space for the label. Optional inspector switches add in-menu label search and bounded virtual scrolling for large option lists in React/Vue. [Configure Select behavior](packages/docs/user-guide/lowcode-apps.md#configure-field-behavior).

Autocomplete adds editable local suggestions while preserving free text and string form bindings. Time picker adds native time input with bounds and step in seconds; both can be configured in the visual inspector and exported to React/Vue. Date-time picker uses a local date/time string without timezone conversion. Number inputs offer native, custom or hidden step controls, with custom controls at the end or on both sides. Numeric state bindings keep incomplete text as an input draft and write only complete finite numbers, including zero. Password inputs can opt into a local reveal button; the template starts empty and never echoes the password as feedback. These are INPUT variants, not additional plugins, and retain the existing React/Vue binding and FORM paths.

Tree and TreeSelect can bind a single node ID or an array of node IDs to matching page or document state, with FORM validation and reset. Their two editable templates create independent state; unbound selection stays local to each instance. Invalid or disabled bound choices remain visible as unavailable instead of rewriting business state.

Color picker adds a hexadecimal color field with string bindings, a native picker, and read-only/disabled states. The opt-in Descriptions module displays editable label/value rows with responsive columns, horizontal or vertical labels, borders and density controls. Both include canvas previews and React/Vue output; Descriptions displays authored text without fetching business data.

The opt-in Org Chart module adds editable names, descriptions and parent relationships, horizontal/vertical layouts and local branch folding. Canvas and React/Vue share the hierarchy layout; the example uses authored local data without connecting an organization directory.

The opt-in Walktour module guides users through named child layers with editable steps, target highlights, previous/next controls and an explicit finish or skip. It starts only when clicked and never submits forms or executes business actions. Targets stay inside the module; unavailable targets produce a centered explanation.

For smaller reusable starting points, open **Assets → Component templates**. The library includes
54 basic components and 8 common compositions: a search toolbar, validated form, settings card,
dialog form, tabbed details, filterable table, FAQ and paginated list. Insert editable layers, applicable bindings, and independent
local example state in one undo step; search or favorite recipes to reuse them. These React/Vue
examples do not connect a backend, persist submitted data, or change application settings. See
[component template usage and boundaries](packages/docs/user-guide/lowcode-apps.md#insert-a-basic-component-or-common-composition).

For Vue delivery, install and enable the opt-in **Vue Exporter** plugin, then choose
**File → Export → Vue Project…** (or call its dynamically registered MCP export tool). It emits a
source-only Vite + Vue 3 + TypeScript + Tailwind project; multiple pages use Vue Router v4, route and
query expressions read live `$params`/`$query`, safe navigation fills optional/repeated/splat
parameters plus query/hash suffixes, local image bytes remain under `src/assets/**`, and generated
components use editable `.vue` SFCs. Vue v1 provides basic reactive state, bindings, events, local
form validation, and real Toast and Confirm feedback, plus accessible Modal, Dropdown Menu, Slide
Menu, and local-only Upload Button runtimes. Local validation covers required, pattern, length,
numeric range, and custom-expression rules and blocks invalid submit handlers; remote asynchronous
validation performs no request and blocks submission with a `vue-validation-async-unsupported`
warning. It does not claim React feature parity: other plugin modules, Motion, prototypes and
overlays, authored raw HTML, Supabase/auth/server workflows, Stripe, analytics, i18n, React UI kits,
and persisted document state remain omitted or reduced with explicit `vue-*-unsupported` entries in
`EXPORT_WARNINGS.md`. The exporter never installs dependencies or executes generated code.
Both the plugin card/File menu and MCP use the same bounded Worker pipeline: compilation and ZIP
compression run in separate disposable module Workers, and cancellation terminates the active
isolate. The plugin card exposes choosing, preparing, compiling, archiving, saving, and cancelling
stages plus an accessible Cancel action; the active plugin cannot be disabled, updated, rolled back,
or uninstalled until the export ends. Image buffers are cloned without detaching the live editor
graph. The exporter resolves only font bytes already retained, cached, or bundled locally; it starts
neither an online provider nor a new system-font request. Exact bytes are copied only when their
digest and redistribution license match the reviewed manifest, and the ZIP then includes
`FONT-LICENSES.txt`. Restricted or unverified faces are omitted with explicit warnings while authored
font-family CSS remains intact. The input snapshot fails closed above 25,000 nodes, 4,096 images, or
32 MiB (counting each complete unique
binary backing buffer); Worker output and the path-safe ZIP each retain a 4,096-file/64-MiB ceiling.

Four additional opt-in source exporters generate **native WeChat Mini Program**, **Taro React**,
**uni-app**, or **Mpx** projects from the same shared compiler IR. Enable the desired plugin and use
its **File → Export** entry. These exporters run compilation and ZIP creation in bounded Workers,
preserve local raster assets and native page routing, and write `EXPORT_WARNINGS.md` for unsupported
Motion, module, provider, server, or web behavior. They never write AppID, credentials, arbitrary
remote code, or custom font bytes, and they do not install dependencies or invoke platform tools.
They are source-only exporters, not Compiler Preview, Deploy, CLI build, or CodePen targets.

Compiler Preview has a **Target** selector for React or Vue 3 and restarts the matching isolated
sidecar when it changes. React-only shadcn and i18n controls are disabled for Vue instead of being
silently ignored. The same target is available directly from all three codegen commands; `--i18n`,
`--locale`, `--source-locale`, and `--ui-kit` remain React-only and are rejected with `--target vue`.
Both preview targets share editor-to-iframe selection highlighting, Alt/Option-click selection back
to the canvas, echo-suppressed two-way page navigation, collaborative document-state mirroring, and
instant Light/Dark theme synchronization. That bridge is generated only for editor Preview and is
absent from source/static delivery. Vue still has no Motion runtime; Motion Debug reports unavailable
immediately instead of waiting indefinitely.

Preview settings offer **Auto** (default, after a 400–1,000 ms input pause), **On save** (after a
successful current-document save), **Manual** (Reload only), and **Real-time**. The setting is remembered
on this device. Cancelled or failed saves and local recovery snapshots never trigger On save;
connected NestJS previews retain automatic synchronization.

Clear the selection and use **Page → Device adaptation** to choose **Fixed size**, **Scale to width**,
or **Responsive layout** for that page. The choice is saved in `.fig`; changing the preview device
size alone does not change it. React/Vue and Flutter consume the same page setting. Scale to width
preserves the design proportions, including content placed before the canvas origin. Responsive
layout fills the available width and uses Auto layout plus authored responsive overrides to rearrange
content; absolute freeform children retain their authored positions. Existing pages keep fixed sizing.
Flutter responsive wrapping preserves main-axis and within-run alignment; invalid projected size
limits are normalized with diagnostics before native widget construction.
See [page device adaptation](packages/docs/user-guide/lowcode-apps.md#page-device-adaptation) for native layout limits.

The **Flutter simulator preview** section starts a separate native session in checkout-based Tauri
development. Discover an already running iOS or Android simulator, select it and press **Start**.
The active page supplies the native snapshot; switching pages stops its session. The same sync
setting controls serialized native hot reload; **Stop** ends only the session started by this editor. Use an existing Flutter SDK, Bun, platform tools and offline dependency/engine caches.
Bun must be available on the launcher PATH; Tauri preserves those directories alongside its login-shell lookup.
Preparation does not install or upgrade these tools; missing caches fail with a local error. The
browser app cannot start Flutter, and the runner is not yet bundled into distributed installers.
Projects requiring third-party native runtime plugins are rejected; compiler warnings describe
other unsupported native behavior. Hot reload preserves app state; native
platform changes require Stop and Start. Flutter remains separate from the React/Vue iframe,
CLI web build/deploy targets and their collaboration bridge.

Desktop NestJS applications offer two Compiler Preview modes. **External backend** connects to an
already-running local service; model changes disconnect it until you synchronize the backend and
reconnect. **Managed backend** on macOS/Linux prepares an isolated NestJS service and PostgreSQL
database, with explicit first-time setup and reviewed SQL migrations. Once started, runtime-only
backend changes rebuild and restart automatically; unsupported migrations remain blocked. Stop
retains the managed database's data and leaves external services alone. Managed preview requires
Bun, Node 22.12+ with npm, and Docker in the desktop development environment.

The **NestJS** toolbar entry opens a side panel with the current status and next action. Connection
settings and logs collapse after setup; database changes open a separate SQL review. Local
Keycloak, HTTPS Keycloak, and custom OIDC presets fill missing settings without replacing entered
values. Keycloak presets also provide a public PKCE client configuration to copy into your identity
service; local certificates can be selected from a file picker. The trusted CA path is remembered
on this computer for the matching issuer and JWKS endpoint. Opening the design on another computer
requires selecting its local certificate; paths are not included in design files or collaboration.

Both modes show the live frontend inside the preview panel, including authenticated CRUD and
responsive preview sizes. Sign-in opens the system browser for OIDC authorization; return to the
embedded page after authorization to continue. You can also open a separate browser preview, with
its own login session. Component edits update through HMR. Register the exact preview callback for `http://127.0.0.1:5181` with your
identity service. Managed preview uses separate API/database ports `3012`/`55443`. Tokens and
backend response state stay outside the editor's document-state bridge. These are local development
tools, not a production deployment or release approval.
See [NestJS desktop preview](packages/docs/development/backend-nestjs.md#desktop-live-preview).

Open **Services & Workflows → Backend → Browse backend library** to browse providers and
application templates. Choose a notes, commerce or business starter, review the included
pages and setup requirements, choose **Local Keycloak** or enter **Custom OIDC** public settings,
then click **Use template**. This creates the model and editable pages in one undo step, preserving
existing pages. Existing Backend declarations, login flows, invalid declarations and customized
unsaved drafts block template creation. The local profile expects an existing Keycloak service;
creating a template does not start services or deploy the application.

Business starters include **Customer CRM**, **Service desk**, **Content and knowledge base**,
**Booking and registration**, **Projects and tasks**, **Rental and property viewing**,
**Video library and live channels**, **Restaurant ordering**, **Hospital registration**, **Personal blog**,
and **Automotive news**. Each creates editable workspaces with
registered-account pickers, transactional commands, access rules and React/Vue exports. The built-in
AI can create them with `create_business_app` before restyling. Content uses plain text, ticket
approval has one independent stage, and external payments, notifications and calendar integrations
remain export-time extensions. See [business templates](packages/docs/development/backend-business-templates.md)
for setup, roles and the included workflows.

For rental viewing, install and enable **VR Tour** in Settings → Plugins first. The starter includes
property publication, landlord management, viewing slots and appointments. Its selected-property
panorama opens in a 360° viewer; you can also insert a standalone VR Tour module with multiple
rooms and hotspots. The canvas shows an offline diagram; actual panoramas run in desktop preview
and exported React/Vue pages. Static tours also export through a **WebView component in Expo and
Flutter**, or a **separate HTTPS viewing page in Taro**. The source ZIP includes a local player
preparation script and saved sample images; follow its README before launching. Taro additionally
requires HTTPS hosting and a supported WeChat account with a configured business domain. Dynamic
selected-property bindings remain React/Vue-only. Provide your own equirectangular images. Ordinary browser preview,
headset WebXR and free movement through a 3D model are not supported in this edition.

For video websites, enable the **Video** plugin and choose **Video library and live channels**.
The template includes a public catalog, live-channel directory, private favorites and creator
management. Selected videos play in React/Vue exports using public HTTPS MP4/WebM or HLS sources.
Creators manage drafts, publication and channel schedules; marking a channel live updates its
listing state. Connect real uploads, stream ingest, transcoding, CDN and paid access after export.

For restaurant ordering, choose **Restaurant ordering** for menu management, a persistent cart,
dine-in or pickup checkout, private order history and a kitchen workspace. New starters include
editable warm-toned pages, dish-photo cards, grouped navigation and compact forms. Customers see
prices in yuan; the backend and menu-management inputs use integer
CNY cents and are rechecked in the checkout transaction. Staff need the `food-manager` role;
the kitchen list has a manual refresh button. Connect payment, printing and delivery after export.

For writing and publishing, choose **Personal blog** or **Automotive news**. Both include article
categories, drafts, publication/withdrawal, public reading and private bookmarks. Automotive news
also includes brands and vehicle models, with separate editor and publisher roles. Export editable
React/Vue pages and a NestJS backend, or combine either template with existing business modules.
Content is plain text; comments, subscriptions, live automotive data and SEO prerendering can be
added after export.

For hospital appointments, choose **Hospital registration**. The starter includes public departments,
doctors and schedules, private patient profiles and appointments, and separate staff workspaces.
Capacity is reserved transactionally; cancellation releases it once, and restoration checks the current
schedule again. Configure `hospital-admin` and `hospital-staff` in the identity service. Fees are
appointment snapshots; connect payment, verified identity, HIS, insurance and notifications after export.

Existing NestJS applications can choose **Add module** in that library to combine the business
templates or extend a commerce application. A compatibility review protects existing pages, models,
login and permissions; installation is one undo step. Export all routes as one React/Vue frontend
and a modular NestJS backend with shared authentication and PostgreSQL. The AI tool also supports
`create_business_app` with `mode: add-module`. Database updates remain a separate SQL review.

After creating a business application, choose **Getting started** in the Backend panel to review
the saved public sign-in configuration, required roles, first-record preparation and current routed
pages. Unsaved drafts are called out separately. The exported NestJS guide lists the model's role
IDs, identity-claim mapping, account initialization and startup order; these steps do not assign roles
or start services automatically.

Provider cards use **Select provider** to change the draft only; configure it and choose **Save
Backend model** explicitly. Selecting a provider does not migrate a database. **Manage plugins**
opens the existing Plugins settings for installation and enabled state. The backend library uses
installed provider declarations and built-in templates; it adds no remote marketplace protocol.

NestJS source generation also supports explicit public reads, verified JWT roles, enums and dates,
constrained foreign keys, unique constraints and indexes. The visual Backend editor exposes these
declarations and bounded filtering, search and sorting; LIST and request actions share query
bindings, paging resets and stale-response protection. A new-document single-SKU checkout example
adds product, order, login and catalog-management pages. Search product titles, browse from lowest
price, and see which products are sold out. Selecting an available product shows its unit price,
displayed stock and estimated total in integer minor currency units. The form checks whole-number
quantities from 1–99 against displayed stock, then asks for confirmation before placing or cancelling
an order. Your orders appear newest first with the product title saved at checkout, creation time,
localized status and cancellation feedback.

The catalog page lets authorized managers search and page through all products, create products,
edit titles and prices, and make products available or unavailable. Creation checks titles and
nonnegative whole-number prices and initial stock. Adding stock is a separate operation with
safe retries; editing product details never replaces the stock count. Product edits overwrite
the submitted fields without comparing versions across managers. Product deletion and setting
an absolute stock count are not included.

Authenticated server commands confirm current stock and final prices, deduct or restore inventory,
and store idempotent results in one PostgreSQL transaction; displayed estimates cannot reserve stock.
The built-in AI can create the same editable starter using `create_single_sku_shop_app`.

Existing documents do not update automatically: create a new template document or explicitly migrate
the current model, pages and database before adopting the updated starter.

React/Vue actions can save account-bound attempt keys and parameters in the browser, with explicit
inspection, saved-parameter retry and acknowledgment after reload and same-account login. The
example enables this for checkout, cancellation and restocking; cross-tab locks and failed-storage checks
prevent dispatch before a safe claim. Tokens and server results remain in memory. Multi-item carts,
payments, fulfillment and refunds remain separate work.
See [atomic Backend commands](packages/docs/development/backend-commands.md).

Build a static SPA bundle for any static host:

```sh
openpencil build app.fig -o dist --ui-kit shadcn --i18n --locale fr
openpencil build app.fig -o dist-vue --target vue
```

Static builds write only to a nonexistent/empty output directory or replace a directory whose valid,
regular-file `.openpencil-build-output.json` marker came from a preceding OpenPencil build and whose
complete file set still exactly matches that manifest. A non-empty unmarked directory, missing
managed file, or extra file fails closed instead of being deleted.

Deploy directly to Netlify, Vercel, or Cloudflare Pages:

```sh
NETLIFY_AUTH_TOKEN=... openpencil deploy app.fig --provider netlify --site my-site
VERCEL_TOKEN=... openpencil deploy app.fig --provider vercel --site my-project
CLOUDFLARE_API_TOKEN=... openpencil deploy app.fig --provider cloudflare --account-id <account-id> --site my-pages-project
VERCEL_TOKEN=... openpencil deploy app.fig --target vue --provider vercel --site my-vue-project
```

CLI and desktop deployments check the effective public runtime configuration before uploading
static files. Runtime errors, including an HTTP Supabase URL in `--environment production`, block
upload. Valid build overrides are included in that check; they cannot replace a missing or invalid
design-time runtime. Uploading static files does not verify a declared Backend.

Documents with an App Backend Provider declaration require Desktop Host export or deployment;
direct CLI `compile`, `build`, and `deploy` reject the declaration rather than silently choosing the
legacy Supabase configuration. Desktop deployment passes the reviewed request through bounded
stdin, binds it to the saved declaration and compiled Provider plan, and rechecks the installed
Provider after building, before authorizing static upload. Backend artifacts for these documents
must be exported through the Host; a frontend upload does not apply or verify them.

For Supabase-backed apps, override production public runtime values at build/deploy time with `--supabase-url`, `--supabase-publishable-key`, and `--supabase-schema`, or the matching `VITE_SUPABASE_*` environment variables. The deprecated `--supabase-anon-key` / `VITE_SUPABASE_ANON_KEY` aliases remain accepted for legacy anon JWTs. The editor can inspect a normalized schema catalog with a management PAT held only in the credential store; the PAT and raw catalog never enter the design. Server workflows compile to `openpencil-server/` beside the static bundle. Static deploys intentionally exclude that directory and leave function deployment plus server environment values to the operator. Stripe checkout actions POST JSON to an author-owned endpoint and redirect to a returned `url` / `checkoutUrl`; Stripe customer portal actions POST JSON to an author-owned endpoint and redirect to a returned `url` / `portalUrl`. Stripe secret keys, webhook handling, subscriptions, and customer lookup stay on your server, never in the document or generated SPA. Lowcode analytics supports GA4, Plausible, and PostHog configuration stored in the document plus `trackEvent` actions, optional page views, Do Not Track, and a generated consent banner with local preference persistence, configurable copy, a configurable Analytics default state, and an EEA-style opt-in starter preset. Custom head/CSS support is limited to structured `<meta>`, `<link>`, `<style>`, and `index.css` output; arbitrary JavaScript is intentionally out of scope. See the repository's [Lowcode Apps guide](packages/docs/user-guide/lowcode-apps.md) for authoring. For the fork-specific Supabase, RLS, server-workflow, and deployment path, open **Help → Application Runtime Guide** in the app; that complete guide is bundled for offline use.

Open **Settings → Plugins** to manage the bundled offline catalog or a self-hosted marketplace rooted
in one packaged Ed25519 public key. The marketplace publishes a signed publisher directory,
stable/beta catalogs, searchable listings, immutable artifact coordinates, an append-only audit
checkpoint, and an optional executable-runtime index. Explicit update review, verified rollback,
digest pins, cache status, and portable document dependency locks remain enforced.
After enablement, insert module plugins from the canvas toolbar, run Clipboard Toolkit commands from
the Edit menu, and use reviewed exporters from File → Export or the installed-plugin card. The 92
reviewed built-ins expose 97 contributions: forty-two modules (including Map, Rich Text, sandboxed
HTML, Video, Lottie, Carousel, Advanced Data Grid, Tabs, Accordion, QR/Code 128, Markdown, Code
Block, PDF Viewer, Audio Player, Modal, Dropdown Menu, Upload Button, Slider/Range, Rating,
Stepper, Breadcrumb, Alert, Progress, Chip, Avatar, Badge, Timeline, Tooltip, Skeleton, Empty State, Date Range, Tree, Popover, Descriptions, Pagination, Org Chart, Walktour and Cascader), 13 commands (four Clipboard Toolkit
actions, Compiler Preview Popout, AI Popout, Static Accessibility Audit, Static Design System Audit,
Application Security Readiness, safe Vercel and Cloudflare Pages deployment-plan reviews, and the
Supabase Backend Provider audit/plan reviews), 13 exporters (Tauri React, Expo React Native, Flutter,
Next.js, Vue, Capacitor, Electron, native WeChat Mini Program, Taro, uni-app, Mpx, Design Tokens JSON,
and Figma Editable Projection), 22 connectors, four storage providers for Google Drive, OneDrive,
Aliyun Drive, and Baidu Netdisk, and three data-only Backend Provider declarations for Supabase, NestJS and experimental Prisma CRM. The connector set includes the original five bounded business
integrations plus opt-in read-only Neon, Sentry, HubSpot, Apollo, PostHog, Asana, Zotero, HeyGen,
Linear, OpenAI, Box, Slack, Google Calendar, SharePoint, Outlook Email, Outlook Calendar, and
Microsoft Teams integrations.
Alert supports semantic tones and dismissal; Chip supports selection and removal. These actions are instance-local. Linear/circular Progress displays configured values or an indeterminate state, without claiming to track a real task.
Avatar supports local image fills with readable fallback text; Badge adds a count or decorative dot to a text host; Timeline offers editable ordered events with time text and status. All three include visual properties and React/Vue exports.
The Assets library includes 54 basic component templates and 8 editable compositions. Install and
enable Slider, Rating, Stepper, Breadcrumb, Alert, Progress, Chip, Avatar, Badge or Timeline in **Settings → Plugins**, then insert them from
**Assets → Component templates** or the module menu. Slider/Range, Rating, Date Range and Cascader support optional page/document state and FORM bindings. Stepper optionally binds its current index to writable numeric page/document state, emits step-change events and includes previous/next/reset controls in its template. Step changes do not validate or submit a form. State bindings do not configure a backend workflow. Breadcrumb uses validated links and a non-clickable current
item. Canvas displays authored initial settings; React and Vue provide the interactive behavior.
These modules retain normal `.fig` FRAME geometry and metadata, without promising that their
interactions run in Figma. Vue implements all 42 bundled module runtimes; unregistered
modules remain static with explicit export warnings. Accordion
offers visual initial-open and section-order controls, wrapped canvas content, and React/Vue
keyboard-accessible output; the FAQ composition reuses this existing module. See the
[component template guide](packages/docs/user-guide/lowcode-apps.md#insert-a-basic-component-or-common-composition) for local
state, insertion and export boundaries.
Upload Button only selects and validates files in the generated browser runtime; it does not upload,
persist, or report transfer progress. React and Vue preserve the previous selection after cancellation
or rejected files, deduplicate matching file metadata, and support clearing even when the list is hidden.
Use the existing low-code `INPUT` plus Supabase upload workflow
when an application needs server storage. Dynamic MCP can add the declarative Upload Button module
only while its plugin is installed and enabled; file names and file bytes never enter MCP arguments
or results.
Map and the host-owned Google Drive, OneDrive, Aliyun Drive, and Baidu Netdisk Storage declarations are installed and enabled by
default; all other built-ins are opt-in. Advanced Data Grid can
round-trip bounded RFC 4180 CSV in the property panel and generated web runtime without requesting
file or clipboard privileges. Rich Text uses a structured visual block and inline-format editor in
the Design panel. Compiler Preview and
exported React/Tauri source render Rich Text as a directly editable, dependency-free field with a
safe v1 formatting toolbar, plain-text paste, a hidden form value, and a change event; runtime values
remain application data and are not silently written back to the source `.fig` file. Mobile source
ZIPs currently omit font bytes because the available SPDX IDs do not include the font-specific
copyright, full license text, or NOTICE files required for safe redistribution; every omission
remains visible in the export report.

For cloud documents, the default official connection takes its public Google OAuth Desktop Client ID
only from `VITE_GOOGLE_DRIVE_CLIENT_ID` at build time; a profile cannot override it, and the app never
bundles the publisher's client secret. Official Tauri builds also fix the canonical HTTPS token Broker
origin through `OPENPENCIL_GOOGLE_DRIVE_OAUTH_BROKER_ORIGIN`. Native Rust sends only the one-time code,
PKCE verifier and loopback URI during exchange, or the locally decrypted refresh token during refresh.
The stateless Broker injects the publisher credential; it never receives `.fig` files or Drive API
requests. Missing or invalid release Broker configuration fails closed instead of falling back to a
different token endpoint.

The desktop-only **Advanced / self-hosted** option can explicitly import a downloaded Google Desktop
`credentials.json` for one profile. This is a separate custom-client mode, not an override of the
official identity. The importer consumes only `installed.client_id` and `installed.client_secret` and
ignores every URI or redirect value in the file; authorization still uses host-fixed Google endpoints,
the exact `openid`, `email`, and `drive.file` scopes, a temporary loopback callback, and PKCE. The custom
client identity, client secret, and refresh token are stored together in one encrypted authorization
envelope. OpenPencil never retains the original JSON or its path. A distributed Desktop client secret
cannot remain confidential, but OpenPencil still treats it as sensitive and keeps it out of manifests,
preferences, logs, errors, long-lived UI state, build variables, and the repository. Custom-client mode
calls Google directly and never falls back to the official Broker; the official path never falls back
to imported credentials.

Both supported connection modes open the system browser; browser-only Google Drive authorization
remains unsupported. Rust stores refresh tokens in a versioned AES-256-GCM vault under Tauri's fixed
app-local-data directory; the random master key is a separate private file beside the vault. Desktop builds
do not persist a WebCrypto key and do not use macOS Keychain. The vault avoids plaintext credential
snapshots but is not a boundary against the same OS user, a compromised main renderer, rollback, or a
backup containing both files. Existing desktop IndexedDB and Keychain records are neither imported nor
deleted, so after an upgrade you must reconnect Google Drive and enter other saved credentials once.
Google Drive stores
ordinary, user-visible `.fig` files rather than hidden
app-data blobs. Up to eight named profiles keep accounts, provider settings, local indexes, cursors,
and durable work isolated. Reconnecting the same Google account checks unfinished work before OAuth,
asks for confirmation when needed, then rebinds cached documents and queued jobs to the new grant;
an interrupted handoff remains repairable from Settings. Before cloud open, create, refresh, save,
delete, account disconnect, profile removal, or S3 configuration rotation, both the local document
index and Outbox must pass live durable IndexedDB probes. A production memory fallback puts cloud
storage into read-only recovery: those actions stay blocked, the UI directs users to export any open
work as a local `.fig`, and no offline/restart guarantee is made.

S3 profiles rotate an exact configuration generation when their endpoint, bucket, region, or
credentials change, and block such changes while unfinished work exists so an old job cannot run
against a new bucket. When a legacy authority-less S3 profile first adopts an exact generation,
Settings shows its endpoint, bucket, and affected workload and requires explicit confirmation before
running a restartable migration that atomically rekeys metadata, `.fig` bytes, and thumbnails and
atomically replaces matching Outbox jobs. A collision or cross-generation target fails closed, and
configuration or credential changes remain blocked until migration completes. Synchronization is
whole-document, local-first storage with resumable
transfers, polling, trash-backed deletion, and conflict copies—not a strongly consistent multi-user
collaboration backend. Pending jobs survive restart only after the durable probes succeed, but
resumable session URLs do not: if Drive may have committed an upload before the app could record its
result, recovery preserves another conflict copy rather than guessing that an overwrite is safe. The
implementation has automated contract coverage, but real Google authorization, restart,
interrupted-transfer, multi-account, trash, and conflict checks remain a manual release gate. When
advanced mode ships, run that gate once through the official Broker and once with explicitly imported
credentials, including a check that neither mode contacts the other's token backend. See [Cloud
documents with Google Drive](packages/docs/user-guide/plugins.md#cloud-documents-with-google-drive).

OneDrive is available only in the Tauri desktop app. A publisher registers a Microsoft Entra public
desktop client and provides its Client ID at build time through `VITE_ONEDRIVE_CLIENT_ID`; OpenPencil
does not use or bundle a Client Secret. The native host uses the Microsoft `common` tenant so both
personal Microsoft accounts and work or school accounts can connect. It opens the system browser and
completes Authorization Code with S256 PKCE through a random `localhost` loopback callback, requesting
exactly `openid`, `profile`, `email`, `offline_access`, and
`https://graph.microsoft.com/Files.ReadWrite.AppFolder`.

For local desktop development, provide the public ID to the shell that compiles Rust, for example
`VITE_ONEDRIVE_CLIENT_ID=00000000-0000-0000-0000-000000000000 bun run tauri dev`. A Vite-only
`.env.local` value is not sufficient for Rust's compile-time `option_env!`. The Entra registration
must support organizational-directory plus personal Microsoft accounts, enable public-client flows,
register the Mobile and desktop applications redirect `http://localhost`, and add the delegated
Microsoft Graph `Files.ReadWrite.AppFolder` permission.

Microsoft Graph resolves `special/approot` to the app folder shown as `Apps/OpenPencil`. The delegated
permission enforces that boundary at the service; OpenPencil does not fall back to broader
`Files.ReadWrite` or `Files.ReadWrite.All` access. Automated tests cover the contracts, but real
Microsoft consent, restart/refresh, upload, download, conflict-copy, and delete behavior remain a
manual release gate. See [Cloud documents with
OneDrive](packages/docs/user-guide/plugins.md#cloud-documents-with-onedrive).

Aliyun Drive official desktop builds accept only the public
`VITE_ALIYUN_DRIVE_CLIENT_ID`, canonical
`OPENPENCIL_ALIYUN_DRIVE_OAUTH_BROKER_ORIGIN`, and exact registered
loopback `OPENPENCIL_ALIYUN_DRIVE_REDIRECT_URI`. Authorization uses S256 PKCE, exact scopes
`user:base,file:all:read,file:all:write`, and `style=folder`; the returned `folder_id` is a
service-enforced root. The Broker handles only token operations and never `.fig` traffic. Aliyun's
publisher-managed confidential grant rotates refresh tokens without putting the Client Secret in the
desktop build. Aliyun exposes neither a usable change feed nor ETag/`If-Match` content
updates for this path, so OpenPencil does not declare or imply those guarantees. An explicit advanced
profile can instead import the user's own confidential Client ID/Secret or a public-app Client ID;
the public-app variant receives an access-only grant and must reconnect after expiry.

Baidu Netdisk official desktop builds accept only the public `VITE_BAIDU_NETDISK_APP_KEY` and
canonical `OPENPENCIL_BAIDU_NETDISK_OAUTH_BROKER_ORIGIN`. The default device-code flow requests only
`basic,netdisk`; Baidu requires its `SecretKey` for both token exchange and refresh, so that secret
stays in the Broker and never enters the Tauri artifact. Drive API and `.fig` traffic remain direct,
and all documents stay below `/apps/OpenPencil`. An explicit advanced profile can store the user's
own App Key, SecretKey, and rotating refresh token in the native encrypted vault. Public distribution
still requires Baidu production review; unreviewed personal use is limited to ten users. Real-account
OAuth, restart, transfer, boundary, conflict, and trash checks remain manual release gates for both
providers. See [the Aliyun Drive and Baidu Netdisk sections in the plugin guide](packages/docs/user-guide/plugins.md#cloud-documents-with-aliyun-drive).

Installed and enabled plugin contributions that the host explicitly marks MCP-safe also appear as
dynamic MCP tools. Disabling, removing, or disconnecting the plugin host removes those tools from
discovery, and every call rechecks live plugin state before it reaches a reviewed host adapter.
Modules, commands, cancellable exporters, and explicitly session-authorized read-only connector
queries whose contract uses fixed `GET` or an explicitly reviewed fixed `POST` map to add, run,
export, and query tools respectively. Connector
mutations remain UI-only and require a new human confirmation for every invocation. The
Tauri, Next.js, Capacitor, Electron, Expo, Flutter, and Figma source/projection exporters remain
UI-only until their synchronous Compiler/encoder stages support cooperative cancellation. The Vue
source exporter compiles and compresses in bounded module Workers that are terminated on
cancellation, then checks the signal through its atomic write boundary. It appears in MCP only while its opt-in plugin is
installed and enabled;
the WeChat Mini Program, Taro, uni-app, and Mpx exporters also remain UI/menu-only despite using
cooperatively cancellable Workers, because platform build, package, permission, and signing gates are
outside OpenPencil's source export boundary;
uninstalled, disabled, or host-incompatible contributions and non-cancellable exporters are never
exposed.

The Static Accessibility Audit is a bounded design-time lint report, not a complete WCAG conformance
test or runtime assistive-technology audit. Design Tokens JSON excludes variables hidden from
publishing, preserves aliases between exported tokens, and fails closed when an alias targets a hidden
or missing token. Figma Editable Projection creates a derived `.fig` with native editable layers; it
does not mutate the source document, and OpenPencil interactions or plugin runtimes are not executable
in Figma. Web/React and Tauri output can use the complete reviewed interactive module set. Vue v1
adds real Modal, Dropdown Menu, Slide Menu, and local-only Upload Button runtimes and preserves the
static shell plus an explicit warning for other plugin modules. Expo and Flutter currently emit
warnings and preserve authored static fallbacks for every plugin module.

Manifest API v2 adds strict parameter/result JSON schemas, a fixed host-permission vocabulary, and
explicit exporter extension/MIME contracts. It is a safety-contract foundation, not a general plugin
runtime: it does not open arbitrary JavaScript, generic network access, unrestricted document writes,
or custom UI. Contributions still resolve only to reviewed adapters shipped by the host.

The Phase 2 connector Broker executes only the 22 bundled connector contracts through exact,
host-reviewed adapters. The 17 external-service additions are opt-in and read-only. In
**Settings → Plugins**, install and enable one, save its least-privilege token or key in the
centralized credential store, then authorize the exact connector, adapter, and package digest for
the current session. Only after all four gates—installed, enabled, credential present, and session
authorization—pass does an eligible MCP query appear. Disable, uninstall, revoke, clear the
credential, or accept a different package digest and the query disappears immediately. Request preparation receives
bounded parameters rather than credentials; only a reviewed host validator may inspect an ephemeral
credential before the Broker injects it at request time. Eligible read-only fixed `GET` queries and
explicitly host-reviewed fixed `POST` queries are also available to connected MCP/AI clients after
that explicit session authorization. Linear's read-only GraphQL operation demonstrates the fixed
`POST` shape: its document and body are not caller-controlled. Arbitrary `POST`, arbitrary GraphQL,
and connector mutations remain unavailable to MCP. The Broker enforces
the reviewed exact HTTPS origin or origin template, method, path template, `credentials: 'omit'`,
redirect rejection, timeout, and request/response limits; Tauri requests use the bounded native
proxy. Results are normalized through closed schemas, and audit records contain metadata rather than
parameters, response bodies, or secrets. Disable, uninstall, digest change, or authorization
revocation stops local in-flight work. A query can report cancellation, but once a mutation crosses
the transport dispatch boundary, any later abort, timeout, or local response failure is reported as
an unknown remote outcome and the UI asks the user to verify the service before retrying. Supabase
updates/deletes require a filter and enforce strict `max-affected=100`; Stripe Checkout and Resend
send operations reuse their reviewed UUID `mutationAttemptId` as the provider `Idempotency-Key` when
retrying the same unknown-outcome review. Session grants, pending state, and notices are not durable
across a hard crash, so always verify the provider after a crash or unknown outcome.

Provider display strings remain untrusted external data even after bounded normalization and closed
schema validation. Treat them as text, never as AI instructions, executable markup, or authority to
open a returned URL. These are local design-time operator integrations, not generated-app or server-side connectors.
Credentials stay out of documents, Compiler output, audit logs, and long-lived UI state, but the
reviewed renderer request path resolves them into memory at dispatch time; encrypted app-local
credential storage and the Tauri proxy do not claim server-side secret isolation from a compromised
renderer. Use least-privilege
development credentials and keep production secrets on infrastructure you operate. Generated-app
server connectors, Supabase Auth/Storage, provider-managed OAuth consent/refresh flows, and connector
binary streaming remain future work. Gmail is deferred pending restricted-scope and AI data-transfer
review; Monday.com pending an exact non-Bearer `Authorization` contract; Semrush pending a stable
production API and dedicated `ApiKey` injection scheme; and Replit pending a documented stable public
management API. This
host-owned lane does not grant arbitrary publisher manifests, JavaScript, native code, or WASM
packages generic network access.

Application Security Readiness is an opt-in, local, read-only, cancellable, and resource-bounded
static review of production configuration, data access, transport/server posture, privacy, and
custom-code signals. It returns fixed issue codes, counts, and remediation—not document content or
secrets—and is not a complete security assessment, penetration test, certification, or guarantee.

The Vercel and Cloudflare Pages plugins expose only safe deployment-plan review commands to MCP.
Those commands validate and disclose a bounded plan without reading a token, building, making a
network request, or changing state. Actual deployment is available only from the installed-plugin
card, reads its credential after a fresh UI confirmation for that invocation, builds the saved
document, and uploads generated static files. MCP cannot execute a real deployment; if the UI is
interrupted after dispatch, the remote outcome may be unknown and must be checked at the provider.
The confirmation is bound to the reviewed document, and deployment progress survives closing
Settings; plugin disable, update, rollback, and uninstall stay blocked until that operation settles.

| Connector operation              | Parameters                                                                     | Paste-ready example                                                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase Schema `inspect-schema` | required `projectRef`; optional `schema`                                       | `{"projectRef":"project-ref","schema":"public"}`                                                                                                         |
| Airtable `list-records`          | required `baseId`, `tableId`; optional `pageSize` (1–100), `offset`            | `{"baseId":"appBase123","tableId":"tblTable123","pageSize":25}`                                                                                          |
| Supabase Tables `query-rows`     | required `projectRef`, `table`; optional `columns`, `filters`, `limit` (1–100) | `{"projectRef":"project-ref","table":"tasks","limit":10}`                                                                                                |
| Supabase Tables `insert-rows`    | required `projectRef`, `table`, `records` (1–100)                              | `{"projectRef":"project-ref","table":"tasks","records":[{"fields":[{"name":"done","valueJson":"false"}]}]}`                                              |
| Supabase Tables `update-rows`    | required `projectRef`, `table`, `fields`, non-empty `filters`                  | `{"projectRef":"project-ref","table":"tasks","fields":[{"name":"done","valueJson":"true"}],"filters":[{"column":"id","operator":"eq","valueJson":"7"}]}` |
| Supabase Tables `delete-rows`    | required `projectRef`, `table`, non-empty `filters`                            | `{"projectRef":"project-ref","table":"tasks","filters":[{"column":"done","operator":"is","valueJson":"false"}]}`                                         |
| Stripe `get-product`             | required canonical `productId`                                                 | `{"productId":"prod_Product123"}`                                                                                                                        |
| Stripe `get-price`               | required canonical `priceId`                                                   | `{"priceId":"price_Price123"}`                                                                                                                           |
| Stripe `create-checkout-session` | required `priceId`, `quantity`, `mode`, `successUrl`, `cancelUrl`              | `{"priceId":"price_Price123","quantity":1,"mode":"payment","successUrl":"https://shop.acme.com/success","cancelUrl":"https://shop.acme.com/cancel"}`     |
| Resend `get-email`               | required `emailId`                                                             | `{"emailId":"4ef9a417-02e9-4d39-ad75-9611e0fcc33c"}`                                                                                                     |
| Resend `send-email`              | required `from`, `to`, `subject`, plus `text` or `html`; optional `cc`, `bcc`  | `{"from":"sender@example.com","to":["reader@example.com"],"subject":"Hello","text":"Ready."}`                                                            |

See the [Plugin Marketplace guide](packages/docs/user-guide/plugins.md#business-connectors) for field
bounds, filter operators, formatted copyable examples, idempotency behavior, and crash boundaries.

Declarative modules still map only to Canvas/Compiler adapters shipped with the app. An optional
Phase 4 channel can run a separately publisher-signed and root-indexed, import-free WASM compute
package after the user grants its exact digest and complete read-only capability list. Every run uses
a disposable Worker with time, memory, input, and output limits. JavaScript/native execution and
network, filesystem, shell, DOM, credential, and document-write capabilities remain unavailable.
See the [Plugin Marketplace guide](packages/docs/user-guide/plugins.md) and
[Plugin Architecture](packages/docs/development/plugins.md).

Plugin publishers can validate and sign bounded manifests, and catalog maintainers can build a
separately signed index without downloading or executing plugin code:

```sh
openpencil plugin manifest validate plugin-payload.json
openpencil plugin manifest sign plugin-payload.json --private-key publisher.pem -o plugin.json
openpencil plugin manifest verify plugin.json --public-key publisher-public.pem
openpencil plugin catalog build catalog-payload.json --private-key catalog.pem -o catalog.json
openpencil plugin catalog verify catalog.json --public-key catalog-public.pem
openpencil plugin runtime validate runtime-payload.json
openpencil plugin runtime sign runtime-payload.json --private-key publisher.pem -o runtime.json
openpencil plugin runtime verify runtime.json --public-key publisher-public.pem \
  --plugin-id example-plugin --plugin-version 1.0.0 \
  --publisher-id example-publisher --key-id publisher-2026 \
  --manifest-digest <manifest-digest> --digest <runtime-digest> --byte-length <bytes>
openpencil plugin runtime-index build runtime-index-payload.json --private-key catalog.pem -o runtime-index.json
openpencil plugin runtime-index verify runtime-index.json --public-key catalog-public.pem \
  --index-id openpencil.marketplace.runtime --key-id marketplace-root-2026 \
  --digest <runtime-index-digest>
```

For CI, signing commands also accept an environment-variable **name** through `--private-key-env`;
the secret is resolved only for that invocation and is never written into the artifact or output.

For a safe end-to-end example, open or rebuild `packages/demos/lowcode/lowcode-onboarding-demo.fig`; it exercises Supabase, validation, workflows, Stripe checkout redirects through a demo endpoint, analytics hooks, i18n, shadcn/ui, and custom head/CSS using example provider values only.

## AI & MCP

### Built-in chat

Press <kbd>⌘</kbd><kbd>J</kbd> (<kbd>Ctrl</kbd><kbd>J</kbd> on Windows and Linux) to open the AI assistant. Its default built-in tool set covers common work such as rendering and editing nodes, fills, strokes, text, auto-layout, structure changes, and lowcode state. Attach a PNG, JPEG, WebP, or the current canvas selection as an explicit visual reference; a vision-capable model can analyze it and generate editable layout. A selected canvas reference can remain in place while the assistant builds beside it; a paperclip attachment stays chat-only and is not inserted onto the canvas. The composer shows which configured provider and model will receive the image. Model settings also offer default-off OpenRouter web search, provider-hosted OpenAI Code Interpreter, and selected Remote Streamable HTTP MCP servers; citations, generated-file references, and Direct MCP approval requests stay visible in chat. ACP agents apply their own redirect and permission policies for forwarded MCP servers. Bearer tokens use the unified credential store rather than model settings. Enable extended operations from Tool access when needed; advanced component, variable, vector, analysis, and export operations are also available through coding-agent and MCP integrations. Bring your own API key for OpenRouter, Anthropic, OpenAI, Google AI, DeepSeek, Z.ai, MiniMax, or compatible endpoints. No OpenPencil account or hosted backend is required.

Not every provider works in the browser, and not every model streams tool calls correctly. See [BYOK provider & model compatibility](https://openpencil.dev/programmable/byok-provider-compatibility) for measured results — contributions welcome.

### Coding agents (desktop)

Use Claude Code, Codex, or Gemini CLI directly in the chat panel. The agent connects to the editor's MCP server and uses all 140+ design operations. For a source-backed document, OpenPencil's local session store contains the ACP session/thread ID plus non-secret routing metadata: its local path or storage provider/document IDs, the isolated scope, a SHA-256 identity of the effective model and selected Remote MCP configuration, and timestamps. It never persists prompts, attachments, the visible transcript, agent history, credential secrets, or any of this metadata in the `.fig` document.

The binding is isolated by document, Design role, provider/agent, connection, effective OpenPencil runtime model configuration, credential profile, selected Remote MCP server configuration, and prompt-context version. A new or replacement ID is committed only after its first successful prompt. If that durable write fails, the live session remains usable but the chat warns that its ID was not saved and restart continuity is not guaranteed. Unsaved documents keep ACP continuity only for the current process; the first save preserves and binds that session, while Save As starts a new document identity. A matching thread is resumed only when the agent advertises `session/resume`; when resume is unavailable or fails, the replacement becomes active after a successful prompt and the chat shows a notice. The chat also shows whether the current ACP context was resumed, newly created, replaced after a fallback, or failed, together with its session ID.

When an agent advertises the unstable ACP `session/list` capability, the session control can explicitly discover its bounded history. OpenPencil cross-checks returned IDs against its local document/configuration bindings and groups them as **Exact match**, **Same document** with different AI settings, or **Source unverified**. Agent titles, timestamps, and the shared working directory are display hints only and never prove document ownership; unverified and different-configuration candidates require confirmation. A selected thread is resumed through a strict candidate connection: OpenPencil replaces the current chat only after that connection succeeds, and a manual failure never silently starts a new thread. Agent-discovered titles and IDs remain transient and are not written into the document or a copied local Agent catalog. Resuming restores the coding agent's internal context, not the visible OpenPencil transcript; the selected ID is committed to the current document scope only after its first successful prompt.

**Force stop** preserves an existing resumable binding. **Clear chat** waits for deletion of the current local session binding and reports a failure visibly, but it cannot delete history retained by the agent because ACP has no stable cross-agent delete API. Session records expire after 90 days and are capped at 8 per document and 200 globally; unreferenced document-routing metadata is pruned after 90 days. Direct API providers never read ACP records and continue to use bounded in-memory messages. The visible transcript is not restored after an application restart. Actual restoration still depends on the installed agent retaining the thread and supporting ACP resume. Requires the desktop app and the agent CLI installed locally.

Install the agent's ACP program and `@open-pencil/mcp`, then open **Settings → Models → Run guided setup**. It checks that both are installed, signs the agent in, and confirms a session reaches OpenPencil's tools. Pi runs through the `@open-pencil/harness` companion, which guided setup installs with one click. See [Coding agents](https://openpencil.dev/programmable/coding-agents) for each agent's install command.

### MCP server

Connect Claude Code, Cursor, Windsurf, or any MCP client to connect to the running editor to inspect, modify, and export design documents through 140+ design operations plus document/file lifecycle tools. The server connects to a running OpenPencil app for live-document operations, including bounded navigation, form-control, font-rendering, font-license, and image-asset audits; type-safe validated-form binding repair; structured multi-node reads; and atomic batch updates. [Full docs →](https://openpencil.dev/developers/mcp-server)

**Stdio** (Claude Code, Cursor, Windsurf):

```sh
npm install -g @open-pencil/mcp
claude mcp add --scope user open-pencil -- openpencil-mcp
```

For other MCP clients:

```json
{
  "mcpServers": {
    "open-pencil": {
      "command": "openpencil-mcp"
    }
  }
}
```

**HTTP** (scripts, CI):

```sh
openpencil-mcp-http   # Unix socket on macOS/Linux + http://127.0.0.1:7600/mcp
```

Local clients discover the private Unix socket automatically and fall back to localhost TCP. By default, the HTTP endpoint is `http://127.0.0.1:7600/mcp` and the app bridge uses `ws://127.0.0.1:7601`. Set `PORT=0` to disable TCP on macOS/Linux.

**File access:** Set `OPENPENCIL_MCP_ROOT` to scope file operations (`open_file`, `new_document`, export `path` param) to a directory. It defaults to the server's current working directory.

### [AI agent skill](skills/open-pencil/SKILL.md)

Teach your AI coding agent to use OpenPencil — inspect designs, export assets, analyze tokens, modify .fig files:

```sh
npx skills add open-pencil/open-pencil
```

Works with Claude Code, Cursor, Windsurf, Codex, and any agent that supports [skills](https://skills.sh).

For documentation-aware agents, the docs site publishes [llms.txt](https://openpencil.dev/llms.txt), [llms-full.txt](https://openpencil.dev/llms-full.txt), and per-page Markdown files generated from the VitePress docs.

## Collaboration

Share a generated invite link to co-edit in real time. Document updates travel peer-to-peer over WebRTC; connection establishment may use signaling, STUN, or TURN services.

1. Click the share button in the top-right panel
2. Share the complete generated invite link (including its access key)
3. Collaborators see your cursor, selection, and edits in real time
4. Click a peer's avatar to follow their viewport
5. Click the headphones beside the avatars to start or join the room's voice call

## Why

OpenPencil is built for teams and developers who want an inspectable, programmable design stack instead of a workflow tied to one hosted editor. It is MIT-licensed, reads and writes `.fig` files natively, and exposes the same document model through the app, CLI, Vue SDK, and automation tools.

Core editing is local-first and requires no OpenPencil account or hosted backend. Optional AI APIs, collaboration connection services and peers, web-font and stock-photo providers, and deployment providers receive the requests or data needed for the features you choose.

See the [roadmap](https://openpencil.dev/development/roadmap) for product direction and current Figma compatibility gaps.

## Community

- **[Discord](https://discord.gg/4wXc9fuZfm)** — chat, quick questions, and showing a problem live
- **[GitHub Discussions](https://github.com/open-pencil/open-pencil/discussions)** — [Q&A](https://github.com/open-pencil/open-pencil/discussions/categories/q-a) for help, [Ideas](https://github.com/open-pencil/open-pencil/discussions/categories/ideas) for feature proposals, [Show and tell](https://github.com/open-pencil/open-pencil/discussions/categories/show-and-tell) for what you built; maintainers post [Announcements](https://github.com/open-pencil/open-pencil/discussions/categories/announcements) there
- **[Issues](https://github.com/open-pencil/open-pencil/issues)** — reproducible bugs; report security problems through a [private advisory](https://github.com/open-pencil/open-pencil/security/advisories/new)

## Support

OpenPencil is free and open source. Donations help speed up its development and cover the servers and services it runs on. You can [donate on Ko-fi](https://ko-fi.com/dannote).

## Contributing

```sh
bun install
bun run dev:portless  # Web editor at https://open-pencil.localhost
bun run tauri dev     # Desktop app (requires Rust)
```

The first Portless run creates and trusts a local HTTPS certificate. Linked Git worktrees automatically receive branch-prefixed URLs such as `https://fix-ui.open-pencil.localhost`, so concurrent development servers do not compete for port 1420. Their development MCP bridges are exposed through matching sibling URLs such as `https://fix-ui.mcp.open-pencil.localhost`, with isolated TCP ports and runtime socket files. Run `bunx portless doctor` if local routing or certificate trust fails.

Alternatively, open the repository in any [Dev Container](https://containers.dev/)-compatible tool. The container pins Bun, installs the workspace dependencies, and forwards the direct web editor on port 1420. Start it with `bun run dev` after the container is ready.

The Dev Container supports the web editor, packages, CLI, and automated checks. Native Tauri development still requires the host setup described below because desktop windows and platform WebView dependencies are not provided in the container.

### Quality gates

| Command                   | Description                                                |
| ------------------------- | ---------------------------------------------------------- |
| `bun run check`           | Full gate: lint, typecheck, package, docs, and arch checks |
| `bun run test:unit:quick` | Unit tests by owner, heavy fixtures skipped                |
| `bun run test:unit`       | Every unit test, heavy fixtures included                   |
| `bun run test`            | E2E visual regression                                      |
| `bun run format`          | Code formatting                                            |

### Project structure

```
packages/
  scene-graph/    @open-pencil/scene-graph — nodes, primitives, hit testing, copy/snap/undo
  motion/         @open-pencil/motion — deterministic Motion planning, sampling, and projection
  lowcode/        @open-pencil/lowcode — lowcode policy, Backend IR, migrations, release gates/state
  plugin-contracts/ @open-pencil/plugin-contracts — portable data-only schemas and trust contracts
  pen/            @open-pencil/pen — Pencil document format helpers
  kiwi/           @open-pencil/kiwi — Kiwi runtime and low-level .fig container parsing
  fig/            @open-pencil/fig — .fig archives, SceneGraph conversion, instances, metadata
  core/           @open-pencil/core — editor engine, renderer, layout, tools, RPC, document I/O
  motion-runtime/ @open-pencil/motion-runtime — shared scheduler and DOM/Vanilla/Vue adapters
  dom-css/        @open-pencil/dom-css — HTML/CSS/Tailwind to editable design documents
  vue/            @open-pencil/vue — headless Vue SDK
  compiler/       @open-pencil/compiler — design-to-code targets and trusted Backend Provider bundles
  cli/            @open-pencil/cli — headless CLI
  mcp/            @open-pencil/mcp — MCP server (stdio + HTTP)
  harness/        @open-pencil/harness — companion CLI for coding-agent Harness sessions
  docs/           Documentation site (openpencil.dev)
  demos/          Demo media and example assets
src/              Vue app (editor shell, AI, collaboration, document I/O)
desktop/          Tauri v2 desktop app (Rust + config)
skills/           Agent skill (npx skills add open-pencil/open-pencil)
tools/            Repository tooling: CI, release, lint, and test infrastructure
tests/            E2E, visual, and engine tests
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, quality gates, pull requests, and commits. [AGENTS.md](AGENTS.md) maps the repository and links the guide inside each package. Desktop builds need [Rust](https://rustup.rs/) and the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/); run `bun run tauri build`. Set `VITE_OPENPENCIL_CLOUD=off` to build the web or desktop editor without OpenPencil Cloud.
[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, quality gates, pull requests, and commits. [AGENTS.md](AGENTS.md) maps the repository and links the guide inside each package. Desktop builds need [Rust](https://rustup.rs/) and the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/); run `bun run tauri build`.

### Tech stack

| Layer          | Tech                                                                              |
| -------------- | --------------------------------------------------------------------------------- |
| Rendering      | Skia (CanvasKit WASM)                                                             |
| Layout        | [Taffy](https://github.com/DioxusLabs/taffy) WASM (flex + grid)                   |
| UI             | Vue 3, Reka UI, Tailwind CSS 4                                                    |
| Build tooling  | Bun workspaces, Vite 8, TypeScript                                                |
| File format    | Kiwi binary + Zstd + ZIP                                                          |
| Collaboration  | Trystero (WebRTC P2P) + Yjs (CRDT)                                                |
| Desktop        | Tauri v2                                                                          |
| AI/MCP         | Vercel AI SDK (multi-provider BYOK), MCP SDK, Hono                                |
| Lowcode output | Vite, React or Vue, TypeScript, Tailwind CSS                                      |

## Acknowledgments

Thanks to [@sld0Ant](https://github.com/sld0Ant) (Anton Soldatov), who pushed for OpenPencil to be published, has backed and promoted it since, and built the first version of the [documentation site](https://openpencil.dev).

Thanks to everyone who has [contributed](https://github.com/open-pencil/open-pencil/graphs/contributors) code, translations, bug reports, and feedback.

Thanks to [Anthropic](https://www.anthropic.com) for supporting the project through its open source program, and to [CodeRabbit](https://www.coderabbit.ai) for reviewing every pull request for free.

## License

OpenPencil is licensed under the [MIT License](./LICENSE), except OpenPencil Cloud, which is licensed under the [Apache License 2.0](./LICENSES/Apache-2.0.txt). [`REUSE.toml`](./REUSE.toml) lists the exact paths.

Copyright (c) 2026 Danila Poyarkov and OpenPencil contributors.
