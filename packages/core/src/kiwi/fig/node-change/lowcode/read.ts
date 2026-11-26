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
  FIGMA_MOTION_SHARED_KEY,
  FIGMA_MOTION_SHARED_NAMESPACE
} from '@open-pencil/fig'
import { OPEN_PENCIL_PLUGIN_ID } from '@open-pencil/fig/node-change'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import {
  LOWCODE_APPLICATION_PLUGIN_KEY,
  LOWCODE_APPLICATION_PAGE_PLUGIN_KEY,
  validateLowcodeApplication,
  validateLowcodeApplicationPage,
  validateLowcodePageViewport
} from '@open-pencil/lowcode'
import type {
  ActionDef,
  AnalyticsConfig,
  BindingExpr,
  DocumentStateDef,
  EventName,
  GridPosition,
  LowcodeHeadMetadata,
  LowcodeApplicationV1,
  LowcodeApplicationPageV1,
  LowcodePageViewportV1,
  LibraryRef,
  LowcodeTranslations,
  NodeType,
  PluginDataEntry,
  ResponsiveOverrides,
  SceneNode,
  ServerWorkflowDef,
  SeoMetadata,
  StateDef,
  StateOverrides,
  SupabaseConfig,
  WorkflowDef
} from '@open-pencil/scene-graph'
import {
  validateGeneratedEffectSpec,
  validateMotionDriverSpec,
  validateMotionSceneSpec,
  validateMotionSpec,
  validateMotionTransitionKey,
  validatePrototypeSpec
} from '@open-pencil/scene-graph/motion'
import type {
  GeneratedEffectSpecV1,
  MotionDriverSpecV1,
  MotionSceneSpec,
  MotionSpec,
  PrototypeSpecV1
} from '@open-pencil/scene-graph/motion'
import { appendAll } from '@open-pencil/std/arrays'
import { errorMessage } from '@open-pencil/std/errors'

import {
  LOWCODE_CONTROL_TYPOGRAPHY_KEY,
  parseControlTypography,
  type ControlTypography
} from '#core/kiwi/fig/node-change/control-typography-plugin-data'
import {
  LOWCODE_GRID_LAYOUT_KEY,
  parseGridLayout,
  type GridLayoutOverride
} from '#core/kiwi/fig/node-change/grid-layout-plugin-data'

import { assignLowcodeField } from './decode-fields'
import {
  LOWCODE_PLUGIN_KEYS,
  PRESERVED_INVALID_MOTION_CONTRACT_KEYS,
  LOWCODE_MOTION_KEY,
  LOWCODE_PAGE_VIEWPORT_KEY,
  LOWCODE_MOTION_SCENE_KEY,
  LOWCODE_MOTION_DRIVERS_KEY,
  LOWCODE_PROTOTYPE_KEY,
  LOWCODE_TRANSITION_KEY,
  LOWCODE_GENERATED_EFFECT_KEY
} from './keys'
import { archiveSharedMotionEntry } from './write'

/**
 * Read side of the §12 round-trip. Walks `nc.pluginData`, splitting entries
 * into two buckets:
 *
 *   - Entries we own (`pluginID === OPEN_PENCIL_PLUGIN_ID` AND `key` is one of
 *     the known LOWCODE_PLUGIN_KEYS): JSON.parse'd into the structured
 *     SceneNode field they correspond to. The raw entry is **removed** from
 *     the returned pluginData so the in-memory SceneNode keeps a single
 *     source of truth for these fields.
 *   - Everything else (other plugins, unknown future `lowcode/…` keys, our
 *     own non-lowcode keys like `textDirection`): passes through unchanged,
 *     after the codec `pluginID` → entry `pluginId` casing flip.
 *
 * JSON.parse failures: the offending entry is dropped from both buckets and
 * a `console.warn` is logged so the failure isn't silent. The other lowcode
 * entries on the same node continue to parse normally.
 */
