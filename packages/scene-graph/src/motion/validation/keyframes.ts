import { MOTION_LIMITS, type MotionKeyframe, type MotionSpec } from '../types'
import {
  parsePaintTargets,
  parseGradientStopTargets,
  parseEffectTargets,
  parseCornerRadii,
  parseFontAxes,
  parseVectorMorph
} from './advanced-fields'
import { parseMotionEasing } from './easing'
import { boundedNumber, parseColor, invalid, strictRecord, required, safeId } from './primitives'

const V1_KEYFRAME_KEYS = [
  'offset',
  'opacity',
  'x',
  'y',
  'scaleX',
  'scaleY',
  'rotate',
  'easing'
] as const

const V2_KEYFRAME_KEYS = [
  ...V1_KEYFRAME_KEYS,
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
  'paddingLeft'
] as const

const V3_ADVANCED_KEYFRAME_KEYS = [
  'paints',
  'gradientStops',
  'effects',
  'cornerRadii',
  'textReveal',
  'fontAxes',
  'vectorMorph'
] as const

const V3_KEYFRAME_KEYS = ['id', ...V2_KEYFRAME_KEYS, ...V3_ADVANCED_KEYFRAME_KEYS] as const

const BASE_BOUNDED_KEYFRAME_FIELDS = {
  opacity: MOTION_LIMITS.opacity,
  x: MOTION_LIMITS.translate,
  y: MOTION_LIMITS.translate,
  scaleX: MOTION_LIMITS.scale,
  scaleY: MOTION_LIMITS.scale,
  rotate: MOTION_LIMITS.rotate
} as const

const V2_BOUNDED_KEYFRAME_FIELDS = {
  originX: MOTION_LIMITS.normalized,
  originY: MOTION_LIMITS.normalized,
  width: MOTION_LIMITS.dimension,
  height: MOTION_LIMITS.dimension,
  cornerRadius: MOTION_LIMITS.cornerRadius,
  strokeWidth: MOTION_LIMITS.strokeWidth,
  blur: MOTION_LIMITS.blur,
  shadowX: MOTION_LIMITS.shadowOffset,
  shadowY: MOTION_LIMITS.shadowOffset,
  shadowBlur: MOTION_LIMITS.blur,
  shadowSpread: MOTION_LIMITS.shadowSpread,
  pathProgress: MOTION_LIMITS.normalized,
  trimStart: MOTION_LIMITS.normalized,
  trimEnd: MOTION_LIMITS.normalized,
  trimOffset: MOTION_LIMITS.trimOffset,
  gap: MOTION_LIMITS.layout,
  rowGap: MOTION_LIMITS.layout,
  columnGap: MOTION_LIMITS.layout,
  paddingTop: MOTION_LIMITS.layout,
  paddingRight: MOTION_LIMITS.layout,
  paddingBottom: MOTION_LIMITS.layout,
  paddingLeft: MOTION_LIMITS.layout
} as const

type BoundedKeyframeField =
  | keyof typeof BASE_BOUNDED_KEYFRAME_FIELDS
  | keyof typeof V2_BOUNDED_KEYFRAME_FIELDS

const V2_CHANNEL_KEYS = V2_KEYFRAME_KEYS.filter(
  (key) => !V1_KEYFRAME_KEYS.includes(key as (typeof V1_KEYFRAME_KEYS)[number])
) as ReadonlyArray<Exclude<(typeof V2_KEYFRAME_KEYS)[number], (typeof V1_KEYFRAME_KEYS)[number]>>

function parseBoundedKeyframeFields(
  record: Record<string, unknown>,
  keyframe: MotionKeyframe,
  path: string,
  fields: Readonly<Partial<Record<BoundedKeyframeField, Readonly<{ min: number; max: number }>>>>
): void {
  const target: Partial<Record<BoundedKeyframeField, number>> = keyframe
  for (const field of Object.keys(fields) as BoundedKeyframeField[]) {
    if (!Object.hasOwn(record, field)) continue
    const limit = fields[field]
    if (!limit) continue
    target[field] = boundedNumber(record[field], `${path}.${field}`, limit.min, limit.max)
  }
}

