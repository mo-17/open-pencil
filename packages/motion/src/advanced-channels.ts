import type { SceneNode } from '@open-pencil/scene-graph'
import type {
  MotionEffectTarget,
  MotionFontAxisTarget,
  MotionGradientStopTarget,
  MotionKeyframe,
  MotionPaintTarget
} from '@open-pencil/scene-graph/motion'

import {
  motionVectorTopologyId,
  inspectMotionAdvancedChannels
} from './advanced-channels/inspection'
export {
  motionVectorTopologyId,
  inspectMotionAdvancedChannels,
  inspectMotionNodeCapabilities
} from './advanced-channels/inspection'
export { projectMotionAdvancedChannels } from './advanced-channels/projection'

export type MotionAdvancedChannel =
  | 'paints'
  | 'gradientStops'
  | 'effects'
  | 'cornerRadii'
  | 'textReveal'
  | 'fontAxes'
  | 'vectorMorph'

export type MotionAdvancedCapabilityCode =
  | 'paint-index-out-of-range'
  | 'paint-kind-unsupported'
  | 'paint-type-unsupported'
  | 'gradient-stop-index-out-of-range'
  | 'effect-index-out-of-range'
  | 'effect-type-mismatch'
  | 'node-type-unsupported'
  | 'vector-topology-mismatch'
  | 'vector-point-count-mismatch'

export interface MotionAdvancedCapabilityIssue {
  readonly channel: MotionAdvancedChannel
  readonly code: MotionAdvancedCapabilityCode
  readonly path: string
  readonly message: string
}

export interface MotionNodeCapabilityIssue extends MotionAdvancedCapabilityIssue {
  readonly trackId: string
  readonly keyframeIndex: number
}

export type MotionAdvancedValues = Pick<
  MotionKeyframe,
  'paints' | 'gradientStops' | 'effects' | 'cornerRadii' | 'textReveal' | 'fontAxes' | 'vectorMorph'
>

export interface MotionAdvancedProjectionResult {
  readonly node: SceneNode
  readonly issues: readonly MotionAdvancedCapabilityIssue[]
  readonly applied: boolean
}

export interface MotionAdvancedChannelTemplate {
  readonly channel: MotionAdvancedChannel
  readonly supported: boolean
  readonly reason?: string
  /** One topology-safe value suitable for enabling the channel on every keyframe. */
  readonly value?: MotionAdvancedValues[MotionAdvancedChannel]
  /** Every node-owned indexed target that can be appended without inventing resources. */
  readonly targets?: readonly unknown[]
}

function paintTemplates(node: SceneNode): MotionPaintTarget[] {
  return [
    ...node.fills.map((fill, index): MotionPaintTarget => ({
      kind: 'fill',
      index,
      ...(fill.type === 'SOLID' ? { color: { ...fill.color } } : {}),
      opacity: fill.opacity
    })),
    ...node.strokes.map((stroke, index): MotionPaintTarget => ({
      kind: 'stroke',
      index,
      color: { ...stroke.color },
      opacity: stroke.opacity
    }))
  ]
}

function gradientStopTemplates(node: SceneNode): MotionGradientStopTarget[] {
  return node.fills.flatMap((fill, paintIndex) =>
    (fill.gradientStops ?? []).map((stop, stopIndex): MotionGradientStopTarget => ({
      kind: 'fill',
      paintIndex,
      stopIndex,
      position: stop.position,
      color: { ...stop.color }
    }))
  )
}

function effectTemplates(node: SceneNode): MotionEffectTarget[] {
  return node.effects.map((effect, index) => {
    if (
      effect.type === 'LAYER_BLUR' ||
      effect.type === 'BACKGROUND_BLUR' ||
      effect.type === 'FOREGROUND_BLUR'
    ) {
      return { kind: 'blur', index, radius: effect.radius }
    }
    return {
      kind: 'shadow',
      index,
      x: effect.offset.x,
      y: effect.offset.y,
      blur: effect.radius,
      spread: effect.spread,
      color: { ...effect.color }
    }
  })
}

function channelTemplateValues(
  node: SceneNode,
  channel: MotionAdvancedChannel
): { value?: MotionAdvancedValues[MotionAdvancedChannel]; targets?: readonly unknown[] } {
  if (channel === 'paints') {
    const targets = paintTemplates(node)
    return targets.length > 0 ? { value: [targets[0]], targets } : {}
  }
  if (channel === 'gradientStops') {
    const targets = gradientStopTemplates(node)
    return targets.length > 0 ? { value: [targets[0]], targets } : {}
  }
  if (channel === 'effects') {
    const targets = effectTemplates(node)
    return targets.length > 0 ? { value: [targets[0]], targets } : {}
  }
  if (channel === 'cornerRadii') {
    const uniform = {
      topLeft: node.cornerRadius,
      topRight: node.cornerRadius,
      bottomRight: node.cornerRadius,
      bottomLeft: node.cornerRadius
    }
    return {
      value: node.independentCorners
        ? {
            topLeft: node.topLeftRadius,
            topRight: node.topRightRadius,
            bottomRight: node.bottomRightRadius,
            bottomLeft: node.bottomLeftRadius
          }
        : uniform
    }
  }
  if (channel === 'textReveal') return { value: 1 }
  if (channel === 'fontAxes') {
    const targets: MotionFontAxisTarget[] = node.fontVariations.map((axis) => ({
      tag: axis.axis,
      value: axis.value
    }))
    return targets.length > 0 ? { value: [targets[0]], targets } : {}
  }
  const topologyId = motionVectorTopologyId(node)
  return topologyId && node.vectorNetwork
    ? {
        value: {
          topologyId,
          points: node.vectorNetwork.vertices.map(({ x, y }) => ({ x, y }))
        }
      }
    : {}
}

/** Build AI/UI templates directly from the same node-aware validator used by projection. */
export function motionAdvancedChannelTemplate(
  node: SceneNode,
  channel: MotionAdvancedChannel
): MotionAdvancedChannelTemplate {
  const { value, targets } = channelTemplateValues(node, channel)
  if (value === undefined) {
    return {
      channel,
      supported: false,
      reason: `No node-owned ${channel} target is available`
    }
  }
  const issues = inspectMotionAdvancedChannels(node, { [channel]: value })
  return issues.length > 0
    ? {
        channel,
        supported: false,
        reason: issues.map((found) => found.message).join('; ')
      }
    : { channel, supported: true, value, ...(targets ? { targets } : {}) }
}

export function motionAdvancedChannelTemplates(node: SceneNode): MotionAdvancedChannelTemplate[] {
  return (
    [
      'paints',
      'gradientStops',
      'effects',
      'cornerRadii',
      'textReveal',
      'fontAxes',
      'vectorMorph'
    ] as const
  ).map((channel) => motionAdvancedChannelTemplate(node, channel))
}
