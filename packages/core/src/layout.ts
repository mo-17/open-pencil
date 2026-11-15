import { appendAll } from '@open-pencil/scene-graph/arrays'
import { resolveNodeLayoutDirection } from '@open-pencil/scene-graph/text/direction'
import { computeLayout as computeBoxes, type LayoutNode } from '@open-pencil/taffy'

import { applyComputedLayoutSteps, type LayoutApplyStep } from './layout/apply'
import {
  asLaidOutIn,
  fillKeepsSizeInHuggingParent,
  heldHugAxes,
  ownAxisSizing,
  setCrossAxisSizing,
  setMainAxisSizing
} from './layout/axis-sizing'
import { usesDetachedDerivedLayout } from './layout/derived'
import { applyEffectiveGeneratedTextLayout } from './layout/effective-generated-text'
import { derivedMainAxisFitsParent } from './layout/fills-parent'
import { insertFlowBox, setFlexFlow, setFlowEdges } from './layout/flow-edges'
import type { LayoutGraph } from './layout/graph'
import { buildGridTreeSteps, createGridChildNode } from './layout/grid'
import { preservesImportedInstanceLayout } from './layout/imported-instance'
import { configureChildAsLeaf } from './layout/leaf'
import { computeModalContentLayoutSteps } from './layout/modules/modal'
import { computeTabsContentLayoutSteps } from './layout/modules/tabs'
import { sizeAutoResizingText } from './layout/text-auto-resize'
export { sizeAutoResizingText } from './layout/text-auto-resize'
export {
  flowChildren,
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
  getTextMeasurer,
  installTextMeasurer,
  setTextMeasurer,
  type TextMeasurer
} from './layout/text-measurement'
import type { MotionVisualState } from '@open-pencil/motion'
import {
  isAutoLayoutMode,
  type LayoutSizing,
  type SceneGraph,
  type SceneNode
} from '@open-pencil/scene-graph'
import { connectorSublayers, layoutConnector } from '@open-pencil/scene-graph/connectors'
import { layoutSizing } from '@open-pencil/scene-graph/layout'

import { throwIfAborted, yieldToHost } from '#core/async-work'
import { resolveModalContent } from '#core/plugins/content/modal'
import { resolveTabsContent } from '#core/plugins/content/tabs'

import {
  applyMinMaxConstraints,
  applyLockedAspectRatio,
  configureAbsoluteChild,
  createLayoutNode,
  mapAlignSelf,
  mapGridTrack,
  parentStretchedAxis,
  setLayoutPadding
} from './layout/node'
import { fitShapeWithTextFrame } from './layout/shape-with-text'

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

export function computeLayout(graph: LayoutGraph, frameId: string): void {
  runWithLayoutMutations(graph, () => {
    const steps = computeLayoutSteps(graph, frameId)
    let state = steps.next()
    while (!state.done) state = steps.next()
  })
}

type LayoutStep = LayoutApplyStep
type LayoutSteps<T = void> = Generator<LayoutStep, T, void>

function runWithLayoutMutations<T>(graph: LayoutGraph, operation: () => T): T {
  const mutationGraph = graph as LayoutGraph & {
    withLayoutMutations?: (operation: () => void) => void
    withNodeMutationOrigin?: <R>(origin: 'derived-layout', operation: () => R) => R
  }
  const runWithOrigin = () =>
    mutationGraph.withNodeMutationOrigin
      ? mutationGraph.withNodeMutationOrigin('derived-layout', operation)
      : operation()
  if (!mutationGraph.withLayoutMutations) return runWithOrigin()

  let result!: T
  mutationGraph.withLayoutMutations(() => {
    result = runWithOrigin()
  })
  return result
}

function* computeLayoutSteps(graph: LayoutGraph, frameId: string): LayoutSteps {
  const frame = graph.getNode(frameId)
  if (!frame) return
  const content = resolveTabsContent(graph, frame)
  if (content) {
    yield* computeTabsContentLayoutSteps(graph, content, computeLayoutSteps)
    return
  }
  const modalContent = resolveModalContent(graph, frame)
  if (modalContent) {
    yield* computeModalContentLayoutSteps(graph, modalContent, computeLayoutSteps)
    return
  }
  if (!isAutoLayoutMode(frame.layoutMode)) return
  fitShapeWithTextFrame(graph, frame)

  const rootDirection = resolveComputedLayoutDirection(graph, frame)
  const root = yield* asLayoutSteps(
    frame.layoutMode === 'GRID'
      ? buildGridTreeSteps(graph, frame, rootDirection)
      : buildFlexTreeSteps(graph, frame, rootDirection)
  )
  yield 'atomic'
  computeBoxes(root)
  yield 'atomic'
  yield* applyComputedLayoutSteps(graph, frame, root, computeLayoutSteps)
}

