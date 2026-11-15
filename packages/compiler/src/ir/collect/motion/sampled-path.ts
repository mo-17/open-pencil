import type { IRMotionRenderTarget, IRMotionTrack } from '#compiler/ir/motion'

import {
  motionPathBoundaryProgresses,
  prepareMotionSamplingPlan,
  samplePreparedMotionPlan,
  type MotionVisualState
} from '@open-pencil/motion'
import type { SceneNode } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'
import {
  type MotionChannels,
  type MotionKeyframe,
  type MotionSpec,
  type MotionTrack
} from '@open-pencil/scene-graph/motion'

import { lowerKeyframe, lowerTrackTiming, lowerTrackComposition } from './keyframes'

export function lowerSampledPathTrack(
  track: MotionTrack,
  channels: MotionChannels,
  opacity: number,
  authoredRotation: number,
  target: IRMotionRenderTarget,
  version: MotionSpec['version'],
  sourceIndex: number,
  sourceNode: SceneNode
): IRMotionTrack {
  const durationMs = track.timing.durationMs
  const normalizedTrack: MotionTrack = {
    ...track,
    timing: {
      ...track.timing,
      delayMs: 0,
      iterations: 1,
      direction: 'normal',
      fill: 'both'
    }
  }
  const plan = prepareMotionSamplingPlan(
    // Path pre-sampling expands one isolated authored track. v3 composition is
    // applied later by the generated runtime; enabling it here would weight or
    // accumulate the samples twice.
    { version: version === 3 ? 2 : version, tracks: [normalizedTrack], reducedMotion: 'allow' },
    { selection: { mode: 'all' } }
  )
  const sampleOffsets = sampledPathOffsets(track, plan, durationMs)
  const sampledChannels: MotionChannels = {
    ...channels,
    translate: true,
    rotate: channels.rotate || track.path?.autoRotate === true,
    path: false
  }
  const keyframes = sampleOffsets.map((offset) =>
    lowerKeyframe(
      sampledMotionKeyframe(offset, samplePreparedMotionPlan(plan, durationMs * offset).visual),
      sampledChannels,
      opacity,
      authoredRotation,
      target,
      version,
      sourceNode
    )
  )
  return {
    id: track.id,
    trigger: track.trigger,
    keyframes,
    timing: lowerTrackTiming(track, 'linear'),
    exit: track.exit ?? 'reset',
    sampledPath: true,
    ...(version === 3 ? { composition: lowerTrackComposition(track, sourceIndex) } : {})
  }
}

function sampledMotionKeyframe(offset: number, visual: MotionVisualState): MotionKeyframe {
  return {
    offset,
    opacity: visual.opacity,
    x: visual.x,
    y: visual.y,
    scaleX: visual.scaleX,
    scaleY: visual.scaleY,
    rotate: visual.rotate,
    originX: visual.originX,
    originY: visual.originY,
    width: visual.width,
    height: visual.height,
    cornerRadius: visual.cornerRadius,
    fillColor: visual.fillColor ? { ...visual.fillColor } : undefined,
    strokeColor: visual.strokeColor ? { ...visual.strokeColor } : undefined,
    strokeWidth: visual.strokeWidth,
    blur: visual.blur,
    shadowX: visual.shadowX,
    shadowY: visual.shadowY,
    shadowBlur: visual.shadowBlur,
    shadowSpread: visual.shadowSpread,
    shadowColor: visual.shadowColor ? { ...visual.shadowColor } : undefined,
    trimStart: visual.trimStart,
    trimEnd: visual.trimEnd,
    trimOffset: visual.trimOffset,
    gap: visual.gap,
    rowGap: visual.rowGap,
    columnGap: visual.columnGap,
    paddingTop: visual.paddingTop,
    paddingRight: visual.paddingRight,
    paddingBottom: visual.paddingBottom,
    paddingLeft: visual.paddingLeft,
    paints: visual.paints?.map((target) => ({
      ...target,
      ...(target.color ? { color: { ...target.color } } : {})
    })),
    gradientStops: visual.gradientStops?.map((target) => ({
      ...target,
      color: { ...target.color }
    })),
    effects: visual.effects?.map((target) =>
      target.kind === 'shadow' ? { ...target, color: { ...target.color } } : { ...target }
    ),
    cornerRadii: visual.cornerRadii ? { ...visual.cornerRadii } : undefined,
    textReveal: visual.textReveal,
    fontAxes: visual.fontAxes?.map((axis) => ({ ...axis })),
    vectorMorph: visual.vectorMorph
      ? {
          topologyId: visual.vectorMorph.topologyId,
          points: visual.vectorMorph.points.map((point) => ({ ...point }))
        }
      : undefined
  }
}

