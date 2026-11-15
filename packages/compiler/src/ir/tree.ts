/**
 * Framework-neutral IR. Modules under `ir/` MUST NOT import from
 * `adapters/**`; the data flow is one-way (SceneGraph → IR → adapter).
 */
import type { ExprAst } from '@open-pencil/lowcode'

import type { IRBackendClientConfig, IRBackendResourceQuery } from './backend-types'
import type { IRMotionDriverSpec } from './drivers'
import type { IRFieldValidation } from './forms'
import type { IRPageViewport } from './layout'
import type { IRMotion, IRMotionScene } from './motion'
import type { IRPrototypeNode } from './prototype'
import type { IRServerWorkflow } from './server-actions'
import type { IRNode, IRListQuery, IRAsset } from './types'

/** A page-level state declaration. Adapter emits `useState(defaultValue)`. */
export interface IRStateDecl {
  /** Underlying StateDef id. Adapters do not need it, but it helps debug. */
  id: string
  /** Variable name in emitted code (must be a valid JS identifier). */
  name: string
  type: 'string' | 'number' | 'boolean' | 'object' | 'array'
  /** Default value used to seed `useState(...)`. */
  defaultValue: unknown
  /** Raw author expression, kept only through collect-time resolution. */
  computedExpr?: string
  /** Phase 4 §27.2: read-only derived page state emitted as `useMemo`. */
  computed?: {
    ast: ExprAst
    references: string[]
  }
  /** Invalid computed expressions degrade to a read-only default fallback. */
  computedInvalid?: true
  /** Phase 4 §27.1: when true on a document-level state, the React runtime
   *  seeds it from localStorage and writes changes back. Ignored for page
   *  state. */
  persist?: boolean
  /** Optional localStorage key override for persisted document state. */
  storageKey?: string
  /** Optional version string; mismatches cause the runtime to ignore old data. */
  storageVersion?: string
}

/** Phase 2 §2: a document-level state declaration. Structurally identical to
 *  `IRStateDecl`, but the adapter emits these into the lowcode runtime store
 *  (`src/_lowcode_state.ts`) rather than into per-page `useState` calls. */
export type IRDocStateDecl = IRStateDecl

