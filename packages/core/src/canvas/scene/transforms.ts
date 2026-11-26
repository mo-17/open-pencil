import type { Canvas } from '@open-pencil/canvaskit'
import { type MotionVisualState } from '@open-pencil/motion'
import { type SceneNode, type SceneGraph } from '@open-pencil/scene-graph'
import Matrix from '@open-pencil/scene-graph/matrix'

import { type SkiaRenderer, type RenderOverlays } from '#core/canvas/renderer/skia'
import { mapLayerBounds } from '#core/canvas/renderer/visual-bounds'
import { hasOverflowPathTextPaint } from '#core/canvas/text/draw/text'
import { createSceneGeometry, nodeOrientationMatrix } from '#core/geometry'

import { hasMotionScaleOrRotation } from './motion'

export function isCulled(
  r: SkiaRenderer,
  graph: SceneGraph,
  node: SceneNode,
  absX: number,
  absY: number,
  visual: MotionVisualState,
  hasTransformedAncestor: boolean,
  hasTransientTransformedAncestor: boolean,
  preview?: RenderOverlays['rotationPreview']
): boolean {
  if (hasOverflowPathTextPaint(node)) return false

  // The bounds describe authored paint. Keep active transform previews visible.
  if (hasTransientTransformedAncestor || hasMotionScaleOrRotation(visual)) return false
  const projection =
    hasTransformedAncestor && (visual.x !== 0 || visual.y !== 0)
      ? { ...node, x: node.x + visual.x, y: node.y + visual.y }
      : node
  const world = hasTransformedAncestor
    ? createSceneGeometry(graph, preview).worldMatrix(projection)
    : Matrix.multiply(Matrix.translated(absX, absY), nodeOrientationMatrix(node, preview))
  const bounds = mapLayerBounds(world, r.renderedBounds.ownAxes(graph, node, preview))
  const viewport = r.worldViewport
  return (
    bounds.minX > viewport.x + viewport.w ||
    bounds.minY > viewport.y + viewport.h ||
    bounds.maxX < viewport.x ||
    bounds.maxY < viewport.y
  )
}

export function applyNodeTransforms(
  _r: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode,
  _nodeId: string,
  overlays: RenderOverlays,
  visual: MotionVisualState
): void {
  canvas.concat(nodeOrientationMatrix(node, overlays.rotationPreview))

  const originX = node.width * (visual.originX ?? 0.5)
  const originY = node.height * (visual.originY ?? 0.5)
  if (visual.rotate !== 0) {
    canvas.rotate(visual.rotate, originX, originY)
  }
  if (visual.scaleX !== 1 || visual.scaleY !== 1) {
    canvas.translate(originX, originY)
    canvas.scale(visual.scaleX, visual.scaleY)
    canvas.translate(-originX, -originY)
  }
}
