// Phase 1 §12: route lowcode SceneNode fields through pluginData so the .fig
// codec actually persists them. Phase 0 §2.5 promised this round-trip but
// the PR never landed — until this module, state / bindings / events /
// interactiveProps lived in editor memory only and were silently dropped on
// every save.
//
// All four values are JSON.stringify'd into PluginDataEntry.value strings
// stored under OPEN_PENCIL_PLUGIN_ID with keys in the `lowcode/<field>`
// namespace. Empty/undefined fields skip emission so .fig files that never
// touched the lowcode panel stay byte-identical (decision §12.3 #4).
//
// Step 1 (this file's serialize side) wires the save path; step 2 adds the
// read side in convert.ts.
import {
  decodeFigmaMotionSharedPayload,
  encodeFigmaMotionSharedClearEnvelope,
  encodeFigmaMotionSharedEnvelope,
  FIGMA_MOTION_SHARED_KEY,
  FIGMA_MOTION_SHARED_NAMESPACE
} from '@open-pencil/fig'
import { OPEN_PENCIL_PLUGIN_ID } from '@open-pencil/fig/node-change'
import {
  compactLowcodeHeadMetadata,
  LOWCODE_APPLICATION_PLUGIN_KEY,
  LOWCODE_APPLICATION_PAGE_PLUGIN_KEY,
  validateLowcodeApplication,
  validateLowcodeApplicationPage,
  validateLowcodePageViewport,
  validateServerWorkflows
} from '@open-pencil/lowcode'
import type { PluginDataEntry, SceneNode, SeoMetadata } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'
import {
  validateGeneratedEffectSpec,
  validateMotionDriverSpec,
  validateMotionSceneSpec,
  validateMotionSpec,
  validateMotionTransitionKey,
  validatePrototypeSpec
} from '@open-pencil/scene-graph/motion'
import type { JSONObject } from '@open-pencil/scene-graph/primitives'

import { serializeControlTypography } from '#core/kiwi/fig/node-change/control-typography-plugin-data'
import { serializeGridLayout } from '#core/kiwi/fig/node-change/grid-layout-plugin-data'

import { isSupabaseConfig, isAnalyticsConfig } from './contracts'
import {
  LOWCODE_NODE_TYPES,
  LOWCODE_NODE_TYPE_KEY,
  LOWCODE_STATE_KEY,
  LOWCODE_BINDINGS_KEY,
  LOWCODE_EVENTS_KEY,
  LOWCODE_INTERACTIVE_PROPS_KEY,
  LOWCODE_RENDER_CONDITION_KEY,
  LOWCODE_DOCUMENT_STATE_KEY,
  LOWCODE_FREE_LAYOUT_KEY,
  LOWCODE_AXIS_SIZING_KEY,
  LOWCODE_COUNTER_ALIGN_CONTENT_KEY,
  LOWCODE_GRID_POSITION_KEY,
  LOWCODE_RESPONSIVE_OVERRIDES_KEY,
  LOWCODE_STATE_OVERRIDES_KEY,
  LOWCODE_TRANSLATIONS_KEY,
  LOWCODE_WORKFLOWS_KEY,
  LOWCODE_SERVER_WORKFLOWS_KEY,
  LOWCODE_PAGE_VIEWPORT_KEY,
  LOWCODE_MOTION_SCENE_KEY,
  LOWCODE_MOTION_DRIVERS_KEY,
  LOWCODE_PROTOTYPE_KEY,
  LOWCODE_TRANSITION_KEY,
  LOWCODE_GENERATED_EFFECT_KEY,
  LOWCODE_MOTION_KEY,
  LOWCODE_MOTION_SHARED_CONFLICT_KEY,
  LOWCODE_LIBRARY_COMPONENT_KEY,
  LOWCODE_LIBRARIES_KEY,
  LOWCODE_LIBRARY_CACHE_KEY,
  LOWCODE_SUPABASE_CONFIG_KEY,
  LOWCODE_SEO_METADATA_KEY,
  LOWCODE_ANALYTICS_CONFIG_KEY,
  LOWCODE_HEAD_METADATA_KEY,
  LOWCODE_CUSTOM_CSS_KEY,
  LOWCODE_ROUTE_PATTERN_KEY,
  LOWCODE_REQUIRES_AUTH_KEY,
  LOWCODE_AUTH_REDIRECT_KEY
} from './keys'

