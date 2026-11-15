import {
  MOTION_LIMITS,
  type MotionEaseMode,
  type MotionEasing,
  type MotionEasingName,
  type MotionSpec
} from '../types'
import {
  isOneOf,
  invalid,
  plainRecord,
  required,
  strictRecord,
  boundedNumber,
  integer
} from './primitives'

const EASING_NAMES: readonly MotionEasingName[] = [
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out'
]

const EASE_MODES: readonly MotionEaseMode[] = ['in', 'out', 'inOut']

function easeMode(value: unknown, path: string): MotionEaseMode {
  if (!isOneOf(value, EASE_MODES)) {
    return invalid(path, 'invalid_value', 'Expected in, out, or inOut')
  }
  return value
}

export function parseMotionEasing(
  value: unknown,
  path: string,
  version: MotionSpec['version']
): MotionEasing {
  if (typeof value === 'string') {
    if (!isOneOf(value, EASING_NAMES)) return invalid(path, 'invalid_value', 'Unknown easing')
    return value
  }
  const raw = plainRecord(value, path)
  const type = required(raw, 'type', path)
  if (type === 'cubicBezier') {
    const record = strictRecord(value, path, ['type', 'x1', 'y1', 'x2', 'y2'])
    return {
      type: 'cubicBezier',
      x1: boundedNumber(required(record, 'x1', path), `${path}.x1`, 0, 1),
      y1: boundedNumber(
        required(record, 'y1', path),
        `${path}.y1`,
        MOTION_LIMITS.cubicBezierY.min,
        MOTION_LIMITS.cubicBezierY.max
      ),
      x2: boundedNumber(required(record, 'x2', path), `${path}.x2`, 0, 1),
      y2: boundedNumber(
        required(record, 'y2', path),
        `${path}.y2`,
        MOTION_LIMITS.cubicBezierY.min,
        MOTION_LIMITS.cubicBezierY.max
      )
    }
  }
  if (version === 1) {
    return invalid(`${path}.type`, 'invalid_value', 'MotionSpec v1 only supports cubicBezier')
  }
  if (type === 'hold') {
    strictRecord(value, path, ['type'])
    return { type: 'hold' }
  }
  if (type === 'steps') {
    const record = strictRecord(value, path, ['type', 'steps', 'position'])
    const position = required(record, 'position', path)
    if (position !== 'start' && position !== 'end') {
      return invalid(`${path}.position`, 'invalid_value', 'Expected start or end')
    }
    return {
      type: 'steps',
      steps: integer(
        required(record, 'steps', path),
        `${path}.steps`,
        MOTION_LIMITS.steps.min,
        MOTION_LIMITS.steps.max
      ),
      position
    }
  }
  if (type === 'spring') {
    const record = strictRecord(value, path, ['type', 'mass', 'stiffness', 'damping', 'velocity'])
    return {
      type: 'spring',
      mass: boundedNumber(
        required(record, 'mass', path),
        `${path}.mass`,
        MOTION_LIMITS.springMass.min,
        MOTION_LIMITS.springMass.max
      ),
      stiffness: boundedNumber(
        required(record, 'stiffness', path),
        `${path}.stiffness`,
        MOTION_LIMITS.springStiffness.min,
        MOTION_LIMITS.springStiffness.max
      ),
      damping: boundedNumber(
        required(record, 'damping', path),
        `${path}.damping`,
        MOTION_LIMITS.springDamping.min,
        MOTION_LIMITS.springDamping.max
      ),
      velocity: boundedNumber(
        required(record, 'velocity', path),
        `${path}.velocity`,
        MOTION_LIMITS.physicalVelocity.min,
        MOTION_LIMITS.physicalVelocity.max
      )
    }
  }
  if (type === 'inertia') {
    const record = strictRecord(value, path, ['type', 'velocity', 'deceleration'])
    return {
      type: 'inertia',
      velocity: boundedNumber(
        required(record, 'velocity', path),
        `${path}.velocity`,
        MOTION_LIMITS.physicalVelocity.min,
        MOTION_LIMITS.physicalVelocity.max
      ),
      deceleration: boundedNumber(
        required(record, 'deceleration', path),
        `${path}.deceleration`,
        MOTION_LIMITS.inertiaDeceleration.min,
        MOTION_LIMITS.inertiaDeceleration.max
      )
    }
  }
  if (type === 'power') {
    const record = strictRecord(value, path, ['type', 'mode', 'power'])
    return {
      type: 'power',
      mode: easeMode(required(record, 'mode', path), `${path}.mode`),
      power: integer(required(record, 'power', path), `${path}.power`, 1, 4) as 1 | 2 | 3 | 4
    }
  }
  if (type === 'sine' || type === 'expo' || type === 'circ' || type === 'bounce') {
    const record = strictRecord(value, path, ['type', 'mode'])
    return {
      type,
      mode: easeMode(required(record, 'mode', path), `${path}.mode`)
    }
  }
  if (type === 'back') {
    const record = strictRecord(value, path, ['type', 'mode', 'overshoot'])
    return {
      type: 'back',
      mode: easeMode(required(record, 'mode', path), `${path}.mode`),
      overshoot: boundedNumber(
        required(record, 'overshoot', path),
        `${path}.overshoot`,
        MOTION_LIMITS.backOvershoot.min,
        MOTION_LIMITS.backOvershoot.max
      )
    }
  }
  if (type === 'elastic') {
    const record = strictRecord(value, path, ['type', 'mode', 'amplitude', 'period'])
    return {
      type: 'elastic',
      mode: easeMode(required(record, 'mode', path), `${path}.mode`),
      amplitude: boundedNumber(
        required(record, 'amplitude', path),
        `${path}.amplitude`,
        MOTION_LIMITS.elasticAmplitude.min,
        MOTION_LIMITS.elasticAmplitude.max
      ),
      period: boundedNumber(
        required(record, 'period', path),
        `${path}.period`,
        MOTION_LIMITS.elasticPeriod.min,
        MOTION_LIMITS.elasticPeriod.max
      )
    }
  }
  return invalid(`${path}.type`, 'invalid_value', 'Unknown easing type')
}
