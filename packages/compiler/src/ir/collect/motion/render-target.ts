import type { IRMotionRenderTarget } from '#compiler/ir/motion'

import { DEFAULT_SHADOW_COLOR } from '@open-pencil/core/constants'
import { motionVectorTopologyId } from '@open-pencil/motion'
import type { SceneNode } from '@open-pencil/scene-graph'
import { type MotionSpec, getMotionChannels } from '@open-pencil/scene-graph/motion'
import { vectorNetworkToSVGPaths } from '@open-pencil/scene-graph/vector-network'

export const CSS_PAINT_TYPES = new Set([
  'SOLID',
  'GRADIENT_LINEAR',
  'GRADIENT_RADIAL',
  'GRADIENT_ANGULAR',
  'GRADIENT_DIAMOND'
])

export function motionRenderTarget(
  node: SceneNode,
  kind: IRMotionRenderTarget['kind'],
  spec: MotionSpec
): IRMotionRenderTarget {
  const target: IRMotionRenderTarget = { kind }
  addMotionTargetPaints(target, node, spec)
  addMotionTargetEffects(target, node)
  addMotionTargetAdvanced(target, node, spec)
  return target
}

function addMotionTargetAdvanced(
  target: IRMotionRenderTarget,
  node: SceneNode,
  spec: MotionSpec
): void {
  if (spec.version !== 3) return
  const channels = getMotionChannels(spec.tracks.flatMap((track) => track.keyframes))
  if (channels.paints || channels.gradientStops) {
    target.fills = node.fills.map((fill) => ({
      type:
        fill.type === 'SOLID' ||
        fill.type === 'GRADIENT_LINEAR' ||
        fill.type === 'GRADIENT_RADIAL' ||
        fill.type === 'GRADIENT_ANGULAR' ||
        fill.type === 'GRADIENT_DIAMOND'
          ? fill.type
          : 'UNSUPPORTED',
      color: { ...fill.color },
      opacity: fill.opacity,
      visible: fill.visible,
      ...(fill.gradientStops
        ? {
            gradientStops: fill.gradientStops.map((stop) => ({
              position: stop.position,
              color: { ...stop.color }
            }))
          }
        : {}),
      ...(fill.gradientTransform ? { gradientTransform: { ...fill.gradientTransform } } : {})
    }))
    target.strokes = node.strokes.map((stroke) => ({
      color: { ...stroke.color },
      opacity: stroke.opacity,
      visible: stroke.visible,
      weight: stroke.weight
    }))
  }
  if (channels.effects) {
    target.effects = node.effects.flatMap((effect) =>
      effect.type === 'NOISE' || effect.type === 'TEXTURE'
        ? []
        : [
            {
              type: effect.type,
              color: { ...effect.color },
              x: effect.offset.x,
              y: effect.offset.y,
              radius: effect.radius,
              spread: effect.spread,
              visible: effect.visible
            }
          ]
    )
  }
  if (channels.cornerRadii) {
    target.cornerRadii = node.independentCorners
      ? {
          topLeft: node.topLeftRadius,
          topRight: node.topRightRadius,
          bottomRight: node.bottomRightRadius,
          bottomLeft: node.bottomLeftRadius
        }
      : {
          topLeft: node.cornerRadius,
          topRight: node.cornerRadius,
          bottomRight: node.cornerRadius,
          bottomLeft: node.cornerRadius
        }
  }
  if (channels.textReveal) target.text = node.text
  if (channels.fontAxes) {
    target.fontAxes = node.fontVariations.map((axis) => ({ tag: axis.axis, value: axis.value }))
  }
  if (channels.vectorMorph && node.vectorNetwork) {
    target.vectorMorph = {
      topologyId: motionVectorTopologyId(node) ?? '',
      pathCount: vectorNetworkToSVGPaths(node.vectorNetwork).length
    }
  }
}

function addMotionTargetPaints(
  target: IRMotionRenderTarget,
  node: SceneNode,
  spec: MotionSpec
): void {
  const channels = getMotionChannels(spec.tracks.flatMap((track) => track.keyframes))
  const needsFillPaint = channels.fillColor === true
  const needsStrokePaint = Boolean(channels.strokeColor || channels.strokeWidth || channels.trim)
  const visibleFills = node.fills.filter((candidate) => candidate.visible)
  const fill = node.fills.find((candidate) => candidate.visible && candidate.type === 'SOLID')
  const stroke = node.strokes.find((candidate) => candidate.visible)
  if (needsFillPaint && fill?.type === 'SOLID') {
    target.fillColor = { ...fill.color, a: fill.color.a * fill.opacity }
    target.fillOpacity = fill.opacity
    target.fillIndex = visibleFills.indexOf(fill)
  }
  if (needsStrokePaint && stroke) {
    target.strokeColor = { ...stroke.color, a: stroke.color.a * stroke.opacity }
    target.strokeOpacity = stroke.opacity
    target.strokeWidth = stroke.weight
  }
  if (isOutlineOnlyVectorStroke(node, target.kind, needsStrokePaint)) {
    target.vectorStrokeTarget = 'outline'
  }
}

function isOutlineOnlyVectorStroke(
  node: SceneNode,
  kind: IRMotionRenderTarget['kind'],
  needsStrokePaint: boolean
): boolean {
  return (
    needsStrokePaint &&
    kind === 'vector' &&
    node.type === 'VECTOR' &&
    node.strokeGeometry.length > 0 &&
    (node.vectorNetwork?.segments.length ?? 0) === 0
  )
}

function addMotionTargetEffects(target: IRMotionRenderTarget, node: SceneNode): void {
  const shadow = node.effects.find((effect) => effect.visible && effect.type === 'DROP_SHADOW')
  const blur = node.effects.find(
    (effect) =>
      effect.visible && (effect.type === 'LAYER_BLUR' || effect.type === 'FOREGROUND_BLUR')
  )
  target.shadowX = shadow?.offset.x ?? 0
  target.shadowY = shadow?.offset.y ?? 0
  target.shadowBlur = shadow?.radius ?? 0
  target.shadowSpread = shadow?.spread ?? 0
  target.shadowColor = { ...(shadow?.color ?? DEFAULT_SHADOW_COLOR) }
  if (blur) target.blur = blur.radius
  target.hasShadow = shadow !== undefined
}