/**
 * Build the pluginData entries that mirror this node's lowcode fields. Order
 * is stable so two saves of the same in-memory graph produce byte-identical
 * .fig output. New keys are appended at the end so older .fig files re-saved
 * after upgrade keep their original key ordering when the new field is empty.
 *
 * Order: nodeType → state → bindings → events → interactiveProps →
 * renderCondition (Phase 2 §9) → documentState (Phase 2 §2).
 */
export function serializeLowcodeFields(node: SceneNode): PluginDataEntry[] {
  const entries: PluginDataEntry[] = []
  if (LOWCODE_NODE_TYPES.has(node.type)) {
    entries.push(makeEntry(LOWCODE_NODE_TYPE_KEY, node.type))
  }
  if (isNonEmpty(node.state)) entries.push(makeEntry(LOWCODE_STATE_KEY, node.state))
  if (isNonEmpty(node.bindings)) entries.push(makeEntry(LOWCODE_BINDINGS_KEY, node.bindings))
  if (isNonEmpty(node.events)) entries.push(makeEntry(LOWCODE_EVENTS_KEY, node.events))
  if (isNonEmpty(node.interactiveProps)) {
    entries.push(makeEntry(LOWCODE_INTERACTIVE_PROPS_KEY, node.interactiveProps))
  }
  if (typeof node.renderCondition === 'string' && node.renderCondition !== '') {
    entries.push(makeEntry(LOWCODE_RENDER_CONDITION_KEY, node.renderCondition))
  }
  if (isNonEmpty(node.lowcodeDocumentState)) {
    entries.push(makeEntry(LOWCODE_DOCUMENT_STATE_KEY, node.lowcodeDocumentState))
  }
  // Phase 2 §6: persist the FREE flag only when explicitly set; absent ≡
  // false. Legacy .fig files without the flag stay byte-identical
  // (decision §12.3 #4 + §6 risk-mitigation).
  if (node.layoutMode === 'FREE') {
    entries.push(makeEntry(LOWCODE_FREE_LAYOUT_KEY, true))
  }
  appendAll(entries, serializeGridLayout(node))
  appendAll(entries, serializeDocumentConfigFields(node))
  // Round-trip fix: persist FILL axis sizing the vendored StackSize enum can't
  // hold. Only the FILL axes are written; if neither is FILL no entry is
  // emitted, keeping legacy .fig output byte-identical.
  const axisSizing = fillAxisSizing(node)
  if (axisSizing) entries.push(makeEntry(LOWCODE_AXIS_SIZING_KEY, axisSizing))
  // Round-trip fix: persist counterAxisAlignContent SPACE_BETWEEN (no schema
  // field). 'AUTO' (the default) writes nothing.
  if (node.counterAxisAlignContent === 'SPACE_BETWEEN') {
    entries.push(makeEntry(LOWCODE_COUNTER_ALIGN_CONTENT_KEY, 'SPACE_BETWEEN'))
  }
  // Round-trip fix: persist an explicit GRID child placement (no per-child
  // schema field). `null` (auto-placed) writes nothing.
  if (node.gridPosition) entries.push(makeEntry(LOWCODE_GRID_POSITION_KEY, node.gridPosition))
  // Phase 3 §7: per-breakpoint responsive overrides. Empty/absent map writes
  // nothing → non-responsive .fig files stay byte-identical.
  if (isNonEmpty(node.responsiveOverrides)) {
    entries.push(makeEntry(LOWCODE_RESPONSIVE_OVERRIDES_KEY, node.responsiveOverrides))
  }
  // Phase 4 §20: per-interaction-state appearance overrides. Empty/absent map
  // writes nothing → non-interactive .fig files stay byte-identical.
  if (isNonEmpty(node.stateOverrides)) {
    entries.push(makeEntry(LOWCODE_STATE_OVERRIDES_KEY, node.stateOverrides))
  }
  // Phase 3 §9 v7: document-level translation catalog (root node only). Empty/
  // absent map writes nothing → non-translated .fig files stay byte-identical.
  if (isNonEmpty(node.lowcodeTranslations)) {
    entries.push(makeEntry(LOWCODE_TRANSLATIONS_KEY, node.lowcodeTranslations))
  }
  // Phase 3 §10 v4: document-level named workflows (root node only). Empty/
  // absent array writes nothing → .fig files without workflows stay
  // byte-identical.
  if (isNonEmpty(node.lowcodeWorkflows)) {
    entries.push(makeEntry(LOWCODE_WORKFLOWS_KEY, node.lowcodeWorkflows))
  }
  if (isNonEmpty(node.lowcodeServerWorkflows)) {
    const validated = validateServerWorkflows(
      node.lowcodeServerWorkflows,
      LOWCODE_SERVER_WORKFLOWS_KEY
    )
    if (validated.ok) {
      entries.push(makeEntry(LOWCODE_SERVER_WORKFLOWS_KEY, validated.workflows))
    }
  }
  appendAll(entries, serializeLibraryFields(node))
  // Phase 4 §16.x: routing (§16.1 route pattern) + auth-guard (§16.3 requiresAuth
  // / authRedirect) fields — grouped out to keep this function under the
  // complexity limit. Appended last so legacy .fig output stays byte-identical.
  appendAll(entries, serializeRoutingAuthFields(node))
  appendAll(entries, serializeMotionFields(node))
  appendAll(entries, serializeMotionSceneFields(node))
  appendAll(entries, serializeMotionDriverFields(node))
  appendAll(entries, serializePrototypeFields(node))
  appendAll(entries, serializeTransitionKeyField(node))
  appendAll(entries, serializeGeneratedEffectField(node))
  if (LOWCODE_NODE_TYPES.has(node.type)) appendAll(entries, serializeControlTypography(node))
  appendAll(entries, serializePageViewport(node))
  appendAll(entries, serializeApplicationFields(node))
  return entries
}

