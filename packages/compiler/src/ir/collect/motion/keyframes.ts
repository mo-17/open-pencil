import type {
  IRMotionEasing,
  IRMotionKeyframe,
  IRMotionRenderTarget,
  IRMotionTrackComposition,
  IRMotionTrack
} from '#compiler/ir/motion'

import { DEFAULT_SHADOW_COLOR } from '@open-pencil/core/constants'
import type { SceneNode } from '@open-pencil/scene-graph'
import {
  type MotionEasing,
  type MotionChannels,
  type MotionKeyframe,
  type MotionSpec,
  type MotionTrack
} from '@open-pencil/scene-graph/motion'
import { vectorNetworkToSVGPaths } from '@open-pencil/scene-graph/vector-network'

export function lowerTrackComposition(
  track: MotionTrack,
  sourceIndex: number
): IRMotionTrackComposition {
  return {
    mode: track.composition?.mode ?? 'replace',
    weight: track.composition?.weight ?? 1,
    priority: track.composition?.priority ?? 0,
    sourceIndex
  }
}

export function lowerTrackTiming(
  track: MotionTrack,
  easing: IRMotionEasing
): IRMotionTrack['timing'] {
  return {
    durationMs: track.timing.durationMs,
    delayMs: track.timing.delayMs ?? 0,
    easing,
    iterations: track.timing.iterations ?? (track.trigger === 'loop' ? 'infinite' : 1),
    direction: track.timing.direction ?? 'normal',
    fill: track.timing.fill ?? 'both'
  }
}

export function lowerKeyframe(
  keyframe: MotionKeyframe,
  channels: MotionChannels,
  opacity: number,
  authoredRotation: number,
  target: IRMotionRenderTarget,
  version: MotionSpec['version'],
  sourceNode: SceneNode
): IRMotionKeyframe {
  return {
    offset: keyframe.offset,
    ...lowerTransformKeyframe(keyframe, channels, opacity, authoredRotation, version),
    ...lowerGeometryKeyframe(keyframe, channels),
    ...lowerPaintKeyframe(keyframe, channels, target),
    ...lowerEffectKeyframe(keyframe, channels, target),
    ...lowerPathLayoutKeyframe(keyframe, channels),
    ...lowerAdvancedKeyframe(keyframe, sourceNode),
    ...(keyframe.easing ? { easing: lowerEasing(keyframe.easing) } : {})
  }
}

function lowerAdvancedKeyframe(
  keyframe: MotionKeyframe,
  sourceNode: SceneNode
): Partial<IRMotionKeyframe> {
  const result: Partial<IRMotionKeyframe> = {}
  if (keyframe.paints) {
    result.paints = keyframe.paints.map((target) => ({
      ...target,
      ...(target.color ? { color: { ...target.color } } : {})
    }))
  }
  if (keyframe.gradientStops) {
    result.gradientStops = keyframe.gradientStops.map((target) => ({
      ...target,
      color: { ...target.color }
    }))
  }
  if (keyframe.effects) {
    result.effects = keyframe.effects.map((target) =>
      target.kind === 'shadow' ? { ...target, color: { ...target.color } } : { ...target }
    )
  }
  if (keyframe.cornerRadii) result.cornerRadii = { ...keyframe.cornerRadii }
  if (keyframe.textReveal !== undefined) result.textReveal = keyframe.textReveal
  if (keyframe.fontAxes) result.fontAxes = keyframe.fontAxes.map((axis) => ({ ...axis }))
  if (keyframe.vectorMorph && sourceNode.vectorNetwork) {
    const network = {
      ...sourceNode.vectorNetwork,
      vertices: sourceNode.vectorNetwork.vertices.map((vertex, index) => ({
        ...vertex,
        ...keyframe.vectorMorph?.points[index]
      }))
    }
    result.vectorMorph = {
      topologyId: keyframe.vectorMorph.topologyId,
      points: keyframe.vectorMorph.points.map((point) => ({ ...point })),
      paths: vectorNetworkToSVGPaths(network)
    }
  }
  return result
}

function lowerTransformKeyframe(
  keyframe: MotionKeyframe,
  channels: MotionChannels,
  opacity: number,
  authoredRotation: number,
  version: MotionSpec['version']
): Partial<IRMotionKeyframe> {
  const result: Partial<IRMotionKeyframe> = {}
  if (channels.opacity) {
    result.opacity = version === 3 ? (keyframe.opacity ?? 1) : opacity * (keyframe.opacity ?? 1)
  }
  if (channels.translate) {
    result.x = keyframe.x ?? 0
    result.y = keyframe.y ?? 0
  }
  if (channels.scale) {
    result.scaleX = keyframe.scaleX ?? 1
    result.scaleY = keyframe.scaleY ?? 1
  }
  if (channels.rotate) {
    result.rotate =
      version === 3 ? (keyframe.rotate ?? 0) : authoredRotation + (keyframe.rotate ?? 0)
  }
  if (channels.origin) {
    result.originX = keyframe.originX ?? 0.5
    result.originY = keyframe.originY ?? 0.5
  }
  return result
}

