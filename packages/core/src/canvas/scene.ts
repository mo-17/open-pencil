import type { Canvas } from '@open-pencil/canvaskit'
import { type SceneNode, type SceneGraph } from '@open-pencil/scene-graph'
import { asMaskShape, isVisibleMask } from '@open-pencil/scene-graph/masks'
import { type Mat3 } from '@open-pencil/scene-graph/matrix'
import { clipsChildren, isLayerContainer } from '@open-pencil/scene-graph/node-defaults'
import { shaderContentNode } from '@open-pencil/scene-graph/shaders'

import { projectedNode } from '#core/geometry'
import { modalHidesContent } from '#core/plugins/content/modal'
import { resolveTabsContent } from '#core/plugins/content/tabs'
import { tabsPreviewNode } from '#core/plugins/content/tabs/preview'
import { fontManager } from '#core/text/font/manager'

import { needsIsolatedBlendLayer } from './blend/modes'
import { withNodeLayer } from './blend/node-layer'
import { blurredContent, layerBlurFilter } from './blur/layer'
import { renderBooleanOperation } from './boolean'
import { drawGeneratedEffect } from './generated-effect'
import { heldBackByMotion, layerMotionOffset } from './layer-motion'
import { drawLayoutGrids } from './layout-grids'
import { renderMaskedChildIds } from './masks'
import { type SkiaRenderer, type RenderOverlays } from './renderer/skia'
import { subtreeVisualRectInParent, visibleLayerBlur } from './renderer/visual-bounds'
import { beginNodeBlurLayer, endNodeBlurLayer, nodeLayerBounds } from './scene/layers'
import {
  motionLayoutNode,
  motionVisual,
  motionNode,
  applyIntrinsicGeometryScale,
  subtreeHasMotionGeometry,
  motionBounds,
  hasNodeTransform,
  hasTransientNodeTransform
} from './scene/motion'
import { applyNodeTransforms, isCulled } from './scene/transforms'
import { renderLayerShadows } from './shadows/render'
import { stickyPlaceholderNode } from './text/placeholder'
export {
  renderSection,
  renderComponentSet,
  renderShape,
  renderShapeUncached,
  paintShapeContent
} from './scene/shapes'

import { withNoiseEffects } from './noise/render'
import { beginTexture, endTexture, visibleTexture } from './texture/render'
function sceneMotion(overlays: RenderOverlays, node: SceneNode) {
  const local = motionVisual(overlays, node.id)
  const slide = overlays.layerMotion?.get(node.id)
  if (!slide) return local
  const offset = layerMotionOffset(node, overlays)
  return {
    ...local,
    x: local.x + offset.x,
    y: local.y + offset.y,
    opacity: local.opacity * slide.opacity
  }
}

function renderNodeContent(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  node: SceneNode,
  overlays: RenderOverlays
): void {
  if (node.type === 'SECTION') {
    r.renderSection(canvas, node, graph)
  } else if (node.type === 'COMPONENT_SET' && !overlays.playing) {
    // A previewing canvas draws a set as a plain frame.
    r.renderComponentSet(canvas, node, graph)
  } else if (node.type === 'BOOLEAN_OPERATION') {
    renderBooleanOperation(r, canvas, node, graph)
  } else {
    r.renderShape(canvas, node, graph)
  }
}

function renderMaskNodeContent(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  node: SceneNode,
  overlays: RenderOverlays,
  absX: number,
  absY: number
): void {
  const authoredNode = node
  const nodeId = node.id
  if (fontManager.isNodeBlocked(graph, nodeId)) return
  node = motionLayoutNode(authoredNode, overlays)
  const visual = sceneMotion(overlays, authoredNode)
  const renderedNode = motionNode(node, visual)
  const opacity = Math.min(1, Math.max(0, renderedNode.opacity * visual.opacity))
  canvas.save()
  canvas.translate(node.x + visual.x, node.y + visual.y)
  const blur = visibleLayerBlur(renderedNode)
  const layered = opacity < 1 || blur !== undefined
  if (layered) {
    r.opacityPaint.setAlphaf(opacity)
    r.opacityPaint.setBlendMode(r.ck.BlendMode.SrcOver)
    const content = blurredContent(graph, renderedNode, overlays)
    r.opacityPaint.setImageFilter(
      blur ? layerBlurFilter(r, renderedNode, blur, overlays, content) : null
    )
    canvas.saveLayer(
      r.opacityPaint,
      subtreeHasMotionGeometry(graph, nodeId, overlays)
        ? null
        : nodeLayerBounds(r, graph, renderedNode, overlays.rotationPreview)
    )
    r.opacityPaint.setImageFilter(null)
  }
  applyNodeTransforms(r, canvas, renderedNode, nodeId, overlays, visual)
  applyIntrinsicGeometryScale(canvas, authoredNode, renderedNode)
  renderNodeContent(r, canvas, graph, asMaskShape(renderedNode), {})
  renderChildren(
    r,
    canvas,
    graph,
    renderedNode,
    overlays,
    absX + node.x + visual.x,
    absY + node.y + visual.y,
    true,
    true
  )
  if (layered) {
    canvas.restore()
    r.opacityPaint.setAlphaf(1)
  }
  canvas.restore()
}

