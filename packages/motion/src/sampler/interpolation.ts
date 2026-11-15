import type { MotionColor } from '@open-pencil/scene-graph/motion'

export function interpolate(start: number, end: number, progress: number): number {
  return start + (end - start) * progress
}

export function surroundingFrames<T extends { offset: number }>(
  frames: readonly T[],
  progress: number
): { start: T; end: T | undefined } {
  let startIndex = 0
  for (let index = 1; index < frames.length; index++) {
    if (frames[index].offset > progress) break
    startIndex = index
  }
  return { start: frames[startIndex], end: frames.at(startIndex + 1) }
}

export function interpolateColor(
  from: MotionColor,
  to: MotionColor,
  progress: number
): MotionColor {
  return {
    r: Math.min(1, Math.max(0, interpolate(from.r, to.r, progress))),
    g: Math.min(1, Math.max(0, interpolate(from.g, to.g, progress))),
    b: Math.min(1, Math.max(0, interpolate(from.b, to.b, progress))),
    a: Math.min(1, Math.max(0, interpolate(from.a, to.a, progress)))
  }
}
