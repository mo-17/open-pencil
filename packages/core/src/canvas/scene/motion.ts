import type { Canvas } from '@open-pencil/canvaskit'
import {
  MOTION_VISUAL_IDENTITY,
  type MotionVisualState,
  projectMotionAdvancedChannels
} from '@open-pencil/motion'
import { type SceneNode, type SceneGraph } from '@open-pencil/scene-graph'
import { cubicPoint, polygonVertices } from '@open-pencil/scene-graph/geometry'
import type { Rect } from '@open-pencil/scene-graph/primitives'

import { motionProjectionFlags } from '#core/canvas/motion-projection'
import { type RenderOverlays } from '#core/canvas/renderer/skia'
import { DEFAULT_SHADOW_COLOR, TRANSPARENT } from '#core/constants'
import { isLineSegment, segmentToAbsolute } from '#core/vector/curve-math'

export function hasNodeTransform(node: SceneNode): boolean {
  return node.rotation !== 0 || node.flipX || node.flipY
}

export function motionVisual(overlays: RenderOverlays, nodeId: string): MotionVisualState {
  return overlays.motionVisualStates?.get(nodeId) ?? MOTION_VISUAL_IDENTITY
}

export function motionLayoutNode(node: SceneNode, overlays: RenderOverlays): SceneNode {
  const layout = overlays.motionLayoutNodes?.get(node.id)
  return layout ? { ...node, ...layout } : node
}

function hasMotionGeometry(visual: MotionVisualState): boolean {
  return (
    visual.x !== 0 ||
    visual.y !== 0 ||
    visual.scaleX !== 1 ||
    visual.scaleY !== 1 ||
    visual.rotate !== 0 ||
    visual.width !== undefined ||
    visual.height !== undefined ||
    visual.pathProgress !== undefined ||
    visual.trimStart !== undefined ||
    visual.trimEnd !== undefined
  )
}

export function hasMotionScaleOrRotation(visual: MotionVisualState): boolean {
  return visual.scaleX !== 1 || visual.scaleY !== 1 || visual.rotate !== 0
}

export function subtreeHasMotionGeometry(
  graph: SceneGraph,
  nodeId: string,
  overlays: RenderOverlays
): boolean {
  const states = overlays.motionVisualStates
  if (!states || states.size === 0) return false
  for (const [targetId, visual] of states) {
    if (!hasMotionGeometry(visual)) continue
    let current = graph.getNode(targetId)
    while (current) {
      if (current.id === nodeId) return true
      current = current.parentId ? graph.getNode(current.parentId) : undefined
    }
  }
  return false
}

export function effectiveNodeRotation(
  node: SceneNode,
  nodeId: string,
  overlays: RenderOverlays
): number {
  return overlays.rotationPreview?.nodeId === nodeId
    ? overlays.rotationPreview.angle
    : node.rotation
}

export function hasTransientNodeTransform(
  authoredNode: SceneNode,
  renderedNode: SceneNode,
  nodeId: string,
  overlays: RenderOverlays,
  visual: MotionVisualState
): boolean {
  const previewRotation = overlays.rotationPreview?.nodeId === nodeId
  return (
    hasMotionScaleOrRotation(visual) ||
    (previewRotation && overlays.rotationPreview?.angle !== authoredNode.rotation) ||
    (hasNodeTransform(renderedNode) &&
      (renderedNode.width !== authoredNode.width || renderedNode.height !== authoredNode.height))
  )
}

function replaceFirstSolidFill(
  fills: SceneNode['fills'],
  color: NonNullable<MotionVisualState['fillColor']>
): SceneNode['fills'] {
  let replaced = false
  return fills.map((fill) => {
    if (replaced || !fill.visible || fill.type !== 'SOLID') return fill
    replaced = true
    return { ...fill, color: { ...color } }
  })
}

function replaceFirstVisibleStroke(
  strokes: SceneNode['strokes'],
  visual: MotionVisualState
): SceneNode['strokes'] {
  let replaced = false
  return strokes.map((stroke) => {
    if (replaced || !stroke.visible) return stroke
    replaced = true
    return {
      ...stroke,
      ...(visual.strokeColor ? { color: { ...visual.strokeColor } } : {}),
      ...(visual.strokeWidth !== undefined ? { weight: visual.strokeWidth } : {})
    }
  })
}

function vectorLength(node: SceneNode): number {
  if (node.type === 'STAR' || node.type === 'POLYGON') {
    const points = polygonVertices(node)
    let length = 0
    for (let index = 0; index < points.length; index++) {
      const from = points[index]
      const to = points[(index + 1) % points.length]
      length += Math.hypot(to.x - from.x, to.y - from.y)
    }
    return Math.max(1, length)
  }
  if (!node.vectorNetwork) return Math.max(1, Math.hypot(node.width, node.height))
  let length = 0
  for (let index = 0; index < node.vectorNetwork.segments.length; index++) {
    const segment = node.vectorNetwork.segments[index]
    const curve = segmentToAbsolute(node.vectorNetwork, index)
    if (isLineSegment(segment)) {
      length += Math.hypot(curve.p3.x - curve.p0.x, curve.p3.y - curve.p0.y)
      continue
    }
    // A fixed, bounded subdivision keeps preview cost deterministic while
    // avoiding the severe chord-length error on curved vector segments.
    let previous = curve.p0
    for (let sample = 1; sample <= 24; sample++) {
      const point = cubicPoint(curve.p0, curve.cp1, curve.cp2, curve.p3, sample / 24)
      length += Math.hypot(point.x - previous.x, point.y - previous.y)
      previous = point
    }
  }
  return Math.max(1, length)
}