function parseV2KeyframeFields(
  record: Record<string, unknown>,
  keyframe: MotionKeyframe,
  path: string
): void {
  parseBoundedKeyframeFields(record, keyframe, path, V2_BOUNDED_KEYFRAME_FIELDS)
  for (const field of ['fillColor', 'strokeColor', 'shadowColor'] as const) {
    if (Object.hasOwn(record, field))
      keyframe[field] = parseColor(record[field], `${path}.${field}`)
  }
  if (
    keyframe.trimStart !== undefined &&
    keyframe.trimEnd !== undefined &&
    keyframe.trimStart > keyframe.trimEnd
  ) {
    invalid(path, 'invalid_value', 'trimStart must not exceed trimEnd')
  }
}

function parseV3KeyframeFields(
  record: Record<string, unknown>,
  keyframe: MotionKeyframe,
  path: string
): void {
  if (Object.hasOwn(record, 'paints')) {
    keyframe.paints = parsePaintTargets(record.paints, `${path}.paints`)
  }
  if (Object.hasOwn(record, 'gradientStops')) {
    keyframe.gradientStops = parseGradientStopTargets(record.gradientStops, `${path}.gradientStops`)
  }
  if (Object.hasOwn(record, 'effects')) {
    keyframe.effects = parseEffectTargets(record.effects, `${path}.effects`)
  }
  if (Object.hasOwn(record, 'cornerRadii')) {
    keyframe.cornerRadii = parseCornerRadii(record.cornerRadii, `${path}.cornerRadii`)
  }
  if (Object.hasOwn(record, 'textReveal')) {
    keyframe.textReveal = boundedNumber(
      record.textReveal,
      `${path}.textReveal`,
      MOTION_LIMITS.normalized.min,
      MOTION_LIMITS.normalized.max
    )
  }
  if (Object.hasOwn(record, 'fontAxes')) {
    keyframe.fontAxes = parseFontAxes(record.fontAxes, `${path}.fontAxes`)
  }
  if (Object.hasOwn(record, 'vectorMorph')) {
    keyframe.vectorMorph = parseVectorMorph(record.vectorMorph, `${path}.vectorMorph`)
  }
}

function parseKeyframe(
  value: unknown,
  path: string,
  version: MotionSpec['version']
): MotionKeyframe {
  let allowedKeys: readonly string[] = V1_KEYFRAME_KEYS
  if (version === 2) allowedKeys = V2_KEYFRAME_KEYS
  if (version === 3) allowedKeys = V3_KEYFRAME_KEYS
  const record = strictRecord(value, path, allowedKeys)
  const keyframe: MotionKeyframe = {
    offset: boundedNumber(required(record, 'offset', path), `${path}.offset`, 0, 1)
  }
  if (version === 3 && Object.hasOwn(record, 'id')) {
    keyframe.id = safeId(record.id, `${path}.id`)
  }
  parseBoundedKeyframeFields(record, keyframe, path, BASE_BOUNDED_KEYFRAME_FIELDS)
  if (version !== 1) parseV2KeyframeFields(record, keyframe, path)
  if (Object.hasOwn(record, 'easing')) {
    keyframe.easing = parseMotionEasing(record.easing, `${path}.easing`, version)
  }
  if (version === 3) parseV3KeyframeFields(record, keyframe, path)
  return keyframe
}

export function parseTrackKeyframes(
  record: Record<string, unknown>,
  path: string,
  version: MotionSpec['version']
): MotionKeyframe[] {
  const rawKeyframes = required(record, 'keyframes', path)
  if (!Array.isArray(rawKeyframes)) {
    return invalid(`${path}.keyframes`, 'invalid_type', 'Expected an array')
  }
  if (rawKeyframes.length < 2 || rawKeyframes.length > MOTION_LIMITS.maxKeyframes) {
    return invalid(
      `${path}.keyframes`,
      'limit_exceeded',
      `Expected between 2 and ${MOTION_LIMITS.maxKeyframes} keyframes`
    )
  }
  const keyframes = rawKeyframes.map((keyframe, index) =>
    parseKeyframe(keyframe, `${path}.keyframes[${index}]`, version)
  )
  validateTrackKeyframes(keyframes, path, version)
  return keyframes
}