export interface ExtractedLowcodeAndPluginData {
  pluginData: PluginDataEntry[]
  /** Strict page sizing policy. Invalid/future values remain inert plugin data. */
  lowcodePageViewport?: LowcodePageViewportV1
  lowcodeApplication?: LowcodeApplicationV1
  lowcodeApplicationPage?: LowcodeApplicationPageV1
  /** Strictly validated MotionSpec v1/v2/v3. Invalid or unsupported future versions
   *  are intentionally left in pluginData instead of being executed. */
  motion?: MotionSpec
  /** Strictly validated page/frame choreography. Invalid/future data stays inert. */
  motionScene?: MotionSceneSpec
  /** Strictly validated page/frame continuous-input mappings. */
  motionDrivers?: MotionDriverSpecV1
  /** Strictly validated OpenPencil prototype connections. */
  prototype?: PrototypeSpecV1
  /** Explicit stable Smart Match identity. */
  transitionKey?: string
  /** Strictly validated generated visual layer. Invalid/future data stays inert. */
  generatedEffect?: GeneratedEffectSpecV1
  /** Override for `mapNodeType`'s 'RECTANGLE' fallback. Present only when
   *  the SceneNode was one of the lowcode interactive types on save. */
  nodeTypeOverride?: NodeType
  controlTypographyOverride?: ControlTypography
  state?: StateDef[]
  bindings?: Record<string, BindingExpr>
  events?: Partial<Record<EventName, ActionDef[]>>
  interactiveProps?: Record<string, unknown>
  renderCondition?: string
  /** Phase 2 §2: document-level state declarations (only the root node
   *  carries this in practice; on other nodes it stays undefined). */
  lowcodeDocumentState?: DocumentStateDef[]
  /** Phase 2 §6: when present, callers must override the kiwi-restored
   *  `layoutMode` to `'FREE'`. The vendored schema can only carry
   *  HORIZONTAL/VERTICAL/undefined in `stackMode`, so we store FREE
   *  out-of-band via the `lowcode/freeLayout` flag and restore here. */
  freeLayoutOverride?: true
  gridLayoutOverride?: GridLayoutOverride
  /** Phase 3 §2: Supabase connection config restored from
   *  `lowcode/supabaseConfig`. Present only when the saved value passed
   *  the type guard (object with non-empty `url` and `anonKey`). */
  lowcodeSupabaseConfig?: SupabaseConfig
  /** Phase 5 §3: static SEO metadata restored from `lowcode/seoMetadata`. Root
   *  node values are document defaults; page CANVAS values are single-page
   *  overrides. */
  lowcodeSeoMetadata?: SeoMetadata
  /** Phase 5 §10: analytics provider config restored from
   *  `lowcode/analyticsConfig`. */
  lowcodeAnalyticsConfig?: AnalyticsConfig
  /** Phase 5 §11: controlled custom head metadata restored from
   *  `lowcode/headMetadata`. */
  lowcodeHeadMetadata?: LowcodeHeadMetadata
  /** Phase 5 §11: custom CSS restored from `lowcode/customCss`. */
  lowcodeCustomCss?: string
  /** Round-trip fix: FILL axes restored from `lowcode/axisSizing`. Callers
   *  override the kiwi-restored (FIXED) sizing for whichever axis is present. */
  primaryAxisSizingOverride?: 'FILL'
  counterAxisSizingOverride?: 'FILL'
  /** Round-trip fix: present (always `'SPACE_BETWEEN'`) when the saved node had
   *  that wrap distribution; callers override the kiwi-restored 'AUTO'. */
  counterAxisAlignContentOverride?: 'SPACE_BETWEEN'
  /** Round-trip fix: explicit GRID child placement restored from
   *  `lowcode/gridPosition`. Present only when the saved value had the four
   *  numeric placement fields. */
  gridPositionOverride?: GridPosition
  /** Phase 3 §7: per-breakpoint responsive overrides. Structured field — flows
   *  straight onto the SceneNode via `...lowcodeRest` (no codec override). */
  responsiveOverrides?: ResponsiveOverrides
  /** Phase 4 §20: per-interaction-state appearance overrides. Structured field
   *  — flows straight onto the SceneNode via `...lowcodeRest` (no codec override). */
  stateOverrides?: StateOverrides
  /** Phase 3 §9 v7: document-level translation catalog (root node only).
   *  Restored onto the root via `assignImportedLowcodeFields`; on regular nodes
   *  it flows through `...lowcodeRest` (harmless — root-only in practice). */
  lowcodeTranslations?: LowcodeTranslations
  /** Phase 3 §10 v4: document-level named workflows (root node only). Restored
   *  onto the root via `assignImportedLowcodeFields`; on regular nodes it flows
   *  through `...lowcodeRest` (harmless — root-only in practice). */
  lowcodeWorkflows?: WorkflowDef[]
  /** Document-level authenticated server workflows (root node only). */
  lowcodeServerWorkflows?: ServerWorkflowDef[]
  /** Phase 4 §16.1: page-level route pattern (page node only). Restored onto the
   *  page via `assignImportedLowcodeFields`; on regular nodes it flows through
   *  `...lowcodeRest` (harmless — page-only in practice). */
  lowcodeRoutePattern?: string
  /** Phase 4 §16.3: page-level auth-guard flag (page node only). Restored onto the
   *  page via `assignImportedLowcodeFields`. */
  lowcodeRequiresAuth?: boolean
  /** Phase 4 §16.3: document-level login redirect (root node only). Restored onto
   *  the root via `assignImportedLowcodeFields`. */
  lowcodeAuthRedirect?: string
  /** Phase 4 §14: cached local COMPONENT master metadata restored from
   *  `lowcode/libraryComponent`. */
  libraryComponentKey?: string
  libraryId?: string
  libraryVersion?: string
  libraryReadonly?: boolean
  /** Phase 4 §14: root-level imported library refs restored from
   *  `lowcode/libraries`. */
  lowcodeLibraries?: LibraryRef[]
  /** Hidden library-cache CANVAS marker restored from `lowcode/libraryCache`. */
  lowcodeLibraryCache?: boolean
  /** Phase 3 §8 v11: per-instance override snapshot (keyed by master-child id).
   *  Flows onto the node via `...lowcodeRest` as `pendingInstanceOverrides`, then
   *  `reapplyInstanceOverrides` remaps it after populate. */
  pendingInstanceOverrides?: Record<string, unknown>
}

