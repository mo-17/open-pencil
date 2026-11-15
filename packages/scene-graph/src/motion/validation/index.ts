import { cloneMotionKeyframe, cloneMotionPath } from '../clone'
import {
  MOTION_LIMITS,
  type MotionEasing,
  type MotionPresetProvenance,
  type MotionSpec,
  type MotionTrack,
  type MotionTrigger,
  type MotionValidationResult
} from '../types'
import { parseTrackKeyframes } from './keyframes'
import {
  invalid,
  isOneOf,
  strictRecord,
  required,
  safeId,
  plainRecord,
  finiteNumber,
  integer,
  MotionValidationError
} from './primitives'
import {
  EXITS,
  parsePath,
  parseTrackComposition,
  validateTrackCompositionChannels,
  parseTiming,
  REDUCED_MOTION
} from './track-timing'
export { MotionValidationError } from './primitives'
export { parseMotionEasing } from './easing'

const TRIGGERS: readonly MotionTrigger[] = [
  'mount',
  'pageEnter',
  'pageExit',
  'hover',
  'press',
  'focus',
  'click',
  'inView',
  'loop'
]

const SAFE_PARAMETER_STRING = /^[\p{L}\p{N} _.-]{0,128}$/u

const MAX_TRACK_NAME_LENGTH = 128

function trackName(value: unknown, path: string): string {
  if (typeof value !== 'string') return invalid(path, 'invalid_type', 'Expected a string')
  const name = value.trim().normalize('NFC')
  if (name.length < 1 || name.length > MAX_TRACK_NAME_LENGTH || /\p{Cc}/u.test(name)) {
    return invalid(
      path,
      'invalid_value',
      `Expected a non-empty display name of at most ${MAX_TRACK_NAME_LENGTH} characters`
    )
  }
  return name
}

function parseTrackOptions(
  track: MotionTrack,
  record: Record<string, unknown>,
  path: string,
  version: MotionSpec['version']
): void {
  if (Object.hasOwn(record, 'exit')) {
    if (isOneOf(record.exit, EXITS)) track.exit = record.exit
    else invalid(`${path}.exit`, 'invalid_value', 'Unknown exit')
  }
  if (version !== 1 && Object.hasOwn(record, 'path')) {
    track.path = parsePath(record.path, `${path}.path`, version)
  }
  const usesPath = track.keyframes.some((keyframe) => keyframe.pathProgress !== undefined)
  if (usesPath !== (track.path !== undefined)) {
    invalid(
      path,
      'invalid_value',
      usesPath
        ? 'pathProgress requires a track path'
        : 'A track path requires pathProgress keyframes'
    )
  }
  if (version === 3 && Object.hasOwn(record, 'name')) {
    track.name = trackName(record.name, `${path}.name`)
  }
  if (version === 3 && Object.hasOwn(record, 'composition')) {
    track.composition = parseTrackComposition(record.composition, `${path}.composition`)
    validateTrackCompositionChannels(track, path)
  }
}

function parseTrack(value: unknown, path: string, version: MotionSpec['version']): MotionTrack {
  let allowedKeys = ['id', 'trigger', 'keyframes', 'timing', 'exit']
  if (version >= 2) allowedKeys = [...allowedKeys, 'path']
  if (version === 3) allowedKeys = [...allowedKeys, 'name', 'composition']
  const record = strictRecord(value, path, allowedKeys)
  const keyframes = parseTrackKeyframes(record, path, version)
  const trigger = required(record, 'trigger', path)
  if (!isOneOf(trigger, TRIGGERS)) {
    return invalid(`${path}.trigger`, 'invalid_value', 'Unknown trigger')
  }
  const track: MotionTrack = {
    id: safeId(required(record, 'id', path), `${path}.id`),
    trigger,
    keyframes,
    timing: parseTiming(required(record, 'timing', path), `${path}.timing`, version)
  }
  parseTrackOptions(track, record, path, version)
  return track
}

function parsePresetParameters(value: unknown, path: string): MotionPresetProvenance['parameters'] {
  const record = plainRecord(value, path)
  const keys = Object.keys(record)
  if (keys.length > MOTION_LIMITS.maxPresetParameters) {
    return invalid(path, 'limit_exceeded', 'Too many preset parameters')
  }
  const parameters: MotionPresetProvenance['parameters'] = {}
  for (const key of keys) {
    safeId(key, `${path}.${key}`)
    const parameter = record[key]
    if (typeof parameter === 'number') parameters[key] = finiteNumber(parameter, `${path}.${key}`)
    else if (typeof parameter === 'boolean') parameters[key] = parameter
    else if (typeof parameter === 'string' && SAFE_PARAMETER_STRING.test(parameter)) {
      parameters[key] = parameter
    } else {
      invalid(
        `${path}.${key}`,
        'invalid_value',
        `Expected a safe scalar of at most ${MOTION_LIMITS.maxParameterStringLength} characters`
      )
    }
  }
  return parameters
}