export interface IRTree {
  /** Present only in an enabled application with an authored navigation policy. */
  applicationGuardsEnabled?: true
  applicationEnterGuard?: { ast: ExprAst; references: string[]; fallback: string }
  applicationLeaveConfirm?: { ast: ExprAst; references: string[]; message: string }
  /** Authored application page recovery only; absent preserves legacy source output. */
  applicationStateRetention?: 'reset' | 'preserve'
  /** Present only in explicit application mode; the first selected page owns the landing route. */
  applicationStart?: true
  /** Explicit sizing policy only; absent preserves legacy page wrappers. */
  pageViewport?: IRPageViewport
  backendClient?: IRBackendClientConfig
  backendQueries?: IRBackendResourceQuery[]
  /** SceneNode id of the page (CANVAS) this tree was derived from. */
  pageId: string
  /** Page name from the scene graph. Currently unused by the adapter, but
   *  reserved for multi-page routing in Phase 1. */
  pageName: string
  /** Optional Motion authored directly on the page wrapper. */
  motion?: IRMotion
  /** Continuous inputs owned by the page wrapper. */
  motionDrivers?: IRMotionDriverSpec
  /** Keep the production page wrapper addressable when referenced by a driver. */
  motionDriverMarker?: true
  /** Validated page-level choreography with invalid cue references omitted. */
  motionScene?: IRMotionScene
  /** Page-wrapper prototype connections and explicit Smart Match identity. */
  prototype?: IRPrototypeNode
  transitionKey?: string
  /** True when another compiled prototype connection targets this page. */
  prototypeTarget?: true
  /** Phase 4 §16.1: page-level dynamic route pattern (e.g. `/product/:id`),
   *  lifted + validated from the page node's `lowcodeRoutePattern`. When set,
   *  the multi-page router emits `<Route path="<pattern>">` instead of the
   *  slug-derived path. Undefined ≡ slug-derived route. */
  routePattern?: string
  /** Phase 4 §16.1: true when any page expression reads a route parameter via
   *  `$params.<name>`. The multi-page adapter then emits a
   *  `const $params = useParams()` hook + the `useParams` import. */
  usesRouteParams: boolean
  /** Phase 4 §16.4: true when any page expression reads a query-string param via
   *  `$query.<name>`. The multi-page adapter then emits a
   *  `const $query = Object.fromEntries(useSearchParams()[0])` hook + the
   *  `useSearchParams` import. Optional ≡ false (keeps IRTree stubs valid). */
  usesQueryParams?: boolean
  /** Phase 4 §16.3: true when the page is auth-guarded — lifted from the page
   *  node's `lowcodeRequiresAuth` AND `$currentUser` exists (Supabase configured).
   *  The multi-page adapter emits a redirect-if-unauthenticated `<Navigate>` at
   *  the top of the page module. Undefined ≡ public page. */
  requiresAuth?: boolean
  /** Phase 4 §16.3: the login route the auth guard redirects to (from the root's
   *  `lowcodeAuthRedirect`, default `/login`). Set only when `requiresAuth`. */
  authRedirect?: string
  /** Top-level children of the page. */
  children: IRNode[]
  /** Page-scoped state declarations the adapter must hoist into the component. */
  states: IRStateDecl[]
  /** Phase 2 §2: every document-level state declaration; identical across
   *  every `IRTree` from the same compile. The adapter scaffolds the
   *  zustand store from this list once. */
  docStates: IRDocStateDecl[]
  /** Phase 2 §2: doc-state names this page READS via a `kind: 'docState'`
   *  binding. Adapter emits one `const x = useDocState('x')` per name at
   *  the top of the page component so the IRExpression's `ident(x)` AST
   *  resolves to a real local. */
  docStateReads: string[]
  /** Phase 2 §2: doc-state names this page WRITES via a `setVariable`
   *  action. Adapter imports `setDocState` when this list is non-empty;
   *  no hook declaration is needed (setDocState is a plain function). */
  docStateWrites: string[]
  /** Strictly validated document-level server workflow program. It is lifted
   *  once from the root and passed through IR so adapters never read SceneGraph. */
  serverWorkflows?: IRServerWorkflow[]
  /** Phase 4 §17: LIST nodes on this page bound to a Supabase query datasource.
   *  The adapter emits one fetch hook (useState + useEffect) per entry, then the
   *  LIST `.map()` iterates the hook's rows. Empty / absent ≡ no data-bound
   *  lists (every LIST still binds local array state as before). */
  listQueries?: IRListQuery[]
  /** Phase 4 §19: controlled form fields on this page carrying validation rules.
   *  The adapter emits a `validateValue` import, a page-level errors `useState`,
   *  a `__validators` map (one entry per field), and `__validateField` /
   *  `__validateFields` helpers the field `onBlur`s and form `onSubmit`s call.
   *  Empty / absent ≡ no validated fields (→ byte-identical output). */
  validatedFields?: IRFieldValidation[]
  /** Phase 3 §2: connection settings from the root SceneNode, lifted into
   *  every IRTree from the same compile. Adapter uses this to decide
   *  whether to emit `_lowcode_supabase.ts` and inject the supabase-js
   *  dependency. Undefined when the document has no Supabase wiring. */
  supabaseConfig?: IRSupabaseConfig
  /** Phase 5 §10: document-level analytics provider config from the root node.
   *  Undefined when no generated analytics runtime should be emitted. */
  analyticsConfig?: IRAnalyticsConfig
  /** Phase 3 §9 v7: document-level translation catalog from the root SceneNode,
   *  lifted into every IRTree from the same compile. The adapter pre-fills each
   *  target `locales/<code>.json` from this (missing entries fall back to the
   *  source string). Keyed by locale code → source message → translated string.
   *  Undefined when the document has no authored translations. */
  translations?: IRTranslations
  /** Warnings raised while collecting the IR (invalid bindings, expressions, etc.). */
  warnings: IRWarning[]
  /** Binary assets referenced by this page tree. */
  assets?: IRAsset[]
}

/** Phase 3 §9 v7: IR-local mirror of `LowcodeTranslations` from scene-graph, so
 *  the adapter layer never reaches into core. Locale code → (source message
 *  string → translated string). */
export type IRTranslations = Record<string, Record<string, string>>

export type IRAnalyticsProvider = 'ga4' | 'plausible' | 'posthog'

export type IRAnalyticsConsentRegionPreset = 'eea'

export interface IRAnalyticsConfig {
  enabled?: boolean
  provider: IRAnalyticsProvider
  id: string
  endpoint?: string
  pageViews?: boolean
  respectDoNotTrack?: boolean
  consentRequired?: boolean
  consentRegionPreset?: IRAnalyticsConsentRegionPreset
  consentAnalyticsDefault?: boolean
  consentCopy?: IRAnalyticsConsentCopy
}

export interface IRAnalyticsConsentCopy {
  bannerText?: string
  analyticsDescription?: string
  privacyPolicyUrl?: string
  privacyPolicyLabel?: string
}

/** Phase 3 §2: IR-local mirror of `SupabaseConfig` from scene-graph, so the
 *  adapter layer never has to reach into core. `anonKey` remains the serialized
 *  compatibility field for a publishable key or legacy anon JWT; `schema`
 *  defaults to `'public'` at runtime. */
export interface IRSupabaseConfig {
  url: string
  anonKey: string
  schema?: string
}

export interface IRWarning {
  code: string
  message: string
  nodeId?: string
}
