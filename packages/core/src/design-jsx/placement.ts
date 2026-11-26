import { omit } from 'es-toolkit'

import { reconcileRenderedLayers, type RenderResult } from '@open-pencil/design-jsx'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { minOf } from '@open-pencil/std/arrays'

import { findPageId } from '#core/io/subgraph'
import { layoutAuthoredNodes } from '#core/layout'

/** Placement fields shared by the render tool and its speculative preview. */
export interface RenderPlacementInput {
  parent_id?: string
  replace_id?: string
  insert_index?: number
  x?: number
  y?: number
}

export interface RenderPlacement {
  parentId: string
  /** Leave layout to `finishRenderPlacement`, which runs it once the roots are in order. */
  deferLayout?: boolean
  pageId: string
  replaceId?: string
  insertIndex?: number
  x?: number
  y?: number
}

/** Resolve before creating nodes: replacement geometry/order must come from the original layout. */
export function resolveRenderPlacement(
  graph: SceneGraph,
  input: RenderPlacementInput,
  defaultPageId: string
): RenderPlacement {
  const replacement = input.replace_id ? graph.getNode(input.replace_id) : undefined
  if (input.replace_id && !replacement?.parentId)
    throw new Error(`Replace target "${input.replace_id}" not found`)
  const parentId = replacement?.parentId ?? input.parent_id ?? defaultPageId
  const parent = graph.getNode(parentId)
  requireContainer(graph, parentId)
  const pageId = parent?.type === 'CANVAS' ? parent.id : findPageId(graph, parentId)
  if (!parent || !pageId) throw new Error('Render parent does not belong to a page')
  const insertIndex = replacement ? parent.childIds.indexOf(replacement.id) : input.insert_index
  validatedInsertIndex(insertIndex)
  return {
    parentId,
    deferLayout: true,
    pageId,
    replaceId: replacement?.id,
    insertIndex,
    x: input.x ?? replacement?.x,
    y: input.y ?? replacement?.y
  }
}

/**
 * Move the layer to replace out of the rendered root an edit put it in: back where it was, or,
 * when that parent is gone or inside a root too, to where the outermost root holding it stands,
 * together with whatever holds it directly under that root, so an edit that moved its parent into
 * a root loses none of that parent's other layers.
 */
function leaveRoots(
  graph: SceneGraph,
  layerId: string,
  roots: ReadonlySet<string>,
  placement: RenderPlacement
): void {
  const inRoot = (id: string) =>
    graph.closest(id, (ancestor) => roots.has(ancestor.id)) !== undefined
  if (!inRoot(layerId)) return
  if (graph.getNode(placement.parentId) && !inRoot(placement.parentId)) {
    graph.insertChildAt(layerId, placement.parentId, placement.insertIndex ?? 0)
    return
  }
  // The walk visits every ancestor, keeping the last one whose parent is a root: the outermost.
  let escaping: SceneNode | undefined
  graph.closest(layerId, (node) => {
    if (node.parentId && roots.has(node.parentId)) escaping = node
    return false
  })
  const holder = escaping?.parentId ? graph.getNode(escaping.parentId) : undefined
  const parent = holder?.parentId ? graph.getNode(holder.parentId) : undefined
  if (escaping && holder && parent) {
    graph.insertChildAt(escaping.id, parent.id, parent.childIds.indexOf(holder.id))
  }
}

/**
 * Undo a render whose layer to replace changed while it rendered, keeping that layer: one an edit
 * moved into a rendered root leaves it before the roots are deleted, and a root it could not
 * leave stays.
 */
function refuseReplacement(
  graph: SceneGraph,
  results: RenderResult[],
  placement: RenderPlacement,
  reason: string
): never {
  const replaceId = placement.replaceId
  const roots = new Set(results.map((result) => result.id))
  if (replaceId && graph.getNode(replaceId)) leaveRoots(graph, replaceId, roots, placement)
  for (const result of results) {
    if (!replaceId || !graph.isDescendant(replaceId, result.id)) graph.deleteNode(result.id)
  }
  throw new Error(`The layer to replace ${reason} while the JSX rendered`)
}

