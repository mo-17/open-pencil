import { validateServerWorkflows } from '@open-pencil/lowcode'
import type {
  ActionDef,
  BindingExpr,
  DocumentStateDef,
  EventName,
  GridPosition,
  LibraryRef,
  LowcodeTranslations,
  NodeType,
  ResponsiveOverrides,
  StateDef,
  StateOverrides,
  WorkflowDef
} from '@open-pencil/scene-graph'
import type { JSONObject } from '@open-pencil/scene-graph/primitives'

import {
  isSupabaseConfig,
  isSeoMetadata,
  isAnalyticsConfig,
  isHeadMetadata,
  isPlainRecord,
  optionalString
} from './contracts'
import {
  LOWCODE_NODE_TYPE_KEY,
  LOWCODE_NODE_TYPES,
  LOWCODE_STATE_KEY,
  LOWCODE_BINDINGS_KEY,
  LOWCODE_EVENTS_KEY,
  LOWCODE_INTERACTIVE_PROPS_KEY,
  LOWCODE_RENDER_CONDITION_KEY,
  LOWCODE_DOCUMENT_STATE_KEY,
  LOWCODE_FREE_LAYOUT_KEY,
  LOWCODE_SUPABASE_CONFIG_KEY,
  LOWCODE_SEO_METADATA_KEY,
  LOWCODE_ANALYTICS_CONFIG_KEY,
  LOWCODE_HEAD_METADATA_KEY,
  LOWCODE_CUSTOM_CSS_KEY,
  LOWCODE_TRANSLATIONS_KEY,
  LOWCODE_WORKFLOWS_KEY,
  LOWCODE_SERVER_WORKFLOWS_KEY,
  LOWCODE_LIBRARY_COMPONENT_KEY,
  LOWCODE_LIBRARIES_KEY,
  LOWCODE_LIBRARY_CACHE_KEY,
  LOWCODE_LIBRARY_PLUGIN_KEYS,
  LOWCODE_AXIS_SIZING_KEY,
  LOWCODE_COUNTER_ALIGN_CONTENT_KEY,
  LOWCODE_RESPONSIVE_OVERRIDES_KEY,
  LOWCODE_STATE_OVERRIDES_KEY,
  LOWCODE_GRID_POSITION_KEY,
  LOWCODE_OVERRIDES_KEY,
  LOWCODE_ROUTE_PATTERN_KEY,
  LOWCODE_REQUIRES_AUTH_KEY,
  LOWCODE_AUTH_REDIRECT_KEY
} from './keys'
import type { ExtractedLowcodeAndPluginData } from './read'

export function assignLowcodeField(
  target: ExtractedLowcodeAndPluginData,
  key: string,
  value: unknown
): void {
  switch (key) {
    case LOWCODE_NODE_TYPE_KEY:
      if (typeof value === 'string' && LOWCODE_NODE_TYPES.has(value as NodeType)) {
        target.nodeTypeOverride = value as NodeType
      }
      return
    case LOWCODE_STATE_KEY:
      target.state = value as StateDef[]
      return
    case LOWCODE_BINDINGS_KEY:
      target.bindings = value as Record<string, BindingExpr>
      return
    case LOWCODE_EVENTS_KEY:
      target.events = value as Partial<Record<EventName, ActionDef[]>>
      return
    case LOWCODE_INTERACTIVE_PROPS_KEY:
      target.interactiveProps = value as JSONObject
      return
    case LOWCODE_RENDER_CONDITION_KEY:
      if (typeof value === 'string') target.renderCondition = value
      return
    case LOWCODE_DOCUMENT_STATE_KEY:
      target.lowcodeDocumentState = value as DocumentStateDef[]
      return
    case LOWCODE_FREE_LAYOUT_KEY:
      // Strict boolean-true gate — anything else is treated as absent so a
      // hand-edited / malformed .fig doesn't accidentally toggle FREE.
      if (value === true) target.freeLayoutOverride = true
      return
    case LOWCODE_SUPABASE_CONFIG_KEY:
      // Strict type-guard same as the write side: object with non-empty
      // `url` and `anonKey`. Anything else (corrupt JSON, schema mismatch)
      // is treated as absent rather than dropped silently — the read-side
      // JSON.parse already logged a warn for true parse failures.
      if (isSupabaseConfig(value)) target.lowcodeSupabaseConfig = value
      return
    default:
      assignLowcodeContentOrLayoutField(target, key, value)
  }
}

function assignLowcodeContentOrLayoutField(
  target: ExtractedLowcodeAndPluginData,
  key: string,
  value: unknown
): void {
  if (assignLowcodeContentField(target, key, value)) return
  // Less common lowcode pluginData families are grouped out to keep this
  // switch under the complexity limit.
  assignLowcodeLayoutFix(target, key, value)
}

