import type { SceneNode, VectorNetwork } from '@open-pencil/scene-graph'
import type {
  MotionEffectTarget,
  MotionGradientStopTarget,
  MotionPaintTarget,
  MotionSpec,
  MotionVectorMorph
} from '@open-pencil/scene-graph/motion'

import type {
  MotionAdvancedChannel,
  MotionAdvancedCapabilityCode,
  MotionAdvancedCapabilityIssue,
  MotionAdvancedValues,
  MotionNodeCapabilityIssue
} from '../advanced-channels'
import type { MotionVisualState } from '../types'

const BOX_CORNER_TYPES = new Set<SceneNode['type']>([
  'FRAME',
  'RECTANGLE',
  'ROUNDED_RECTANGLE',
  'COMPONENT',
  'INSTANCE',
  'SHAPE_WITH_TEXT',
  'INPUT',
  'BUTTON',
  'SELECT',
  'CHECKBOX',
  'FORM',
  'LIST',
  'RADIO',
  'TEXTAREA',
  'DATEPICKER',
  'SWITCH'
])

function issue(
  channel: MotionAdvancedChannel,
  code: MotionAdvancedCapabilityCode,
  path: string,
  message: string
): MotionAdvancedCapabilityIssue {
  return { channel, code, path, message }
}

export function itemAtNonNegativeIndex<T>(items: readonly T[], index: number): T | undefined {
  return Number.isInteger(index) && index >= 0 ? items.at(index) : undefined
}

function inspectPaintTarget(
  node: SceneNode,
  target: MotionPaintTarget,
  index: number
): MotionAdvancedCapabilityIssue | undefined {
  const path = `paints[${index}]`
  if (target.kind === 'fill') {
    const fill = itemAtNonNegativeIndex(node.fills, target.index)
    if (!fill) {
      return issue(
        'paints',
        'paint-index-out-of-range',
        `${path}.index`,
        'Fill index is unavailable'
      )
    }
    if (target.color && fill.type !== 'SOLID') {
      return issue(
        'paints',
        'paint-type-unsupported',
        `${path}.color`,
        'Indexed fill color requires a solid fill'
      )
    }
    return undefined
  }
  if (!itemAtNonNegativeIndex(node.strokes, target.index)) {
    return issue(
      'paints',
      'paint-index-out-of-range',
      `${path}.index`,
      'Stroke index is unavailable'
    )
  }
  return undefined
}

function inspectGradientStop(
  node: SceneNode,
  target: MotionGradientStopTarget,
  index: number
): MotionAdvancedCapabilityIssue | undefined {
  const path = `gradientStops[${index}]`
  if (target.kind !== 'fill') {
    return issue(
      'gradientStops',
      'paint-kind-unsupported',
      `${path}.kind`,
      'SceneGraph strokes do not carry gradient stops'
    )
  }
  const fill = itemAtNonNegativeIndex(node.fills, target.paintIndex)
  if (!fill) {
    return issue(
      'gradientStops',
      'paint-index-out-of-range',
      `${path}.paintIndex`,
      'Gradient fill index is unavailable'
    )
  }
  if (!fill.type.startsWith('GRADIENT') || !fill.gradientStops) {
    return issue(
      'gradientStops',
      'paint-type-unsupported',
      `${path}.paintIndex`,
      'Gradient-stop motion requires a gradient fill'
    )
  }
  if (!itemAtNonNegativeIndex(fill.gradientStops, target.stopIndex)) {
    return issue(
      'gradientStops',
      'gradient-stop-index-out-of-range',
      `${path}.stopIndex`,
      'Gradient stop index is unavailable'
    )
  }
  return undefined
}

function effectMatches(
  target: MotionEffectTarget,
  type: SceneNode['effects'][number]['type']
): boolean {
  return target.kind === 'blur'
    ? type === 'LAYER_BLUR' || type === 'BACKGROUND_BLUR' || type === 'FOREGROUND_BLUR'
    : type === 'DROP_SHADOW' || type === 'INNER_SHADOW'
}

function inspectEffectTarget(
  node: SceneNode,
  target: MotionEffectTarget,
  index: number
): MotionAdvancedCapabilityIssue | undefined {
  const path = `effects[${index}]`
  const effect = itemAtNonNegativeIndex(node.effects, target.index)
  if (!effect) {
    return issue(
      'effects',
      'effect-index-out-of-range',
      `${path}.index`,
      'Effect index is unavailable'
    )
  }
  if (!effectMatches(target, effect.type)) {
    return issue(
      'effects',
      'effect-type-mismatch',
      `${path}.kind`,
      `Effect ${target.index} is ${effect.type}, not ${target.kind}`
    )
  }
  return undefined
}