function trimProjection(
  node: SceneNode,
  visual: MotionVisualState
): {
  pattern?: number[]
  phase?: number
  hide?: boolean
  normalized?: { visibleFraction: number; phase: number }
} {
  if (visual.trimStart === undefined && visual.trimEnd === undefined) return {}
  const start = Math.min(1, Math.max(0, visual.trimStart ?? 0))
  const end = Math.min(1, Math.max(start, visual.trimEnd ?? 1))
  const total = vectorLength(node)
  const visibleFraction = end - start
  const phase = (((start + (visual.trimOffset ?? 0)) % 1) + 1) % 1
  // Once a trim channel is authored it owns dash visibility for the whole
  // track. A full interval is therefore a solid revealed stroke (matching the
  // compiler's normalized `1 0` SVG dash), not a return to authored dashes.
  if (visibleFraction >= 1 - 1e-6) {
    return { pattern: [], normalized: { visibleFraction: 1, phase } }
  }
  if (visibleFraction <= 1e-6) return { hide: true }
  const visible = visibleFraction * total
  return {
    pattern: [visible, total - visible],
    phase: -phase * total,
    normalized: { visibleFraction, phase }
  }
}

function applyMotionBlur(effects: SceneNode['effects'], visual: MotionVisualState): void {
  if (visual.blur === undefined) return
  const index = effects.findIndex(
    (effect) => effect.type === 'LAYER_BLUR' || effect.type === 'FOREGROUND_BLUR'
  )
  if (index !== -1) {
    effects[index] = { ...effects[index], radius: visual.blur, visible: true }
  } else if (visual.blur > 0) {
    effects.push({
      type: 'LAYER_BLUR',
      color: { ...TRANSPARENT },
      offset: { x: 0, y: 0 },
      radius: visual.blur,
      spread: 0,
      visible: true
    })
  }
}

function applyMotionShadow(effects: SceneNode['effects'], visual: MotionVisualState): void {
  if (
    visual.shadowX === undefined &&
    visual.shadowY === undefined &&
    visual.shadowBlur === undefined &&
    visual.shadowSpread === undefined &&
    !visual.shadowColor
  ) {
    return
  }
  const index = effects.findIndex((effect) => effect.type === 'DROP_SHADOW')
  const authored = index === -1 ? undefined : effects[index]
  const shadow = {
    type: 'DROP_SHADOW' as const,
    color: {
      ...valueOr(visual.shadowColor, valueOr(authored?.color, DEFAULT_SHADOW_COLOR))
    },
    offset: {
      x: valueOr(visual.shadowX, valueOr(authored?.offset.x, 0)),
      y: valueOr(visual.shadowY, valueOr(authored?.offset.y, 0))
    },
    radius: valueOr(visual.shadowBlur, valueOr(authored?.radius, 0)),
    spread: valueOr(visual.shadowSpread, valueOr(authored?.spread, 0)),
    visible: true,
    ...motionShadowExtras(authored)
  }
  if (index !== -1) effects[index] = shadow
  else effects.push(shadow)
}

function motionShadowExtras(authored: SceneNode['effects'][number] | undefined) {
  return {
    ...(authored?.blendMode ? { blendMode: authored.blendMode } : {}),
    ...(authored?.showShadowBehindNode === undefined
      ? {}
      : { showShadowBehindNode: authored.showShadowBehindNode })
  }
}

function motionEffects(node: SceneNode, visual: MotionVisualState): SceneNode['effects'] {
  const effects = node.effects.map((effect) => ({
    ...effect,
    color: { ...effect.color },
    offset: { ...effect.offset }
  }))
  applyMotionBlur(effects, visual)
  applyMotionShadow(effects, visual)
  return effects
}

function valueOr<T>(value: T | undefined, fallback: T): T {
  return value === undefined ? fallback : value
}

function motionCornerOverrides(visual: MotionVisualState) {
  if (visual.cornerRadius === undefined) return {}
  return {
    independentCorners: false,
    topLeftRadius: visual.cornerRadius,
    topRightRadius: visual.cornerRadius,
    bottomRightRadius: visual.cornerRadius,
    bottomLeftRadius: visual.cornerRadius
  }
}