function lowerGeometryKeyframe(
  keyframe: MotionKeyframe,
  channels: MotionChannels
): Partial<IRMotionKeyframe> {
  const result: Partial<IRMotionKeyframe> = {}
  if (channels.width) result.width = keyframe.width
  if (channels.height) result.height = keyframe.height
  if (channels.cornerRadius) result.cornerRadius = keyframe.cornerRadius
  return result
}

function lowerPaintKeyframe(
  keyframe: MotionKeyframe,
  channels: MotionChannels,
  target: IRMotionRenderTarget
): Partial<IRMotionKeyframe> {
  const result: Partial<IRMotionKeyframe> = {}
  if (channels.fillColor && keyframe.fillColor && target.fillOpacity !== undefined) {
    result.fillColor = {
      ...keyframe.fillColor,
      a: keyframe.fillColor.a * target.fillOpacity
    }
  }
  if (channels.strokeColor && keyframe.strokeColor && target.strokeOpacity !== undefined) {
    result.strokeColor = {
      ...keyframe.strokeColor,
      a: keyframe.strokeColor.a * target.strokeOpacity
    }
  }
  if (channels.strokeWidth) result.strokeWidth = keyframe.strokeWidth
  return result
}

function lowerEffectKeyframe(
  keyframe: MotionKeyframe,
  channels: MotionChannels,
  target: IRMotionRenderTarget
): Partial<IRMotionKeyframe> {
  const result: Partial<IRMotionKeyframe> = {}
  if (shouldLowerBlur(channels, target)) {
    result.blur = keyframe.blur ?? target.blur ?? 0
  }
  if (shouldLowerShadow(channels, target)) {
    result.shadowX = keyframe.shadowX ?? target.shadowX ?? 0
    result.shadowY = keyframe.shadowY ?? target.shadowY ?? 0
    result.shadowBlur = keyframe.shadowBlur ?? target.shadowBlur ?? 0
    result.shadowSpread = keyframe.shadowSpread ?? target.shadowSpread ?? 0
    result.shadowColor = {
      ...(keyframe.shadowColor ?? target.shadowColor ?? DEFAULT_SHADOW_COLOR)
    }
  }
  return result
}

function shouldLowerBlur(channels: MotionChannels, target: IRMotionRenderTarget): boolean {
  return Boolean(
    channels.blur || (target.kind === 'vector' && channels.shadow && target.blur !== undefined)
  )
}

function shouldLowerShadow(channels: MotionChannels, target: IRMotionRenderTarget): boolean {
  return Boolean(
    channels.shadow || (target.kind === 'vector' && channels.blur && target.hasShadow === true)
  )
}

function lowerPathLayoutKeyframe(
  keyframe: MotionKeyframe,
  channels: MotionChannels
): Partial<IRMotionKeyframe> {
  const result: Partial<IRMotionKeyframe> = {}
  if (channels.path) result.pathProgress = keyframe.pathProgress
  if (channels.trim) {
    if (keyframe.trimStart !== undefined) result.trimStart = keyframe.trimStart
    if (keyframe.trimEnd !== undefined) result.trimEnd = keyframe.trimEnd
    if (keyframe.trimOffset !== undefined) result.trimOffset = keyframe.trimOffset
  }
  if (channels.gap) result.gap = keyframe.gap
  if (channels.rowGap) result.rowGap = keyframe.rowGap
  if (channels.columnGap) result.columnGap = keyframe.columnGap
  if (channels.padding) {
    if (keyframe.paddingTop !== undefined) result.paddingTop = keyframe.paddingTop
    if (keyframe.paddingRight !== undefined) result.paddingRight = keyframe.paddingRight
    if (keyframe.paddingBottom !== undefined) result.paddingBottom = keyframe.paddingBottom
    if (keyframe.paddingLeft !== undefined) result.paddingLeft = keyframe.paddingLeft
  }
  return result
}

export function lowerEasing(easing: MotionEasing): IRMotionEasing {
  return typeof easing === 'string' ? easing : { ...easing }
}

export function nodeOpacity(node: SceneNode): number {
  const opacity =
    typeof node.opacity === 'number' && Number.isFinite(node.opacity) ? node.opacity : 1
  return Math.min(1, Math.max(0, opacity))
}
