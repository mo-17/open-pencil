import type { SceneNode } from '@open-pencil/scene-graph'
import { isAutoLayoutMode } from '@open-pencil/scene-graph'
import { resolveNodeLayoutDirection } from '@open-pencil/scene-graph/text/direction'
import { computeLayout as computeBoxes } from '@open-pencil/taffy'

import { resolveModalContent } from '#core/plugins/content/modal'
import { resolveTabsContent } from '#core/plugins/content/tabs'

import { applyComputedLayoutSteps, type LayoutApplyStep } from './apply'
import { buildFlexTreeSteps } from './flex'
import type { LayoutGraph } from './graph'
import { buildGridTreeSteps } from './grid'
import { computeModalContentLayoutSteps } from './modules/modal'
import { computeTabsContentLayoutSteps } from './modules/tabs'
import { fitShapeWithTextFrame } from './shape-with-text'

export function computeLayout(graph: LayoutGraph, frameId: string): void {
  runWithLayoutMutations(graph, () => {
    const steps = computeLayoutSteps(graph, frameId)
    let state = steps.next()
    while (!state.done) state = steps.next()
  })
}

type LayoutSteps<T = void> = Generator<LayoutApplyStep, T, void>

export function runWithLayoutMutations<T>(graph: LayoutGraph, operation: () => T): T {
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

export function* computeLayoutSteps(graph: LayoutGraph, frameId: string): LayoutSteps {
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