function* asLayoutSteps<T>(steps: Generator<void, T, void>): LayoutSteps<T> {
  let state = steps.next()
  while (!state.done) {
    yield 'work'
    state = steps.next()
  }
  return state.value
}

function resolveComputedLayoutDirection(
  graph: LayoutGraph,
  node: Pick<SceneNode, 'layoutDirection' | 'parentId'>
): 'LTR' | 'RTL' {
  const parent = node.parentId ? graph.getNode(node.parentId) : null
  const inheritedDirection = parent ? resolveComputedLayoutDirection(graph, parent) : 'LTR'
  return resolveNodeLayoutDirection(node, inheritedDirection)
}

export function computeAllLayouts(graph: SceneGraph, scopeId?: string): void {
  computeSubtreeLayouts(graph, scopeId ?? graph.rootId, new Set())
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

function* buildFlexTreeSteps(
  graph: LayoutGraph,
  frame: SceneNode,
  inheritedDirection: 'LTR' | 'RTL'
): Generator<void, LayoutNode, void> {
  const root = createLayoutNode()
  const direction = resolveNodeLayoutDirection(frame, inheritedDirection)

  if (frame.primaryAxisSizing === 'FIXED') {
    if (frame.layoutMode === 'HORIZONTAL') root.style.width = frame.width
    else root.style.height = frame.height
  }
  if (frame.counterAxisSizing === 'FIXED') {
    if (frame.layoutMode === 'HORIZONTAL') root.style.height = frame.height
    else root.style.width = frame.width
  }
  // Laid out on its own, a frame its parent stretches keeps the size the parent gave it on
  // that axis, so its content aligns within that size rather than within a hug.
  const stretchedAxis = parentStretchedAxis(graph, frame)
  if (stretchedAxis === 'width') root.style.width = frame.width
  if (stretchedAxis === 'height') root.style.height = frame.height
  const heldAxes = heldHugAxes(graph, frame)
  if (heldAxes.includes('width')) root.style.width = frame.width
  if (heldAxes.includes('height')) root.style.height = frame.height

  configureFlexContainer(root, frame, direction)
  yield* insertFlexChildren(root, frame, graph, direction)

  return root
}

function* insertFlexChildren(
  parentNode: LayoutNode,
  parent: SceneNode,
  graph: LayoutGraph,
  direction: 'LTR' | 'RTL'
): Generator<void, void, void> {
  const box = insertFlowBox(parentNode, parent)
  const flow: LayoutNode[] = []
  for (const node of graph.getChildren(parent.id)) {
    yield
    const child = asLaidOutIn(graph, node, parent)
    const item = createLayoutNode()

    if (child.layoutPositioning === 'ABSOLUTE') {
      configureAbsoluteChild(item, child)
    } else if (!child.visible) {
      item.style.display = 'none'
    } else {
      yield* configureInFlowChild(item, child, parent, graph, direction)
      flow.push(item)
    }

    box.append(item)
  }
  setFlowEdges(parentNode, box, parent, flow, direction)
}

function* configureInFlowChild(
  item: LayoutNode,
  child: SceneNode,
  parent: SceneNode,
  graph: LayoutGraph,
  direction: 'LTR' | 'RTL'
): Generator<void, void, void> {
  if (resolveTabsContent(graph, child) || resolveModalContent(graph, child)) {
    configureChildAsLeaf(item, child, parent, graph)
  } else if (child.layoutMode === 'GRID') {
    yield* configureChildAsGrid(item, child, parent, graph, direction)
  } else if (isAutoLayoutMode(child.layoutMode)) {
    yield* configureChildAsAutoLayout(item, child, parent, graph, direction)
  } else {
    configureChildAsLeaf(item, child, parent, graph)
  }
}

function configureFlexContainer(
  layoutNode: LayoutNode,
  node: SceneNode,
  direction: Exclude<SceneNode['layoutDirection'], 'AUTO'>
): void {
  layoutNode.style.direction = direction === 'RTL' ? 'rtl' : 'ltr'
  setFlexFlow(layoutNode, node)
  if (node.clipsContent) layoutNode.style.overflow = 'hidden'
  setLayoutPadding(layoutNode, node)
  applyMinMaxConstraints(layoutNode, node)
}

function* configureChildAsGrid(
  item: LayoutNode,
  child: SceneNode,
  parent: SceneNode,
  graph: LayoutGraph,
  inheritedDirection: 'LTR' | 'RTL'
): Generator<void, void, void> {
  const direction = resolveNodeLayoutDirection(child, inheritedDirection)
  item.style.display = 'grid'
  item.style.direction = direction === 'RTL' ? 'rtl' : 'ltr'

  if (child.gridTemplateColumns.length > 0) {
    item.style.gridTemplateColumns = child.gridTemplateColumns.map(mapGridTrack)
  }
  if (child.gridTemplateRows.length > 0) {
    item.style.gridTemplateRows = child.gridTemplateRows.map(mapGridTrack)
  }

  item.style.columnGap = child.gridColumnGap
  item.style.rowGap = child.gridRowGap

  setLayoutPadding(item, child)

  const isParentRow = parent.layoutMode === 'HORIZONTAL'
  const selfOverride = child.layoutAlignSelf !== 'AUTO'
  const stretchCross = selfOverride
    ? child.layoutAlignSelf === 'STRETCH'
    : parent.counterAxisAlign === 'STRETCH'

  if (child.layoutGrow > 0) {
    item.style.flexGrow = child.layoutGrow
    item.style.flexShrink = 1
    item.style.flexBasis = 0
    if (!stretchCross) {
      if (isParentRow) item.style.height = child.height
      else item.style.width = child.width
    }
  } else {
    if (isParentRow) {
      item.style.width = child.width
      if (!stretchCross) item.style.height = child.height
    } else {
      if (child.gridTemplateRows.length > 0) item.style.height = child.height
      if (!stretchCross) item.style.width = child.width
    }
  }

  const selfAlign = mapAlignSelf(child.layoutAlignSelf)
  if (selfAlign != null) item.style.alignSelf = selfAlign

  applyLockedAspectRatio(item, child, parent)
  applyMinMaxConstraints(item, child)

  const grandchildren = graph.getChildren(child.id)
  for (const gc of grandchildren) {
    yield
    if (gc.layoutPositioning === 'ABSOLUTE') {
      const grandchild = createLayoutNode()
      configureAbsoluteChild(grandchild, gc)
      item.append(grandchild)
    } else {
      item.append(createGridChildNode(graph, gc))
    }
  }
}

function configureAutoLayoutChildSizing(
  item: LayoutNode,
  child: SceneNode,
  parent: SceneNode,
  graph: LayoutGraph,
  widthSizing: LayoutSizing,
  heightSizing: LayoutSizing
): void {
  const isParentRow = parent.layoutMode === 'HORIZONTAL'
  const fixedDerivedMainAxis = isParentRow
    ? derivedMainAxisFitsParent(graph, parent, child, 'width')
    : derivedMainAxisFitsParent(graph, parent, child, 'height')

  if (isParentRow) {
    if (fixedDerivedMainAxis) item.style.width = child.derivedLayout?.width ?? child.width
    else setMainAxisSizing(item, 'width', widthSizing, child.width, child.layoutGrow)
    const keepsSize = fillKeepsSizeInHuggingParent(child, parent, 'height')
    setCrossAxisSizing(item, 'height', heightSizing, child.height, keepsSize)
    return
  }

  const keepsSize = fillKeepsSizeInHuggingParent(child, parent, 'width')
  setCrossAxisSizing(item, 'width', widthSizing, child.width, keepsSize)
  if (fixedDerivedMainAxis) item.style.height = child.derivedLayout?.height ?? child.height
  else setMainAxisSizing(item, 'height', heightSizing, child.height, child.layoutGrow)
}

function* configureChildAsAutoLayout(
  item: LayoutNode,
  child: SceneNode,
  parent: SceneNode,
  graph: LayoutGraph,
  inheritedDirection: 'LTR' | 'RTL'
): Generator<void, void, void> {
  const direction = resolveNodeLayoutDirection(child, inheritedDirection)
  const widthSizing = layoutSizing(graph, child, 'HORIZONTAL')
  const heightSizing = layoutSizing(graph, child, 'VERTICAL')

  configureAutoLayoutChildSizing(item, child, parent, graph, widthSizing, heightSizing)

  const selfAlign = mapAlignSelf(child.layoutAlignSelf)
  if (selfAlign != null) item.style.alignSelf = selfAlign
  applyLockedAspectRatio(item, child, parent)

  if (usesDetachedDerivedLayout(graph, child)) {
    // The imported size is what the child's own hug produced, whether or not it also fills.
    const derived = child.derivedLayout
    if (ownAxisSizing(child, 'width') === 'HUG') item.style.width = derived?.width ?? child.width
    if (ownAxisSizing(child, 'height') === 'HUG') {
      item.style.height = derived?.height ?? child.height
    }
    applyMinMaxConstraints(item, child)
    return
  }

  configureFlexContainer(item, child, direction)
  const heldAxes = heldHugAxes(graph, child)
  if (heldAxes.includes('width') && widthSizing === 'HUG') item.style.width = child.width
  if (heldAxes.includes('height') && heightSizing === 'HUG') item.style.height = child.height

  yield* insertFlexChildren(item, child, graph, direction)
}
