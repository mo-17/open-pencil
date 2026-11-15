import type {
  IRDocStateDecl,
  IRElement,
  IRStateDecl,
  IRServerWorkflow,
  IRTree,
  IRWarning
} from '#compiler/ir/types'

import {
  lowcodeStateSetterName,
  validateAnalyticsConfig,
  validateLowcodeRoutePattern,
  validateStateName,
  validateSupabaseConfig
} from '@open-pencil/lowcode'
import type { BackendApplicationSpecV1 } from '@open-pencil/lowcode/backend'
import {
  type AnalyticsConfig,
  type SceneGraph,
  type SceneNode,
  type SupabaseConfig,
  type WorkflowDef
} from '@open-pencil/scene-graph'

import { collectNodeMotionDrivers } from '../drivers'
import { collectNodeMotion, type MotionLoweringCache } from '../motion'
import { collectMotionScene } from '../motion/scene'
import { collectServerWorkflows } from '../server-workflows'

/**
 * Walk a CANVAS (page) node and produce a framework-neutral IRTree.
 *
 * This module belongs to the IR layer — it MUST NOT import from
 * `adapters/**`. Adapters consume IR; IR has no awareness of adapters.
 */
export function collectRootRuntime(
  graph: SceneGraph,
  warnings: IRWarning[],
  prevalidatedServerWorkflows: readonly IRServerWorkflow[] | null | undefined
): {
  serverWorkflows: IRServerWorkflow[] | undefined
  serverWorkflowsById: Map<string, IRServerWorkflow>
  supabaseConfig: SupabaseConfig | undefined
  analyticsConfig: IRTree['analyticsConfig']
  translations: IRTree['translations']
} {
  const root = graph.getNode(graph.rootId)
  let liftedServerWorkflows: readonly IRServerWorkflow[] | undefined
  if (prevalidatedServerWorkflows === undefined) {
    liftedServerWorkflows = collectServerWorkflows(root?.lowcodeServerWorkflows, warnings)
  } else if (prevalidatedServerWorkflows !== null) {
    liftedServerWorkflows = prevalidatedServerWorkflows
  }
  const serverWorkflows = liftedServerWorkflows ? [...liftedServerWorkflows] : undefined
  return {
    serverWorkflows,
    serverWorkflowsById: new Map(
      (serverWorkflows ?? []).map((workflow) => [workflow.id, workflow])
    ),
    supabaseConfig: compactSupabaseConfig(root?.lowcodeSupabaseConfig, warnings),
    analyticsConfig: compactAnalyticsConfig(root?.lowcodeAnalyticsConfig, warnings),
    translations: root?.lowcodeTranslations
  }
}

export function backendStorageBucketAccess(
  application: BackendApplicationSpecV1 | undefined
): ReadonlyMap<string, 'private' | 'public-read'> | undefined {
  if (!application) return undefined
  return new Map(
    (application.storage?.buckets ?? []).map((bucket) => [bucket.name, bucket.access] as const)
  )
}

export function collectPageMotionFields(
  graph: SceneGraph,
  page: SceneNode,
  warnings: IRWarning[],
  motionCache: MotionLoweringCache,
  motionDriverNodeIds: ReadonlySet<string>
): Pick<IRTree, 'motion' | 'motionDrivers' | 'motionDriverMarker'> {
  const motion = collectNodeMotion(page, warnings, undefined, motionCache)
  const motionDrivers = collectNodeMotionDrivers(graph, page, warnings)
  return {
    ...(motion ? { motion } : {}),
    ...(motionDrivers ? { motionDrivers } : {}),
    ...(motionDriverNodeIds.has(page.id) ? { motionDriverMarker: true } : {})
  }
}

export function collectFrameMotionSceneFields(
  node: SceneNode,
  graph: SceneGraph,
  warnings: IRWarning[]
): Pick<IRElement, 'motionScene'> {
  if (node.type !== 'FRAME') return {}
  const motionScene = collectMotionScene(graph, node, warnings)
  return motionScene ? { motionScene } : {}
}