function assignLowcodeContentField(
  target: ExtractedLowcodeAndPluginData,
  key: string,
  value: unknown
): boolean {
  if (key === LOWCODE_SEO_METADATA_KEY) {
    if (isSeoMetadata(value)) target.lowcodeSeoMetadata = value
    return true
  }
  if (key === LOWCODE_ANALYTICS_CONFIG_KEY) {
    if (isAnalyticsConfig(value)) target.lowcodeAnalyticsConfig = value
    return true
  }
  if (key === LOWCODE_HEAD_METADATA_KEY) {
    if (isHeadMetadata(value)) target.lowcodeHeadMetadata = value
    return true
  }
  if (key === LOWCODE_CUSTOM_CSS_KEY) {
    if (typeof value === 'string' && value.trim() !== '') target.lowcodeCustomCss = value
    return true
  }
  if (key === LOWCODE_TRANSLATIONS_KEY) {
    // Light guard: a non-null, non-array object. Per-locale / per-message
    // shape isn't strictly validated here — the compiler emit only reads
    // string values via `?? source` fallback, so a stray non-string is
    // harmless. The write path (`set_translations`) validates strictly.
    if (isLowcodeTranslations(value)) target.lowcodeTranslations = value
    return true
  }
  if (key === LOWCODE_WORKFLOWS_KEY) {
    // Light guard: an array of plain objects. Per-action shape isn't strictly
    // validated here — the IR collect pass drops malformed actions with a
    // warning. The write path (`set_workflows`) validates strictly.
    if (isLowcodeWorkflows(value)) target.lowcodeWorkflows = value
    return true
  }
  if (key === LOWCODE_SERVER_WORKFLOWS_KEY) {
    // Server workflows cross a code-execution trust boundary. Unlike client
    // workflow metadata, malformed/future data is not hydrated into SceneGraph.
    const validated = validateServerWorkflows(value, LOWCODE_SERVER_WORKFLOWS_KEY)
    if (validated.ok) target.lowcodeServerWorkflows = validated.workflows
    return true
  }
  return false
}

function assignLowcodeLibraryField(
  target: ExtractedLowcodeAndPluginData,
  key: string,
  value: unknown
): void {
  switch (key) {
    case LOWCODE_LIBRARY_COMPONENT_KEY:
      if (isLibraryComponentPayload(value)) {
        if (typeof value.key === 'string') target.libraryComponentKey = value.key
        if (typeof value.libraryId === 'string') target.libraryId = value.libraryId
        if (typeof value.version === 'string') target.libraryVersion = value.version
        if (value.readonly === true) target.libraryReadonly = true
      }
      return
    case LOWCODE_LIBRARIES_KEY:
      if (isLibraryRefs(value)) target.lowcodeLibraries = value
      return
    case LOWCODE_LIBRARY_CACHE_KEY:
      if (value === true) target.lowcodeLibraryCache = true
  }
}

function assignLowcodeLayoutFix(
  target: ExtractedLowcodeAndPluginData,
  key: string,
  value: unknown
): void {
  if (LOWCODE_LIBRARY_PLUGIN_KEYS.has(key)) {
    assignLowcodeLibraryField(target, key, value)
    return
  }
  switch (key) {
    case LOWCODE_AXIS_SIZING_KEY:
      assignFillAxisSizing(target, value)
      return
    case LOWCODE_COUNTER_ALIGN_CONTENT_KEY:
      if (value === 'SPACE_BETWEEN') target.counterAxisAlignContentOverride = 'SPACE_BETWEEN'
      return
    case LOWCODE_RESPONSIVE_OVERRIDES_KEY:
      if (isResponsiveOverrides(value)) target.responsiveOverrides = value
      return
    case LOWCODE_STATE_OVERRIDES_KEY:
      if (isStateOverrides(value)) target.stateOverrides = value
      return
    case LOWCODE_GRID_POSITION_KEY:
      if (isGridPosition(value)) target.gridPositionOverride = value
      return
    case LOWCODE_OVERRIDES_KEY:
      // Phase 3 §8 v11: per-instance override snapshot (`<path>:<prop>` → value).
      // Light guard (non-null, non-array object); remapped onto cloned children by
      // `reapplyInstanceOverrides` after populate, where unknown paths just no-op.
      if (isPlainRecord(value)) target.pendingInstanceOverrides = value
      return
    case LOWCODE_ROUTE_PATTERN_KEY:
      // Phase 4 §16.1: page-level route pattern. Light guard (string). Pattern
      // well-formedness (leading `/`) is checked by the compiler's collectTree,
      // which warns + falls back to the slug route for malformed values — so a
      // stray non-`/` string is harmless here.
      if (typeof value === 'string') target.lowcodeRoutePattern = value
      return
    case LOWCODE_REQUIRES_AUTH_KEY:
      // Phase 4 §16.3: page-level auth-guard flag. Strict boolean-true gate (same
      // posture as FREE) so a hand-edited / malformed .fig never accidentally
      // guards a page.
      if (value === true) target.lowcodeRequiresAuth = true
      return
    case LOWCODE_AUTH_REDIRECT_KEY:
      // Phase 4 §16.3: document-level login redirect. Light guard (string); the
      // compiler defaults to `/login` when absent.
      if (typeof value === 'string') target.lowcodeAuthRedirect = value
  }
}