export function extractLowcodeAndPluginData(
  nc: Pick<NodeChange, 'pluginData'> & Partial<Pick<NodeChange, 'type'>>
): ExtractedLowcodeAndPluginData {
  const pluginData: PluginDataEntry[] = []
  const result: ExtractedLowcodeAndPluginData = { pluginData }
  const sharedMotionCandidates: Array<{ entry: PluginDataEntry; motion: MotionSpec }> = []
  const controlTypographyEntries: PluginDataEntry[] = []
  let inertPrivateMotion = false
  let sharedMotionCleared = false
  const applicationCounts = countApplicationContracts(nc.pluginData)
  for (const entry of nc.pluginData ?? []) {
    const preservedEntry = { pluginId: entry.pluginID, key: entry.key, value: entry.value }
    if (isSharedMotionNodeChangeEntry(entry)) {
      const decoded = decodeFigmaMotionSharedPayload(entry.value)
      if (decoded.ok) {
        if (decoded.value.kind === 'motion') {
          sharedMotionCandidates.push({
            entry: preservedEntry,
            motion: decoded.value.value.motion
          })
        } else {
          sharedMotionCleared = true
        }
      } else {
        pluginData.push(preservedEntry)
      }
      continue
    }
    const isOurs = entry.pluginID === OPEN_PENCIL_PLUGIN_ID && LOWCODE_PLUGIN_KEYS.has(entry.key)
    if (!isOurs) {
      pluginData.push(preservedEntry)
      continue
    }
    if (applicationCounts.has(entry.key)) {
      extractApplicationContract(
        result,
        preservedEntry,
        nc.type,
        applicationCounts.get(entry.key) === 1
      )
      continue
    }
    if (extractSpecialLowcodeEntry(result, preservedEntry, controlTypographyEntries)) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(entry.value)
    } catch (err) {
      const reason = errorMessage(err)
      if (PRESERVED_INVALID_MOTION_CONTRACT_KEYS.has(entry.key)) {
        if (entry.key === LOWCODE_MOTION_KEY) inertPrivateMotion = true
        console.warn(
          `[lowcode] failed to parse pluginData "${entry.key}": ${reason}; preserving inert entry`
        )
        pluginData.push(preservedEntry)
        continue
      }
      console.warn(`[lowcode] failed to parse pluginData "${entry.key}": ${reason}; dropping entry`)
      continue
    }
    const contractAssignment = assignParsedMotionContract(result, entry.key, parsed, preservedEntry)
    if (contractAssignment.handled) {
      inertPrivateMotion ||= contractAssignment.inertPrivateMotion === true
      continue
    }
    assignLowcodeField(result, entry.key, parsed)
  }
  for (const entry of controlTypographyEntries) {
    const typography = parseControlTypography(entry.value)
    if (result.nodeTypeOverride && typography) result.controlTypographyOverride = typography
    else pluginData.push(entry)
  }
  resolveSharedMotionCandidates(
    result,
    sharedMotionCandidates,
    inertPrivateMotion,
    sharedMotionCleared
  )
  return result
}