function motionStrokes(node: SceneNode, visual: MotionVisualState): SceneNode['strokes'] {
  const trim = trimProjection(node, visual)
  const pattern = trim.pattern
  if (!visual.strokeColor && visual.strokeWidth === undefined && !pattern && !trim.hide) {
    return node.strokes
  }
  let strokes = node.strokes
  if (trim.hide) {
    strokes = node.strokes.map((stroke) => (stroke.visible ? { ...stroke, opacity: 0 } : stroke))
  } else if (pattern) {
    strokes = node.strokes.map((stroke) =>
      stroke.visible ? { ...stroke, dashPattern: [...pattern] } : stroke
    )
  }
  return replaceFirstVisibleStroke(strokes, visual)
}

function motionMainAxisGap(node: SceneNode, visual: MotionVisualState): number {
  const directional = node.layoutMode === 'HORIZONTAL' ? visual.columnGap : visual.rowGap
  return valueOr(directional, valueOr(visual.gap, node.itemSpacing))
}

function motionCounterAxisGap(node: SceneNode, visual: MotionVisualState): number | null {
  const directional = node.layoutMode === 'HORIZONTAL' ? visual.rowGap : visual.columnGap
  return valueOr(directional, valueOr(visual.gap, node.counterAxisSpacing))
}

export function motionNode(node: SceneNode, visual: MotionVisualState): SceneNode {
  if (node.type === 'VECTOR' && (node.vectorNetwork?.segments.length ?? 0) === 0) {
    const {
      strokeWidth: _strokeWidth,
      trimStart: _trimStart,
      trimEnd: _trimEnd,
      trimOffset: _trimOffset,
      ...supportedVisual
    } = visual
    visual = supportedVisual
    if (node.fillGeometry.length === 0) {
      const { fillColor: _fillColor, ...fillSupportedVisual } = visual
      visual = fillSupportedVisual
    }
    if (node.strokeGeometry.length === 0) {
      const { strokeColor: _strokeColor, ...strokeSupportedVisual } = visual
      visual = strokeSupportedVisual
    }
  }
  const hasV2 = Object.keys(visual).some(
    (key) =>
      !['x', 'y', 'scaleX', 'scaleY', 'rotate', 'opacity', 'originX', 'originY'].includes(key)
  )
  if (!hasV2 && visual.originX === undefined && visual.originY === undefined) return node
  const trim = trimProjection(node, visual)
  const projectedNode: SceneNode = {
    ...node,
    ...motionProjectionFlags(
      trim.phase,
      visual.strokeWidth !== undefined || trim.normalized !== undefined || trim.hide === true,
      trim.normalized
    ),
    width: valueOr(visual.width, node.width),
    height: valueOr(visual.height, node.height),
    cornerRadius: valueOr(visual.cornerRadius, node.cornerRadius),
    ...motionCornerOverrides(visual),
    fills: visual.fillColor ? replaceFirstSolidFill(node.fills, visual.fillColor) : node.fills,
    strokes: motionStrokes(node, visual),
    effects: motionEffects(node, visual),
    itemSpacing: motionMainAxisGap(node, visual),
    counterAxisSpacing: motionCounterAxisGap(node, visual),
    paddingTop: valueOr(visual.paddingTop, node.paddingTop),
    paddingRight: valueOr(visual.paddingRight, node.paddingRight),
    paddingBottom: valueOr(visual.paddingBottom, node.paddingBottom),
    paddingLeft: valueOr(visual.paddingLeft, node.paddingLeft)
  }
  return projectMotionAdvancedChannels(projectedNode, visual).node
}

export function applyIntrinsicGeometryScale(
  canvas: Canvas,
  authoredNode: SceneNode,
  renderedNode: SceneNode
): void {
  if (authoredNode.type !== 'VECTOR' && authoredNode.type !== 'BOOLEAN_OPERATION') return
  const scaleX = authoredNode.width === 0 ? 1 : renderedNode.width / authoredNode.width
  const scaleY = authoredNode.height === 0 ? 1 : renderedNode.height / authoredNode.height
  // Layout-derived FILL/stretch dimensions are just as visual as dimensions
  // authored directly on the animated child. Comparing the projected node to
  // the source covers both routes without mutating intrinsic path geometry.
  if (scaleX === 1 && scaleY === 1) return
  canvas.scale(scaleX, scaleY)
}

export function motionBounds(node: SceneNode, overlays: RenderOverlays): Rect {
  node = motionLayoutNode(node, overlays)
  const visual = motionVisual(overlays, node.id)
  const renderedNode = motionNode(node, visual)
  const width = renderedNode.width * Math.abs(visual.scaleX)
  const height = renderedNode.height * Math.abs(visual.scaleY)
  const centerX = node.x + visual.x + renderedNode.width / 2
  const centerY = node.y + visual.y + renderedNode.height / 2
  if (node.rotation + visual.rotate !== 0) {
    const diagonal = Math.hypot(width, height)
    return {
      x: centerX - diagonal / 2,
      y: centerY - diagonal / 2,
      width: diagonal,
      height: diagonal
    }
  }
  return { x: centerX - width / 2, y: centerY - height / 2, width, height }
}
