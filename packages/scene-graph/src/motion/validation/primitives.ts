import {
  MOTION_LIMITS,
  type MotionColor,
  type MotionPathPoint,
  type MotionValidationIssue
} from '../types'
import { createMotionValidationHelpers, MotionIssueValidationError } from './helpers'

export class MotionValidationError extends MotionIssueValidationError {
  constructor(issues: MotionValidationIssue[]) {
    super(issues)
    this.name = 'MotionValidationError'
  }
}

const SAFE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

const DANGEROUS_IDS = new Set(['constructor', 'prototype', '__proto__', 'javascript'])

export const { invalid, plainRecord, required, strictRecord } = createMotionValidationHelpers(
  (issues) => new MotionValidationError(issues)
)

export function isOneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === 'string' && values.includes(value as T)
}

export function finiteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number') return invalid(path, 'invalid_type', 'Expected a number')
  if (!Number.isFinite(value)) return invalid(path, 'invalid_value', 'Expected a finite number')
  return Object.is(value, -0) ? 0 : value
}

export function boundedNumber(value: unknown, path: string, min: number, max: number): number {
  const number = finiteNumber(value, path)
  if (number < min || number > max) {
    return invalid(path, 'out_of_range', `Expected a value from ${min} to ${max}`)
  }
  return number
}

export function integer(value: unknown, path: string, min: number, max: number): number {
  const number = boundedNumber(value, path, min, max)
  if (!Number.isInteger(number)) return invalid(path, 'invalid_value', 'Expected an integer')
  return number
}

export function safeId(value: unknown, path: string): string {
  if (typeof value !== 'string') return invalid(path, 'invalid_type', 'Expected an identifier')
  if (!SAFE_ID.test(value) || DANGEROUS_IDS.has(value.toLowerCase())) {
    return invalid(
      path,
      'invalid_value',
      `Expected a safe identifier of at most ${MOTION_LIMITS.maxIdLength} characters`
    )
  }
  return value
}

export function parseColor(value: unknown, path: string): MotionColor {
  const record = strictRecord(value, path, ['r', 'g', 'b', 'a'])
  return {
    r: boundedNumber(required(record, 'r', path), `${path}.r`, 0, 1),
    g: boundedNumber(required(record, 'g', path), `${path}.g`, 0, 1),
    b: boundedNumber(required(record, 'b', path), `${path}.b`, 0, 1),
    a: boundedNumber(required(record, 'a', path), `${path}.a`, 0, 1)
  }
}

export function boundedArray(value: unknown, path: string, max: number, label: string): unknown[] {
  if (!Array.isArray(value)) return invalid(path, 'invalid_type', 'Expected an array')
  if (value.length < 1 || value.length > max) {
    return invalid(path, 'limit_exceeded', `Expected between 1 and ${max} ${label}`)
  }
  return value
}

export function targetIndex(value: unknown, path: string): number {
  return integer(value, path, MOTION_LIMITS.targetIndex.min, MOTION_LIMITS.targetIndex.max)
}

export function parsePathPoint(value: unknown, path: string): MotionPathPoint {
  const record = strictRecord(value, path, ['x', 'y'])
  return {
    x: boundedNumber(
      required(record, 'x', path),
      `${path}.x`,
      MOTION_LIMITS.translate.min,
      MOTION_LIMITS.translate.max
    ),
    y: boundedNumber(
      required(record, 'y', path),
      `${path}.y`,
      MOTION_LIMITS.translate.min,
      MOTION_LIMITS.translate.max
    )
  }
}

export function assertUniqueTargets(values: readonly string[], path: string, label: string): void {
  const seen = new Set<string>()
  for (let index = 0; index < values.length; index++) {
    const value = values[index]
    if (seen.has(value)) {
      invalid(`${path}[${index}]`, 'invalid_value', `${label} targets must be unique`)
    }
    seen.add(value)
  }
}
