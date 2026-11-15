import { validateInteractiveProps } from '@open-pencil/lowcode'
import type { LowcodeTranslations, SceneNode } from '@open-pencil/scene-graph'

import { graphOf } from '#core/figma-api'
import { defineTool } from '#core/tools/schema'

import { applyInteractivePropsField, applyStateOverridesField } from './lowcode/appearance'
import {
  applySupabaseConfigField,
  applySeoMetadataField,
  applyAnalyticsConfigField,
  applyHeadMetadataField,
  applyCustomCSSField,
  parseSupabaseConfig
} from './lowcode/document'
import {
  applyStateField,
  applyBindingsField,
  applyEventsField,
  applyRenderConditionField,
  applyDocStateField,
  validateStateDecls
} from './lowcode/state'
import { applyPatchWithUndo } from './lowcode/undo'
import { type ModifyResult, fail, isPlainObject, parseJSON, failAt } from './lowcode/validation'
export { setWorkflows, setServerWorkflows } from './lowcode/workflows'

// Patch fields the tool understands. Anything else in the patch is a
// reject — we don't silently drop unknown keys, otherwise AI typos turn
// into silent no-ops that look like "the change didn't apply" bugs.
const PATCH_KEYS = new Set([
  'state',
  'bindings',
  'events',
  'interactiveProps',
  'stateOverrides',
  'renderCondition',
  'lowcodeDocumentState',
  'lowcodeSupabaseConfig',
  'lowcodeSeoMetadata',
  'lowcodeAnalyticsConfig',
  'lowcodeHeadMetadata',
  'lowcodeCustomCss'
])

const FIELD_APPLIERS = [
  applyStateField,
  applyBindingsField,
  applyEventsField,
  applyInteractivePropsField,
  applyStateOverridesField,
  applyRenderConditionField,
  applyDocStateField,
  applySupabaseConfigField,
  applySeoMetadataField,
  applyAnalyticsConfigField,
  applyHeadMetadataField,
  applyCustomCSSField
]

/**
 * Validate a partial lowcode patch and build the `Partial<SceneNode>`
 * payload to hand to `graph.updateNode`. Unknown keys are rejected
 * (rather than silently dropped) so AI typos surface as clear errors.
 * `nodeType` enables per-type interactiveProps checks (§3.v7 DATEPICKER).
 */
function buildPatch(
  raw: Record<string, unknown>,
  nodeType: SceneNode['type']
): ModifyResult<Partial<SceneNode>> {
  for (const key of Object.keys(raw)) {
    if (!PATCH_KEYS.has(key)) {
      return fail(`unknown patch field "${key}" — allowed: ${[...PATCH_KEYS].join(', ')}`)
    }
  }
  const patch: Partial<SceneNode> = {}
  for (const apply of FIELD_APPLIERS) {
    const r = apply(raw, patch)
    if (!r.ok) return r
  }
  if (isPlainObject(patch.interactiveProps)) {
    const issue = validateInteractiveProps(nodeType, patch.interactiveProps).find(
      (candidate) => candidate.severity === 'error'
    )
    if (issue) return fail(issue.reason)
  }
  return { ok: true, data: patch }
}