function validateTrackKeyframes(
  keyframes: MotionKeyframe[],
  path: string,
  version: MotionSpec['version']
): void {
  if (keyframes[0].offset !== 0 || keyframes.at(-1)?.offset !== 1) {
    invalid(`${path}.keyframes`, 'invalid_value', 'First offset must be 0 and last offset 1')
  }
  for (let index = 1; index < keyframes.length; index++) {
    if (keyframes[index].offset < keyframes[index - 1].offset) {
      invalid(
        `${path}.keyframes[${index}].offset`,
        'invalid_value',
        'Offsets must be non-decreasing'
      )
    }
  }
  if (version !== 1) {
    const channelKeys =
      version === 3 ? [...V2_CHANNEL_KEYS, ...V3_ADVANCED_KEYFRAME_KEYS] : V2_CHANNEL_KEYS
    for (const field of channelKeys) {
      const authored = keyframes.filter((keyframe) => keyframe[field] !== undefined).length
      if (authored > 0 && authored !== keyframes.length) {
        invalid(
          `${path}.keyframes`,
          'invalid_value',
          `MotionSpec v2+ channel ${field} must be present on every keyframe when used`
        )
      }
    }
  }
  if (version === 3) validateAdvancedChannelTopology(keyframes, path)
  if (version === 3) {
    const ids = new Set<string>()
    for (let index = 0; index < keyframes.length; index++) {
      const id = keyframes[index].id
      if (!id) continue
      if (ids.has(id)) {
        invalid(
          `${path}.keyframes[${index}].id`,
          'invalid_value',
          'Keyframe ids must be unique within a track'
        )
      }
      ids.add(id)
    }
  }
}

function validateMatchingSignatures(
  keyframes: readonly MotionKeyframe[],
  path: string,
  field: (typeof V3_ADVANCED_KEYFRAME_KEYS)[number],
  signature: (keyframe: MotionKeyframe) => string | undefined
): void {
  const expected = signature(keyframes[0])
  if (expected === undefined) return
  for (let index = 1; index < keyframes.length; index++) {
    if (signature(keyframes[index]) !== expected) {
      invalid(
        `${path}.keyframes[${index}].${field}`,
        'invalid_value',
        `${field} target topology must match every keyframe`
      )
    }
  }
}

function validateAdvancedChannelTopology(keyframes: readonly MotionKeyframe[], path: string): void {
  validateMatchingSignatures(keyframes, path, 'paints', (keyframe) =>
    keyframe.paints
      ?.map(
        (target) =>
          `${target.kind}:${target.index}:${target.color === undefined ? 0 : 1}:${target.opacity === undefined ? 0 : 1}`
      )
      .join('|')
  )
  validateMatchingSignatures(keyframes, path, 'gradientStops', (keyframe) =>
    keyframe.gradientStops
      ?.map((target) => `${target.kind}:${target.paintIndex}:${target.stopIndex}`)
      .join('|')
  )
  validateMatchingSignatures(keyframes, path, 'effects', (keyframe) =>
    keyframe.effects?.map((target) => `${target.kind}:${target.index}`).join('|')
  )
  validateMatchingSignatures(keyframes, path, 'fontAxes', (keyframe) =>
    keyframe.fontAxes?.map((axis) => axis.tag).join('|')
  )
  validateMatchingSignatures(keyframes, path, 'vectorMorph', (keyframe) => {
    const morph = keyframe.vectorMorph
    return morph ? `${morph.topologyId}:${morph.points.length}` : undefined
  })
}
