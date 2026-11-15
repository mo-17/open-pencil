import { getMotionChannels } from '../channels'
import {
  MOTION_LIMITS,
  type MotionDirection,
  type MotionFill,
  type MotionPath,
  type MotionSpec,
  type MotionTiming,
  type MotionTrack,
  type MotionTrackComposition
} from '../types'
import { parseMotionEasing } from './easing'
import {
  strictRecord,
  boundedNumber,
  required,
  isOneOf,
  invalid,
  boundedArray,
  parsePathPoint,
  plainRecord,
  integer
} from './primitives'

const DIRECTIONS: readonly MotionDirection[] = [
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse'
]

const FILLS: readonly MotionFill[] = ['none', 'forwards', 'backwards', 'both']

export const EXITS = ['none', 'reverse', 'reset'] as const

export const REDUCED_MOTION = ['reduce', 'disable', 'allow'] as const

const COMPOSITE_MODES: readonly MotionTrackComposition['mode'][] = ['replace', 'add', 'accumulate']

const COMPOSABLE_CHANNELS = new Set(['opacity', 'translate', 'scale', 'rotate'])

export function parseTiming(
  value: unknown,
  path: string,
  version: MotionSpec['version']
): MotionTiming {
  const record = strictRecord(value, path, [
    'durationMs',
    'delayMs',
    'easing',
    'iterations',
    'direction',
    'fill'
  ])
  const timing: MotionTiming = {
    durationMs: boundedNumber(
      required(record, 'durationMs', path),
      `${path}.durationMs`,
      MOTION_LIMITS.durationMs.min,
      MOTION_LIMITS.durationMs.max
    )
  }
  if (Object.hasOwn(record, 'delayMs')) {
    timing.delayMs = boundedNumber(
      record.delayMs,
      `${path}.delayMs`,
      MOTION_LIMITS.delayMs.min,
      MOTION_LIMITS.delayMs.max
    )
  }
  if (Object.hasOwn(record, 'easing')) {
    timing.easing = parseMotionEasing(record.easing, `${path}.easing`, version)
  }
  if (Object.hasOwn(record, 'iterations')) {
    timing.iterations =
      record.iterations === 'infinite'
        ? 'infinite'
        : boundedNumber(
            record.iterations,
            `${path}.iterations`,
            MOTION_LIMITS.iterations.min,
            MOTION_LIMITS.iterations.max
          )
  }
  if (Object.hasOwn(record, 'direction')) {
    if (!isOneOf(record.direction, DIRECTIONS)) {
      return invalid(`${path}.direction`, 'invalid_value', 'Unknown direction')
    }
    timing.direction = record.direction
  }
  if (Object.hasOwn(record, 'fill')) {
    if (!isOneOf(record.fill, FILLS))
      return invalid(`${path}.fill`, 'invalid_value', 'Unknown fill')
    timing.fill = record.fill
  }
  return timing
}

function parseAutoRotate(record: Record<string, unknown>, path: string): boolean | undefined {
  if (!Object.hasOwn(record, 'autoRotate')) return undefined
  if (typeof record.autoRotate !== 'boolean') {
    return invalid(`${path}.autoRotate`, 'invalid_type', 'Expected a boolean')
  }
  return record.autoRotate
}

function parsePolylinePath(value: unknown, path: string, explicitVersion: boolean): MotionPath {
  const record = strictRecord(
    value,
    path,
    explicitVersion ? ['version', 'points', 'autoRotate'] : ['points', 'autoRotate']
  )
  if (explicitVersion && record.version !== 1) {
    return invalid(`${path}.version`, 'invalid_value', 'Expected polyline path version 1')
  }
  const points = boundedArray(
    required(record, 'points', path),
    `${path}.points`,
    MOTION_LIMITS.maxPathPoints,
    'path points'
  )
  if (points.length < 2) {
    return invalid(`${path}.points`, 'limit_exceeded', 'Expected at least 2 path points')
  }
  const autoRotate = parseAutoRotate(record, path)
  return {
    ...(explicitVersion ? { version: 1 as const } : {}),
    points: points.map((point, index) => parsePathPoint(point, `${path}.points[${index}]`)),
    ...(autoRotate === undefined ? {} : { autoRotate })
  }
}

function parseCubicPath(value: unknown, path: string): MotionPath {
  const record = strictRecord(value, path, ['version', 'start', 'segments', 'autoRotate'])
  if (record.version !== 2) {
    return invalid(`${path}.version`, 'invalid_value', 'Expected cubic path version 2')
  }
  const segments = boundedArray(
    required(record, 'segments', path),
    `${path}.segments`,
    MOTION_LIMITS.maxPathSegments,
    'cubic path segments'
  ).map((candidate, index) => {
    const segmentPath = `${path}.segments[${index}]`
    const segment = strictRecord(candidate, segmentPath, ['control1', 'control2', 'end'])
    return {
      control1: parsePathPoint(
        required(segment, 'control1', segmentPath),
        `${segmentPath}.control1`
      ),
      control2: parsePathPoint(
        required(segment, 'control2', segmentPath),
        `${segmentPath}.control2`
      ),
      end: parsePathPoint(required(segment, 'end', segmentPath), `${segmentPath}.end`)
    }
  })
  const autoRotate = parseAutoRotate(record, path)
  return {
    version: 2,
    start: parsePathPoint(required(record, 'start', path), `${path}.start`),
    segments,
    ...(autoRotate === undefined ? {} : { autoRotate })
  }
}

export function parsePath(
  value: unknown,
  path: string,
  specVersion: MotionSpec['version']
): MotionPath {
  if (specVersion !== 3) return parsePolylinePath(value, path, false)
  const record = plainRecord(value, path)
  if (!Object.hasOwn(record, 'version')) return parsePolylinePath(value, path, false)
  if (record.version === 1) return parsePolylinePath(value, path, true)
  if (record.version === 2) return parseCubicPath(value, path)
  return invalid(`${path}.version`, 'invalid_value', 'Unknown Motion path version')
}

export function parseTrackComposition(value: unknown, path: string): MotionTrackComposition {
  const record = strictRecord(value, path, ['mode', 'weight', 'priority'])
  const mode = required(record, 'mode', path)
  if (!isOneOf(mode, COMPOSITE_MODES)) {
    return invalid(`${path}.mode`, 'invalid_value', 'Unknown track composition mode')
  }
  const composition: MotionTrackComposition = { mode }
  if (Object.hasOwn(record, 'weight')) {
    composition.weight = boundedNumber(record.weight, `${path}.weight`, 0, 1)
  }
  if (Object.hasOwn(record, 'priority')) {
    composition.priority = integer(record.priority, `${path}.priority`, -1_000, 1_000)
  }
  return composition
}

export function validateTrackCompositionChannels(track: MotionTrack, path: string): void {
  const composition = track.composition
  if (!composition) return
  const channels = getMotionChannels(track.keyframes)
  const unsupported = Object.entries(channels)
    .filter(([channel, active]) => active && !COMPOSABLE_CHANNELS.has(channel))
    .map(([channel]) => channel)
  if (unsupported.length === 0) return
  if (composition.mode !== 'replace') {
    invalid(
      `${path}.composition.mode`,
      'invalid_value',
      `Non-replace composition only supports transform and opacity channels; unsupported: ${unsupported.join(', ')}`
    )
  }
  if ((composition.weight ?? 1) !== 1) {
    invalid(
      `${path}.composition.weight`,
      'invalid_value',
      `Weighted composition only supports transform and opacity channels; unsupported: ${unsupported.join(', ')}`
    )
  }
}