export const updateLowcodeNode = defineTool({
  name: 'update_lowcode_node',
  mutates: true,
  description:
    'Prefer the native patch object; patch_json remains supported for older clients, but exactly one input must be provided. ' +
    "For stateOverrides fills/strokes, pass canonical SceneGraph paint objects or solid shorthand such as { color: '#E23B32' }; shorthand receives safe defaults and malformed paint entries are rejected. " +
    'BUTTON/INPUT/TEXTAREA interactiveProps.textColor and INPUT/TEXTAREA placeholderColor accept only #RRGGBB and affect that control alone. ' +
    "Update the lowcode-specific fields of a single SceneNode in one atomic commit. Fields not listed in the patch are left UNCHANGED (no implicit clearing); to clear a field, set its value to null explicitly. Allowed patch keys: state, bindings, events, interactiveProps, stateOverrides, renderCondition, lowcodeDocumentState (root only), lowcodeSupabaseConfig (root only), lowcodeSeoMetadata, lowcodeAnalyticsConfig (root only), lowcodeHeadMetadata (root only), lowcodeCustomCss (root only). Every input is validated at the tool boundary: state names go through validateStateName ($-prefix reserved for built-ins), bindings.expr / actions.valueExpr / renderCondition go through the Phase 0 expression sublanguage parser, apiCall urls through the §4 template parser, supabaseConfig through validateSupabaseConfig which hard-rejects service_role JWTs. Unknown patch keys are rejected (no silent drops). One call → one undo entry. Backend browser actions use backendAuth (signIn with optional static returnPath, or signOut) and backendRequest (declared resourceId plus list/read/create/update/delete, bounded idExpr/payloadEntries, typed non-persistent result/cursor/error targets, recursively validated onSuccess/onError). Atomic backendCommand actions use commandId, required idempotencyKeyTarget (a separate non-persistent non-computed string document state), declared scalar payloadEntries and optional resultTarget/errorTarget/onSuccess/onError. An empty key generates a new attempt; all outcomes preserve the key for explicit retry. Clear it explicitly to start another attempt; sign-out clears visible account-bound attempt state. Optional recovery=browser retains a bounded account-bound attempt across refresh. backendCommandRecovery uses commandId, idempotencyKeyTarget, operation inspect/retry/acknowledge and optional non-persistent object resultTarget/string errorTarget/onSuccess/onError. Retry and acknowledge require attemptKeyExpr identifying the selected attempt; inspect forbids it. Recovery never permits authored credentials or arbitrary requests. Backend LIST dataSourceRef uses kind=backendResource with resourceId and optional limit/afterExpr/nextCursorTarget/errorTarget. Public OIDC configuration belongs to the document HTTP API; arbitrary endpoints, headers, tokens and client secrets are not action fields. Phase 5 §11 lowcodeHeadMetadata accepts only structured { meta?: [{ kind: 'name' | 'property' | 'httpEquiv', key, content }], link?: [{ rel, href, as?, type?, media?, crossorigin? }], styles?: string[] }; lowcodeCustomCss is appended to generated src/index.css. Raw scripts / arbitrary JS are intentionally not supported. Phase 5 §10 lowcodeAnalyticsConfig accepts { provider: 'ga4' | 'plausible' | 'posthog', id, enabled?, endpoint?, pageViews?, respectDoNotTrack?, consentRequired?, consentRegionPreset?, consentAnalyticsDefault?, consentCopy? } where consentRegionPreset currently supports 'eea' as an opt-in starter preset and consentCopy may include plain bannerText, analyticsDescription, privacyPolicyUrl, and privacyPolicyLabel; policy URLs must be http(s) or root-relative. trackEvent actions accept eventNameExpr plus optional expression-valued properties. Page state entries may include Phase 4 §27.2 computedExpr; computed page state is emitted as read-only derived state, so setState and controlled bindings cannot write to it. Phase 4 §20 stateOverrides accepts hover/focus/active/disabled appearance overrides over fills/strokes/cornerRadius/opacity/effects; the compiler emits Tailwind pseudo-state classes such as hover:bg-* or disabled:opacity-50. Phase 4 §19 interactiveProps.validation and validationSummary are schema-checked at this tool boundary: patterns must compile, numeric rules must be finite, customExpr/urlExpr must parse, async validators require exactly one non-empty url or urlExpr and method GET/POST, and unknown validation keys are rejected. IMPORTANT: setVariable.valueExpr can read declared page-state names plus `$prev` (the previous value of the document state being written), but cannot read another document state. Use setState with a page-state target when copying a document-state value, such as a Backend LIST cursor into page pagination state. Use `$prev` for self-referential document-state updates (e.g. `$prev + 1` to increment). In onChange/onFocus/onBlur handlers, `$event` and `$value` are also in scope; `$value` is emitted from the event target's value. setState.valueExpr has no such restriction. IMPORTANT (Phase 3 §3.x / Phase 4 §28): on an INPUT node, setting bindings.value to { kind: 'docState', docStateName: '<name>' } or { kind: 'ref', stateId: '<id>' } makes the input controlled — the compiler emits `value={read}` plus a synthesized `onChange` that calls setDocState / the page-state setter with `e.target.value` (string targets) or `Number(e.target.value)` (number targets). The referenced docState / writable page-state MUST be type 'string' or 'number'; number-typed targets additionally make the compiler emit `<input type=\"number\">` on the HTML side. Other types (boolean / array / object), computed page state, and the literal / expr kinds are rejected at IR collect time with a warning and the input falls back to uncontrolled emit. A controlled INPUT's user-defined onChange handler is composed after the synthesized writer in the same event handler, so use `$value` to read the runtime input value in follow-up actions. Other interactive types (TEXTAREA / SELECT / CHECKBOX / RADIO / DATEPICKER / SWITCH) also support controlled bindings where their target type is valid. IMPORTANT (Phase 3 §3.v2): a `supabaseMutation` action has two payload channels — `payloadJson` (static JSON literal, no interpolation) and `payloadEntries: [{key, valueExpr}]` (one entry per column, each `valueExpr` uses the same restricted expression sub-language as `setState.valueExpr` / filter values, so values can reference docState / page-state / literals). Prefer `payloadEntries` for form-driven writes (e.g. INSERT a row from controlled INPUTs). When both are set on the same action, `payloadEntries` wins and `payloadJson` is dropped with a warning. `delete` operations must have neither. Each `payloadEntries[i].key` must be a JS identifier (column name) and keys must be unique within the entry list. IMPORTANT (Phase 5 §12): `stripeCheckout` and `stripeCustomerPortal` actions are frontend redirect triggers only — `{ kind: 'stripeCheckout' | 'stripeCustomerPortal', endpoint, payloadEntries?, errorTarget? }`. The generated app POSTs JSON to the author's own server endpoint; checkout expects `{ url }` or `{ checkoutUrl }`, while customer portal expects `{ url }` or `{ portalUrl }`, then redirects with `window.location.assign`. Secret keys, price/customer creation, webhooks, subscription lifecycle, retries, and idempotency stay on the author's server and are never stored in ActionDef / .fig / generated code. `endpoint` uses the same safe template parser as apiCall, `payloadEntries` are expression-valued JSON fields with unique identifier keys, and `errorTarget` optionally captures request/response failures. IMPORTANT (Phase 3 §2.v2 / §2.v3 / §2.v4): a `supabaseAuth` action drives Supabase auth — `{ kind: 'supabaseAuth', operation: 'signIn' | 'signOut' | 'signUp' | 'resetPassword' | 'updatePassword', emailExpr?, passwordExpr?, errorTarget? }`. Per-operation credential gating: `signIn` + `signUp` (registration) use both `emailExpr` + `passwordExpr`; `resetPassword` (send a reset email) uses `emailExpr` only; `updatePassword` (set a new password for the current session) uses `passwordExpr` only; `signOut` uses neither. The exprs use the same expression sub-language as filter values (bind them to a controlled INPUT's docState, e.g. emailExpr: 'emailInput'); a malformed expression is rejected here, a missing required one warns at IR collect. There is no resultTarget: the runtime keeps the `$currentUser` docState synced via onAuthStateChange, so read `$currentUser.signedIn` to branch on auth state. Note `signUp` with email confirmation enabled (the Supabase default) does NOT create a session until the user confirms, so `$currentUser.signedIn` stays false until then; `resetPassword` emits redirectTo: window.location.origin and its email round-trip can only be verified in a real deployment (the email link lands on the app and fires PASSWORD_RECOVERY, where an updatePassword action sets the new one). `errorTarget` optionally captures the auth error. IMPORTANT (Phase 4 §16.2): a `navigate` action targeting a dynamic route pattern (`to: '/product/:id', declared on the target page via its lowcodeRoutePattern) may carry `params: { id: '<expr>' }` — each key is a route-param identifier (filling a `:segment`) and each value is an expression in the same sub-language as setState.valueExpr (resolves against page state / docState / `$params`). The compiler emits `navigate(generatePath('/product/:id', { id: <expr> }))`; with no params it stays a literal `navigate('/about')`. A param key that isn't an identifier or a value that doesn't parse is rejected here; an unknown identifier in a param drops the whole navigate handler with a warning at IR collect. Example: update_lowcode_node({ id: 'btn-1', patch_json: '{\"interactiveProps\":{\"text\":\"Submit\"},\"events\":{\"onClick\":[{\"id\":\"a-1\",\"kind\":\"navigate\",\"to\":\"/done\"}]}}' }) → { ok: true, data: { id: 'btn-1', updated: ['interactiveProps', 'events'] } }. Clearing example: '{\"renderCondition\":null}' clears the renderCondition.",
  params: {
    id: { type: 'string', description: 'Node id', required: true },
    patch: {
      type: 'object',
      description:
        'Native JSON object containing supported lowcode fields. Prefer this over patch_json to avoid nested escaping.',
      additionalProperties: true
    },
    patch_json: {
      type: 'string',
      description: 'Legacy JSON-string form of patch for clients without structured arguments.'
    }
  },
  execute: (figma, args, ctx): ModifyResult<{ id: string; updated: string[] }> => {
    const node = graphOf(figma).getNode(args.id)
    if (!node) return fail(`Node "${args.id}" not found`)
    if (args.patch !== undefined && args.patch_json !== undefined) {
      return fail('Provide exactly one of patch or patch_json, not both')
    }
    if (args.patch === undefined && args.patch_json === undefined) {
      return fail('Provide patch or patch_json')
    }
    let rawPatch: Record<string, unknown>
    if (args.patch !== undefined) {
      if (!isPlainObject(args.patch)) return fail('patch must be a JSON object')
      rawPatch = args.patch
    } else {
      const parsed = parseJSON(args.patch_json ?? '', 'patch_json')
      if (!parsed.ok) return fail(parsed.error)
      if (!isPlainObject(parsed.value)) return fail('patch_json must be a JSON object')
      rawPatch = parsed.value
    }
    const built = buildPatch(rawPatch, node.type)
    if (!built.ok) return built
    const patch = built.data ?? {}
    applyPatchWithUndo(figma, args.id, patch, 'AI: update_lowcode_node', ctx)
    return { ok: true, data: { id: args.id, updated: Object.keys(patch) } }
  }
})