export function parseMotionPresetProvenance(
  value: unknown,
  path = 'preset'
): MotionPresetProvenance {
  const record = strictRecord(value, path, ['id', 'version', 'parameters'])
  return {
    id: safeId(required(record, 'id', path), `${path}.id`),
    version: integer(required(record, 'version', path), `${path}.version`, 1, 1_000),
    parameters: parsePresetParameters(required(record, 'parameters', path), `${path}.parameters`)
  }
}

export function parseMotionSpec(value: unknown): MotionSpec {
  const record = strictRecord(value, 'motion', ['version', 'tracks', 'reducedMotion', 'preset'])
  const rawVersion = required(record, 'version', 'motion')
  if (rawVersion !== 1 && rawVersion !== 2 && rawVersion !== 3) {
    return invalid(
      'motion.version',
      'invalid_value',
      'Only MotionSpec versions 1, 2, and 3 are supported'
    )
  }
  const version: MotionSpec['version'] = rawVersion
  const rawTracks = required(record, 'tracks', 'motion')
  if (!Array.isArray(rawTracks))
    return invalid('motion.tracks', 'invalid_type', 'Expected an array')
  if (rawTracks.length < 1 || rawTracks.length > MOTION_LIMITS.maxTracks) {
    return invalid(
      'motion.tracks',
      'limit_exceeded',
      `Expected between 1 and ${MOTION_LIMITS.maxTracks} tracks`
    )
  }
  const tracks = rawTracks.map((track, index) =>
    parseTrack(track, `motion.tracks[${index}]`, version)
  )
  const ids = new Set<string>()
  let keyframeCount = 0
  for (const track of tracks) {
    if (ids.has(track.id))
      return invalid('motion.tracks', 'invalid_value', 'Track ids must be unique')
    ids.add(track.id)
    keyframeCount += track.keyframes.length
  }
  if (keyframeCount > MOTION_LIMITS.maxKeyframes) {
    return invalid(
      'motion.tracks',
      'limit_exceeded',
      `A spec may contain at most ${MOTION_LIMITS.maxKeyframes} keyframes`
    )
  }
  const spec: MotionSpec = { version, tracks }
  if (Object.hasOwn(record, 'reducedMotion')) {
    if (!isOneOf(record.reducedMotion, REDUCED_MOTION)) {
      return invalid('motion.reducedMotion', 'invalid_value', 'Unknown reduced-motion policy')
    }
    spec.reducedMotion = record.reducedMotion
  }
  if (Object.hasOwn(record, 'preset')) {
    spec.preset = parseMotionPresetProvenance(record.preset, 'motion.preset')
  }
  return spec
}

export function validateMotionSpec(value: unknown): MotionValidationResult {
  try {
    return { success: true, value: parseMotionSpec(value) }
  } catch (error) {
    if (error instanceof MotionValidationError) return { success: false, issues: error.issues }
    throw error
  }
}

export function isMotionSpec(value: unknown): value is MotionSpec {
  return validateMotionSpec(value).success
}

function cloneEasing(easing: MotionEasing | undefined): MotionEasing | undefined {
  return typeof easing === 'object' ? { ...easing } : easing
}

/** Return a fresh copy without sharing any mutable nested MotionSpec values. */
export function cloneMotionSpec(spec: MotionSpec): MotionSpec {
  const copy: MotionSpec = {
    version: spec.version,
    tracks: spec.tracks.map((track) => {
      const keyframes = track.keyframes.map(cloneMotionKeyframe)
      const timing = { ...track.timing }
      if (track.timing.easing === undefined) delete timing.easing
      else timing.easing = cloneEasing(track.timing.easing)
      const trackCopy = { ...track, keyframes, timing }
      if (track.composition) trackCopy.composition = { ...track.composition }
      if (track.path) {
        trackCopy.path = cloneMotionPath(track.path)
      }
      return trackCopy
    })
  }
  if (spec.reducedMotion !== undefined) copy.reducedMotion = spec.reducedMotion
  if (spec.preset) {
    copy.preset = { ...spec.preset, parameters: { ...spec.preset.parameters } }
  }
  return copy
}

/** Upgrade validated v1 data to the v2 envelope without changing its behavior. */
export function upgradeMotionSpecV2(value: unknown): MotionSpec {
  const spec = parseMotionSpec(value)
  if (spec.version !== 1) return spec
  return { ...spec, version: 2 }
}

/** Upgrade validated v1/v2 data to the v3 envelope without changing behavior. */
export function upgradeMotionSpecV3(value: unknown): MotionSpec {
  const spec = parseMotionSpec(value)
  if (spec.version === 3) return spec
  return { ...spec, version: 3 }
}
