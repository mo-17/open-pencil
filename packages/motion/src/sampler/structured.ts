import type {
  MotionCornerRadii,
  MotionEasing,
  MotionEffectTarget,
  MotionFontAxisTarget,
  MotionGradientStopTarget,
  MotionKeyframe,
  MotionPaintTarget,
  MotionTrack,
  MotionVectorMorph
} from '@open-pencil/scene-graph/motion'

import { sampleMotionEasing } from '../easing'
import type { MutableMotionVisualState } from '../sampler'
import { type PreparedMotionTrack } from '../types'
import { surroundingFrames, interpolateColor, interpolate } from './interpolation'

interface StructuredFrame<T> {
  offset: number
  easing?: MotionEasing
  value: T
}

function sampleStructured<T>(
  keyframes: readonly MotionKeyframe[],
  progress: number,
  fallbackEasing: MotionTrack['timing']['easing'],
  read: (frame: MotionKeyframe) => T | undefined,
  clone: (value: T) => T,
  blend: (from: T, to: T, progress: number) => T
): T | undefined {
  const frames = keyframes.flatMap((frame): StructuredFrame<T>[] => {
    const value = read(frame)
    return value === undefined
      ? []
      : [{ offset: frame.offset, ...(frame.easing ? { easing: frame.easing } : {}), value }]
  })
  if (frames.length === 0) return undefined
  const { start, end } = surroundingFrames(frames, progress)
  if (!end || progress <= start.offset) return clone(start.value)
  const span = end.offset - start.offset
  if (span <= 0) return clone(end.value)
  const eased = sampleMotionEasing(
    start.easing ?? fallbackEasing ?? 'ease',
    (progress - start.offset) / span
  )
  return blend(start.value, end.value, eased)
}

function clonePaintTargets(targets: readonly MotionPaintTarget[]): MotionPaintTarget[] {
  return targets.map((target) => ({
    ...target,
    ...(target.color ? { color: { ...target.color } } : {})
  }))
}

function interpolatePaintTargets(
  from: readonly MotionPaintTarget[],
  to: readonly MotionPaintTarget[],
  progress: number
): MotionPaintTarget[] {
  return from.map((target, index) => {
    const next = to.at(index)
    return {
      kind: target.kind,
      index: target.index,
      ...(target.color && next?.color
        ? { color: interpolateColor(target.color, next.color, progress) }
        : {}),
      ...(target.opacity !== undefined && next?.opacity !== undefined
        ? { opacity: interpolate(target.opacity, next.opacity, progress) }
        : {})
    }
  })
}

function cloneGradientStops(
  targets: readonly MotionGradientStopTarget[]
): MotionGradientStopTarget[] {
  return targets.map((target) => ({ ...target, color: { ...target.color } }))
}

function interpolateGradientStops(
  from: readonly MotionGradientStopTarget[],
  to: readonly MotionGradientStopTarget[],
  progress: number
): MotionGradientStopTarget[] {
  return from.map((target, index) => {
    const next = to.at(index)
    return {
      kind: target.kind,
      paintIndex: target.paintIndex,
      stopIndex: target.stopIndex,
      position: interpolate(target.position, next?.position ?? target.position, progress),
      color: interpolateColor(target.color, next?.color ?? target.color, progress)
    }
  })
}

function cloneEffects(targets: readonly MotionEffectTarget[]): MotionEffectTarget[] {
  return targets.map((target) =>
    target.kind === 'shadow' ? { ...target, color: { ...target.color } } : { ...target }
  )
}

function interpolateEffects(
  from: readonly MotionEffectTarget[],
  to: readonly MotionEffectTarget[],
  progress: number
): MotionEffectTarget[] {
  return from.map((target, index) => {
    const next = to.at(index)
    if (target.kind === 'blur') {
      return {
        kind: target.kind,
        index: target.index,
        radius: interpolate(
          target.radius,
          next?.kind === 'blur' ? next.radius : target.radius,
          progress
        )
      }
    }
    const shadow = next?.kind === 'shadow' ? next : target
    return {
      kind: target.kind,
      index: target.index,
      x: interpolate(target.x, shadow.x, progress),
      y: interpolate(target.y, shadow.y, progress),
      blur: interpolate(target.blur, shadow.blur, progress),
      spread: interpolate(target.spread, shadow.spread, progress),
      color: interpolateColor(target.color, shadow.color, progress)
    }
  })
}

function interpolateCornerRadii(
  from: MotionCornerRadii,
  to: MotionCornerRadii,
  progress: number
): MotionCornerRadii {
  return {
    topLeft: interpolate(from.topLeft, to.topLeft, progress),
    topRight: interpolate(from.topRight, to.topRight, progress),
    bottomRight: interpolate(from.bottomRight, to.bottomRight, progress),
    bottomLeft: interpolate(from.bottomLeft, to.bottomLeft, progress)
  }
}

function cloneFontAxes(axes: readonly MotionFontAxisTarget[]): MotionFontAxisTarget[] {
  return axes.map((axis) => ({ ...axis }))
}

function interpolateFontAxes(
  from: readonly MotionFontAxisTarget[],
  to: readonly MotionFontAxisTarget[],
  progress: number
): MotionFontAxisTarget[] {
  return from.map((axis, index) => {
    const next = to.at(index)
    return {
      tag: axis.tag,
      value: interpolate(axis.value, next?.value ?? axis.value, progress)
    }
  })
}

function cloneVectorMorph(morph: MotionVectorMorph): MotionVectorMorph {
  return {
    topologyId: morph.topologyId,
    points: morph.points.map((point) => ({ ...point }))
  }
}

function interpolateVectorMorph(
  from: MotionVectorMorph,
  to: MotionVectorMorph,
  progress: number
): MotionVectorMorph {
  return {
    topologyId: from.topologyId,
    points: from.points.map((point, index) => ({
      x: interpolate(point.x, to.points.at(index)?.x ?? point.x, progress),
      y: interpolate(point.y, to.points.at(index)?.y ?? point.y, progress)
    }))
  }
}

export function applyStructuredChannels(
  next: MutableMotionVisualState,
  playable: PreparedMotionTrack,
  progress: number
): void {
  const { keyframes, easing } = playable
  if (playable.channels.paints) {
    next.paints = sampleStructured(
      keyframes,
      progress,
      easing,
      (frame) => frame.paints,
      clonePaintTargets,
      interpolatePaintTargets
    )
  }
  if (playable.channels.gradientStops) {
    next.gradientStops = sampleStructured(
      keyframes,
      progress,
      easing,
      (frame) => frame.gradientStops,
      cloneGradientStops,
      interpolateGradientStops
    )
  }
  if (playable.channels.effects) {
    next.effects = sampleStructured(
      keyframes,
      progress,
      easing,
      (frame) => frame.effects,
      cloneEffects,
      interpolateEffects
    )
  }
  if (playable.channels.cornerRadii) {
    next.cornerRadii = sampleStructured(
      keyframes,
      progress,
      easing,
      (frame) => frame.cornerRadii,
      (value) => ({ ...value }),
      interpolateCornerRadii
    )
  }
  if (playable.channels.fontAxes) {
    next.fontAxes = sampleStructured(
      keyframes,
      progress,
      easing,
      (frame) => frame.fontAxes,
      cloneFontAxes,
      interpolateFontAxes
    )
  }
  if (playable.channels.vectorMorph) {
    next.vectorMorph = sampleStructured(
      keyframes,
      progress,
      easing,
      (frame) => frame.vectorMorph,
      cloneVectorMorph,
      interpolateVectorMorph
    )
  }
}
