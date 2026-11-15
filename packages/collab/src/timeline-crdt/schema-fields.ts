import type * as Y from 'yjs'

import { type MotionKeyframe, type MotionTrack } from '@open-pencil/scene-graph/motion'

export const MOTION_TIMELINE_CRDT_LIMITS = Object.freeze({
  maxStoredTimelineNodes: 256,
  maxStoredTracksPerNode: 64,
  maxStoredKeyframesPerTrack: 128,
  maxValueDepth: 8,
  maxValueEntriesPerNode: 131_072,
  maxValueBytesPerNode: 2 * 1024 * 1024,
  maxArrayEntries: 1_024,
  maxObjectEntries: 64,
  maxStringCodeUnits: 16_384,
  maxConflicts: 32
})

export type YRecord = Y.Map<unknown>

export type YRecordMap = Y.Map<YRecord>

export const KEYFRAME_CHANNELS = [
  'opacity',
  'x',
  'y',
  'scaleX',
  'scaleY',
  'rotate',
  'originX',
  'originY',
  'width',
  'height',
  'cornerRadius',
  'fillColor',
  'strokeColor',
  'strokeWidth',
  'blur',
  'shadowX',
  'shadowY',
  'shadowBlur',
  'shadowSpread',
  'shadowColor',
  'pathProgress',
  'trimStart',
  'trimEnd',
  'trimOffset',
  'gap',
  'rowGap',
  'columnGap',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'paints',
  'gradientStops',
  'effects',
  'cornerRadii',
  'textReveal',
  'fontAxes',
  'vectorMorph'
] as const satisfies readonly (keyof MotionKeyframe)[]

export const TRACK_VALUE_KEYS = [
  'name',
  'trigger',
  'exit',
  'path'
] as const satisfies readonly (keyof MotionTrack)[]

export const ROOT_KEYS = new Set(['version', 'reducedMotion', 'preset', 'tracks'])

export const TRACK_KEYS = new Set([
  'deleted',
  'id',
  'order',
  ...TRACK_VALUE_KEYS,
  'timing',
  'composition',
  'keyframes'
])

export const TRACK_PLAIN_VALUE_KEYS = ['id', 'order', ...TRACK_VALUE_KEYS] as const

export const TIMING_KEYS = new Set([
  'durationMs',
  'delayMs',
  'easing',
  'iterations',
  'direction',
  'fill'
])

export const COMPOSITION_KEYS = new Set(['mode', 'weight', 'priority'])

export const KEYFRAME_KEYS = new Set([
  'deleted',
  'id',
  'order',
  'offset',
  'easing',
  ...KEYFRAME_CHANNELS
])

export const KEYFRAME_PLAIN_VALUE_KEYS = ['offset', 'easing', ...KEYFRAME_CHANNELS] as const

export const SAFE_RECORD_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

export const DANGEROUS_RECORD_IDS = new Set(['constructor', 'prototype', '__proto__', 'javascript'])