/**
 * Where the roots go now: rendering can wait for fonts while other edits move siblings, so the
 * place of the layer it replaces is read again once the roots exist, with the roots moved out of
 * the way so they go in as one block. A render whose layer to replace was deleted or moved to
 * another parent, or whose roots were deleted, is undone and throws, and the layer stays.
 */
function currentPlacement(
  graph: SceneGraph,
  results: RenderResult[],
  placement: RenderPlacement
): RenderPlacement {
  if (!placement.replaceId) return placement
  const replaced = graph.getNode(placement.replaceId)
  const parent = replaced?.parentId ? graph.getNode(replaced.parentId) : undefined
  if (!replaced || !parent) refuseReplacement(graph, results, placement, 'was deleted')
  // The roots are placed in its parent's coordinates, captured before rendering.
  if (parent.id !== placement.parentId) refuseReplacement(graph, results, placement, 'moved')
  const roots = new Set(results.map((result) => result.id))
  if (graph.closest(parent.id, (ancestor) => roots.has(ancestor.id))) {
    refuseReplacement(graph, results, placement, 'moved into its replacement')
  }
  if (results.some((result) => !graph.getNode(result.id))) {
    refuseReplacement(graph, results, placement, 'lost its replacement')
  }
  for (const result of results) graph.insertChildAt(result.id, parent.id, parent.childIds.length)
  return { ...placement, insertIndex: parent.childIds.indexOf(replaced.id) }
}

/** What a result reports once reconciling has given its layer the id `id`. */
function finishedResult(graph: SceneGraph, result: RenderResult, id: string): RenderResult {
  const node = graph.getNode(id)
  if (!node) return result
  return {
    ...omit(result, ['keepChildrenIds']),
    id,
    name: node.name,
    type: node.type,
    childIds: node.childIds
  }
}

/** Reconcile the rendered roots into `replaceId`, or delete them and throw if that is refused. */
function reconcileOrUndo(graph: SceneGraph, results: RenderResult[], replaceId: string) {
  const renderedIds = results.map((result) => result.id)
  try {
    return reconcileRenderedLayers(graph, [replaceId], renderedIds, results[0]?.keepChildrenIds)
  } catch (error) {
    for (const id of renderedIds) graph.deleteNode(id)
    throw error
  }
}

/**
 * Fold the rendered roots into the layer they replace, so it keeps its id and the layers written
 * with `keepChildren` keep their children. A render that cannot is undone and throws.
 */
function replaceWithRendered(
  graph: SceneGraph,
  results: RenderResult[],
  placement: RenderPlacement & { replaceId: string }
): RenderResult[] {
  const { ids } = reconcileOrUndo(graph, results, placement.replaceId)
  const finished = results.map((result) =>
    finishedResult(graph, result, ids.get(result.id) ?? result.id)
  )
  // The replaced layer stays where it was, after the roots rendered in front of it.
  if (placement.insertIndex !== undefined) {
    for (const [offset, result] of finished.entries()) {
      graph.insertChildAt(result.id, placement.parentId, placement.insertIndex + offset)
    }
  }
  return finished
}

/**
 * Complete hierarchy changes before layout so Fill/Hug and sibling positions use the final order.
 * Returns the results by the layers they end up as: a replaced layer keeps its id.
 */
export function finishRenderPlacement(
  graph: SceneGraph,
  results: RenderResult[],
  resolved: RenderPlacement,
  layout = true
): RenderResult[] {
  const placement = currentPlacement(graph, results, resolved)
  if (placement.insertIndex !== undefined) {
    for (const [offset, result] of results.entries()) {
      graph.insertChildAt(result.id, placement.parentId, placement.insertIndex + offset)
    }
  }
  const { replaceId } = placement
  let finished = results
  if (replaceId) {
    finished = replaceWithRendered(graph, results, { ...placement, replaceId })
  } else if (results[0]?.keepChildrenIds) {
    for (const result of results) graph.deleteNode(result.id)
    throw new Error(
      'keepChildren keeps the children of a layer the JSX replaces: render it with replace_id ' +
        'set to the layer it was read from.'
    )
  }
  if (layout)
    layoutAuthoredNodes(
      graph,
      finished.map((result) => result.id)
    )
  return finished
}

