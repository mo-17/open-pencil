import { uniq } from 'es-toolkit'

import { generatedFrameOwner } from '@open-pencil/scene-graph/generated'
import { appendAll } from '@open-pencil/std/arrays'

import { computeLayout, computeLayoutSteps, runWithLayoutMutations } from './layout/compute'
import { applyEffectiveGeneratedTextLayout } from './layout/effective-generated-text'
import type { LayoutGraph } from './layout/graph'
import { preservesImportedInstanceLayout } from './layout/imported-instance'

export { computeLayout } from './layout/compute'
import { sizeAutoResizingText } from './layout/text-auto-resize'
export { sizeAutoResizingText } from './layout/text-auto-resize'
export {
  flowGaps,
  gapTick,
  PADDING_SIDES,
  paddingOf,
  paddingRect,
  paddingTick,
  type FlowGap,
  type PaddingSide
} from './layout/spacing-marks'
export {
  estimateTextSize,
  autoLineHeight,
  getTextMeasurer,
  installTextBaselineMeasurer,
  installTextMeasurer,
  setTextMeasurer,
  withTextBaselineMeasurer,
  type TextBaselineMeasurer,
  type TextMeasurer
} from './layout/text-measurement'
import type { MotionVisualState } from '@open-pencil/motion'
import { isAutoLayoutMode, type SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { connectorSublayers, layoutConnector } from '@open-pencil/scene-graph/connectors'

import { throwIfAborted, yieldToHost } from '#core/async-work'
import { resolveModalContent } from '#core/plugins/content/modal'
import { resolveTabsContent } from '#core/plugins/content/tabs'

const LAYOUT_ABORT_MESSAGE = 'Layout cancelled'

export type LayoutWorkPriority = 'interactive' | 'normal' | 'idle'

export const LAYOUT_TIME_SLICE_MS = {
  interactive: 2,
  normal: 5,
  idle: 8
} as const satisfies Record<LayoutWorkPriority, number>

let defaultLayoutTimeSliceMs: number = LAYOUT_TIME_SLICE_MS.normal

export interface ComputeAllLayoutsAsyncOptions {
  signal?: AbortSignal
  priority?: LayoutWorkPriority
  /** A getter allows a running background layout to follow a changed resource profile. */
  timeSliceMs?: number | (() => number)
  /** Injectable monotonic clock for hosts and deterministic tests. */
  now?: () => number
  /** Injectable task yield. Abort is checked immediately before and after it. */
  hostYield?: (signal?: AbortSignal) => Promise<void>
}

interface LayoutCooperativeExecution {
  signal?: AbortSignal
  timeSliceMs: () => number
  now: () => number
  hostYield: (signal?: AbortSignal) => Promise<void>
  sliceStartedAt: number
}

export function layoutTimeSliceMsForPriority(priority: LayoutWorkPriority): number {
  return LAYOUT_TIME_SLICE_MS[priority]
}

/** Changes the default for pending and running cooperative layouts without affecting synchronous layout. */
export function setDefaultLayoutTimeSliceMs(timeSliceMs: number): void {
  defaultLayoutTimeSliceMs = normalizedTimeSliceMs(timeSliceMs)
}

export function getDefaultLayoutTimeSliceMs(): number {
  return defaultLayoutTimeSliceMs
}

export function computeAllLayouts(graph: SceneGraph, scopeId?: string): void {
  computeSubtreeLayouts(graph, scopeId ?? graph.rootId, new Set())
}

/** Lays out `id` and the layers inside it, then each auto layout around it, which its size moves. */
export function computeLayoutsAround(graph: SceneGraph, id: string): void {
  const node = graph.getNode(id)
  if (!node) return
  computeAllLayouts(graph, id)
  let parent = node.parentId ? graph.getNode(node.parentId) : undefined
  while (parent) {
    if (parent.layoutMode !== 'NONE') computeLayout(graph, parent.id)
    parent = parent.parentId ? graph.getNode(parent.parentId) : undefined
  }
}

/**
 * Lays text out again once its fonts are prepared, since text whose fonts were not keeps the size
 * it had. Layout measures text only in auto layout, so text that sizes itself is measured here,
 * unless it keeps the glyphs its file saved, whose size is the file's; then the frames around it
 * and the sticky note, shape, or connector it names are laid out, by `layOutAround` when given.
 * Without it, each frame is laid out once however many of the texts it holds, and an imported
 * instance keeps its saved layout, as a document's own layout leaves it.
 */
export function layOutPreparedText(
  graph: SceneGraph,
  ids: Iterable<string>,
  layOutAround?: (id: string) => void
): void {
  const scopes: string[] = []
  for (const id of ids) {
    const node = graph.getNode(id)
    if (!node) continue
    if (!node.derivedTextGlyphs?.length) sizeAutoResizingText(graph, id)
    scopes.push(id)
    const owner = generatedFrameOwner(graph, node)
    if (owner) scopes.push(owner.id)
    if (layOutAround) for (const scope of scopes.splice(0)) layOutAround(scope)
  }
  if (scopes.length > 0) graph.withLayoutMutations(() => layOutScopesOnce(graph, uniq(scopes)))
}

/** Lays out each scope's layers, then each auto layout around them once, the deepest first. */
function layOutScopesOnce(graph: SceneGraph, scopes: readonly string[]): void {
  const depths = new Map<string, number>()
  for (const id of scopes) {
    computeAllLayouts(graph, id)
    const chain: SceneNode[] = []
    for (let node = graph.getNode(id); node?.parentId;) {
      const parent = graph.getNode(node.parentId)
      // An imported instance keeps the layout its file saved, so nothing above it moves either.
      if (!parent || (parent.type === 'INSTANCE' && parent.source.format === 'fig')) break
      chain.push(parent)
      node = parent
    }
    for (const parent of chain) {
      if (parent.layoutMode !== 'NONE' && !depths.has(parent.id))
        depths.set(parent.id, depthOf(graph, parent))
    }
  }
  const frames = [...depths].sort(([, a], [, b]) => b - a).map(([id]) => id)
  for (const id of frames) computeLayout(graph, id)
}

function depthOf(graph: SceneGraph, node: SceneNode): number {
  let depth = 0
  for (let parentId = node.parentId; parentId; parentId = graph.getNode(parentId)?.parentId ?? null)
    depth++
  return depth
}

export function computeSubtreeLayouts(
  graph: SceneGraph,
  rootId: string,
  relaidInstances: ReadonlySet<string>
): void {
  runWithLayoutMutations(graph, () => {
    computeLayoutsBottomUp(graph, rootId, new Set(), relaidInstances)
    if (applyEffectiveGeneratedTextLayout(graph, rootId)) {
      computeLayoutsBottomUp(graph, rootId, new Set(), relaidInstances)
    }
    routeUnroutedConnectors(graph, rootId)
  })
}

/**
 * Cooperative variant for long-running AI/automation work. It yields between
 * bounded traversal/layout time slices so WebKit can deliver AbortSignal events.
 * The former fourth marker-count argument remains accepted for source
 * compatibility but no longer controls scheduling.
 */
export async function computeAllLayoutsAsync(
  graph: SceneGraph,
  scopeId?: string,
  signalOrOptions?: AbortSignal | ComputeAllLayoutsAsyncOptions,
  _legacyYieldEvery?: number
): Promise<void> {
  const options = asComputeAllLayoutsAsyncOptions(signalOrOptions)
  const signal = options.signal
  const execution = createLayoutCooperativeExecution(options)
  throwIfAborted(signal, LAYOUT_ABORT_MESSAGE)
  const rootId = scopeId ?? graph.rootId
  await computeAllLayoutsPassAsync(graph, rootId, execution)
  throwIfAborted(signal, LAYOUT_ABORT_MESSAGE)
  if (runWithLayoutMutations(graph, () => applyEffectiveGeneratedTextLayout(graph, rootId))) {
    await computeAllLayoutsPassAsync(graph, rootId, execution)
  }
  throwIfAborted(signal, LAYOUT_ABORT_MESSAGE)
}

async function computeAllLayoutsPassAsync(
  graph: SceneGraph,
  rootId: string,
  execution: LayoutCooperativeExecution
): Promise<void> {
  const visited = new Set<string>()
  const pending: Array<{ nodeId: string; coveredByParentLayout: boolean }> = [
    { nodeId: rootId, coveredByParentLayout: false }
  ]
  const layoutRoots: string[] = []

  while (pending.length > 0) {
    const next = pending.pop()
    if (!next || visited.has(next.nodeId)) continue
    const { nodeId, coveredByParentLayout } = next
    const node = graph.getNode(nodeId)
    if (!node) continue
    visited.add(nodeId)
    const moduleContent = resolveTabsContent(graph, node) ?? resolveModalContent(graph, node)
    const participatesInLayout =
      (isAutoLayoutMode(node.layoutMode) || moduleContent !== null) &&
      !preservesImportedInstanceLayout(graph, node)
    if (participatesInLayout && !coveredByParentLayout) layoutRoots.push(nodeId)

    if (moduleContent) {
      await checkpointLayout(execution)
      continue
    }
    for (const childId of node.childIds) {
      const child = graph.getNode(childId)
      const childCovered =
        participatesInLayout &&
        !!child &&
        (isAutoLayoutMode(child.layoutMode) ||
          resolveTabsContent(graph, child) !== null ||
          resolveModalContent(graph, child) !== null) &&
        !preservesImportedInstanceLayout(graph, child) &&
        child.visible &&
        child.layoutPositioning !== 'ABSOLUTE'
      pending.push({ nodeId: childId, coveredByParentLayout: childCovered })
    }
    await checkpointLayout(execution)
  }

  // One Taffy tree already contains every contiguous visible flow-layout
  // descendant. Computing only the uncovered roots avoids the prior quadratic
  // pattern where each nested frame was calculated once by itself and again
  // through every ancestor.
  for (const nodeId of layoutRoots) {
    await computeLayoutCooperatively(graph, nodeId, execution)
    await checkpointLayout(execution)
  }
}

async function computeLayoutCooperatively(
  graph: LayoutGraph,
  frameId: string,
  execution: LayoutCooperativeExecution
): Promise<void> {
  const steps = computeLayoutSteps(graph, frameId)
  let completed = false
  try {
    let state = runWithLayoutMutations(graph, () => steps.next())
    while (!state.done) {
      await checkpointLayout(execution, state.value === 'atomic')
      state = runWithLayoutMutations(graph, () => steps.next())
    }
    completed = true
  } finally {
    // Closing the generator restores temporary sizing when cancelled.
    if (!completed) runWithLayoutMutations(graph, () => steps.return(undefined))
  }
}

async function checkpointLayout(
  execution: LayoutCooperativeExecution,
  force = false
): Promise<void> {
  throwIfAborted(execution.signal, LAYOUT_ABORT_MESSAGE)
  const elapsed = execution.now() - execution.sliceStartedAt
  if (!force && elapsed < execution.timeSliceMs()) return
  await execution.hostYield(execution.signal)
  throwIfAborted(execution.signal, LAYOUT_ABORT_MESSAGE)
  execution.sliceStartedAt = execution.now()
}

function asComputeAllLayoutsAsyncOptions(
  value: AbortSignal | ComputeAllLayoutsAsyncOptions | undefined
): ComputeAllLayoutsAsyncOptions {
  if (!value) return {}
  return isAbortSignal(value) ? { signal: value } : value
}

function isAbortSignal(value: AbortSignal | ComputeAllLayoutsAsyncOptions): value is AbortSignal {
  return (
    'aborted' in value &&
    typeof value.addEventListener === 'function' &&
    typeof value.removeEventListener === 'function'
  )
}

function createLayoutCooperativeExecution(
  options: ComputeAllLayoutsAsyncOptions
): LayoutCooperativeExecution {
  const configuredTimeSlice =
    options.timeSliceMs ??
    (options.priority
      ? layoutTimeSliceMsForPriority(options.priority)
      : () => getDefaultLayoutTimeSliceMs())
  const timeSliceMs =
    typeof configuredTimeSlice === 'function'
      ? () => normalizedTimeSliceMs(configuredTimeSlice())
      : () => normalizedTimeSliceMs(configuredTimeSlice)
  const now = options.now ?? monotonicNow
  return {
    signal: options.signal,
    timeSliceMs,
    now,
    hostYield: options.hostYield ?? ((signal) => yieldToHost(signal, LAYOUT_ABORT_MESSAGE)),
    sliceStartedAt: now()
  }
}

function normalizedTimeSliceMs(timeSliceMs: number): number {
  if (!Number.isFinite(timeSliceMs) || timeSliceMs < 0) {
    throw new RangeError('Layout time slice must be a finite non-negative number')
  }
  return timeSliceMs
}

function monotonicNow(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now()
}

export type MotionLayoutPreviewNode = Pick<SceneNode, 'x' | 'y' | 'width' | 'height'>

/**
 * Compute the ephemeral Yoga geometry needed by MotionSpec layout channels.
 * The authored SceneGraph is never mutated: writes are captured by a small
 * copy-on-write graph facade and only the resulting geometry is returned.
 */
export function computeMotionLayoutPreview(
  graph: SceneGraph,
  visuals: ReadonlyMap<string, MotionVisualState> | undefined
): ReadonlyMap<string, MotionLayoutPreviewNode> {
  if (!visuals || visuals.size === 0) return new Map()

  const preview = new MotionLayoutPreviewGraph(graph)
  const roots = new Set<string>()
  for (const [nodeId, visual] of visuals) {
    if (!hasMotionLayoutGeometry(visual)) continue
    const node = graph.getNode(nodeId)
    if (!node) continue
    preview.project(node, visual)
    const root = motionLayoutRoot(graph, node)
    if (root) roots.add(root.id)
  }
  if (roots.size === 0) return new Map()

  for (const rootId of roots) preview.clearDerivedLayout(rootId)
  for (const rootId of roots) computeLayout(preview, rootId)
  return preview.geometry()
}

function hasMotionLayoutGeometry(visual: MotionVisualState): boolean {
  return (
    visual.width !== undefined ||
    visual.height !== undefined ||
    visual.gap !== undefined ||
    visual.rowGap !== undefined ||
    visual.columnGap !== undefined ||
    visual.paddingTop !== undefined ||
    visual.paddingRight !== undefined ||
    visual.paddingBottom !== undefined ||
    visual.paddingLeft !== undefined
  )
}

function motionLayoutRoot(graph: SceneGraph, node: SceneNode): SceneNode | undefined {
  let current: SceneNode | undefined
  if (isAutoLayoutMode(node.layoutMode)) current = node
  else if (node.layoutPositioning !== 'ABSOLUTE' && node.parentId) {
    current = graph.getNode(node.parentId)
  }
  if (!current || !isAutoLayoutMode(current.layoutMode)) return undefined

  while (current.parentId && current.layoutPositioning !== 'ABSOLUTE') {
    const parent = graph.getNode(current.parentId)
    if (!parent || !isAutoLayoutMode(parent.layoutMode)) break
    current = parent
  }
  return current
}

class MotionLayoutPreviewGraph {
  private readonly changed = new Map<string, SceneNode>()

  constructor(private readonly source: SceneGraph) {}

  getNode(id: string): SceneNode | undefined {
    return this.changed.get(id) ?? this.source.getNode(id)
  }

  getChildren(id: string): SceneNode[] {
    const node = this.getNode(id)
    return node ? node.childIds.flatMap((childId) => this.getNode(childId) ?? []) : []
  }

  updateNode(id: string, changes: Partial<SceneNode>): void {
    const node = this.mutable(id)
    if (node) Object.assign(node, changes)
  }

  project(node: SceneNode, visual: MotionVisualState): void {
    const projected = this.mutable(node.id)
    if (!projected) return
    projectMotionDimensions(projected, visual, this.parentOf(projected))
    projectMotionTextResize(projected, visual)
    projectMotionGaps(projected, visual)
    projectMotionPadding(projected, visual)
  }

  clearDerivedLayout(rootId: string): void {
    const stack = [rootId]
    while (stack.length > 0) {
      const nodeId = stack.pop()
      if (!nodeId) continue
      const node = this.mutable(nodeId)
      if (!node) continue
      node.derivedLayout = null
      if (node.type === 'INSTANCE' && node.source.format === 'fig' && nodeId !== rootId) continue
      appendAll(stack, node.childIds)
    }
  }

  geometry(): ReadonlyMap<string, MotionLayoutPreviewNode> {
    const result = new Map<string, MotionLayoutPreviewNode>()
    for (const [id, node] of this.changed) {
      const source = this.source.getNode(id)
      if (
        !source ||
        (node.x === source.x &&
          node.y === source.y &&
          node.width === source.width &&
          node.height === source.height)
      ) {
        continue
      }
      result.set(id, {
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height
      })
    }
    return result
  }

  private mutable(id: string): SceneNode | undefined {
    const existing = this.changed.get(id)
    if (existing) return existing
    const source = this.source.getNode(id)
    if (!source) return undefined
    const clone = { ...source }
    this.changed.set(id, clone)
    return clone
  }

  private parentOf(node: SceneNode): SceneNode | undefined {
    return node.parentId ? this.getNode(node.parentId) : undefined
  }
}

function projectMotionDimensions(
  node: SceneNode,
  visual: MotionVisualState,
  parent: SceneNode | undefined
): void {
  if (visual.width !== undefined) {
    node.width = visual.width
    fixAnimatedAxis(node, 'width', parent)
  }
  if (visual.height !== undefined) {
    node.height = visual.height
    fixAnimatedAxis(node, 'height', parent)
  }
}

function projectMotionTextResize(node: SceneNode, visual: MotionVisualState): void {
  if (node.type !== 'TEXT') return
  if (visual.height !== undefined) node.textAutoResize = 'NONE'
  else if (visual.width !== undefined && node.textAutoResize === 'WIDTH_AND_HEIGHT') {
    node.textAutoResize = 'HEIGHT'
  }
}

function projectMotionGaps(node: SceneNode, visual: MotionVisualState): void {
  if (node.layoutMode === 'GRID') {
    node.gridRowGap = visual.rowGap ?? visual.gap ?? node.gridRowGap
    node.gridColumnGap = visual.columnGap ?? visual.gap ?? node.gridColumnGap
    return
  }
  const mainGap = node.layoutMode === 'HORIZONTAL' ? visual.columnGap : visual.rowGap
  const crossGap = node.layoutMode === 'HORIZONTAL' ? visual.rowGap : visual.columnGap
  node.itemSpacing = mainGap ?? visual.gap ?? node.itemSpacing
  node.counterAxisSpacing = crossGap ?? visual.gap ?? node.counterAxisSpacing
}

function projectMotionPadding(node: SceneNode, visual: MotionVisualState): void {
  if (visual.paddingTop !== undefined) node.paddingTop = visual.paddingTop
  if (visual.paddingRight !== undefined) node.paddingRight = visual.paddingRight
  if (visual.paddingBottom !== undefined) node.paddingBottom = visual.paddingBottom
  if (visual.paddingLeft !== undefined) node.paddingLeft = visual.paddingLeft
}

function fixAnimatedAxis(
  node: SceneNode,
  axis: 'width' | 'height',
  parent: SceneNode | undefined
): void {
  if (isAutoLayoutMode(node.layoutMode) && node.layoutMode !== 'GRID') {
    const isPrimary =
      (node.layoutMode === 'HORIZONTAL' && axis === 'width') ||
      (node.layoutMode === 'VERTICAL' && axis === 'height')
    if (isPrimary) node.primaryAxisSizing = 'FIXED'
    else node.counterAxisSizing = 'FIXED'
  }
  if (!parent || !isAutoLayoutMode(parent.layoutMode)) return
  const isParentMain =
    parent.layoutMode === 'GRID' ||
    (parent.layoutMode === 'HORIZONTAL' && axis === 'width') ||
    (parent.layoutMode === 'VERTICAL' && axis === 'height')
  if (isParentMain) node.layoutGrow = 0
  if (parent.layoutMode === 'GRID' || !isParentMain) node.layoutAlignSelf = 'MIN'
}

/**
 * Routes each connector that has no route yet, as one read from a file that saved none, once its
 * label is measured, as FigJam routes such a connector when it opens. A saved route is kept.
 */
export function routeUnroutedConnectors(graph: SceneGraph, rootId: string): void {
  for (const { node } of graph.flattenTree(rootId)) {
    if (node.type !== 'CONNECTOR') continue
    const line = connectorSublayers(graph, node)?.line
    if (!line || (line.vectorNetwork?.vertices.length ?? 0) > 0) continue
    sizeAutoResizingText(graph, node.id)
    layoutConnector(graph, node)
  }
}

/**
 * Gives content an author wrote, such as design JSX, HTML, or a `.pen` file, the sizes and
 * positions its layout implies, which the source does not store, measuring its text first.
 * Documents that store their geometry, such as `.fig` files, keep theirs and do not come here.
 */
export function layoutAuthoredNodes(graph: SceneGraph, rootIds: Iterable<string>): void {
  const roots = [...rootIds]
  const pageIds = new Set<string>()
  let outsidePages = false
  for (const id of roots) {
    sizeAutoResizingText(graph, id)
    const page = graph.pageOf(id)
    if (page !== null) pageIds.add(page)
    else outsidePages = true
  }
  const layout = () => {
    if (outsidePages) computeAllLayouts(graph)
    else for (const pageId of pageIds) computeAllLayouts(graph, pageId)
  }
  layout()
  // Layout gives wrapping text its width, which its height follows.
  if (roots.map((id) => sizeAutoResizingText(graph, id, true)).some(Boolean)) layout()
  // Connectors authored with the layers they join route once those layers are in place.
  for (const id of roots) {
    for (const { node } of graph.flattenTree(id)) {
      if (node.type === 'CONNECTOR') layoutConnector(graph, node)
    }
  }
}

function computeLayoutsBottomUp(
  graph: SceneGraph,
  nodeId: string,
  visited: Set<string>,
  relaidInstances: ReadonlySet<string>
): void {
  const node = graph.getNode(nodeId)
  if (!node || visited.has(nodeId)) return
  visited.add(nodeId)
  if (resolveTabsContent(graph, node) || resolveModalContent(graph, node)) {
    computeLayout(graph, nodeId)
    return
  }

  for (const childId of node.childIds) {
    computeLayoutsBottomUp(graph, childId, visited, relaidInstances)
  }

  const keepsSavedInstanceLayout =
    preservesImportedInstanceLayout(graph, node) && !relaidInstances.has(nodeId)
  if (isAutoLayoutMode(node.layoutMode) && !keepsSavedInstanceLayout) {
    computeLayout(graph, nodeId)
  }
}