function compactAnalyticsConfig(
  value: AnalyticsConfig | undefined,
  warnings: IRWarning[]
): AnalyticsConfig | undefined {
  if (!value || value.enabled === false) return undefined
  const id = value.id.trim()
  if (id === '') return undefined
  const endpoint = value.endpoint?.trim()
  const config: AnalyticsConfig = {
    provider: value.provider,
    id,
    ...(value.enabled === true ? { enabled: true } : {}),
    ...(value.pageViews === false ? { pageViews: false } : {}),
    ...(value.respectDoNotTrack === true ? { respectDoNotTrack: true } : {}),
    ...(value.consentRegionPreset ? { consentRegionPreset: value.consentRegionPreset } : {}),
    ...(value.consentRequired === true ||
    (value.consentRegionPreset && value.consentRequired === false)
      ? { consentRequired: value.consentRequired }
      : {}),
    ...(value.consentAnalyticsDefault === false ||
    (value.consentRegionPreset && value.consentAnalyticsDefault === true)
      ? { consentAnalyticsDefault: value.consentAnalyticsDefault }
      : {}),
    ...(endpoint ? { endpoint } : {}),
    ...(value.consentCopy ? { consentCopy: compactAnalyticsConsentCopy(value.consentCopy) } : {})
  }
  const result = validateAnalyticsConfig(config)
  if (!result.ok) {
    warnings.push({
      code: 'analytics-config-invalid',
      message: `root lowcodeAnalyticsConfig is invalid: ${result.reason}; analytics runtime skipped`
    })
    return undefined
  }
  return config
}

function compactSupabaseConfig(
  value: SupabaseConfig | undefined,
  warnings: IRWarning[]
): SupabaseConfig | undefined {
  if (!value) return undefined
  const config: SupabaseConfig = {
    url: value.url.trim(),
    anonKey: value.anonKey.trim(),
    ...(value.schema?.trim() ? { schema: value.schema.trim() } : {})
  }
  const result = validateSupabaseConfig(config)
  if (!result.ok) {
    warnings.push({
      code: 'supabase-config-invalid',
      message: `root lowcodeSupabaseConfig is invalid: ${result.reason}; Supabase runtime skipped`
    })
    return undefined
  }
  return config
}

export function hasValidSupabaseConfig(value: SupabaseConfig | undefined): boolean {
  if (!value) return false
  return validateSupabaseConfig({
    url: value.url.trim(),
    anonKey: value.anonKey.trim(),
    ...(value.schema?.trim() ? { schema: value.schema.trim() } : {})
  }).ok
}

function compactAnalyticsConsentCopy(
  value: AnalyticsConfig['consentCopy']
): AnalyticsConfig['consentCopy'] {
  if (!value) return undefined
  const bannerText = value.bannerText?.trim()
  const analyticsDescription = value.analyticsDescription?.trim()
  const rawPrivacyPolicyURL = value.privacyPolicyUrl?.trim()
  const privacyPolicyURL =
    rawPrivacyPolicyURL && isSafeAnalyticsPolicyURL(rawPrivacyPolicyURL)
      ? rawPrivacyPolicyURL
      : undefined
  const privacyPolicyLabel = value.privacyPolicyLabel?.trim()
  const copy = {
    ...(bannerText ? { bannerText } : {}),
    ...(analyticsDescription ? { analyticsDescription } : {}),
    ...(privacyPolicyURL ? { privacyPolicyUrl: privacyPolicyURL } : {}),
    ...(privacyPolicyLabel ? { privacyPolicyLabel } : {})
  }
  return Object.keys(copy).length > 0 ? copy : undefined
}

