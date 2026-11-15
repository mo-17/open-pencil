import * as Y from 'yjs'

import type { MotionTimelineCompactionResult } from '../motion-timeline-yjs'
import { compareStableIds, boundedLiveRecords, insertBoundedRecord, compareRecords } from './read'
import {
  type YRecord,
  type YRecordMap,
  KEYFRAME_KEYS,
  KEYFRAME_PLAIN_VALUE_KEYS,
  TRACK_KEYS,
  TRACK_PLAIN_VALUE_KEYS,
  TIMING_KEYS,
  COMPOSITION_KEYS,
  MOTION_TIMELINE_CRDT_LIMITS,
  ROOT_KEYS
} from './schema-fields'
import {
  safeRecordId,
  type DecodeBudget,
  copyBudget,
  chargeBudget,
  stringBytes,
  cloneBoundedValue,
  commitBudget,
  MotionTimelineDecodeFailureError,
  createDecodeBudget
} from './value-clone'

interface RecordCompactionResult {
  removed: number
  liveRemoved: number
  invalidRemoved: number
}

function compareTombstones([leftId]: [string, YRecord], [rightId]: [string, YRecord]): number {
  return compareStableIds(leftId, rightId)
}

function compactRecordMap(map: YRecordMap, limit: number): RecordCompactionResult {
  const live = boundedLiveRecords(map, limit)
  const keep = new Set(live.records.map(([id]) => id))
  const tombstoneCapacity = Math.max(0, limit - keep.size)
  const tombstones: Array<[string, YRecord]> = []
  for (const [id, value] of map.entries()) {
    if (!safeRecordId(id) || !(value instanceof Y.Map) || value.get('deleted') !== true) continue
    insertBoundedRecord(tombstones, [id, value], tombstoneCapacity, compareTombstones)
  }
  for (const [id] of tombstones) keep.add(id)

  let removed = 0
  let liveRemoved = 0
  let invalidRemoved = 0
  for (const [id, value] of map.entries()) {
    if (keep.has(id)) continue
    if (!safeRecordId(id) || !(value instanceof Y.Map)) invalidRemoved++
    else if (value.get('deleted') !== true) liveRemoved++
    map.delete(id)
    removed++
  }
  return { removed, liveRemoved, invalidRemoved }
}

interface SanitizeCounters {
  schemaFieldsRemoved: number
  resourceFieldsRemoved: number
}

function removeUnknownFields(
  map: YRecord,
  allowed: ReadonlySet<string>,
  counters: SanitizeCounters
): void {
  for (const key of map.keys()) {
    if (allowed.has(key)) continue
    map.delete(key)
    counters.schemaFieldsRemoved++
  }
}

function sanitizeValueField(
  map: YRecord,
  key: string,
  budget: DecodeBudget,
  counters: SanitizeCounters
): void {
  if (!map.has(key)) return
  const trial = copyBudget(budget)
  try {
    chargeBudget(trial, 1, stringBytes(key))
    cloneBoundedValue(map.get(key), trial)
    commitBudget(budget, trial)
  } catch (error) {
    map.delete(key)
    if (error instanceof MotionTimelineDecodeFailureError && error.kind === 'resource') {
      counters.resourceFieldsRemoved++
    } else {
      counters.schemaFieldsRemoved++
    }
  }
}

function sanitizeNestedRecord(
  owner: YRecord,
  key: string,
  allowed: ReadonlySet<string>,
  budget: DecodeBudget,
  counters: SanitizeCounters
): YRecord | undefined {
  const value = owner.get(key)
  if (!(value instanceof Y.Map)) {
    if (owner.has(key)) {
      owner.delete(key)
      counters.schemaFieldsRemoved++
    }
    return undefined
  }
  removeUnknownFields(value, allowed, counters)
  for (const field of allowed) sanitizeValueField(value, field, budget, counters)
  return value
}

