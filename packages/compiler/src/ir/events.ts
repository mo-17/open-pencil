/**
 * Framework-neutral IR. Modules under `ir/` MUST NOT import from
 * `adapters/**`; the data flow is one-way (SceneGraph → IR → adapter).
 */
import type { ExprAst } from '@open-pencil/lowcode'

import type {
  IRBackendAuthHandler,
  IRBackendCommandHandler,
  IRBackendCommandRecoveryHandler,
  IRBackendRequestHandler
} from './backend-types'
import type { IRStateDecl } from './tree'

export type IREventName = 'onClick' | 'onChange' | 'onSubmit' | 'onFocus' | 'onBlur'

/** A statement that runs when an event fires. Phase 1 §7.4 widens this
 *  into a discriminated union so the adapter can dispatch on `kind`
 *  exhaustively (and refuse to compile an unknown future kind silently).
 *  Phase 2 §2 lights up the previously-stubbed `setVariable` slot.
 *  Phase 3 §2 adds Supabase {Query,Mutation} for typed DB access. */
export type IREventHandler =
  | IRBackendAuthHandler
  | IRBackendRequestHandler
  | IRBackendCommandHandler
  | IRBackendCommandRecoveryHandler
  | IRSetStateHandler
  | IRNavigateHandler
  | IRBackHandler
  | IRSetVariableHandler
  | IRAPICallHandler
  | IRSupabaseQueryHandler
  | IRSupabaseMutationHandler
  | IRSupabaseAuthHandler
  | IRConditionalHandler
  | IRDelayHandler
  | IRStopHandler
  | IRToastHandler
  | IRConfirmHandler
  | IRClipboardHandler
  | IRTrackEventHandler
  | IRStripeCheckoutHandler
  | IRStripeCustomerPortalHandler
  | IRInvokeServerWorkflowHandler
  | IRPlayMotionHandler
  | IRStopMotionHandler
  | IRToggleMotionHandler
  | IRAwaitMotionHandler

/** Phase 2 §2: 'absolute' = adapter emits `setX(<expr>)`; 'functional' =
 *  adapter emits `setX((prev) => <expr-with-$prev-as-prev>)`. The collector
 *  picks the mode by checking the source expression for `$prev`. */
export type ValueUpdateMode = 'absolute' | 'functional'

export interface IRSetStateHandler {
  kind: 'setState'
  /** Variable name of the state being updated (already resolved from stateId). */
  stateName: string
  /** Destination boundary for expressions whose result cannot be statically typed. */
  validatedType?: IRStateDecl['type']
  /** Pre-parsed AST for the new-value expression. In functional mode,
   *  `$prev` has already been rewritten to the chosen parameter name
   *  (`prev`) so adapters can splice the AST verbatim. */
  ast: ExprAst
  /** Identifiers referenced by the expression. In functional mode, the
   *  reserved `$prev` token is stripped — only real state references
   *  remain. */
  references: string[]
  /** Phase 2 §2: functional vs absolute updater emit form. */
  mode: ValueUpdateMode
}

/** Navigate to a route at click time. The collector only emits this when a
 *  router is in scope (multi-page compile); single-page compiles drop the
 *  action with a warning at collect time. */
export interface IRNavigateHandler {
  kind: 'navigate'
  /** Route path, e.g. `/about` or `/product/:id`. Already validated non-empty. */
  to: string
  /** Omitted history retains the existing push behavior. */
  history?: 'push' | 'replace'
  /** Phase 4 §16.2: resolved values for a dynamic target's route params. Empty /
   *  absent → plain `navigate(to)`; non-empty → `navigate(generatePath(to, {…}))`. */
  params?: IRNavigateParam[]
}

/** Back only traverses history entries established by this application session. */
export interface IRBackHandler {
  kind: 'back'
  /** Concrete internal route used when no trusted application entry precedes this page. */
  fallback: string
}

/** Phase 4 §16.2: one resolved `navigate` route param — its name (the `:id`
 *  segment) and the parsed value expression (caller scope). */
export interface IRNavigateParam {
  name: string
  ast: ExprAst
  references: string[]
}

/** Phase 2 §2: writes a document-level state value via the lowcode
 *  runtime (`setDocState(name, value)`). Resolved against
 *  `IRTree.docStates`; unknown `docStateName` is dropped with a warning. */