function sampledPathOffsets(
  track: MotionTrack,
  plan: ReturnType<typeof prepareMotionSamplingPlan>,
  durationMs: number
): number[] {
  const offsets = new Set<number>([0, 1])
  for (const keyframe of track.keyframes) offsets.add(keyframe.offset)
  const coarse = Array.from({ length: 257 }, (_, index) => {
    const offset = index / 256
    return {
      offset,
      progress: samplePreparedMotionPlan(plan, durationMs * offset).visual.pathProgress
    }
  })
  const crossings: PathProgressCrossing[] = []
  for (const progress of track.path ? motionPathBoundaryProgresses(track.path) : []) {
    appendAll(crossings, findPathProgressOffsets(progress, coarse, plan, durationMs))
  }
  const uniqueCrossings = [
    ...new Map(
      crossings.map((crossing) => [`${crossing.beforeOffset}:${crossing.afterOffset}`, crossing])
    ).values()
  ].sort((a, b) => a.beforeOffset - b.beforeOffset)
  // Treat an auto-rotate corner as one atomic before/after pair. Adding every
  // incoming sample first used to exhaust the 257-frame cap and silently omit
  // the outgoing tangent for the latter half of a 128-point path.
  const crossingCost = track.path?.autoRotate ? 2 : 1
  const crossingBudget = Math.floor(Math.max(0, 257 - offsets.size) / crossingCost)
  const selectedCrossings = selectEvenly(uniqueCrossings, crossingBudget)
  for (const crossing of selectedCrossings) {
    offsets.add(crossing.beforeOffset)
    if (track.path?.autoRotate) offsets.add(crossing.afterOffset)
  }
  const guards = motionDiscontinuityGuards(track)
  const guardBudget = Math.max(0, 257 - offsets.size)
  for (const offset of selectEvenly(
    [...new Set(guards)].sort((a, b) => a - b),
    guardBudget
  )) {
    // Vertex pairs win priority under the hard 257-frame envelope. The
    // remaining budget is shared by discontinuous hold/steps guards, selected
    // deterministically across the full timeline.
    offsets.add(offset)
  }
  for (let index = 1; index < 64 && offsets.size < 257; index++) offsets.add(index / 64)
  return [...offsets].sort((a, b) => a - b).slice(0, 257)
}

interface PathProgressCrossing {
  beforeOffset: number
  afterOffset: number
}

function findPathProgressOffsets(
  target: number,
  coarse: readonly { offset: number; progress: number | undefined }[],
  plan: ReturnType<typeof prepareMotionSamplingPlan>,
  durationMs: number
): PathProgressCrossing[] {
  const result: PathProgressCrossing[] = []
  for (let index = 1; index < coarse.length; index++) {
    const { offset: fromOffset, progress: from } = coarse[index - 1]
    const { offset: toOffset, progress: to } = coarse[index]
    if (from === undefined || to === undefined) continue
    const fromIsTarget = Math.abs(from - target) <= 1e-9
    const toIsTarget = Math.abs(to - target) <= 1e-9
    // A hold/steps plateau at a path vertex can span hundreds of coarse
    // samples. It is one semantic stop, not hundreds of corner crossings.
    if (fromIsTarget && toIsTarget) continue
    if (fromIsTarget) {
      // Leave the plateau with an epsilon-separated outgoing tangent. The
      // authored/discontinuity offsets retain the instant the vertex was
      // entered; no duplicate pair is needed for that side.
      result.push(refinePathProgressExit(target, fromOffset, toOffset, plan, durationMs))
      continue
    }
    if (toIsTarget) continue
    if (target > Math.min(from, to) && target < Math.max(from, to)) {
      result.push(refinePathProgressCrossing(target, fromOffset, toOffset, from, plan, durationMs))
    }
  }
  return result
}

