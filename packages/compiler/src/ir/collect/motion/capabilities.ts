import type { IRMotionRenderTarget } from '#compiler/ir/motion'
import type { IRWarning } from '#compiler/ir/types'
import { compact } from 'es-toolkit'

import { inspectMotionAdvancedChannels, type MotionAdvancedChannel } from '@open-pencil/motion'
import type { SceneNode } from '@open-pencil/scene-graph'
import {
  type MotionChannels,
  type MotionKeyframe,
  type MotionSpec,
  getMotionChannels
} from '@open-pencil/scene-graph/motion'

import { CSS_PAINT_TYPES } from './render-target'

function collectAdvancedCapabilityWarnings(
  spec: MotionSpec,
  node: SceneNode,
  unsupported: Set<MotionAdvancedChannel>,
  warnings: IRWarning[]
): void {
  const seen = new Set<string>()
  for (const track of spec.tracks) {
    for (const keyframe of track.keyframes) {
      for (const found of inspectMotionAdvancedChannels(node, keyframe)) {
        unsupported.add(found.channel)
        const key = `${found.channel}:${found.code}:${found.path}`
        if (seen.has(key)) continue
        seen.add(key)
        warnings.push({
          code: 'motion-advanced-channel-incompatible',
          message: `${found.channel} is disabled: ${found.message} (${found.path})`,
          nodeId: node.id
        })
      }
    }
  }
}

function motionHasPaintTarget(
  spec: MotionSpec,
  predicate: (target: NonNullable<MotionKeyframe['paints']>[number]) => boolean
): boolean {
  return spec.tracks.some((track) =>
    track.keyframes.some((keyframe) => keyframe.paints?.some(predicate))
  )
}

function hasGeneratedBackgroundStack(node: SceneNode): boolean {
  return node.fills.some(
    (fill) => fill.visible && fill.opacity > 0 && !CSS_PAINT_TYPES.has(fill.type)
  )
}

function hasUnsupportedIndexedFill(spec: MotionSpec, node: SceneNode): boolean {
  return motionHasPaintTarget(
    spec,
    (target) => target.kind === 'fill' && !CSS_PAINT_TYPES.has(node.fills[target.index]?.type ?? '')
  )
}

function hasUnsupportedProjectedEffect(
  node: SceneNode,
  targetKind: IRMotionRenderTarget['kind']
): boolean {
  if (targetKind === 'box') return false
  return node.effects.some(
    (effect) =>
      effect.visible && (effect.type === 'INNER_SHADOW' || effect.type === 'BACKGROUND_BLUR')
  )
}

function requiresStaticBackground(channels: MotionChannels, node: SceneNode): boolean {
  return Boolean(channels.paints || channels.gradientStops) && hasGeneratedBackgroundStack(node)
}

function requiresStaticIndexedFill(
  channels: MotionChannels,
  spec: MotionSpec,
  node: SceneNode
): boolean {
  return Boolean(channels.paints) && hasUnsupportedIndexedFill(spec, node)
}

function requiresStaticVectorMorph(
  channels: MotionChannels,
  node: SceneNode,
  targetKind: IRMotionRenderTarget['kind']
): boolean {
  if (!channels.vectorMorph) return false
  return targetKind !== 'vector' || node.fillGeometry.length > 0 || node.strokeGeometry.length > 0
}

function requiresStaticVectorGradient(
  channels: MotionChannels,
  targetKind: IRMotionRenderTarget['kind']
): boolean {
  return Boolean(channels.gradientStops) && targetKind === 'vector'
}

function requiresStaticIndexedStroke(channels: MotionChannels, spec: MotionSpec): boolean {
  return (
    Boolean(channels.paints) &&
    motionHasPaintTarget(spec, (paint) => paint.kind === 'stroke' && paint.index !== 0)
  )
}

function requiresStaticTextPaint(
  channels: MotionChannels,
  spec: MotionSpec,
  targetKind: IRMotionRenderTarget['kind']
): boolean {
  if (!channels.paints || targetKind !== 'text') return false
  return motionHasPaintTarget(spec, (paint) => paint.kind === 'fill' && paint.index !== 0)
}

function requiresStaticEffect(
  channels: MotionChannels,
  node: SceneNode,
  targetKind: IRMotionRenderTarget['kind']
): boolean {
  return Boolean(channels.effects) && hasUnsupportedProjectedEffect(node, targetKind)
}