function serializeApplicationFields(node: SceneNode): PluginDataEntry[] {
  const entries: PluginDataEntry[] = []
  for (const [key, value, ownerValid] of [
    [LOWCODE_APPLICATION_PLUGIN_KEY, node.lowcodeApplication, node.parentId === null],
    [
      LOWCODE_APPLICATION_PAGE_PLUGIN_KEY,
      node.lowcodeApplicationPage,
      node.type === 'CANVAS' && node.parentId !== null
    ]
  ] as const) {
    if (value === undefined) continue
    if (
      !ownerValid ||
      node.pluginData.some((entry) => entry.pluginId === OPEN_PENCIL_PLUGIN_ID && entry.key === key)
    ) {
      console.warn(
        '[lowcode] application policy has invalid ownership or inert data; preserving the raw payload'
      )
      continue
    }
    const result =
      key === LOWCODE_APPLICATION_PLUGIN_KEY
        ? validateLowcodeApplication(value)
        : validateLowcodeApplicationPage(value)
    if (result.ok) entries.push(makeEntry(key, result.value))
    else console.warn('[lowcode] invalid application policy was not serialized')
  }
  return entries
}

function serializePageViewport(node: SceneNode): PluginDataEntry[] {
  if (node.type !== 'CANVAS' || node.lowcodePageViewport === undefined) return []
  if (
    node.pluginData.some(
      (entry) => entry.pluginId === OPEN_PENCIL_PLUGIN_ID && entry.key === LOWCODE_PAGE_VIEWPORT_KEY
    )
  ) {
    console.warn('[lowcode] page viewport conflicts with inert data; preserving the raw payload')
    return []
  }
  const validated = validateLowcodePageViewport(node.lowcodePageViewport)
  if (validated.ok) return [makeEntry(LOWCODE_PAGE_VIEWPORT_KEY, validated.value)]
  console.warn('[lowcode] invalid page viewport was not serialized')
  return []
}

export type ContractValidationResult<T> =
  | { success: true; value: T }
  | { success: false; issues: unknown[] }

function serializeMotionContractField<T>(
  node: SceneNode,
  key: string,
  value: T | undefined,
  validate: (candidate: unknown) => ContractValidationResult<T>,
  label: string
): PluginDataEntry[] {
  if (value === undefined) return []
  const hasInertPayload = node.pluginData.some(
    (entry) => entry.pluginId === OPEN_PENCIL_PLUGIN_ID && entry.key === key
  )
  if (hasInertPayload) {
    console.warn(
      `[lowcode] structured ${label} conflicts with inert private data; preserving the raw payload and suppressing the structured value`
    )
    return []
  }
  const validated = validate(value)
  return validated.success ? [makeEntry(key, validated.value)] : []
}

function serializeMotionSceneFields(node: SceneNode): PluginDataEntry[] {
  return serializeMotionContractField(
    node,
    LOWCODE_MOTION_SCENE_KEY,
    node.motionScene,
    validateMotionSceneSpec,
    'motion scene'
  )
}

function serializeMotionDriverFields(node: SceneNode): PluginDataEntry[] {
  return serializeMotionContractField(
    node,
    LOWCODE_MOTION_DRIVERS_KEY,
    node.motionDrivers,
    validateMotionDriverSpec,
    'motion drivers'
  )
}

function serializePrototypeFields(node: SceneNode): PluginDataEntry[] {
  return serializeMotionContractField(
    node,
    LOWCODE_PROTOTYPE_KEY,
    node.prototype,
    validatePrototypeSpec,
    'prototype'
  )
}