function renderChildIds(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  childIds: string[],
  overlays: RenderOverlays,
  absX: number,
  absY: number,
  hasTransformedAncestor: boolean,
  hasTransientTransformedAncestor: boolean
): void {
  renderMaskedChildIds(
    r,
    canvas,
    childIds,
    (childId) => {
      const child = graph.getNode(childId)
      return child && isVisibleMask(child) ? child.maskType : null
    },
    (childId) =>
      r.renderNode(
        canvas,
        graph,
        childId,
        overlays,
        absX,
        absY,
        hasTransformedAncestor,
        hasTransientTransformedAncestor
      ),
    (childId) => {
      const child = graph.getNode(childId)
      if (child) renderMaskNodeContent(r, canvas, graph, child, overlays, absX, absY)
    },
    (childId) => {
      const child = graph.getNode(childId)
      if (!child) return null
      if (subtreeHasMotionGeometry(graph, child.id, overlays)) return motionBounds(child, overlays)
      return subtreeVisualRectInParent(r.renderedBounds, graph, child, overlays.rotationPreview)
    }
  )
}

function renderChildren(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  node: SceneNode,
  overlays: RenderOverlays,
  absX: number,
  absY: number,
  hasTransformedAncestor: boolean,
  hasTransientTransformedAncestor: boolean
): void {
  if (node.type === 'BOOLEAN_OPERATION') return
  if (modalHidesContent(node)) return
  const tabsContent = resolveTabsContent(graph, node)
  if (tabsContent) {
    const { body, activeChildId } = tabsContent
    if (!activeChildId || body.width <= 0 || body.height <= 0) return
    canvas.save()
    try {
      if (node.clipsContent) {
        r.clipNodeShape(canvas, node)
      }
      canvas.clipRect(
        r.ck.LTRBRect(body.x, body.y, body.x + body.width, body.y + body.height),
        r.ck.ClipOp.Intersect,
        true
      )
      renderChildIds(
        r,
        canvas,
        graph,
        [activeChildId],
        overlays,
        absX,
        absY,
        hasTransformedAncestor,
        hasTransientTransformedAncestor
      )
    } finally {
      canvas.restore()
    }
    return
  }
  if (clipsChildren(node) && node.childIds.length > 0) {
    canvas.save()
    r.clipNodeShape(canvas, node)
    renderChildIds(
      r,
      canvas,
      graph,
      node.childIds,
      overlays,
      absX,
      absY,
      hasTransformedAncestor,
      hasTransientTransformedAncestor
    )
    canvas.restore()
  } else {
    renderChildIds(
      r,
      canvas,
      graph,
      node.childIds,
      overlays,
      absX,
      absY,
      hasTransformedAncestor,
      hasTransientTransformedAncestor
    )
  }
}

export function renderNodeSelf(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  nodeId: string,
  overlays: RenderOverlays = {}
): void {
  const authoredNode = graph.getNode(nodeId)
  if (
    !authoredNode ||
    authoredNode.internalOnly ||
    !authoredNode.visible ||
    authoredNode.isMask ||
    fontManager.isNodeBlocked(graph, nodeId)
  ) {
    return
  }
  const node = shaderContentNode(
    graph,
    motionLayoutNode(tabsPreviewNode(authoredNode, overlays.tabsPreview), overlays)
  )
  const visual = sceneMotion(overlays, authoredNode)
  const renderedNode = motionNode(node, visual)
  canvas.save()
  canvas.translate(node.x + visual.x, node.y + visual.y)
  applyNodeTransforms(r, canvas, renderedNode, nodeId, overlays, visual)
  applyIntrinsicGeometryScale(canvas, authoredNode, renderedNode)
  renderNodeContent(r, canvas, graph, renderedNode, overlays)
  drawLayoutGrids(r, canvas, renderedNode)
  canvas.restore()
}

