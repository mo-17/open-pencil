import type { IRMotion, IRMotionRenderTarget, IRMotionTrack } from '#compiler/ir/motion'
import type { IRWarning } from '#compiler/ir/types'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  type MotionChannels,
  type MotionSpec,
  type MotionTrack,
  getMotionChannels,
  validateMotionSpec
} from '@open-pencil/scene-graph/motion'

import { lowerIncompatibleAdvancedMotion, lowerUnsupportedVectorMotion } from './capabilities'
import {
  nodeOpacity,
  lowerKeyframe,
  lowerTrackTiming,
  lowerEasing,
  lowerTrackComposition
} from './keyframes'
import { motionRenderTarget } from './render-target'
import { lowerSampledPathTrack } from './sampled-path'

export type MotionLoweringCache = Map<string, IRMotion>

/** Validate and lower a node's canonical MotionSpec into framework-neutral IR. */
export function collectNodeMotion(
  node: SceneNode,
  warnings: IRWarning[],
  targetKind: IRMotionRenderTarget['kind'] = node.type === 'TEXT' ? 'text' : 'box',
  cache?: MotionLoweringCache
): IRMotion | undefined {
  if (node.motion === undefined) return undefined

  let result: ReturnType<typeof validateMotionSpec>
  try {
    result = validateMotionSpec(node.motion)
  } catch (error) {
    warnings.push({
      code: 'motion-invalid',
      message: error instanceof Error ? error.message : 'Motion validation failed',
      nodeId: node.id
    })
    return undefined
  }
  if (!result.success) {
    warnings.push({
      code: 'motion-invalid',
      message: result.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; '),
      nodeId: node.id
    })
    return undefined
  }

  if (
    targetKind === 'vector' &&
    node.type === 'BOOLEAN_OPERATION' &&
    node.fillGeometry.length === 0
  ) {
    warnings.push({
      code: 'motion-boolean-result-unavailable',
      message:
        'Motion is disabled for this BOOLEAN_OPERATION because no resolved fillGeometry is available for headless compilation',
      nodeId: node.id
    })
    return undefined
  }

  warnChannelConflicts(result.value, node, warnings)
  if (node.boundVariables.opacity && motionUsesChannel(result.value, 'opacity')) {
    warnings.push({
      code: 'motion-opacity-binding-static',
      message:
        'Motion opacity uses the node static opacity at compile time; the runtime design-token binding is not sampled during animation',
      nodeId: node.id
    })
  }
  const compatibleSpec = lowerIncompatibleAdvancedMotion(result.value, node, targetKind, warnings)
  const spec = lowerUnsupportedVectorMotion(compatibleSpec, node, targetKind, warnings)
  const opacity = nodeOpacity(node)
  const target = motionRenderTarget(node, targetKind, spec)
  const cacheKey = cache ? JSON.stringify([spec, opacity, node.rotation, target]) : undefined
  const cached = cacheKey ? cache?.get(cacheKey) : undefined
  if (cached) return cached
  const motion = lowerMotion(spec, opacity, node.rotation, target, node)
  if (cacheKey) cache?.set(cacheKey, motion)
  return motion
}

function lowerMotion(
  spec: MotionSpec,
  opacity: number,
  authoredRotation: number,
  target: IRMotionRenderTarget,
  sourceNode: SceneNode
): IRMotion {
  return {
    version: spec.version,
    tracks: spec.tracks.map((track, sourceIndex) =>
      lowerTrack(track, opacity, authoredRotation, target, spec.version, sourceIndex, sourceNode)
    ),
    reducedMotion: spec.reducedMotion ?? 'reduce',
    ...(spec.version >= 2 ? { target } : {}),
    ...(spec.version === 3 ? { authoredTransform: { opacity, rotate: authoredRotation } } : {})
  }
}

function lowerTrack(
  track: MotionTrack,
  opacity: number,
  authoredRotation: number,
  target: IRMotionRenderTarget,
  version: MotionSpec['version'],
  sourceIndex: number,
  sourceNode: SceneNode
): IRMotionTrack {
  const channels = getMotionChannels(track.keyframes)
  if (track.path && channels.path) {
    return lowerSampledPathTrack(
      track,
      channels,
      opacity,
      authoredRotation,
      target,
      version,
      sourceIndex,
      sourceNode
    )
  }
  return {
    id: track.id,
    trigger: track.trigger,
    keyframes: track.keyframes.map((keyframe) =>
      lowerKeyframe(keyframe, channels, opacity, authoredRotation, target, version, sourceNode)
    ),
    timing: lowerTrackTiming(track, lowerEasing(track.timing.easing ?? 'ease')),
    exit: track.exit ?? 'reset',
    ...(version === 3 ? { composition: lowerTrackComposition(track, sourceIndex) } : {}),
    ...(track.path && track.path.version !== 2
      ? {
          path: {
            points: track.path.points.map((point) => ({ ...point })),
            ...(track.path.autoRotate === undefined ? {} : { autoRotate: track.path.autoRotate })
          }
        }
      : {})
  }
}

type MotionChannel = keyof MotionChannels

function warnChannelConflicts(spec: MotionSpec, node: SceneNode, warnings: IRWarning[]): void {
  if (spec.version === 3) return
  const owners = new Map<MotionChannel, string[]>()
  for (const track of spec.tracks) {
    const channels = getMotionChannels(track.keyframes)
    for (const channel of Object.keys(channels) as MotionChannel[]) {
      if (!channels[channel]) continue
      const trackIds = owners.get(channel) ?? []
      trackIds.push(track.id)
      owners.set(channel, trackIds)
    }
  }
  for (const [channel, trackIds] of owners) {
    if (trackIds.length < 2) continue
    warnings.push({
      code: 'motion-channel-conflict',
      message: `Motion tracks ${trackIds.join(', ')} all write ${channel}; source order is preserved and the later track wins`,
      nodeId: node.id
    })
  }
}

function motionUsesChannel(spec: MotionSpec, channel: MotionChannel): boolean {
  return spec.tracks.some((track) => getMotionChannels(track.keyframes)[channel])
}