function serializeTransitionKeyField(node: SceneNode): PluginDataEntry[] {
  return serializeMotionContractField(
    node,
    LOWCODE_TRANSITION_KEY,
    node.transitionKey,
    validateMotionTransitionKey,
    'transition key'
  )
}

function serializeGeneratedEffectField(node: SceneNode): PluginDataEntry[] {
  return serializeMotionContractField(
    node,
    LOWCODE_GENERATED_EFFECT_KEY,
    node.generatedEffect,
    validateGeneratedEffectSpec,
    'generated effect'
  )
}

function serializeMotionFields(node: SceneNode): PluginDataEntry[] {
  const activeSharedEntries = node.pluginData.filter(isSharedMotionEntry)
  if (node.motion == null) {
    const hasActionableSharedMotion = activeSharedEntries.some((entry) => {
      const decoded = decodeFigmaMotionSharedPayload(entry.value)
      return decoded.ok && decoded.value.kind === 'motion'
    })
    return hasActionableSharedMotion
      ? [
          ...activeSharedEntries.map(archiveSharedMotionEntry),
          makeSharedMotionEntry(encodeFigmaMotionSharedClearEnvelope())
        ]
      : []
  }
  const hasInertPrivateMotion = node.pluginData.some(
    (entry) => entry.pluginId === OPEN_PENCIL_PLUGIN_ID && entry.key === LOWCODE_MOTION_KEY
  )
  if (hasInertPrivateMotion) {
    console.warn(
      '[lowcode] structured motion conflicts with inert private motion data; preserving the raw payload and suppressing the structured value'
    )
    const hasActionableSharedMotion = activeSharedEntries.some((entry) => {
      const decoded = decodeFigmaMotionSharedPayload(entry.value)
      return decoded.ok && decoded.value.kind === 'motion'
    })
    return hasActionableSharedMotion
      ? [
          ...activeSharedEntries.map(archiveSharedMotionEntry),
          makeSharedMotionEntry(encodeFigmaMotionSharedClearEnvelope())
        ]
      : []
  }
  const validated = validateMotionSpec(node.motion)
  if (!validated.success) return []
  const sharedValue = encodeFigmaMotionSharedEnvelope(validated.value)
  const conflictingSharedEntries = activeSharedEntries.filter(
    (entry) => entry.value !== sharedValue
  )
  if (conflictingSharedEntries.length > 0) {
    console.warn(
      '[lowcode] structured motion conflicts with an active shared mirror; archiving the raw payload and replacing the active mirror with the private canonical value'
    )
  }
  return [
    makeEntry(LOWCODE_MOTION_KEY, validated.value),
    ...conflictingSharedEntries.map(archiveSharedMotionEntry),
    makeSharedMotionEntry(sharedValue)
  ]
}

function makeSharedMotionEntry(value: string): PluginDataEntry {
  return {
    pluginId: FIGMA_MOTION_SHARED_NAMESPACE,
    key: `${FIGMA_MOTION_SHARED_NAMESPACE}/${FIGMA_MOTION_SHARED_KEY}`,
    value
  }
}

export function archiveSharedMotionEntry(entry: PluginDataEntry): PluginDataEntry {
  return {
    pluginId: OPEN_PENCIL_PLUGIN_ID,
    key: LOWCODE_MOTION_SHARED_CONFLICT_KEY,
    value: JSON.stringify({
      schema: 'openpencil.motion-shared-archive',
      version: 1,
      pluginId: entry.pluginId,
      key: entry.key,
      value: entry.value
    })
  }
}

function isSharedMotionEntry(entry: PluginDataEntry): boolean {
  return (
    entry.pluginId === FIGMA_MOTION_SHARED_NAMESPACE &&
    entry.key === `${FIGMA_MOTION_SHARED_NAMESPACE}/${FIGMA_MOTION_SHARED_KEY}`
  )
}

/** Phase 4 §14: team-library metadata. Empty fields write nothing so ordinary
 *  single-document components keep their previous .fig output. */
function serializeLibraryFields(node: SceneNode): PluginDataEntry[] {
  const entries: PluginDataEntry[] = []
  const libraryComponent = libraryComponentPayload(node)
  if (libraryComponent) entries.push(makeEntry(LOWCODE_LIBRARY_COMPONENT_KEY, libraryComponent))
  if (isNonEmpty(node.lowcodeLibraries)) {
    entries.push(makeEntry(LOWCODE_LIBRARIES_KEY, node.lowcodeLibraries))
  }
  if (node.lowcodeLibraryCache === true) {
    entries.push(makeEntry(LOWCODE_LIBRARY_CACHE_KEY, true))
  }
  return entries
}