export interface IRSetVariableHandler {
  kind: 'setVariable'
  /** Name of the DocumentStateDef this handler writes to. */
  docStateName: string
  ast: ExprAst
  references: string[]
  mode: ValueUpdateMode
}

/** Phase 2 §3: fire an HTTP request and write the parsed JSON response into
 *  a Document State via `setDocState(name, data)`. The adapter emits an
 *  async fetch wrapped in try/catch. Resolved against `IRTree.docStates`;
 *  unknown `docStateName` / empty `url` is dropped with a warning. */
export interface IRAPICallHandler {
  kind: 'apiCall'
  method: 'GET' | 'POST'
  /** Phase 2 §4: parsed request-URL template (a `kind:'template'` ExprAst).
   *  A static URL is a degenerate zero-expression template — the adapter
   *  emits it as a plain double-quoted string, byte-identical to §3. */
  url: ExprAst
  /** Validated JSON string for POST requests; undefined for GET. */
  body?: string
  /** Name of the DocumentStateDef the response is written to. */
  docStateName: string
  /** Phase 3 §10 v9 — name of the DocumentStateDef the caught error is written
   *  to (parity with the supabase actions); undefined → error not captured. */
  errorTarget?: string
  /** Phase 3 §10 v9 — result-branch sub-handlers run after the response is
   *  stored (success) / on failure. Nested chains lowered through the same
   *  pipeline so they nest; emitted inside the try success path / catch arm
   *  where `data` / `err` are fresh locals (no render-snapshot staleness). */
  onSuccess?: IREventHandler[]
  onError?: IREventHandler[]
}

/** Authenticated client invocation of a generated server workflow. The
 *  workflow id and argument names have been matched against the validated
 *  document-level server IR. `resultName` is a success-branch local. */
export interface IRInvokeServerWorkflowHandler {
  kind: 'invokeServerWorkflow'
  workflowId: string
  args: IRSupabasePayloadEntry[]
  resultName?: string
  onSuccess?: IREventHandler[]
  onError?: IREventHandler[]
}

/** Phase 3 §2: a single where-clause filter on a Supabase query / mutation.
 *  `ast` is the parsed value expression (same restricted sub-language as
 *  `IRSetStateHandler.ast` / `IRApiCallHandler.url`); adapter emits its JS
 *  value as the second argument to `.eq(column, value)` / `.gt(...)` / etc. */
export interface IRSupabaseFilter {
  column: string
  op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'in'
  ast: ExprAst
  references: string[]
}

/** Phase 3 §2: typed read against a Supabase table. Adapter emits an
 *  async chain `await getSupabaseClient().from(table).select(columns)
 *  .<filter chain>.<.single()?>` and writes the result into `resultTarget`
 *  (a DocumentStateDef name). Error path writes to `errorTarget` when set. */
export interface IRSupabaseQueryHandler {
  kind: 'supabaseQuery'
  table: string
  /** Comma-separated column list; adapter emits as a JS string literal.
   *  Defaults to `'*'` when the source action's `columns` was undefined. */
  columns: string
  filters: IRSupabaseFilter[]
  single: boolean
  resultTarget: string
  errorTarget?: string
  /** Phase 3 §10 v9 — result-branch sub-handlers (success / error). See
   *  `IRApiCallHandler.onSuccess`; emitted into the `else` / `if (error)` arms. */
  onSuccess?: IREventHandler[]
  onError?: IREventHandler[]
}

/** Phase 3 §3.v2: a single expression-driven payload column. `key` is a
 *  JS identifier (the table column); `ast` is the parsed value expression
 *  (same restricted sub-language as `IRSupabaseFilter.ast`); adapter emits
 *  its JS value as the object-literal value for `<key>:`. */
export interface IRSupabasePayloadEntry {
  key: string
  ast: ExprAst
  references: string[]
}

