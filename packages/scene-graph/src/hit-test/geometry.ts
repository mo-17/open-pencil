import { getWorldMatrix } from '../coordinate'
import type { SceneGraph } from '../graph'
import Matrix from '../matrix'
import { clipsChildren } from '../node-defaults'
import type { Rect } from '../primitives'
import type { SceneNode } from '../types'

/** Host-owned presentation supplies input boundaries without changing authored paints or visibility. */
export interface HitTestOptions {
  /** Optional view boundary: ancestors outside it do not clip or hide this scope. */
  rootId?: string
  includeChild?: (parent: SceneNode, child: SceneNode) => boolean
  childClip?: (parent: SceneNode) => Rect | null
  /** Renderer-owned content can make an unpainted container pickable within its node bounds. */
  hasOwnContent?: (node: SceneNode) => boolean
}

function hasTransformedAncestor(
  node: SceneNode,
  graph: SceneGraph,
  cache: Map<string, boolean>
): boolean {
  const cached = cache.get(node.id)
  if (cached !== undefined) return cached
  const parent = node.parentId ? graph.getNode(node.parentId) : undefined
  const transformed =
    node.rotation !== 0 ||
    node.flipX ||
    node.flipY ||
    (parent ? hasTransformedAncestor(parent, graph, cache) : false)
  cache.set(node.id, transformed)
  return transformed
}

/** Whether the point lies in the node's box, grown by `pad` canvas units on every side. */
export function containsPoint(
  px: number,
  py: number,
  node: SceneNode,
  graph: SceneGraph,
  transformCache: Map<string, boolean>,
  padOrBounds: number | Rect = 0
): boolean {
  const bounds =
    typeof padOrBounds === 'number'
      ? {
          x: -padOrBounds,
          y: -padOrBounds,
          width: node.width + padOrBounds * 2,
          height: node.height + padOrBounds * 2
        }
      : padOrBounds
  if (!hasTransformedAncestor(node, graph, transformCache)) {
    const absolute = graph.getAbsolutePosition(node.id)
    return (
      px >= absolute.x + bounds.x &&
      px <= absolute.x + bounds.x + bounds.width &&
      py >= absolute.y + bounds.y &&
      py <= absolute.y + bounds.y + bounds.height
    )
  }

  const m = getWorldMatrix(node, graph)

  const inv = Matrix.invert(m)
  if (!inv) return false

  const [localX, localY] = Matrix.mapPoints(inv, [px, py])
  return (
    localX >= bounds.x &&
    localX <= bounds.x + bounds.width &&
    localY >= bounds.y &&
    localY <= bounds.y + bounds.height
  )
}

export function childrenContainPoint(
  graph: SceneGraph,
  px: number,
  py: number,
  parent: SceneNode,
  transformCache: Map<string, boolean>,
  options?: HitTestOptions
): boolean {
  if (clipsChildren(parent) && !containsPoint(px, py, parent, graph, transformCache)) return false
  const clip = options?.childClip?.(parent)
  return (
    !clip ||
    (clip.width > 0 &&
      clip.height > 0 &&
      containsPoint(px, py, parent, graph, transformCache, clip))
  )
}

export function scopeIncludesPoint(
  graph: SceneGraph,
  px: number,
  py: number,
  scopeId: string,
  transformCache: Map<string, boolean>,
  options?: HitTestOptions
): boolean {
  let node = graph.getNode(scopeId)
  while (node) {
    if (!node.visible || node.internalOnly) return false
    if (node.id === options?.rootId) return true
    const parent = node.parentId ? graph.getNode(node.parentId) : undefined
    if (!parent) return options?.rootId === undefined
    if (
      options?.includeChild?.(parent, node) === false ||
      !childrenContainPoint(graph, px, py, parent, transformCache, options)
    )
      return false
    node = parent
  }
  return false
}
