import type { Canvas } from '@open-pencil/canvaskit'
import { type MotionVisualState } from '@open-pencil/motion'
import { type SceneNode, type SceneGraph } from '@open-pencil/scene-graph'
import { intersectVisualBounds, type VisualBounds } from '@open-pencil/scene-graph/geometry'
import Matrix from '@open-pencil/scene-graph/matrix'

import { needsIsolatedBlendLayer, setPaintBlendMode } from '#core/canvas/blend/modes'
import { blurredContent, layerBlurFilter } from '#core/canvas/blur/layer'
import { type SkiaRenderer, type RenderOverlays } from '#core/canvas/renderer/skia'
import { mapLayerBounds, visibleLayerBlur } from '#core/canvas/renderer/visual-bounds'
import { createSceneGeometry, nodeOrientationMatrix } from '#core/geometry'
import { drawnLayerBlurReach, mapVisualBounds } from '#core/geometry/render-bounds'

import { subtreeHasMotionGeometry } from './motion'

/**
 * The viewport in the axes a node's layers open in, `world` without its `orientation`, grown by
 * `padding` so ink blurred in from past it stays.
 */
function viewportLayerBounds(
  r: SkiaRenderer,
  graph: SceneGraph,
  node: SceneNode,
  padding: number,
  preview?: RenderOverlays['rotationPreview']
): VisualBounds | null {
  if (!r.boundEffectLayersToViewport) return null
  const orientation = nodeOrientationMatrix(node, preview)
  const world = createSceneGeometry(graph, preview).worldMatrix(node)
  const inverseOrientation = Matrix.invert(orientation)
  const layerWorld = inverseOrientation ? Matrix.multiply(world, inverseOrientation) : world
  const inverse = Matrix.invert(layerWorld)
  if (!inverse) return null
  const viewport = r.worldViewport
  const bounds = mapVisualBounds(inverse, {
    minX: viewport.x,
    minY: viewport.y,
    maxX: viewport.x + viewport.w,
    maxY: viewport.y + viewport.h
  })
  return {
    minX: bounds.minX - padding,
    minY: bounds.minY - padding,
    maxX: bounds.maxX + padding,
    maxY: bounds.maxY + padding
  }
}

const NOTHING: VisualBounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 }

/**
 * The bounds every layer a node opens shares: what its subtree puts on screen, cut to the
 * viewport when the renderer bounds layers to it. The layers open after the node's x/y
 * translation and before its rotation and flips, so the subtree is measured through its
 * orientation matrix, and the viewport through the world matrix without it.
 */
export function nodeLayerBounds(
  r: SkiaRenderer,
  graph: SceneGraph,
  node: SceneNode,
  preview: RenderOverlays['rotationPreview']
): Float32Array {
  const orientation = nodeOrientationMatrix(node, preview)
  const subtree = mapLayerBounds(orientation, r.renderedBounds.ownAxes(graph, node, preview))
  if (!r.boundEffectLayersToViewport) {
    return r.ck.LTRBRect(subtree.minX, subtree.minY, subtree.maxX, subtree.maxY)
  }
  const viewport = viewportLayerBounds(r, graph, node, drawnLayerBlurReach(node), preview)
  const bounds = viewport ? (intersectVisualBounds(viewport, subtree) ?? NOTHING) : subtree
  return r.ck.LTRBRect(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY)
}

export function beginNodeOpacityLayer(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  node: SceneNode,
  nodeId: string,
  overlays: RenderOverlays,
  visual: MotionVisualState
): boolean {
  const effectiveOpacity = Math.min(1, Math.max(0, node.opacity * visual.opacity))
  const needsLayer = effectiveOpacity < 1 || needsIsolatedBlendLayer(node.blendMode)
  if (!needsLayer) return false

  // Only this subtree can invalidate the authored compositing bounds. Motion elsewhere
  // on the canvas must not turn every isolated layer into an unbounded saveLayer.
  const layerBounds = subtreeHasMotionGeometry(graph, nodeId, overlays)
    ? null
    : nodeLayerBounds(r, graph, node, overlays.rotationPreview)
  r.opacityPaint.setAlphaf(effectiveOpacity)
  setPaintBlendMode(r, r.opacityPaint, node.blendMode)
  canvas.saveLayer(r.opacityPaint, layerBounds)
  return true
}

export function endNodeOpacityLayer(r: SkiaRenderer, canvas: Canvas, active: boolean): void {
  if (!active) return
  canvas.restore()
  r.opacityPaint.setAlphaf(1)
  r.opacityPaint.setBlendMode(r.ck.BlendMode.SrcOver)
}

export function beginNodeBlurLayer(
  r: SkiaRenderer,
  canvas: Canvas,
  graph: SceneGraph,
  node: SceneNode,
  nodeId: string,
  overlays: RenderOverlays
): boolean {
  const layerBlur = visibleLayerBlur(node)
  if (!layerBlur || layerBlur.radius <= 0) return false

  r.effectLayerPaint.setImageFilter(null)
  r.effectLayerPaint.setColorFilter(null)
  r.effectLayerPaint.setBlendMode(r.ck.BlendMode.SrcOver)
  const content = blurredContent(graph, node, overlays)
  r.effectLayerPaint.setImageFilter(layerBlurFilter(r, node, layerBlur, overlays, content))
  const blurBounds = subtreeHasMotionGeometry(graph, nodeId, overlays)
    ? null
    : nodeLayerBounds(r, graph, node, overlays.rotationPreview)
  canvas.saveLayer(r.effectLayerPaint, blurBounds)
  return true
}

export function endNodeBlurLayer(r: SkiaRenderer, canvas: Canvas, active: boolean): void {
  if (!active) return
  canvas.restore()
  r.effectLayerPaint.setImageFilter(null)
  r.effectLayerPaint.setColorFilter(null)
  r.effectLayerPaint.setBlendMode(r.ck.BlendMode.SrcOver)
}