/** Phase 3 §2: typed write against a Supabase table. One of two payload
 *  channels:
 *    - `payloadEntries` (Phase 3 §3.v2) — expression-based, one entry per
 *      column; supports docState / page-state references.
 *    - `payload` (Phase 3 §2) — compact validated JSON literal,
 *      parsed + re-serialised at collect time like `IRApiCallHandler.body`;
 *      spliced verbatim as a JS object literal.
 *  When source `SupabaseMutationAction` carries both, IR collect emits
 *  `action-supabase-mutation-payload-source-conflict` warning and prefers
 *  `payloadEntries` (decision §3.v2.2 #e). `filters` is the update / delete
 *  where-clause; required by collect for those two operations. */
export interface IRSupabaseMutationHandler {
  kind: 'supabaseMutation'
  operation: 'insert' | 'update' | 'delete' | 'upsert'
  table: string
  payload?: string
  payloadEntries?: IRSupabasePayloadEntry[]
  filters: IRSupabaseFilter[]
  resultTarget?: string
  errorTarget?: string
  /** Phase 3 §10 v9 — result-branch sub-handlers (success / error). See
   *  `IRApiCallHandler.onSuccess`; emitted into the `else` / `if (error)` arms. */
  onSuccess?: IREventHandler[]
  onError?: IREventHandler[]
}

/** Phase 3 §2.v2: sign a user in / out. Phase 3 §2.v3 adds signUp. Phase 3
 *  §2.v4 adds resetPassword + updatePassword. Adapter emits the matching
 *  `await getSupabaseClient().auth.*` call: signInWithPassword / signUp /
 *  signOut / resetPasswordForEmail(email, { redirectTo: window.location.origin })
 *  / updateUser({ password }). `emailAst` is present for signIn / signUp /
 *  resetPassword; `passwordAst` for signIn / signUp / updatePassword (per-op
 *  gating, decision §2.v4.2 b). No `resultTarget`: `$currentUser` stays synced
 *  via the runtime's `onAuthStateChange` (decision §2.v2.2 e). `errorTarget`
 *  optionally captures the auth error. */
export interface IRSupabaseAuthHandler {
  kind: 'supabaseAuth'
  operation: 'signIn' | 'signOut' | 'signUp' | 'resetPassword' | 'updatePassword'
  emailAst?: ExprAst
  passwordAst?: ExprAst
  references: string[]
  errorTarget?: string
}

/** Phase 3 §10: branch a workflow on a runtime condition. `condAst` is the
 *  parsed condition expression (same restricted sub-language as
 *  `IRSetStateHandler.ast`, evaluated for truthiness); the adapter emits
 *  `if (<cond>) { <consequent> } else { <alternate> }`. `consequent` /
 *  `alternate` are nested handler chains lowered through the same pipeline, so
 *  conditions nest. `alternate` is omitted when the source had no falsy branch. */
export interface IRConditionalHandler {
  kind: 'condition'
  condAst: ExprAst
  /** Identifiers referenced by the condition expression (state / docState). */
  references: string[]
  consequent: IREventHandler[]
  alternate?: IREventHandler[]
}

/** Phase 3 §10: pause the workflow. Adapter emits
 *  `await new Promise((resolve) => setTimeout(resolve, ms))`, forcing the
 *  enclosing handler to be `async`. `ms` is validated to a finite non-negative
 *  number at collect time. */
export interface IRDelayHandler {
  kind: 'delay'
  ms: number
}

/** Phase 3 §10: stop the workflow early. Adapter emits `return`. */
export interface IRStopHandler {
  kind: 'stop'
}

/** Start authored motion on every rendered instance of a SceneNode. Omitting
 *  `trackId` asks the runtime to play every track in the target MotionSpec. */
export interface IRPlayMotionHandler {
  kind: 'playMotion'
  targetNodeId: string
  trackId?: string
}

/** Cancel/reset programmatic motion on every rendered instance of a SceneNode.
 *  Omitting `trackId` stops every programmatically controlled track. */
export interface IRStopMotionHandler {
  kind: 'stopMotion'
  targetNodeId: string
  trackId?: string
}

/** Toggle matching controlled Motion tracks. */
export interface IRToggleMotionHandler {
  kind: 'toggleMotion'
  targetNodeId: string
  trackId?: string
}

/** Await matching Motion completion or cancellation before continuing. */
export interface IRAwaitMotionHandler {
  kind: 'awaitMotion'
  targetNodeId: string
  trackId?: string
  timeoutMs?: number
  stopOnTimeout: boolean
}

