import * as Y from 'yjs'

import {
  ensureMotionTimelineIds,
  type MotionSpec,
  type MotionTrack
} from '@open-pencil/scene-graph/motion'

import { type YRecord, type YRecordMap, TRACK_VALUE_KEYS } from './timeline-crdt/schema-fields'
export { MOTION_TIMELINE_CRDT_LIMITS } from './timeline-crdt/schema-fields'
export { readMotionSpecFromYMap } from './timeline-crdt/read'
export { compactMotionTimelineYMap } from './timeline-crdt/compaction'

export const MOTION_TIMELINES_DOC_KEY = 'motionTimelines'

export const MOTION_TIMELINE_LOCAL_ORIGIN = Symbol('open-pencil-motion-timeline')

export const MOTION_TIMELINE_CHECKPOINT_ORIGIN = Symbol('open-pencil-motion-timeline-checkpoint')

export type MotionTimelineConflictCode =
  | 'invalid-timeline'
  | 'invalid-track'
  | 'insufficient-keyframes'
  | 'normalized-offsets'
  | 'partial-channel'
  | 'resource-limit'
  | 'tombstones-compacted'

export interface MotionTimelineConflict {
  nodeId: string
  code: MotionTimelineConflictCode
  trackId?: string
  keyframeId?: string
  message: string
}

export interface MotionTimelineReadResult {
  motion: MotionSpec | undefined
  conflicts: MotionTimelineConflict[]
}

export interface MotionTimelineCompactionResult {
  tracksRemoved: number
  keyframesRemoved: number
  liveTracksRemoved: number
  liveKeyframesRemoved: number
  invalidRecordsRemoved: number
  schemaFieldsRemoved: number
  resourceFieldsRemoved: number
}

function comparable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(comparable).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${comparable(Reflect.get(value, key))}`)
      .join(',')}}`
  }
  const serialized = JSON.stringify(value)
  return typeof serialized === 'string' ? serialized : 'null'
}

function valuesEqual(left: unknown, right: unknown): boolean {
  return Object.is(left, right) || comparable(left) === comparable(right)
}

function setIfChanged(map: YRecord, key: string, value: unknown): void {
  if (!valuesEqual(map.get(key), value)) map.set(key, structuredClone(value))
}

function deleteIfPresent(map: YRecord, key: string): void {
  if (map.has(key)) map.delete(key)
}

function syncOptionalValue(map: YRecord, key: string, value: unknown): void {
  if (value === undefined) deleteIfPresent(map, key)
  else setIfChanged(map, key, value)
}

function ensureRecord(map: YRecord, key: string): YRecord {
  const existing = map.get(key)
  if (existing instanceof Y.Map) return existing
  const created = new Y.Map<unknown>()
  map.set(key, created)
  return created
}

function ensureRecordMap(map: YRecord, key: string): YRecordMap {
  const existing = map.get(key)
  if (existing instanceof Y.Map) return existing as YRecordMap
  const created = new Y.Map<YRecord>()
  map.set(key, created)
  return created
}

function syncPlainRecord(target: YRecord, source: object): void {
  const keys = new Set(Object.keys(source))
  for (const key of target.keys()) {
    if (!keys.has(key)) target.delete(key)
  }
  for (const key of keys) setIfChanged(target, key, Reflect.get(source, key))
}

function activeRecord(map: YRecordMap, id: string): YRecord {
  let record = map.get(id)
  if (!(record instanceof Y.Map)) {
    record = new Y.Map<unknown>()
    map.set(id, record)
  }
  if (record.get('deleted') === true) record.delete('deleted')
  return record
}

function tombstoneMissing(map: YRecordMap, activeIds: ReadonlySet<string>): void {
  for (const [id, value] of map.entries()) {
    if (!activeIds.has(id) && value instanceof Y.Map && value.get('deleted') !== true) {
      value.set('deleted', true)
    }
  }
}

function syncKeyframes(track: MotionTrack, target: YRecord): void {
  const keyframes = ensureRecordMap(target, 'keyframes')
  const activeIds = new Set<string>()
  track.keyframes.forEach((keyframe, order) => {
    if (!keyframe.id) throw new Error(`MotionSpec v3 keyframe in ${track.id} has no stable id`)
    activeIds.add(keyframe.id)
    const frameMap = activeRecord(keyframes, keyframe.id)
    setIfChanged(frameMap, 'order', order)
    setIfChanged(frameMap, 'id', keyframe.id)
    const activeKeys = new Set(['order', 'id'])
    for (const key of Object.keys(keyframe)) {
      if (key === 'id') continue
      activeKeys.add(key)
      setIfChanged(frameMap, key, Reflect.get(keyframe, key))
    }
    for (const key of frameMap.keys()) {
      if (key !== 'deleted' && !activeKeys.has(key)) frameMap.delete(key)
    }
  })
  tombstoneMissing(keyframes, activeIds)
}

function syncTrack(track: MotionTrack, target: YRecord, order: number): void {
  setIfChanged(target, 'id', track.id)
  setIfChanged(target, 'order', order)
  for (const key of TRACK_VALUE_KEYS) syncOptionalValue(target, key, track[key])
  syncPlainRecord(ensureRecord(target, 'timing'), track.timing)
  if (track.composition) {
    syncPlainRecord(ensureRecord(target, 'composition'), track.composition)
  } else {
    deleteIfPresent(target, 'composition')
  }
  syncKeyframes(track, target)
}

/** Synchronize a validated v3 spec without replacing track/keyframe Y.Maps. */
export function syncMotionSpecToYMap(value: unknown, target: YRecord): MotionSpec {
  const spec = ensureMotionTimelineIds(value)
  if (spec.version !== 3)
    throw new Error('Fine-grained collaborative timelines require MotionSpec v3')

  setIfChanged(target, 'version', 3)
  syncOptionalValue(target, 'reducedMotion', spec.reducedMotion)
  syncOptionalValue(target, 'preset', spec.preset)

  const tracks = ensureRecordMap(target, 'tracks')
  const activeIds = new Set(spec.tracks.map(({ id }) => id))
  spec.tracks.forEach((track, order) => syncTrack(track, activeRecord(tracks, track.id), order))
  tombstoneMissing(tracks, activeIds)
  return spec
}

/** Mark every currently known track deleted while retaining causal tombstones. */
export function clearMotionSpecYMap(target: YRecord): void {
  const tracks = target.get('tracks')
  if (!(tracks instanceof Y.Map)) return
  for (const value of tracks.values()) {
    if (value instanceof Y.Map && value.get('deleted') !== true) value.set('deleted', true)
  }
}

export function createMotionTimelineUndoManager(timelines: Y.Map<YRecord>): Y.UndoManager {
  return new Y.UndoManager(timelines, {
    trackedOrigins: new Set([MOTION_TIMELINE_LOCAL_ORIGIN]),
    captureTimeout: 350
  })
}
