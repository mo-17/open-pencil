import {
  MOTION_LIMITS,
  type MotionCornerRadii,
  type MotionEffectTarget,
  type MotionFontAxisTarget,
  type MotionGradientStopTarget,
  type MotionPaintKind,
  type MotionPaintTarget,
  type MotionVectorMorph
} from '../types'
import {
  boundedArray,
  strictRecord,
  required,
  isOneOf,
  invalid,
  targetIndex,
  parseColor,
  boundedNumber,
  assertUniqueTargets,
  plainRecord,
  parsePathPoint
} from './primitives'

const SAFE_TOPOLOGY_ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/

const FONT_AXIS_TAG = /^[A-Za-z0-9]{4}$/

const PAINT_KINDS: readonly MotionPaintKind[] = ['fill', 'stroke']

export function parsePaintTargets(value: unknown, path: string): MotionPaintTarget[] {
  const targets = boundedArray(value, path, MOTION_LIMITS.maxPaintTargets, 'paint targets').map(
    (candidate, index): MotionPaintTarget => {
      const targetPath = `${path}[${index}]`
      const record = strictRecord(candidate, targetPath, ['kind', 'index', 'color', 'opacity'])
      const kind = required(record, 'kind', targetPath)
      if (!isOneOf(kind, PAINT_KINDS)) {
        return invalid(`${targetPath}.kind`, 'invalid_value', 'Unknown paint kind')
      }
      const target: MotionPaintTarget = {
        kind,
        index: targetIndex(required(record, 'index', targetPath), `${targetPath}.index`)
      }
      if (Object.hasOwn(record, 'color')) {
        target.color = parseColor(record.color, `${targetPath}.color`)
      }
      if (Object.hasOwn(record, 'opacity')) {
        target.opacity = boundedNumber(
          record.opacity,
          `${targetPath}.opacity`,
          MOTION_LIMITS.opacity.min,
          MOTION_LIMITS.opacity.max
        )
      }
      if (target.color === undefined && target.opacity === undefined) {
        return invalid(targetPath, 'invalid_value', 'A paint target requires color or opacity')
      }
      return target
    }
  )
  assertUniqueTargets(
    targets.map((target) => `${target.kind}:${target.index}`),
    path,
    'Paint'
  )
  return targets
}

export function parseGradientStopTargets(value: unknown, path: string): MotionGradientStopTarget[] {
  const targets = boundedArray(
    value,
    path,
    MOTION_LIMITS.maxGradientStopTargets,
    'gradient stop targets'
  ).map((candidate, index): MotionGradientStopTarget => {
    const targetPath = `${path}[${index}]`
    const record = strictRecord(candidate, targetPath, [
      'kind',
      'paintIndex',
      'stopIndex',
      'position',
      'color'
    ])
    const kind = required(record, 'kind', targetPath)
    if (!isOneOf(kind, PAINT_KINDS)) {
      return invalid(`${targetPath}.kind`, 'invalid_value', 'Unknown paint kind')
    }
    return {
      kind,
      paintIndex: targetIndex(
        required(record, 'paintIndex', targetPath),
        `${targetPath}.paintIndex`
      ),
      stopIndex: targetIndex(required(record, 'stopIndex', targetPath), `${targetPath}.stopIndex`),
      position: boundedNumber(
        required(record, 'position', targetPath),
        `${targetPath}.position`,
        MOTION_LIMITS.normalized.min,
        MOTION_LIMITS.normalized.max
      ),
      color: parseColor(required(record, 'color', targetPath), `${targetPath}.color`)
    }
  })
  assertUniqueTargets(
    targets.map((target) => `${target.kind}:${target.paintIndex}:${target.stopIndex}`),
    path,
    'Gradient stop'
  )
  return targets
}