export const updateLowcodeNodes = defineTool({
  name: 'update_lowcode_nodes',
  mutates: true,
  description:
    'Validate and update lowcode fields on multiple nodes in one atomic editor transaction. Every node and patch is validated before the first mutation, preventing malformed input or missing ids from leaving a partially updated document. Uses native structured input and one undo batch.',
  params: {
    operations: {
      type: 'array',
      description: 'Lowcode updates to validate and apply together',
      required: true,
      minItems: 1,
      maxItems: 200,
      items: {
        type: 'object',
        description: 'One node patch',
        properties: {
          id: { type: 'string', description: 'Scene node id', required: true },
          patch: {
            type: 'object',
            description: 'Native lowcode patch object',
            required: true,
            additionalProperties: true
          }
        }
      }
    },
    expected_scene_version: {
      type: 'number',
      description: 'Optional optimistic-concurrency precondition for editor/MCP hosts'
    }
  },
  execute: (figma, { operations, expected_scene_version }, ctx) => {
    if (expected_scene_version !== undefined) {
      if (!ctx?.editor) return fail('expected_scene_version requires an editor-backed MCP host')
      if (ctx.editor.state.sceneVersion !== expected_scene_version) {
        return fail(
          `Scene version conflict: expected ${expected_scene_version}, current ${ctx.editor.state.sceneVersion}`
        )
      }
    }

    const seen = new Set<string>()
    const prepared: Array<{ id: string; patch: Partial<SceneNode> }> = []
    for (const operation of operations) {
      if (seen.has(operation.id)) return fail(`Duplicate operation for node "${operation.id}"`)
      seen.add(operation.id)
      const node = graphOf(figma).getNode(operation.id)
      if (!node) return fail(`Node "${operation.id}" not found`)
      const built = buildPatch(operation.patch, node.type)
      if (!built.ok) return fail(`Node "${operation.id}": ${built.error}`)
      prepared.push({ id: operation.id, patch: built.data ?? {} })
    }

    const results: Array<{ id: string; updated: string[] }> = []
    const applyAll = (): void => {
      for (const operation of prepared) {
        applyPatchWithUndo(figma, operation.id, operation.patch, 'AI: update_lowcode_nodes', ctx)
        results.push({ id: operation.id, updated: Object.keys(operation.patch) })
      }
    }
    if (ctx?.editor) ctx.editor.undo.runBatch('AI: update_lowcode_nodes', applyAll)
    else applyAll()
    return { ok: true, data: { updated: results.length, results } }
  }
})