export interface AppliedRenderPlacement {
  parentId: string
  index: number
  indices: number[]
  replacedId?: string
}

type RenderPlacementRoot = Pick<SceneNode, 'id' | 'name' | 'type'>

/** Describe every additional rendered root with its final sibling index. */
export function renderPlacementSiblings(
  renderedRoots: readonly RenderPlacementRoot[],
  placement: AppliedRenderPlacement
) {
  return renderedRoots.slice(1).map((node, index) => ({
    id: node.id,
    name: node.name,
    type: node.type,
    index: placement.indices[index + 1]
  }))
}

function requireContainer(graph: SceneGraph, parentId: string): void {
  const parent = graph.getNode(parentId)
  if (!parent) throw new Error(`Render parent "${parentId}" not found`)
  if (!graph.isContainer(parentId)) {
    throw new Error(`Render parent "${parentId}" (${parent.type}) cannot contain children`)
  }
}

function validatedInsertIndex(insertIndex: number | undefined): number | undefined {
  if (insertIndex === undefined) return undefined
  if (!Number.isInteger(insertIndex) || insertIndex < 0) {
    throw new Error('insert_index must be a non-negative integer')
  }
  return insertIndex
}

/**
 * Apply the resolved sibling order to every rendered root as one contiguous
 * block. A replacement swaps one old root for the complete rendered block.
 */
export function applyRenderPlacement(
  graph: SceneGraph,
  renderedIds: string | readonly string[],
  placement: Pick<RenderPlacement, 'parentId' | 'insertIndex' | 'replaceId'>
): AppliedRenderPlacement {
  requireContainer(graph, placement.parentId)
  const ids = typeof renderedIds === 'string' ? [renderedIds] : [...renderedIds]
  if (ids.length === 0) throw new Error('Render produced no root nodes')
  if (new Set(ids).size !== ids.length) throw new Error('Rendered root ids must be unique')

  const parent = graph.getNode(placement.parentId)
  if (!parent) throw new Error(`Render parent "${placement.parentId}" not found`)
  for (const id of ids) {
    const node = graph.getNode(id)
    if (!node) throw new Error(`Rendered root "${id}" not found`)
    if (node.parentId !== placement.parentId || !parent.childIds.includes(id)) {
      throw new Error(`Rendered root "${id}" is not attached to parent "${placement.parentId}"`)
    }
  }

  if (placement.replaceId) {
    const target = graph.getNode(placement.replaceId)
    if (target?.parentId !== placement.parentId || !parent.childIds.includes(target.id)) {
      throw new Error(`Replace target "${placement.replaceId}" is no longer attached to its parent`)
    }
  }

  const rootIds = new Set(ids)
  const remainingCount = parent.childIds.filter(
    (id) => !rootIds.has(id) && id !== placement.replaceId
  ).length
  const currentFirstIndex = minOf(ids.map((id) => parent.childIds.indexOf(id)))
  const requestedIndex = validatedInsertIndex(placement.insertIndex) ?? currentFirstIndex
  const targetIndex = Math.min(requestedIndex, remainingCount)

  if (placement.replaceId) graph.deleteNode(placement.replaceId)
  ids.forEach((id, offset) => {
    graph.reorderChild(id, placement.parentId, targetIndex + offset)
  })

  const appliedParent = graph.getNode(placement.parentId)
  const indices = ids.map((id) => appliedParent?.childIds.indexOf(id) ?? -1)
  return {
    parentId: placement.parentId,
    index: indices[0] ?? -1,
    indices,
    ...(placement.replaceId ? { replacedId: placement.replaceId } : {})
  }
}