function countApplicationContracts(entries: NodeChange['pluginData']): Map<string, number> {
  const applicationCounts = new Map<string, number>()
  for (const entry of entries ?? []) {
    if (
      entry.pluginID === OPEN_PENCIL_PLUGIN_ID &&
      (entry.key === LOWCODE_APPLICATION_PLUGIN_KEY ||
        entry.key === LOWCODE_APPLICATION_PAGE_PLUGIN_KEY)
    )
      applicationCounts.set(entry.key, (applicationCounts.get(entry.key) ?? 0) + 1)
  }
  return applicationCounts
}

function extractApplicationContract(
  result: ExtractedLowcodeAndPluginData,
  entry: PluginDataEntry,
  type: NodeChange['type'],
  unique: boolean
): void {
  try {
    if (unique) {
      const parsed: unknown = JSON.parse(entry.value)
      if (entry.key === LOWCODE_APPLICATION_PLUGIN_KEY && type === 'DOCUMENT') {
        const policy = validateLowcodeApplication(parsed)
        if (policy.ok) {
          result.lowcodeApplication = policy.value
          return
        }
      }
      if (entry.key === LOWCODE_APPLICATION_PAGE_PLUGIN_KEY && type === 'CANVAS') {
        const policy = validateLowcodeApplicationPage(parsed)
        if (policy.ok) {
          result.lowcodeApplicationPage = policy.value
          return
        }
      }
    }
  } catch {
    console.warn('[lowcode] malformed application JSON preserved as inert plugin data')
  }
  result.pluginData.push(entry)
  console.warn(
    '[lowcode] invalid, misplaced or duplicate application policy preserved as inert plugin data'
  )
}

function extractSpecialLowcodeEntry(
  result: ExtractedLowcodeAndPluginData,
  entry: PluginDataEntry,
  controlTypographyEntries: PluginDataEntry[]
): boolean {
  switch (entry.key) {
    case LOWCODE_GRID_LAYOUT_KEY: {
      const layout = parseGridLayout(entry.value)
      if (layout) result.gridLayoutOverride = layout
      else result.pluginData.push(entry)
      return true
    }
    case LOWCODE_CONTROL_TYPOGRAPHY_KEY:
      controlTypographyEntries.push(entry)
      return true
    case LOWCODE_PAGE_VIEWPORT_KEY:
      extractPageViewportContract(result, entry)
      return true
    default:
      return false
  }
}

function extractPageViewportContract(
  result: ExtractedLowcodeAndPluginData,
  entry: PluginDataEntry
): void {
  try {
    const parsed: unknown = JSON.parse(entry.value)
    const validated = validateLowcodePageViewport(parsed)
    if (validated.ok) {
      result.lowcodePageViewport = validated.value
      return
    }
  } catch {
    result.pluginData.push(entry)
    console.warn('[lowcode] malformed page viewport JSON preserved as inert plugin data')
    return
  }
  result.pluginData.push(entry)
  console.warn('[lowcode] invalid page viewport preserved as inert plugin data')
}

function isSharedMotionNodeChangeEntry(
  entry: NonNullable<NodeChange['pluginData']>[number]
): boolean {
  return (
    entry.pluginID === FIGMA_MOTION_SHARED_NAMESPACE &&
    entry.key === `${FIGMA_MOTION_SHARED_NAMESPACE}/${FIGMA_MOTION_SHARED_KEY}`
  )
}

interface MotionContractAssignment {
  handled: boolean
  inertPrivateMotion?: boolean
}