export const setDocStates = defineTool({
  name: 'set_doc_states',
  mutates: true,
  description:
    'Replace the root node\'s lowcodeDocumentState array wholesale. Pass the FULL list — entries omitted from the JSON are deleted (decision §3.2 #b: no per-entry diff in MVP; preserve existing entries by including them again). Each entry needs {id, name, type, defaultValue}; optional Phase 4 §27.1 persistence fields are {persist?: boolean, storageKey?: string, storageVersion?: string}. Only entries with persist: true are emitted as localStorage-backed docState. Phase 4 §27.2 computedExpr is page-state only and is rejected for document state. name goes through validateStateName which rejects empty / non-identifier / $-prefixed names ($currentUser etc. are reserved). Type is one of string / number / boolean / array / object. Duplicate names or duplicate ids are rejected. Example: set_doc_states({ states_json: \'[{"id":"d-1","name":"count","type":"number","defaultValue":0,"persist":true},{"id":"d-2","name":"items","type":"array","defaultValue":[]}]\' }) → { ok: true, data: { count: 2 } }. Clear all with states_json: \'[]\'.',
  params: {
    states_json: {
      type: 'string',
      description:
        'JSON array of DocumentStateDef: [{id, name, type, defaultValue, persist?, storageKey?, storageVersion?}]. computedExpr is rejected here; use page state for computed values. Pass [] to clear.',
      required: true
    }
  },
  execute: (figma, args, ctx): ModifyResult<{ count: number }> => {
    const parsed = parseJSON(args.states_json, 'states_json')
    if (!parsed.ok) return fail(parsed.error)
    const validated = validateStateDecls('states_json', parsed.value, true, {
      allowPersistence: true
    })
    if (!validated.ok) return validated
    const decls = validated.decls
    applyPatchWithUndo(
      figma,
      graphOf(figma).rootId,
      { lowcodeDocumentState: decls },
      'AI: set_doc_states',
      ctx
    )
    return { ok: true, data: { count: decls.length } }
  }
})

