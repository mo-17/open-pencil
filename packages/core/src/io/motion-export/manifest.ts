import type { MotionFramePlan, MotionPNGSequenceManifest, MotionRenderedFrame } from './types'

export function createMotionPNGSequenceManifest(
  plan: MotionFramePlan,
  frames: readonly MotionRenderedFrame[]
): MotionPNGSequenceManifest {
  return {
    version: 1,
    format: 'png-sequence',
    fps: plan.fps,
    timebase: plan.timebase,
    sourceDurationUs: plan.sourceDurationUs,
    totalDurationUs: plan.totalDurationUs,
    loops: plan.loops,
    width: plan.width,
    height: plan.height,
    pixelWidth: plan.pixelWidth,
    pixelHeight: plan.pixelHeight,
    frameCount: plan.frameCount,
    frames: frames.map((frame) => ({
      index: frame.index,
      file: frame.fileName,
      timestampUs: frame.timestampUs,
      durationUs: frame.durationUs,
      loopIndex: frame.loopIndex,
      localTimeUs: frame.localTimeUs,
      byteLength: frame.byteLength
    }))
  }
}