function isSafeAnalyticsPolicyURL(value: string): boolean {
  if (value.startsWith('/')) return !value.startsWith('//')
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/** Phase 4 §16.1: lift + validate a page's dynamic route pattern. Returns the
 *  pattern verbatim when it's a non-empty string starting with `/`; warns and
 *  returns undefined (→ slug-derived route) otherwise. */
export function liftRoutePattern(
  page: SceneNode,
  pageId: string,
  warnings: IRWarning[]
): string | undefined {
  const raw = page.lowcodeRoutePattern
  if (typeof raw !== 'string' || raw === '') return undefined
  const validation = validateLowcodeRoutePattern(raw)
  if (!validation.ok) {
    warnings.push({
      code: 'route-pattern-invalid',
      message: `page route pattern "${raw}" ${validation.reason}; falling back to the slug-derived route`,
      nodeId: pageId
    })
    return undefined
  }
  return raw
}

/** Phase 4 §16.3: the built-in auth doc-state + the default login redirect. */
export const CURRENT_USER_IDENT = '$currentUser'

const DEFAULT_AUTH_REDIRECT = '/login'

/** Phase 4 §16.3: lift the page's auth-guard flag. Guarding needs the
 *  `$currentUser` doc-state (Supabase configured); a page asking for a guard
 *  without it warns + stays public. When guarded, register a `$currentUser` read
 *  so the page emits the `useDocState('$currentUser')` hook, and resolve the
 *  login redirect from the root's `lowcodeAuthRedirect` (default `/login`). */
export function liftRequiresAuth(
  graph: SceneGraph,
  page: SceneNode,
  pageId: string,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string>,
  warnings: IRWarning[]
): { requiresAuth?: boolean; authRedirect?: string } {
  if (page.lowcodeRequiresAuth !== true) return {}
  if (!docStates.has(CURRENT_USER_IDENT)) {
    warnings.push({
      code: 'auth-guard-no-supabase',
      message: `page ${page.name || pageId} requiresAuth but has no Supabase config (no ${CURRENT_USER_IDENT} doc-state); guard skipped`,
      nodeId: pageId
    })
    return {}
  }
  docStateReads.add(CURRENT_USER_IDENT)
  const raw = graph.getNode(graph.rootId)?.lowcodeAuthRedirect
  const authRedirect = typeof raw === 'string' && raw !== '' ? raw : DEFAULT_AUTH_REDIRECT
  return { requiresAuth: true, authRedirect }
}

/** Phase 2 §2: pull DocumentStateDef[] off the root SceneNode and convert
 *  to the IR shape. Validates names; invalid entries warn and are dropped.
 *
 *  Phase 3 §2: when the root carries `lowcodeSupabaseConfig`, auto-prepend a
 *  built-in `$currentUser` doc-state so user pages can bind to auth session
 *  values. `$` is a reserved name prefix (rejected by `validateStateName`),
 *  so collisions with user-declared docStates aren't possible. */
export function collectDocStates(
  graph: SceneGraph,
  warnings: IRWarning[],
  includeCurrentUser = false,
  pageStates: readonly IRStateDecl[] = []
): IRDocStateDecl[] {
  const root = graph.getNode(graph.rootId)
  const decls = root?.lowcodeDocumentState ?? []
  const out: IRDocStateDecl[] = []
  const seen = new Set<string>()
  const pageIdentifiers = new Map<string, string>()
  for (const state of pageStates) {
    pageIdentifiers.set(state.name, state.name)
    pageIdentifiers.set(lowcodeStateSetterName(state.name), state.name)
  }
  if (includeCurrentUser) {
    const builtIn = currentUserBuiltIn()
    seen.add(builtIn.name)
    out.push(builtIn)
  }
  for (const d of decls) {
    const rawName: unknown = d.name
    const nameCheck =
      typeof rawName === 'string'
        ? validateStateName(rawName)
        : { ok: false, reason: 'name must be a string' }
    if (!nameCheck.ok) {
      warnings.push({
        code: 'docstate-invalid',
        message: `document state (id=${d.id}) has invalid name ${JSON.stringify(rawName)}: ${nameCheck.reason ?? 'invalid'}; dropped`
      })
      continue
    }
    if (seen.has(d.name)) {
      warnings.push({
        code: 'docstate-duplicate-name',
        message: `document state name "${d.name}" is declared more than once; the second declaration is dropped`
      })
      continue
    }
    const collidingPageState = pageIdentifiers.get(d.name)
    if (collidingPageState) {
      warnings.push({
        code: 'docstate-generated-identifier-collision',
        message: `document state name ${JSON.stringify(d.name)} collides with the generated binding for page state ${JSON.stringify(collidingPageState)}; dropped`,
        nodeId: graph.rootId
      })
      continue
    }
    seen.add(d.name)
    out.push({
      id: d.id,
      name: d.name,
      type: d.type,
      defaultValue: d.defaultValue,
      ...(typeof d.computedExpr === 'string' ? { computedExpr: d.computedExpr } : {}),
      ...(d.persist === true ? { persist: true } : {}),
      ...(typeof d.storageKey === 'string' ? { storageKey: d.storageKey } : {}),
      ...(typeof d.storageVersion === 'string' ? { storageVersion: d.storageVersion } : {})
    })
  }
  return out
}

/** Phase 3 §2: shape of the auto-registered `$currentUser` doc-state. The
 *  runtime in `_lowcode_supabase.ts` writes into it via `setDocState` on
 *  `auth.getSession()` + `onAuthStateChange`; user pages read it via the
 *  usual `useDocState('$currentUser')` channel. */
function currentUserBuiltIn(): IRDocStateDecl {
  return {
    id: '$currentUser',
    name: '$currentUser',
    type: 'object',
    defaultValue: { id: null, email: null, signedIn: false }
  }
}

export function indexDocStatesByName(decls: IRDocStateDecl[]): Map<string, IRDocStateDecl> {
  const m = new Map<string, IRDocStateDecl>()
  for (const d of decls) m.set(d.name, d)
  return m
}

/** Phase 3 §10 v4: index the root node's named workflows by id for inline
 *  `callWorkflow` expansion. A later duplicate id wins (the write path
 *  `set_workflows` rejects duplicates, so this only matters for hand-edited
 *  .fig files). Empty map when no workflows are authored. */
export function liftWorkflows(graph: SceneGraph): ReadonlyMap<string, WorkflowDef> {
  const m = new Map<string, WorkflowDef>()
  for (const wf of graph.getNode(graph.rootId)?.lowcodeWorkflows ?? []) {
    if (typeof wf.id === 'string' && wf.id !== '') m.set(wf.id, wf)
  }
  return m
}