export function lowerIncompatibleAdvancedMotion(
  spec: MotionSpec,
  node: SceneNode,
  targetKind: IRMotionRenderTarget['kind'],
  warnings: IRWarning[]
): MotionSpec {
  if (spec.version !== 3) return spec
  const unsupported = new Set<MotionAdvancedChannel>()
  collectAdvancedCapabilityWarnings(spec, node, unsupported, warnings)
  const channels = getMotionChannels(spec.tracks.flatMap((track) => track.keyframes))
  if (requiresStaticBackground(channels, node)) {
    unsupported.add('paints')
    unsupported.add('gradientStops')
    warnings.push({
      code: 'motion-background-stack-static',
      message:
        'Structured paint motion cannot rebuild a generated background stack containing image/video/pattern/noise/custom layers; paints and gradient stops stay static',
      nodeId: node.id
    })
  }
  if (requiresStaticIndexedFill(channels, spec, node)) {
    unsupported.add('paints')
    warnings.push({
      code: 'motion-indexed-paint-static',
      message:
        'Indexed paint opacity on image/video/pattern/noise/custom fills cannot be isolated in generated CSS; indexed paints stay static',
      nodeId: node.id
    })
  }
  if (requiresStaticVectorMorph(channels, node, targetKind)) {
    unsupported.add('vectorMorph')
    warnings.push({
      code: 'motion-vector-morph-static',
      message:
        'vectorMorph requires a topology-owned inline SVG vector network without imported outline geometry; this target keeps authored geometry static',
      nodeId: node.id
    })
  }
  if (requiresStaticVectorGradient(channels, targetKind)) {
    unsupported.add('gradientStops')
    warnings.push({
      code: 'motion-vector-gradient-stops-static',
      message:
        'Indexed gradient-stop motion is not representable on generated inline SVG defs; this target keeps authored gradient stops static',
      nodeId: node.id
    })
  }
  if (requiresStaticIndexedStroke(channels, spec)) {
    unsupported.add('paints')
    warnings.push({
      code: 'motion-indexed-stroke-static',
      message:
        'Generated CSS/SVG exposes only the primary stroke resource; the requested indexed stroke motion stays static',
      nodeId: node.id
    })
  }
  if (requiresStaticTextPaint(channels, spec, targetKind)) {
    unsupported.add('paints')
    warnings.push({
      code: 'motion-text-paint-stack-static',
      message:
        'Generated text exposes only its primary fill; the requested indexed text paint motion stays static',
      nodeId: node.id
    })
  }
  if (requiresStaticEffect(channels, node, targetKind)) {
    unsupported.add('effects')
    warnings.push({
      code: 'motion-effect-projection-static',
      message:
        'Generated text/vector output cannot represent indexed inner-shadow or background-blur semantics; indexed effects stay static',
      nodeId: node.id
    })
  }
  if (node.isMask) {
    warnings.push({
      code: 'motion-mask-compile-unsupported',
      message:
        'Motion is retained on the generated mask element, but CSS mask grouping is unavailable; compiled output fails closed to normal-node rendering',
      nodeId: node.id
    })
  }
  if (unsupported.size === 0) return spec
  return {
    ...spec,
    tracks: spec.tracks.map((track) => ({
      ...track,
      keyframes: track.keyframes.map((keyframe) => stripAdvancedKeyframe(keyframe, unsupported))
    }))
  }
}

function stripAdvancedKeyframe(
  keyframe: MotionKeyframe,
  unsupported: ReadonlySet<MotionAdvancedChannel>
): MotionKeyframe {
  const {
    paints,
    gradientStops,
    effects,
    cornerRadii,
    textReveal,
    fontAxes,
    vectorMorph,
    ...rest
  } = keyframe
  return {
    ...rest,
    ...(!unsupported.has('paints') && paints ? { paints } : {}),
    ...(!unsupported.has('gradientStops') && gradientStops ? { gradientStops } : {}),
    ...(!unsupported.has('effects') && effects ? { effects } : {}),
    ...(!unsupported.has('cornerRadii') && cornerRadii ? { cornerRadii } : {}),
    ...(!unsupported.has('textReveal') && textReveal !== undefined ? { textReveal } : {}),
    ...(!unsupported.has('fontAxes') && fontAxes ? { fontAxes } : {}),
    ...(!unsupported.has('vectorMorph') && vectorMorph ? { vectorMorph } : {})
  }
}

export function lowerUnsupportedVectorMotion(
  spec: MotionSpec,
  node: SceneNode,
  targetKind: IRMotionRenderTarget['kind'],
  warnings: IRWarning[]
): MotionSpec {
  const lacksCenterline =
    targetKind === 'vector' &&
    node.type === 'VECTOR' &&
    (node.vectorNetwork?.segments.length ?? 0) === 0
  if (!lacksCenterline) return spec
  const supportsFillPaint = node.fillGeometry.length > 0
  const supportsStrokePaint = node.strokeGeometry.length > 0
  const channels = getMotionChannels(spec.tracks.flatMap((track) => track.keyframes))
  const unsupportedStroke = compact([
    channels.strokeWidth ? 'strokeWidth' : '',
    channels.trim ? 'trim' : ''
  ]).join(', ')
  const unsupportedPaint = compact([
    channels.fillColor && !supportsFillPaint ? 'fillColor' : '',
    channels.strokeColor && !supportsStrokePaint ? 'strokeColor' : ''
  ]).join(', ')
  if (!unsupportedStroke && !unsupportedPaint) return spec
  if (unsupportedStroke) {
    warnings.push({
      code: 'motion-vector-outline-static',
      message: `Motion ${unsupportedStroke} requires vector centerline geometry; this VECTOR keeps those channels static`,
      nodeId: node.id
    })
  }
  if (unsupportedPaint) {
    warnings.push({
      code: 'motion-vector-paint-static',
      message: `Motion ${unsupportedPaint} requires matching drawable vector geometry; this VECTOR keeps those channels static`,
      nodeId: node.id
    })
  }
  return {
    ...spec,
    tracks: spec.tracks.map((track) => ({
      ...track,
      keyframes: track.keyframes.map((keyframe) =>
        stripUnsupportedVectorKeyframe(keyframe, !supportsFillPaint, !supportsStrokePaint)
      )
    }))
  }
}

function stripUnsupportedVectorKeyframe(
  keyframe: MotionKeyframe,
  stripFillPaint: boolean,
  stripStrokePaint: boolean
): MotionKeyframe {
  const {
    strokeWidth: _strokeWidth,
    trimStart: _trimStart,
    trimEnd: _trimEnd,
    trimOffset: _trimOffset,
    ...withoutCenterline
  } = keyframe
  if (stripFillPaint && stripStrokePaint) {
    const { fillColor: _fillColor, strokeColor: _strokeColor, ...supported } = withoutCenterline
    return supported
  }
  if (stripFillPaint) {
    const { fillColor: _fillColor, ...supported } = withoutCenterline
    return supported
  }
  if (stripStrokePaint) {
    const { strokeColor: _strokeColor, ...supported } = withoutCenterline
    return supported
  }
  return withoutCenterline
}