export function parseEffectTargets(value: unknown, path: string): MotionEffectTarget[] {
  const targets = boundedArray(value, path, MOTION_LIMITS.maxEffectTargets, 'effect targets').map(
    (candidate, index): MotionEffectTarget => {
      const targetPath = `${path}[${index}]`
      const raw = plainRecord(candidate, targetPath)
      const kind = required(raw, 'kind', targetPath)
      if (kind === 'blur') {
        const record = strictRecord(candidate, targetPath, ['kind', 'index', 'radius'])
        return {
          kind,
          index: targetIndex(required(record, 'index', targetPath), `${targetPath}.index`),
          radius: boundedNumber(
            required(record, 'radius', targetPath),
            `${targetPath}.radius`,
            MOTION_LIMITS.blur.min,
            MOTION_LIMITS.blur.max
          )
        }
      }
      if (kind === 'shadow') {
        const record = strictRecord(candidate, targetPath, [
          'kind',
          'index',
          'x',
          'y',
          'blur',
          'spread',
          'color'
        ])
        return {
          kind,
          index: targetIndex(required(record, 'index', targetPath), `${targetPath}.index`),
          x: boundedNumber(
            required(record, 'x', targetPath),
            `${targetPath}.x`,
            MOTION_LIMITS.shadowOffset.min,
            MOTION_LIMITS.shadowOffset.max
          ),
          y: boundedNumber(
            required(record, 'y', targetPath),
            `${targetPath}.y`,
            MOTION_LIMITS.shadowOffset.min,
            MOTION_LIMITS.shadowOffset.max
          ),
          blur: boundedNumber(
            required(record, 'blur', targetPath),
            `${targetPath}.blur`,
            MOTION_LIMITS.blur.min,
            MOTION_LIMITS.blur.max
          ),
          spread: boundedNumber(
            required(record, 'spread', targetPath),
            `${targetPath}.spread`,
            MOTION_LIMITS.shadowSpread.min,
            MOTION_LIMITS.shadowSpread.max
          ),
          color: parseColor(required(record, 'color', targetPath), `${targetPath}.color`)
        }
      }
      return invalid(`${targetPath}.kind`, 'invalid_value', 'Unknown effect kind')
    }
  )
  assertUniqueTargets(
    targets.map((target) => String(target.index)),
    path,
    'Effect'
  )
  return targets
}

export function parseCornerRadii(value: unknown, path: string): MotionCornerRadii {
  const record = strictRecord(value, path, ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'])
  const result = {} as MotionCornerRadii
  for (const corner of ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'] as const) {
    result[corner] = boundedNumber(
      required(record, corner, path),
      `${path}.${corner}`,
      MOTION_LIMITS.cornerRadius.min,
      MOTION_LIMITS.cornerRadius.max
    )
  }
  return result
}

export function parseFontAxes(value: unknown, path: string): MotionFontAxisTarget[] {
  const axes = boundedArray(value, path, MOTION_LIMITS.maxFontAxes, 'font axes').map(
    (candidate, index): MotionFontAxisTarget => {
      const axisPath = `${path}[${index}]`
      const record = strictRecord(candidate, axisPath, ['tag', 'value'])
      const tag = required(record, 'tag', axisPath)
      if (typeof tag !== 'string' || !FONT_AXIS_TAG.test(tag)) {
        return invalid(`${axisPath}.tag`, 'invalid_value', 'Expected a four-character ASCII tag')
      }
      return {
        tag,
        value: boundedNumber(
          required(record, 'value', axisPath),
          `${axisPath}.value`,
          MOTION_LIMITS.fontAxisValue.min,
          MOTION_LIMITS.fontAxisValue.max
        )
      }
    }
  )
  assertUniqueTargets(
    axes.map((axis) => axis.tag),
    path,
    'Font axis'
  )
  return axes
}

export function parseVectorMorph(value: unknown, path: string): MotionVectorMorph {
  const record = strictRecord(value, path, ['topologyId', 'points'])
  const topologyId = required(record, 'topologyId', path)
  if (typeof topologyId !== 'string' || !SAFE_TOPOLOGY_ID.test(topologyId)) {
    return invalid(
      `${path}.topologyId`,
      'invalid_value',
      `Expected a safe topology id of at most ${MOTION_LIMITS.maxTopologyIdLength} characters`
    )
  }
  return {
    topologyId,
    points: boundedArray(
      required(record, 'points', path),
      `${path}.points`,
      MOTION_LIMITS.maxVectorMorphPoints,
      'vector morph points'
    ).map((point, index) => parsePathPoint(point, `${path}.points[${index}]`))
  }
}