function serializeDocumentConfigFields(node: SceneNode): PluginDataEntry[] {
  const entries: PluginDataEntry[] = []
  if (isSupabaseConfig(node.lowcodeSupabaseConfig)) {
    entries.push(makeEntry(LOWCODE_SUPABASE_CONFIG_KEY, node.lowcodeSupabaseConfig))
  }
  const seoMetadata = seoMetadataPayload(node.lowcodeSeoMetadata)
  if (seoMetadata) entries.push(makeEntry(LOWCODE_SEO_METADATA_KEY, seoMetadata))
  if (isAnalyticsConfig(node.lowcodeAnalyticsConfig)) {
    entries.push(makeEntry(LOWCODE_ANALYTICS_CONFIG_KEY, node.lowcodeAnalyticsConfig))
  }
  const headMetadata = compactLowcodeHeadMetadata(node.lowcodeHeadMetadata)
  if (headMetadata) entries.push(makeEntry(LOWCODE_HEAD_METADATA_KEY, headMetadata))
  if (typeof node.lowcodeCustomCss === 'string' && node.lowcodeCustomCss.trim() !== '') {
    entries.push(makeEntry(LOWCODE_CUSTOM_CSS_KEY, node.lowcodeCustomCss.trim()))
  }
  return entries
}

function libraryComponentPayload(node: SceneNode): JSONObject | null {
  const payload: JSONObject = {}
  if (typeof node.libraryComponentKey === 'string' && node.libraryComponentKey !== '') {
    payload.key = node.libraryComponentKey
  }
  if (typeof node.libraryId === 'string' && node.libraryId !== '')
    payload.libraryId = node.libraryId
  if (typeof node.libraryVersion === 'string' && node.libraryVersion !== '') {
    payload.version = node.libraryVersion
  }
  if (node.libraryReadonly === true) payload.readonly = true
  return Object.keys(payload).length > 0 ? payload : null
}

function seoMetadataPayload(value: SeoMetadata | undefined): SeoMetadata | null {
  if (!value) return null
  const payload: SeoMetadata = {}
  for (const key of ['title', 'description', 'image', 'canonicalUrl'] as const) {
    const fieldValue = value[key]
    if (typeof fieldValue === 'string' && fieldValue !== '') payload[key] = fieldValue
  }
  return Object.keys(payload).length > 0 ? payload : null
}

/** Phase 4 §16.x: routing + auth-guard pluginData entries (route pattern /
 *  requiresAuth / authRedirect), grouped out of `serializeLowcodeFields`. Each
 *  writes nothing when at its default → byte-identical legacy .fig output. */
function serializeRoutingAuthFields(node: SceneNode): PluginDataEntry[] {
  const entries: PluginDataEntry[] = []
  if (typeof node.lowcodeRoutePattern === 'string' && node.lowcodeRoutePattern !== '') {
    entries.push(makeEntry(LOWCODE_ROUTE_PATTERN_KEY, node.lowcodeRoutePattern))
  }
  if (node.lowcodeRequiresAuth === true) {
    entries.push(makeEntry(LOWCODE_REQUIRES_AUTH_KEY, true))
  }
  if (typeof node.lowcodeAuthRedirect === 'string' && node.lowcodeAuthRedirect !== '') {
    entries.push(makeEntry(LOWCODE_AUTH_REDIRECT_KEY, node.lowcodeAuthRedirect))
  }
  return entries
}

/** Returns the FILL axes of an auto-layout node as `{ primary?, counter? }`,
 *  or `undefined` when neither axis is FILL (so no pluginData is emitted). */
function fillAxisSizing(node: SceneNode): { primary?: 'FILL'; counter?: 'FILL' } | undefined {
  const out: { primary?: 'FILL'; counter?: 'FILL' } = {}
  if (node.primaryAxisSizing === 'FILL') out.primary = 'FILL'
  if (node.counterAxisSizing === 'FILL') out.counter = 'FILL'
  return out.primary || out.counter ? out : undefined
}

export function makeEntry(key: string, value: unknown): PluginDataEntry {
  return { pluginId: OPEN_PENCIL_PLUGIN_ID, key, value: JSON.stringify(value) }
}

function isNonEmpty(value: unknown): boolean {
  if (value === undefined) return false
  if (Array.isArray(value)) return value.length > 0
  if (value !== null && typeof value === 'object') return Object.keys(value).length > 0
  return true
}
