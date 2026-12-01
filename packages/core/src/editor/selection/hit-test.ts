import type { SceneNode } from '@open-pencil/scene-graph'
import { hitTestFrame } from '@open-pencil/scene-graph/hit-test'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { LAYER_HIT_PAD } from '#core/constants'
import type { EditorContext } from '#core/editor/types'
import { canvasRootId, resolveEditorProfile, stagedSlide } from '#core/editor/views'
import { createSceneGeometry } from '#core/geometry/scene'

import { createSelectionPresentation, isPresentedNode } from './presentation'

export function createSelectionHitTestActions(
  ctx: EditorContext,
  select: (ids: string[], additive?: boolean) => void,
  clearSelection: () => void,
  enterContainerOf: (nodeId: string) => void
) {
  function queryAtPoint(
    cx: number,
    cy: number,
    deep: boolean,
    scopeId: string,
    presentation = createSelectionPresentation(
      ctx.graph,
      ctx.state.contentEdit?.rootId,
      ctx.state.tabsPreview
    ),
    locked = false
  ): SceneNode | null {
    const pad = LAYER_HIT_PAD / ctx.state.zoom
    if (ctx.state.enteredContainerId && !ctx.graph.getNode(ctx.state.enteredContainerId)) {
      ctx.state.enteredContainerId = null
    }
    const hit = deep
      ? ctx.graph.hitTestDeep(cx, cy, scopeId, pad, presentation)
      : ctx.graph.hitTestSelectable(cx, cy, scopeId, ctx.state.selectedIds, {
          ...presentation,
          pad,
          framesOpen: resolveEditorProfile(ctx.state).framesOpen,
          enteredId: ctx.state.enteredContainerId,
          locked
        })
    if (hit || scopeId !== ctx.state.contentEdit?.rootId) return hit
    const root = ctx.graph.getNode(scopeId)
    if (!root || !isPresentedNode(ctx.graph, root, presentation)) return null
    const local = createSceneGeometry(ctx.graph).toLocal(root, {
      x: cx,
      y: cy
    })
    return local && local.x >= 0 && local.y >= 0 && local.x <= root.width && local.y <= root.height
      ? root
      : null
  }

  function hitTestPageAtPoint(cx: number, cy: number, deep = true): SceneNode | null {
    return queryAtPoint(cx, cy, deep, canvasRootId(ctx.graph, ctx.state))
  }

  function hitTestAtPoint(
    cx: number,
    cy: number,
    deep = false,
    explicitScopeId?: string
  ): SceneNode | null {
    const renderer = ctx.getRenderer()
    if (!renderer) return null
    const presentation = createSelectionPresentation(
      ctx.graph,
      ctx.state.contentEdit?.rootId,
      ctx.state.tabsPreview
    )
    const scopeId = explicitScopeId ?? ctx.state.contentEdit?.rootId ?? ctx.state.enteredContainerId
    if (scopeId) {
      const scopeNode = ctx.graph.getNode(scopeId)
      if (!scopeNode || !isPresentedNode(ctx.graph, scopeNode, presentation)) {
        if (explicitScopeId) return null
        ctx.state.enteredContainerId = ctx.state.contentEdit?.rootId ?? null
      } else {
        return queryAtPoint(cx, cy, deep, scopeId, presentation)
      }
    }
    return queryAtPoint(
      cx,
      cy,
      deep,
      canvasRootId(ctx.graph, ctx.state),
      presentation
    )
  }

  function hitTestFrameAtPoint(cx: number, cy: number, excludeIds = ctx.state.selectedIds) {
    return hitTestFrame(
      ctx.graph,
      cx,
      cy,
      excludeIds,
      canvasRootId(ctx.graph, ctx.state),
      createSelectionPresentation(ctx.graph, ctx.state.contentEdit?.rootId, ctx.state.tabsPreview)
    )
  }

  function getCanvasSelectionChildren(parentId: string): SceneNode[] {
    const presentation = createSelectionPresentation(
      ctx.graph,
      ctx.state.contentEdit?.rootId,
      ctx.state.tabsPreview
    )
    const parent = ctx.graph.getNode(parentId)
    if (!parent || !isPresentedNode(ctx.graph, parent, presentation)) return []
    return ctx.graph
      .getChildren(parentId)
      .filter((child) => isPresentedNode(ctx.graph, child, presentation))
  }

  /**
   * A name drawn on a pane's overlay canvas, in draw order: a component's label, then a section
   * title, then a frame title. A right-click hits a locked layer's name as it hits its body.
   */
  function labelAt(renderer: SkiaRenderer, cx: number, cy: number): SceneNode | null {
    // A slide on the stage hides every name around it, as the canvas draws none there.
    if (stagedSlide(ctx.graph, ctx.state)) return null
    const preview = ctx.state.rotationPreview
    const graph = ctx.graph
    const filter = { locked: true }
    if (typeof renderer.hitTestComponentLabel === 'function') {
      const component = renderer.hitTestComponentLabel(graph, cx, cy, preview, filter)
      if (component) return component
    }
    if (typeof renderer.hitTestSectionTitle === 'function') {
      const section = renderer.hitTestSectionTitle(graph, cx, cy, preview, filter)
      if (section) return section
    }
    return typeof renderer.hitTestFrameTitle === 'function'
      ? renderer.hitTestFrameTitle(graph, cx, cy, preview, filter)
      : null
  }

  /**
   * Selects what a right-click is over, as Figma does: the layer a click would select, a locked
   * one included, or else the frame or section whose empty area is under the point, which a click
   * leaves for a marquee. A name above a frame, section, or component is part of that layer, read
   * from `renderer` (the pane's overlay canvas; the editor's current canvas when omitted). The
   * entered container follows the selection, as it does after a press. Returns the layer it hit.
   * `keepSelectionOnMiss` leaves the selection alone when nothing is hit, as the Comment tool's
   * right-click does in Figma.
   */
  function selectAtPoint(
    cx: number,
    cy: number,
    renderer?: SkiaRenderer | null,
    { keepSelectionOnMiss = false }: { keepSelectionOnMiss?: boolean } = {}
  ): SceneNode | null {
    // Each pane hit-tests names with its own page, zoom, viewport, and label cache.
    const labels = renderer === undefined ? ctx.getRenderer() : renderer
    const hit =
      (labels ? labelAt(labels, cx, cy) : null) ??
      queryAtPoint(
        cx,
        cy,
        false,
        canvasRootId(ctx.graph, ctx.state),
        undefined,
        true
      ) ??
      ctx.graph.hitTestOpenContainer(
        cx,
        cy,
        canvasRootId(ctx.graph, ctx.state)
      )
    if (hit) {
      if (!ctx.state.selectedIds.has(hit.id)) {
        select([hit.id])
        enterContainerOf(hit.id)
      }
    } else if (!keepSelectionOnMiss) {
      clearSelection()
    }
    return hit
  }

  return {
    hitTestAtPoint,
    hitTestPageAtPoint,
    hitTestFrameAtPoint,
    getCanvasSelectionChildren,
    selectAtPoint
  }
}