/** Phase 3 §10 v2: show a transient toast. The adapter emits
 *  `__opToast(<message>, <variant?>)` against the auto-mounted `<ToastHost/>`
 *  runtime. `ast` is the parsed message expression (same restricted sub-language
 *  as `IRSetStateHandler.ast`, evaluated to a string at runtime); `variant`
 *  selects the severity styling (the second arg is omitted when `info`). */
export interface IRToastHandler {
  kind: 'toast'
  ast: ExprAst
  /** Identifiers the message expression depends on (state / docState). */
  references: string[]
  variant: 'info' | 'success' | 'error'
  /** Phase 3 §10 v5: screen corner (default 'bottom-right' applied at runtime
   *  when absent). Mirrors `ToastPosition` from scene-graph, inlined like
   *  `variant` to keep the IR free of a scene-graph import. */
  position?:
    | 'top-left'
    | 'top-center'
    | 'top-right'
    | 'bottom-left'
    | 'bottom-center'
    | 'bottom-right'
  /** Phase 3 §10 v5: auto-dismiss delay in ms (default 3000 applied at runtime
   *  when absent). */
  durationMs?: number
}

/** Phase 3 §10 v3: gate a workflow on a runtime user confirmation. The adapter
 *  emits `if (await __opConfirm(<message>)) { <consequent> } else { <alternate> }`
 *  against the auto-mounted `<ConfirmHost/>` runtime, so confirm is a
 *  `condition` whose predicate is a user choice (the `await` forces the
 *  enclosing handler async). `ast` is the parsed prompt-message expression
 *  (same restricted sub-language as `IRSetStateHandler.ast`); `consequent` /
 *  `alternate` are nested handler chains lowered through the same pipeline, so
 *  confirms nest. `alternate` is omitted when the source had no cancel branch. */
export interface IRConfirmHandler {
  kind: 'confirm'
  ast: ExprAst
  /** Identifiers the message expression depends on (state / docState). */
  references: string[]
  consequent: IREventHandler[]
  alternate?: IREventHandler[]
  /** Phase 3 §10 v5: custom button labels (default 'OK' / 'Cancel' applied at
   *  runtime when absent). Static strings. */
  confirmLabel?: string
  cancelLabel?: string
}

/** Phase 3 §10 v3: copy a value to the clipboard. The adapter emits
 *  `navigator.clipboard.writeText(<value>)` (fire-and-forget, not awaited).
 *  `ast` is the parsed value expression (same restricted sub-language as
 *  `IRSetStateHandler.ast`, evaluated to a string at runtime). */
export interface IRClipboardHandler {
  kind: 'clipboard'
  ast: ExprAst
  /** Identifiers the value expression depends on (state / docState). */
  references: string[]
}

/** Phase 5 §10: send an analytics event through `_lowcode_analytics`.
 *  `eventAst` resolves to the event name; each property value is also a
 *  parsed expression so generated code can pass state/docState values. */
export interface IRTrackEventHandler {
  kind: 'trackEvent'
  eventAst: ExprAst
  references: string[]
  properties?: IRTrackEventProperty[]
}

export type IRTrackEventProperty = IRSupabasePayloadEntry

/** Phase 5 §12: POST to an author-owned checkout endpoint and redirect to the
 * returned Stripe Checkout URL. Payload entries reuse the safe expression-key
 * shape from Supabase mutations; no Stripe secret ever appears in generated
 * client code. `includeAuthToken` lets generated apps attach the current
 * Supabase bearer token to author-owned endpoints when a valid Supabase config
 * exists on the document. */
export interface IRStripeCheckoutHandler {
  kind: 'stripeCheckout'
  endpoint: ExprAst
  payloadEntries?: IRSupabasePayloadEntry[]
  includeAuthToken?: boolean
  errorTarget?: string
}

/** Phase 5 §12: POST to an author-owned Customer Portal endpoint and redirect
 * to the returned Stripe billing portal URL. Shares the frontend-only redirect
 * contract with checkout; all Stripe secret/customer lookup work is server-side. */
export interface IRStripeCustomerPortalHandler {
  kind: 'stripeCustomerPortal'
  endpoint: ExprAst
  payloadEntries?: IRSupabasePayloadEntry[]
  includeAuthToken?: boolean
  errorTarget?: string
}
