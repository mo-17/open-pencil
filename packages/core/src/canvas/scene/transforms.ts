import type { Canvas } from '@open-pencil/canvaskit'
import { type MotionVisualState } from '@open-pencil/motion'
import { type SceneNode, type SceneGraph } from '@open-pencil/scene-graph'
import { clipsChildren } from '@open-pencil/scene-graph/node-defaults'

import { type SkiaRenderer, type RenderOverlays } from '#core/canvas/renderer'
import { hasOverflowPathTextPaint } from '#core/canvas/text/render'
import { createSceneGeometry, nodeOrientationMatrix } from '#core/geometry'

import { hasMotionScaleOrRotation } from './motion'

/**
 * The frame a node's children are placed in, composed on the way down: null while every ancestor
 * is an unrotated, unflipped translation, which `absX`/`absY` carry more cheaply; from the first
 * transformed layer on, its world matrix, so no node below it walks to the root to find its own.
 */

export function isCulled(
  r: SkiaRenderer,
  graph: SceneGraph,
  node: SceneNode,
  absX: number,
  absY: number,
  visual: MotionVisualState,
  effectiveRotation: number,
  hasTransformedAncestor: boolean,
  hasTransientTransformedAncestor: boolean,
  preview?: RenderOverlays['rotationPreview']
): boolean {
  const canCull = node.childIds.length === 0 || clipsChildren(node)
  if (!canCull || hasOverflowPathTextPaint(node)) return false

  const vp = r.worldViewport
  // The authored world matrix cannot represent ancestor Motion/preview transforms. Culling is an
  // optimization, so retain correctness by drawing the subtree while such a transform is active.
  if (hasTransientTransformedAncestor) return false
  if (hasTransformedAncestor) {
    if (hasMotionScaleOrRotation(visual) || effectiveRotation !== node.rotation) return false
    const transformedNode =
      visual.x === 0 && visual.y === 0
        ? node
        : { ...node, x: node.x + visual.x, y: node.y + visual.y }
    const bounds = createSceneGeometry(graph, preview).bounds(transformedNode)
    return isRectOutsideViewport(vp, bounds.x, bounds.y, bounds.width, bounds.height)
  }
  const bw = node.width * Math.abs(visual.scaleX)
  const bh = node.height * Math.abs(visual.scaleY)
  const scaledX = absX + (node.width - bw) / 2
  const scaledY = absY + (node.height - bh) / 2
  if (effectiveRotation + visual.rotate !== 0) {
    const diag = Math.hypot(bw, bh)
    const cx = absX + node.width / 2
    const cy = absY + node.height / 2
    return isRectOutsideViewport(vp, cx - diag / 2, cy - diag / 2, diag, diag)
  }
  return isRectOutsideViewport(vp, scaledX, scaledY, bw, bh)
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

function isRectOutsideViewport(
  viewport: SkiaRenderer['worldViewport'],
  x: number,
  y: number,
  width: number,
  height: number
): boolean {
  return (
    x > viewport.x + viewport.w ||
    y > viewport.y + viewport.h ||
    x + width < viewport.x ||
    y + height < viewport.y
  )
}