function assignParsedMotionContract(
  result: ExtractedLowcodeAndPluginData,
  key: string,
  parsed: unknown,
  preservedEntry: PluginDataEntry
): MotionContractAssignment {
  if (key === LOWCODE_MOTION_KEY) {
    const validated = validateMotionSpec(parsed)
    if (validated.success) result.motion = validated.value
    else result.pluginData.push(preservedEntry)
    return { handled: true, inertPrivateMotion: !validated.success }
  }
  if (key === LOWCODE_MOTION_SCENE_KEY) {
    const validated = validateMotionSceneSpec(parsed)
    if (validated.success) result.motionScene = validated.value
    else result.pluginData.push(preservedEntry)
    return { handled: true }
  }
  if (key === LOWCODE_MOTION_DRIVERS_KEY) {
    const validated = validateMotionDriverSpec(parsed)
    if (validated.success) result.motionDrivers = validated.value
    else result.pluginData.push(preservedEntry)
    return { handled: true }
  }
  if (key === LOWCODE_PROTOTYPE_KEY) {
    const validated = validatePrototypeSpec(parsed)
    if (validated.success) result.prototype = validated.value
    else result.pluginData.push(preservedEntry)
    return { handled: true }
  }
  if (key === LOWCODE_TRANSITION_KEY) {
    const validated = validateMotionTransitionKey(parsed)
    if (validated.success) result.transitionKey = validated.value
    else result.pluginData.push(preservedEntry)
    return { handled: true }
  }
  if (key === LOWCODE_GENERATED_EFFECT_KEY) {
    const validated = validateGeneratedEffectSpec(parsed)
    if (validated.success) result.generatedEffect = validated.value
    else result.pluginData.push(preservedEntry)
    return { handled: true }
  }
  return { handled: false }
}

function resolveSharedMotionCandidates(
  result: ExtractedLowcodeAndPluginData,
  candidates: Array<{ entry: PluginDataEntry; motion: MotionSpec }>,
  inertPrivateMotion: boolean,
  sharedMotionCleared: boolean
): void {
  if (candidates.length === 0) return
  const signatures = new Set(candidates.map(({ motion }) => JSON.stringify(motion)))
  const privateSignature = result.motion ? JSON.stringify(result.motion) : undefined
  const sharedSignature = JSON.stringify(candidates[0].motion)
  if (
    !inertPrivateMotion &&
    !sharedMotionCleared &&
    signatures.size === 1 &&
    privateSignature === undefined
  ) {
    result.motion = candidates[0].motion
    return
  }
  if (!inertPrivateMotion && signatures.size === 1 && privateSignature === sharedSignature) return
  appendAll(
    result.pluginData,
    candidates.map(({ entry }) => archiveSharedMotionEntry(entry))
  )
  console.warn(
    '[lowcode] shared Figma Motion data conflicts with the private canonical value; archiving it as inert private plugin data'
  )
}

/** Convert lowcode plugin data into fields safe to spread onto a SceneNode. */
export function extractImportedLowcodeProps(
  nc: Pick<NodeChange, 'pluginData'> & Partial<Pick<NodeChange, 'type'>>
): {
  nodeTypeOverride?: SceneNode['type']
  props: Partial<SceneNode>
} {
  const {
    nodeTypeOverride,
    controlTypographyOverride,
    freeLayoutOverride,
    gridLayoutOverride,
    primaryAxisSizingOverride,
    counterAxisSizingOverride,
    counterAxisAlignContentOverride,
    gridPositionOverride,
    ...props
  } = extractLowcodeAndPluginData(nc)
  return {
    nodeTypeOverride,
    props: {
      ...props,
      ...controlTypographyOverride,
      ...(freeLayoutOverride ? { layoutMode: 'FREE' as const } : {}),
      ...gridLayoutOverride,
      ...(primaryAxisSizingOverride ? { primaryAxisSizing: primaryAxisSizingOverride } : {}),
      ...(counterAxisSizingOverride ? { counterAxisSizing: counterAxisSizingOverride } : {}),
      ...(counterAxisAlignContentOverride
        ? { counterAxisAlignContent: counterAxisAlignContentOverride }
        : {}),
      ...(gridPositionOverride ? { gridPosition: gridPositionOverride } : {})
    }
  }
}
