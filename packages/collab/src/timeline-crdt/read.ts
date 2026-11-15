import * as Y from 'yjs'

import {
  MOTION_LIMITS,
  parseMotionSpec,
  type MotionKeyframe,
  type MotionTrack
} from '@open-pencil/scene-graph/motion'

import type {
  MotionTimelineConflict,
  MotionTimelineConflictCode,
  MotionTimelineReadResult
} from '../motion-timeline-yjs'
import {
  type YRecord,
  type YRecordMap,
  MOTION_TIMELINE_CRDT_LIMITS,
  KEYFRAME_KEYS,
  KEYFRAME_CHANNELS,
  TRACK_KEYS,
  TIMING_KEYS,
  COMPOSITION_KEYS,
  ROOT_KEYS
} from './schema-fields'
import {
  safeRecordId,
  type DecodeBudget,
  MotionTimelineDecodeFailureError,
  copyBudget,
  chargeBudget,
  stringBytes,
  cloneBoundedValue,
  commitBudget,
  createDecodeBudget
} from './value-clone'

function finiteOrder(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER
}

export function compareStableIds(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

export function compareRecords(
  [leftId, left]: [string, YRecord],
  [rightId, right]: [string, YRecord]
) {
  const byOrder = finiteOrder(left.get('order')) - finiteOrder(right.get('order'))
  return byOrder || compareStableIds(leftId, rightId)
}

export function insertBoundedRecord(
  records: Array<[string, YRecord]>,
  entry: [string, YRecord],
  limit: number,
  compare: (left: [string, YRecord], right: [string, YRecord]) => number
): void {
  let index = 0
  while (index < records.length && compare(records[index], entry) <= 0) index++
  records.splice(index, 0, entry)
  if (records.length > limit) records.pop()
}

interface BoundedRecordResult {
  records: Array<[string, YRecord]>
  liveCount: number
  invalidCount: number
}

export function boundedLiveRecords(map: YRecordMap, limit: number): BoundedRecordResult {
  const records: Array<[string, YRecord]> = []
  let liveCount = 0
  let invalidCount = 0
  for (const [id, value] of map.entries()) {
    if (!safeRecordId(id) || !(value instanceof Y.Map)) {
      invalidCount++
      continue
    }
    if (value.get('deleted') === true) continue
    liveCount++
    insertBoundedRecord(records, [id, value], limit, compareRecords)
  }
  return { records, liveCount, invalidCount }
}

function recordToPlain(
  map: YRecord,
  allowedKeys: ReadonlySet<string>,
  ignored: ReadonlySet<string>,
  budget: DecodeBudget
): Record<string, unknown> {
  if (map.size > allowedKeys.size) {
    throw new MotionTimelineDecodeFailureError(
      'schema',
      'Motion timeline record has unknown fields'
    )
  }
  for (const key of map.keys()) {
    if (!allowedKeys.has(key)) {
      throw new MotionTimelineDecodeFailureError(
        'schema',
        'Motion timeline record has unknown fields'
      )
    }
  }

  const trial = copyBudget(budget)
  const result: Record<string, unknown> = Object.create(null)
  for (const key of allowedKeys) {
    if (ignored.has(key) || !map.has(key)) continue
    chargeBudget(trial, 1, stringBytes(key))
    result[key] = cloneBoundedValue(map.get(key), trial)
  }
  commitBudget(budget, trial)
  return result
}

function conflict(
  conflicts: MotionTimelineConflict[],
  nodeId: string,
  code: MotionTimelineConflictCode,
  message: string,
  detail: Pick<MotionTimelineConflict, 'trackId' | 'keyframeId'> = {}
): void {
  if (conflicts.length >= MOTION_TIMELINE_CRDT_LIMITS.maxConflicts) return
  conflicts.push({ nodeId, code, message, ...detail })
}

function normalizeKeyframes(
  nodeId: string,
  trackId: string,
  keyframeMap: YRecordMap,
  conflicts: MotionTimelineConflict[],
  available: number,
  budget: DecodeBudget
): MotionKeyframe[] {
  if (keyframeMap.size > MOTION_TIMELINE_CRDT_LIMITS.maxStoredKeyframesPerTrack) {
    conflict(conflicts, nodeId, 'resource-limit', 'Keyframe storage limit was exceeded', {
      trackId
    })
    return []
  }
  const all = boundedLiveRecords(
    keyframeMap,
    Math.min(MOTION_LIMITS.maxKeyframes, Math.max(0, available))
  )
  if (all.invalidCount > 0) {
    conflict(conflicts, nodeId, 'invalid-track', 'Invalid keyframe records were ignored', {
      trackId
    })
  }
  if (all.liveCount > MOTION_LIMITS.maxKeyframes || all.liveCount > available) {
    conflict(conflicts, nodeId, 'resource-limit', 'Keyframe resource limit was applied', {
      trackId
    })
  }
  const frames: MotionKeyframe[] = all.records.flatMap(([id, map]) => {
    let plain: Record<string, unknown>
    try {
      plain = recordToPlain(map, KEYFRAME_KEYS, new Set(['deleted', 'order', 'id']), budget)
    } catch (error) {
      const resource =
        error instanceof MotionTimelineDecodeFailureError && error.kind === 'resource'
      conflict(
        conflicts,
        nodeId,
        resource ? 'resource-limit' : 'invalid-track',
        resource
          ? 'A keyframe exceeding the payload budget was ignored'
          : 'A keyframe with unknown or unsafe fields was ignored',
        { trackId, keyframeId: id }
      )
      return []
    }
    if (typeof plain.offset !== 'number' || !Number.isFinite(plain.offset)) {
      conflict(
        conflicts,
        nodeId,
        'invalid-track',
        'A keyframe with an invalid offset was ignored',
        {
          trackId,
          keyframeId: id
        }
      )
      return []
    }
    const offset = Math.min(1, Math.max(0, plain.offset))
    if (offset !== plain.offset) {
      conflict(
        conflicts,
        nodeId,
        'normalized-offsets',
        'A concurrent keyframe offset outside the timeline was clamped',
        { trackId, keyframeId: id }
      )
    }
    return [{ ...plain, id, offset }]
  })
  frames.sort(
    (left, right) => left.offset - right.offset || compareStableIds(left.id || '', right.id || '')
  )

  if (frames.length < 2) {
    conflict(
      conflicts,
      nodeId,
      'insufficient-keyframes',
      'A track with fewer than two live keyframes was removed',
      { trackId }
    )
    return []
  }

  let normalized = false
  if (frames[0].offset !== 0) {
    frames[0].offset = 0
    normalized = true
  }
  if (frames.at(-1)?.offset !== 1) {
    frames[frames.length - 1].offset = 1
    normalized = true
  }
  if (normalized) {
    conflict(conflicts, nodeId, 'normalized-offsets', 'Concurrent endpoint edits were normalized', {
      trackId
    })
  }

  for (const channel of KEYFRAME_CHANNELS) {
    const authored = frames.filter((frame) => frame[channel] !== undefined).length
    if (authored === 0 || authored === frames.length) continue
    for (const frame of frames) Reflect.deleteProperty(frame, channel)
    conflict(
      conflicts,
      nodeId,
      'partial-channel',
      `Concurrent ${channel} edits were removed because not every keyframe defined the channel`,
      { trackId }
    )
  }
  return frames
}

function decodeTrack(
  nodeId: string,
  trackId: string,
  map: YRecord,
  conflicts: MotionTimelineConflict[],
  availableKeyframes: number,
  budget: DecodeBudget
): MotionTrack | undefined {
  const keyframes = map.get('keyframes')
  if (!(keyframes instanceof Y.Map)) {
    conflict(conflicts, nodeId, 'invalid-track', 'A track without a keyframe map was removed', {
      trackId
    })
    return undefined
  }
  const normalizedFrames = normalizeKeyframes(
    nodeId,
    trackId,
    keyframes as YRecordMap,
    conflicts,
    availableKeyframes,
    budget
  )
  if (normalizedFrames.length < 2) return undefined

  const timing = map.get('timing')
  const composition = map.get('composition')
  let plain: Record<string, unknown>
  let timingValue: Record<string, unknown>
  let compositionValue: Record<string, unknown> | undefined
  try {
    plain = recordToPlain(
      map,
      TRACK_KEYS,
      new Set(['deleted', 'id', 'order', 'keyframes', 'timing', 'composition']),
      budget
    )
    timingValue =
      timing instanceof Y.Map ? recordToPlain(timing, TIMING_KEYS, new Set(), budget) : {}
    compositionValue =
      composition instanceof Y.Map
        ? recordToPlain(composition, COMPOSITION_KEYS, new Set(), budget)
        : undefined
  } catch (error) {
    const resource = error instanceof MotionTimelineDecodeFailureError && error.kind === 'resource'
    conflict(
      conflicts,
      nodeId,
      resource ? 'resource-limit' : 'invalid-track',
      resource
        ? 'A track exceeding the payload budget was ignored'
        : 'A track with unknown or unsafe fields was ignored',
      { trackId }
    )
    return undefined
  }
  const candidate = {
    ...plain,
    id: trackId,
    keyframes: normalizedFrames,
    timing: timingValue,
    ...(compositionValue ? { composition: compositionValue } : {})
  }
  try {
    return parseMotionSpec({ version: 3, tracks: [candidate] }).tracks[0]
  } catch {
    conflict(conflicts, nodeId, 'invalid-track', 'A concurrently invalid track was removed', {
      trackId
    })
    return undefined
  }
}

function validatedTrackMap(
  nodeId: string,
  source: YRecord,
  conflicts: MotionTimelineConflict[]
): YRecordMap | undefined {
  if (source.size > ROOT_KEYS.size || [...source.keys()].some((key) => !ROOT_KEYS.has(key))) {
    conflict(
      conflicts,
      nodeId,
      'invalid-timeline',
      'Collaborative timeline has unknown root fields'
    )
    return undefined
  }
  if (source.get('version') !== 3) {
    conflict(conflicts, nodeId, 'invalid-timeline', 'Unsupported collaborative timeline version')
    return undefined
  }
  const trackMap = source.get('tracks')
  if (!(trackMap instanceof Y.Map)) {
    conflict(conflicts, nodeId, 'invalid-timeline', 'Collaborative timeline has no track map')
    return undefined
  }
  if (trackMap.size > MOTION_TIMELINE_CRDT_LIMITS.maxStoredTracksPerNode) {
    conflict(conflicts, nodeId, 'resource-limit', 'Track storage limit was exceeded')
    return undefined
  }
  return trackMap as YRecordMap
}

function decodeTimelineTracks(
  nodeId: string,
  trackMap: YRecordMap,
  conflicts: MotionTimelineConflict[],
  budget: DecodeBudget
): MotionTrack[] {
  const records = boundedLiveRecords(trackMap, MOTION_LIMITS.maxTracks)
  if (records.invalidCount > 0) {
    conflict(conflicts, nodeId, 'invalid-timeline', 'Invalid track records were ignored')
  }
  if (records.liveCount > MOTION_LIMITS.maxTracks) {
    conflict(conflicts, nodeId, 'resource-limit', 'Track resource limit was applied')
  }
  const tracks: MotionTrack[] = []
  let keyframesRemaining = MOTION_LIMITS.maxKeyframes
  for (const [trackId, map] of records.records) {
    const trial = copyBudget(budget)
    const track = decodeTrack(nodeId, trackId, map, conflicts, keyframesRemaining, trial)
    if (!track) continue
    commitBudget(budget, trial)
    tracks.push(track)
    keyframesRemaining -= track.keyframes.length
    if (keyframesRemaining < 2) break
  }
  return tracks
}

interface MetadataReadResult {
  present: boolean
  value?: unknown
}

function readTimelineMetadata(
  nodeId: string,
  source: YRecord,
  key: 'reducedMotion' | 'preset',
  budget: DecodeBudget,
  conflicts: MotionTimelineConflict[]
): MetadataReadResult {
  const value = source.get(key)
  if (value === undefined) return { present: false }
  const trial = copyBudget(budget)
  try {
    const cloned = cloneBoundedValue(value, trial)
    commitBudget(budget, trial)
    return { present: true, value: cloned }
  } catch (error) {
    const resource = error instanceof MotionTimelineDecodeFailureError && error.kind === 'resource'
    conflict(
      conflicts,
      nodeId,
      resource ? 'resource-limit' : 'invalid-timeline',
      key === 'preset'
        ? 'Timeline preset payload was discarded'
        : 'Timeline metadata payload was discarded'
    )
    return { present: false }
  }
}

function parseTimelineCandidate(
  nodeId: string,
  candidate: Record<string, unknown>,
  conflicts: MotionTimelineConflict[]
): MotionTimelineReadResult {
  try {
    return { motion: parseMotionSpec(candidate), conflicts }
  } catch {
    delete candidate.preset
    delete candidate.reducedMotion
    try {
      conflict(
        conflicts,
        nodeId,
        'invalid-timeline',
        'Invalid concurrent timeline metadata was discarded'
      )
      return { motion: parseMotionSpec(candidate), conflicts }
    } catch {
      conflict(conflicts, nodeId, 'invalid-timeline', 'Invalid collaborative timeline was cleared')
      return { motion: undefined, conflicts }
    }
  }
}

/** Decode a deterministic bounded snapshot from the converged timeline CRDT. */
export function readMotionSpecFromYMap(nodeId: string, source: YRecord): MotionTimelineReadResult {
  const conflicts: MotionTimelineConflict[] = []
  const trackMap = validatedTrackMap(nodeId, source, conflicts)
  if (!trackMap) return { motion: undefined, conflicts }

  const budget = createDecodeBudget()
  const tracks = decodeTimelineTracks(nodeId, trackMap, conflicts, budget)
  if (tracks.length === 0) return { motion: undefined, conflicts }

  const candidate: Record<string, unknown> = { version: 3, tracks }
  const reducedMotion = readTimelineMetadata(nodeId, source, 'reducedMotion', budget, conflicts)
  const preset = readTimelineMetadata(nodeId, source, 'preset', budget, conflicts)
  if (reducedMotion.present) candidate.reducedMotion = reducedMotion.value
  if (preset.present) candidate.preset = preset.value
  return parseTimelineCandidate(nodeId, candidate, conflicts)
}
