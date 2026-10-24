import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'

import type { TreeNode } from './tree'

/** Inline `<svg>` content: markup, parsed shape elements, or both, with the element's props. */
export interface SVGSource {
  body: string
  elements: TreeNode[]
  props: Record<string, unknown>
}

/** Where to put artwork and how to size and color it. */
export interface ArtworkPlacement {
  parentId: string
  size: number
  color: Color
  overrides: Partial<SceneNode>
}

/**
 * Engine work the renderer delegates. `Artwork` is whatever the engine uses to describe
 * vector paths; the renderer only passes it from `icon`/`svg` to `createArtwork`.
 */
export interface DesignJSXServices<Artwork> {
  /** A named icon such as `lucide:heart` at `size`, or null when it does not exist. */
  icon(name: string, size: number, signal?: AbortSignal): Promise<Artwork | null>
  /** Inline SVG scaled to `size`, or null when it has no supported shapes. */
  svg(source: SVGSource, size: number): Artwork | null
  /** Vector nodes for the artwork, created under the placement's parent. */
  createArtwork(graph: SceneGraph, artwork: Artwork, placement: ArtworkPlacement): SceneNode
  /** Lay out the graph once rendered nodes are in place. */
  layout(graph: SceneGraph, rootIds: readonly string[], signal?: AbortSignal): void | Promise<void>
  /** Host metadata preflight; complete before any graph mutation. */
  validateTree?(tree: TreeNode, signal?: AbortSignal): void | Promise<void>
  /** Host-owned node metadata, such as validated lowcode interactive properties. */
  prepareNodeProps?(tree: TreeNode): {
    props: Partial<SceneNode>
    warnings?: string[]
  }
}