/** Light guard: a non-null, non-array object. The emit side only iterates the
 *  known breakpoint keys (`compact`/`sm`/`md`/`lg`/`xl`), so any stray keys are ignored
 *  harmlessly; we just reject scalars/arrays from a corrupt .fig. */
function isResponsiveOverrides(value: unknown): value is ResponsiveOverrides {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Light guard (non-null, non-array object), mirroring {@link isResponsiveOverrides}.
 *  The emit side reads each per-state override defensively (re-derives a CSS
 *  diff), so a loose shape is safe; a malformed value from a corrupt .fig is
 *  rejected only at the object level. */
function isStateOverrides(value: unknown): value is StateOverrides {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Light guard: a non-null, non-array object (locale → message map). The emit
 *  side reads string values defensively (`?? source`), so loose shape is safe;
 *  strict per-message validation lives on the write path (`set_translations`). */
function isLowcodeTranslations(value: unknown): value is LowcodeTranslations {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Light guard: an array of plain objects (`WorkflowDef[]`). Per-workflow /
 *  per-action shape isn't validated here — the IR collect pass drops malformed
 *  actions with a warning, and the write path (`set_workflows`) validates
 *  strictly. We only reject non-arrays from a corrupt .fig. */
function isLowcodeWorkflows(value: unknown): value is WorkflowDef[] {
  return Array.isArray(value) && value.every((w) => w !== null && typeof w === 'object')
}

interface LibraryComponentPayload {
  key?: string
  libraryId?: string
  version?: string
  readonly?: boolean
}

function isLibraryComponentPayload(value: unknown): value is LibraryComponentPayload {
  if (!isPlainRecord(value)) return false
  return (
    optionalString(value.key) &&
    optionalString(value.libraryId) &&
    optionalString(value.version) &&
    optionalBoolean(value.readonly)
  )
}

function isLibraryRefs(value: unknown): value is LibraryRef[] {
  return Array.isArray(value) && value.every(isLibraryRef)
}

function isLibraryRef(value: unknown): value is LibraryRef {
  if (!isPlainRecord(value)) return false
  return (
    typeof value.libraryId === 'string' &&
    typeof value.name === 'string' &&
    isLibrarySource(value.source) &&
    (value.manifestSource === undefined || isLibrarySource(value.manifestSource)) &&
    Array.isArray(value.importedComponents) &&
    value.importedComponents.every(isLibraryImportedComponent)
  )
}

function isLibrarySource(value: unknown): value is LibraryRef['source'] {
  if (!isPlainRecord(value)) return false
  return (value.kind === 'file' || value.kind === 'url') && typeof value.ref === 'string'
}

function isLibraryImportedComponent(
  value: unknown
): value is LibraryRef['importedComponents'][number] {
  return isPlainRecord(value) && typeof value.key === 'string' && typeof value.version === 'string'
}

function optionalBoolean(value: unknown): boolean {
  return value === undefined || typeof value === 'boolean'
}

/** Strict guard: all four placement fields must be finite numbers, else the
 *  malformed value is treated as absent (child stays auto-placed). */
function isGridPosition(value: unknown): value is GridPosition {
  if (value === null || typeof value !== 'object') return false
  const v = value as JSONObject
  return (
    typeof v.column === 'number' &&
    typeof v.row === 'number' &&
    typeof v.columnSpan === 'number' &&
    typeof v.rowSpan === 'number'
  )
}

/** Read side of {@link fillAxisSizing}. Strict guard: only the literal 'FILL'
 *  per axis is honored — a malformed value leaves the kiwi-restored (FIXED)
 *  sizing untouched. */
function assignFillAxisSizing(target: ExtractedLowcodeAndPluginData, value: unknown): void {
  if (value === null || typeof value !== 'object') return
  const v = value as JSONObject
  if (v.primary === 'FILL') target.primaryAxisSizingOverride = 'FILL'
  if (v.counter === 'FILL') target.counterAxisSizingOverride = 'FILL'
}