function refinePathProgressExit(
  target: number,
  initialLow: number,
  initialHigh: number,
  plan: ReturnType<typeof prepareMotionSamplingPlan>,
  durationMs: number
): PathProgressCrossing {
  let low = initialLow
  let high = initialHigh
  for (let iteration = 0; iteration < 20; iteration++) {
    const middle = (low + high) / 2
    const value = samplePreparedMotionPlan(plan, durationMs * middle).visual.pathProgress
    if (value !== undefined && Math.abs(value - target) <= 1e-9) low = middle
    else high = middle
  }
  return {
    beforeOffset: Math.round(low * 1_000_000_000_000) / 1_000_000_000_000,
    afterOffset: Math.round(high * 1_000_000_000_000) / 1_000_000_000_000
  }
}

function refinePathProgressCrossing(
  target: number,
  initialLow: number,
  initialHigh: number,
  initialLowValue: number,
  plan: ReturnType<typeof prepareMotionSamplingPlan>,
  durationMs: number
): PathProgressCrossing {
  let low = initialLow
  let high = initialHigh
  let lowValue = initialLowValue
  for (let iteration = 0; iteration < 20; iteration++) {
    const middle = (low + high) / 2
    const middleValue =
      samplePreparedMotionPlan(plan, durationMs * middle).visual.pathProgress ?? lowValue
    if (target > Math.min(lowValue, middleValue) && target < Math.max(lowValue, middleValue)) {
      high = middle
    } else if (Math.abs(middleValue - target) <= 1e-12) {
      low = middle
      high = Math.min(initialHigh, middle + 1e-9)
      break
    } else {
      low = middle
      lowValue = middleValue
    }
  }
  return {
    beforeOffset: Math.round(low * 1_000_000_000_000) / 1_000_000_000_000,
    afterOffset: Math.round(high * 1_000_000_000_000) / 1_000_000_000_000
  }
}

function motionDiscontinuityGuards(track: MotionTrack): number[] {
  const result: number[] = []
  for (let index = 0; index < track.keyframes.length - 1; index++) {
    const start = track.keyframes[index]
    const end = track.keyframes[index + 1]
    const easing = start.easing ?? track.timing.easing
    if (typeof easing !== 'object' || (easing.type !== 'hold' && easing.type !== 'steps')) {
      continue
    }
    const span = end.offset - start.offset
    if (span <= 0) continue
    const epsilon = Math.min(1e-7, span / 1_000_000)
    if (easing.type === 'hold') {
      result.push(Math.max(start.offset, end.offset - epsilon))
      continue
    }
    for (let step = 0; step <= easing.steps; step++) {
      const offset = start.offset + (span * step) / easing.steps
      if (easing.position === 'start') {
        if (offset < end.offset) {
          result.push(offset, Math.min(end.offset, offset + epsilon))
        }
      } else if (offset > start.offset) {
        result.push(Math.max(start.offset, offset - epsilon), offset)
      }
    }
  }
  return result
}

function selectEvenly<T>(values: readonly T[], count: number): T[] {
  if (count <= 0) return []
  if (values.length <= count) return [...values]
  if (count === 1) return [values[0]]
  return Array.from(
    { length: count },
    (_, index) => values[Math.round((index * (values.length - 1)) / (count - 1))]
  )
}