export const setSupabaseConfig = defineTool({
  name: 'set_supabase_config',
  mutates: true,
  description:
    'Replace the root node\'s lowcodeSupabaseConfig wholesale. Pass JSON `null` (literal string "null") to clear the config entirely (decision §3.2 #d). Otherwise pass {url, anonKey, schema?} — anonKey MUST be the anon (public) key; a service_role JWT is hard-rejected at this tool boundary, never persists (decision §3.2 #h, mirrors SupabaseConfigPanel.vue rejection logic via shared validateSupabaseConfig). url must start with http:// or https://. Example: set_supabase_config({ config_json: \'{"url":"https://abc.supabase.co","anonKey":"eyJ.anon.signature"}\' }) → { ok: true, data: { cleared: false } }. Clear example: set_supabase_config({ config_json: \'null\' }) → { ok: true, data: { cleared: true } }.',
  params: {
    config_json: {
      type: 'string',
      description: 'JSON object {url, anonKey, schema?} OR the literal string "null" to clear.',
      required: true
    }
  },
  execute: (figma, args, ctx): ModifyResult<{ cleared: boolean }> => {
    const parsed = parseJSON(args.config_json, 'config_json')
    if (!parsed.ok) return fail(parsed.error)
    if (parsed.value === null) {
      applyPatchWithUndo(
        figma,
        graphOf(figma).rootId,
        { lowcodeSupabaseConfig: undefined },
        'AI: set_supabase_config',
        ctx
      )
      return { ok: true, data: { cleared: true } }
    }
    const r = parseSupabaseConfig(parsed.value, 'config_json')
    if (!r.ok) return r
    applyPatchWithUndo(
      figma,
      graphOf(figma).rootId,
      { lowcodeSupabaseConfig: r.config },
      'AI: set_supabase_config',
      ctx
    )
    return { ok: true, data: { cleared: false } }
  }
})