function topologyFingerprint(network: VectorNetwork): string {
  const segments = network.segments.map((segment) => `${segment.start}:${segment.end}`).join(',')
  const regions = network.regions
    .map(
      (region) => `${region.windingRule}:${region.loops.map((loop) => loop.join('.')).join('/')}`
    )
    .join(',')
  return `${network.vertices.length}|${segments}|${regions}`
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5
  let offset = 0
  while (offset < value.length) {
    hash = Math.imul(hash ^ value.charCodeAt(offset), 0x01000193)
    offset += 1
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** Stable, bounded identifier for the connectivity that vector-morph points are allowed to move. */
export function motionVectorTopologyId(node: SceneNode): string | undefined {
  const network = node.type === 'VECTOR' ? node.vectorNetwork : null
  if (!network || network.vertices.length === 0) return undefined
  return `vn1-${network.vertices.length}-${network.segments.length}-${network.regions.length}-${fnv1a(topologyFingerprint(network))}`
}

function inspectVectorMorph(
  node: SceneNode,
  morph: MotionVectorMorph
): MotionAdvancedCapabilityIssue | undefined {
  if (node.type !== 'VECTOR' || !node.vectorNetwork) {
    return issue(
      'vectorMorph',
      'node-type-unsupported',
      'vectorMorph',
      'Vector morph requires a VECTOR node with a vector network'
    )
  }
  const topologyId = motionVectorTopologyId(node)
  if (morph.topologyId !== topologyId) {
    return issue(
      'vectorMorph',
      'vector-topology-mismatch',
      'vectorMorph.topologyId',
      `Expected topology ${topologyId ?? 'unavailable'}`
    )
  }
  if (morph.points.length !== node.vectorNetwork.vertices.length) {
    return issue(
      'vectorMorph',
      'vector-point-count-mismatch',
      'vectorMorph.points',
      `Expected ${node.vectorNetwork.vertices.length} vector points`
    )
  }
  return undefined
}

/** Node-aware validation shared by Canvas, compiler, authoring UI, and tools. */
export function inspectMotionAdvancedChannels(
  node: SceneNode,
  values: MotionAdvancedValues | MotionVisualState
): MotionAdvancedCapabilityIssue[] {
  const issues: MotionAdvancedCapabilityIssue[] = []
  values.paints?.forEach((target, index) => {
    const found = inspectPaintTarget(node, target, index)
    if (found) issues.push(found)
  })
  values.gradientStops?.forEach((target, index) => {
    const found = inspectGradientStop(node, target, index)
    if (found) issues.push(found)
  })
  values.effects?.forEach((target, index) => {
    const found = inspectEffectTarget(node, target, index)
    if (found) issues.push(found)
  })
  if (values.cornerRadii && !BOX_CORNER_TYPES.has(node.type)) {
    issues.push(
      issue(
        'cornerRadii',
        'node-type-unsupported',
        'cornerRadii',
        'Independent corners require box geometry'
      )
    )
  }
  if (values.textReveal !== undefined && node.type !== 'TEXT') {
    issues.push(
      issue('textReveal', 'node-type-unsupported', 'textReveal', 'Text reveal requires a TEXT node')
    )
  }
  if (values.fontAxes && node.type !== 'TEXT') {
    issues.push(
      issue('fontAxes', 'node-type-unsupported', 'fontAxes', 'Font axes require a TEXT node')
    )
  }
  if (values.vectorMorph) {
    const found = inspectVectorMorph(node, values.vectorMorph)
    if (found) issues.push(found)
  }
  return issues
}

/** Validate every node-aware v3 channel before a complete MotionSpec is committed. */
export function inspectMotionNodeCapabilities(
  node: SceneNode,
  spec: MotionSpec
): MotionNodeCapabilityIssue[] {
  if (spec.version !== 3) return []
  return spec.tracks.flatMap((track) =>
    track.keyframes.flatMap((keyframe, keyframeIndex) =>
      inspectMotionAdvancedChannels(node, keyframe).map((found) => ({
        ...found,
        trackId: track.id,
        keyframeIndex,
        path: `${track.id}.keyframes[${keyframeIndex}].${found.path}`
      }))
    )
  )
}