function recordsForSanitize(map: YRecordMap): Array<[string, YRecord]> {
  const records: Array<[string, YRecord]> = []
  for (const [id, value] of map.entries()) {
    if (safeRecordId(id) && value instanceof Y.Map) records.push([id, value])
  }
  return records.sort((left, right) => {
    const leftDeleted = left[1].get('deleted') === true
    const rightDeleted = right[1].get('deleted') === true
    if (leftDeleted !== rightDeleted) return leftDeleted ? 1 : -1
    return leftDeleted ? compareTombstones(left, right) : compareRecords(left, right)
  })
}

function sanitizeKeyframe(map: YRecord, budget: DecodeBudget, counters: SanitizeCounters): void {
  removeUnknownFields(map, KEYFRAME_KEYS, counters)
  for (const key of KEYFRAME_PLAIN_VALUE_KEYS) sanitizeValueField(map, key, budget, counters)
  for (const key of ['id', 'order', 'deleted']) sanitizeValueField(map, key, budget, counters)
}

function sanitizeTrack(
  map: YRecord,
  budget: DecodeBudget,
  counters: SanitizeCounters
): RecordCompactionResult {
  removeUnknownFields(map, TRACK_KEYS, counters)
  for (const key of TRACK_PLAIN_VALUE_KEYS) sanitizeValueField(map, key, budget, counters)
  for (const key of ['deleted']) sanitizeValueField(map, key, budget, counters)
  sanitizeNestedRecord(map, 'timing', TIMING_KEYS, budget, counters)
  sanitizeNestedRecord(map, 'composition', COMPOSITION_KEYS, budget, counters)

  const keyframes = map.get('keyframes')
  if (!(keyframes instanceof Y.Map)) {
    if (map.has('keyframes')) {
      map.delete('keyframes')
      counters.schemaFieldsRemoved++
    }
    return { removed: 0, liveRemoved: 0, invalidRemoved: 0 }
  }
  const compacted = compactRecordMap(
    keyframes as YRecordMap,
    MOTION_TIMELINE_CRDT_LIMITS.maxStoredKeyframesPerTrack
  )
  for (const [, frame] of recordsForSanitize(keyframes as YRecordMap)) {
    sanitizeKeyframe(frame, budget, counters)
  }
  return compacted
}

/**
 * Apply the deterministic collaboration checkpoint. It bounds both live records and tombstones,
 * removes unknown CRDT fields before decoding, and quarantines values outside the node-wide
 * depth/entry/byte budget. Callers should transact this operation with observer re-entry suppressed.
 */
export function compactMotionTimelineYMap(source: YRecord): MotionTimelineCompactionResult {
  const counters: SanitizeCounters = { schemaFieldsRemoved: 0, resourceFieldsRemoved: 0 }
  const budget = createDecodeBudget()
  removeUnknownFields(source, ROOT_KEYS, counters)
  for (const key of ['version', 'reducedMotion', 'preset']) {
    sanitizeValueField(source, key, budget, counters)
  }

  const tracks = source.get('tracks')
  if (!(tracks instanceof Y.Map)) {
    if (source.has('tracks')) {
      source.delete('tracks')
      counters.schemaFieldsRemoved++
    }
    return {
      tracksRemoved: 0,
      keyframesRemoved: 0,
      liveTracksRemoved: 0,
      liveKeyframesRemoved: 0,
      invalidRecordsRemoved: 0,
      ...counters
    }
  }

  const trackCompaction = compactRecordMap(
    tracks as YRecordMap,
    MOTION_TIMELINE_CRDT_LIMITS.maxStoredTracksPerNode
  )
  let keyframesRemoved = 0
  let liveKeyframesRemoved = 0
  let invalidRecordsRemoved = trackCompaction.invalidRemoved
  for (const [, track] of recordsForSanitize(tracks as YRecordMap)) {
    const compacted = sanitizeTrack(track, budget, counters)
    keyframesRemoved += compacted.removed
    liveKeyframesRemoved += compacted.liveRemoved
    invalidRecordsRemoved += compacted.invalidRemoved
  }
  return {
    tracksRemoved: trackCompaction.removed,
    keyframesRemoved,
    liveTracksRemoved: trackCompaction.liveRemoved,
    liveKeyframesRemoved,
    invalidRecordsRemoved,
    ...counters
  }
}