/** Phase 3 §9 v7: validate a translation catalog — a plain object mapping each
 *  locale code (non-empty string) to a `Record<sourceMessage, translated>`
 *  where every value is a string. Rejects scalars/arrays and non-string
 *  entries so a malformed catalog never persists. */
function validateTranslations(
  what: string,
  raw: unknown
): { ok: true; translations: LowcodeTranslations } | { ok: false; error: string } {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return failAt(what, 'must be a JSON object { <locale>: { <source>: <translated> } }')
  }
  const out: LowcodeTranslations = {}
  for (const [locale, messages] of Object.entries(raw)) {
    if (locale === '') return failAt(what, 'locale code must be a non-empty string')
    if (messages === null || typeof messages !== 'object' || Array.isArray(messages)) {
      return failAt(what, `locale "${locale}" must map to an object of source→translated strings`)
    }
    const map: Record<string, string> = {}
    for (const [source, translated] of Object.entries(messages)) {
      if (typeof translated !== 'string') {
        return failAt(what, `translation for "${source}" in locale "${locale}" must be a string`)
      }
      map[source] = translated
    }
    out[locale] = map
  }
  return { ok: true, translations: out }
}

export const setTranslations = defineTool({
  name: 'set_translations',
  mutates: true,
  description:
    'Replace the root node\'s lowcodeTranslations catalog wholesale (Phase 3 §9 v7). Pass the FULL catalog — locales / entries omitted from the JSON are deleted (no per-entry diff; include existing entries again to preserve them). Pass the literal string "null" or \'{}\' to clear all translations. Shape: { <localeCode>: { <sourceMessage>: <translatedString> } } — keyed by the SOURCE message string (the visible canvas text / ICU canonical message the builder authored, NOT the compiler\'s content-hash id). The compiler pre-fills each target `src/locales/<locale>.json` from this; a missing entry falls back to the source string (so the app always renders). Authoring a translation for a locale auto-emits that locale\'s JSON + registers it in the i18n runtime + LocaleSwitcher even if it is not listed in CompilerOptions.locales. Only consulted when the compile runs with i18n enabled. Every locale code must be a non-empty string and every translated value must be a string; malformed input is rejected (no silent drops). One call → one undo entry. Example: set_translations({ translations_json: \'{"fr":{"Submit":"Envoyer","Welcome, {name}!":"Bienvenue, {name} !"}}\' }) → { ok: true, data: { locales: 1, entries: 2 } }. Clear example: set_translations({ translations_json: \'null\' }) → { ok: true, data: { locales: 0, entries: 0 } }.',
  params: {
    translations_json: {
      type: 'string',
      description:
        'JSON object { <locale>: { <source>: <translated> } }, OR the literal string "null" / "{}" to clear.',
      required: true
    }
  },
  execute: (figma, args, ctx): ModifyResult<{ locales: number; entries: number }> => {
    const parsed = parseJSON(args.translations_json, 'translations_json')
    if (!parsed.ok) return fail(parsed.error)
    if (parsed.value === null) {
      applyPatchWithUndo(
        figma,
        graphOf(figma).rootId,
        { lowcodeTranslations: undefined },
        'AI: set_translations',
        ctx
      )
      return { ok: true, data: { locales: 0, entries: 0 } }
    }
    const r = validateTranslations('translations_json', parsed.value)
    if (!r.ok) return r
    const locales = Object.keys(r.translations)
    const entries = locales.reduce((n, loc) => n + Object.keys(r.translations[loc] ?? {}).length, 0)
    // An empty catalog ({}) clears the field — keep absent ≡ no translations so
    // .fig output stays byte-identical (isNonEmpty gate on the serialize side).
    applyPatchWithUndo(
      figma,
      graphOf(figma).rootId,
      { lowcodeTranslations: locales.length > 0 ? r.translations : undefined },
      'AI: set_translations',
      ctx
    )
    return { ok: true, data: { locales: locales.length, entries } }
  }
})