/**
 * Whether the canvas draws a node itself: not hidden, a mask, blocked on fonts, drawn live by
 * node-edit mode, left to a live island while the canvas previews, or not yet on its slide.
 */
function drawsNode(graph: SceneGraph, node: SceneNode, overlays: RenderOverlays): boolean {
  if (
    node.internalOnly ||
    !node.visible ||
    node.isMask ||
    fontManager.isNodeBlocked(graph, node.id)
  )
    return false
  return (
    overlays.nodeEditState?.nodeId !== node.id &&
    !overlays.playIslands?.has(node.id) &&
    !heldBackByMotion(node, overlays)
  )
}

export function renderNode(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  nodeId: string,
  overlays: RenderOverlays,
  parentAbsX = 0,
  parentAbsY = 0,
  parentFrame: Mat3 | boolean | null = null,
  hasTransientTransformedAncestor = false
): void {
  const hasTransformedAncestor = parentFrame !== null && parentFrame !== false
  const authoredNode = graph.getNode(nodeId)
  if (!authoredNode || !drawsNode(graph, authoredNode, overlays)) return
  const node = shaderContentNode(
    graph,
    motionLayoutNode(
      tabsPreviewNode(
        stickyPlaceholderNode(graph, authoredNode, r.stickyPlaceholder) ?? authoredNode,
        overlays.tabsPreview
      ),
      overlays
    )
  )

  r.drawCounts.nodes++

  const visual = sceneMotion(overlays, authoredNode)
  const renderedNode = motionNode(node, visual)
  const absX = parentAbsX + node.x + visual.x
  const absY = parentAbsY + node.y + visual.y

  if (
    isCulled(
      r,
      graph,
      renderedNode,
      absX,
      absY,
      visual,
      hasTransformedAncestor,
      hasTransientTransformedAncestor || subtreeHasMotionGeometry(graph, nodeId, overlays),
      overlays.rotationPreview
    )
  ) {
    r.drawCounts.culled++
    return
  }

  const entrySaves = canvas.save()
  try {
    canvas.translate(node.x + visual.x, node.y + visual.y)
    const draw = () => {
      const hasBlurLayer = beginNodeBlurLayer(r, canvas, graph, renderedNode, nodeId, overlays)
      try {
        applyNodeTransforms(r, canvas, renderedNode, nodeId, overlays, visual)
        applyIntrinsicGeometryScale(canvas, authoredNode, renderedNode)
        renderLayerShadows(r, canvas, graph, renderedNode, 'behind')
        const container = isLayerContainer(renderedNode)
        const texture = container ? visibleTexture(renderedNode) : undefined
        const drawContent = () => {
          const textureSaves = texture ? beginTexture(r, canvas, renderedNode, texture) : 0
          try {
            renderNodeContent(r, canvas, graph, renderedNode, overlays)
            drawLayoutGrids(r, canvas, renderedNode)
            renderChildren(
              r,
              canvas,
              graph,
              renderedNode,
              overlays,
              absX,
              absY,
              hasTransformedAncestor ||
                hasNodeTransform(projectedNode(renderedNode, overlays.rotationPreview)),
              hasTransientTransformedAncestor ||
                hasTransientNodeTransform(authoredNode, renderedNode, nodeId, overlays, visual)
            )
          } finally {
            endTexture(canvas, textureSaves)
          }
          renderLayerShadows(r, canvas, graph, renderedNode, 'front')
        }
        if (container) withNoiseEffects(r, canvas, renderedNode, graph, drawContent)
        else drawContent()
        drawGeneratedEffect(r, canvas, renderedNode, overlays)
      } finally {
        endNodeBlurLayer(r, canvas, hasBlurLayer)
      }
    }
    const opacity = Math.min(1, Math.max(0, renderedNode.opacity * visual.opacity))
    if (opacity < 1 || needsIsolatedBlendLayer(renderedNode.blendMode)) {
      const bounds = subtreeHasMotionGeometry(graph, nodeId, overlays)
        ? null
        : nodeLayerBounds(r, graph, renderedNode, overlays.rotationPreview)
      withNodeLayer(r, canvas, graph, renderedNode, opacity, bounds, draw)
    } else {
      draw()
    }
  } finally {
    canvas.restoreToCount(entrySaves)
  }
}

export { renderText } from './text/draw/text'
