import * as Y from 'yjs'

import { MOTION_TIMELINE_CRDT_LIMITS, SAFE_RECORD_ID, DANGEROUS_RECORD_IDS } from './schema-fields'

type DecodeFailureKind = 'schema' | 'resource'

export class MotionTimelineDecodeFailureError extends Error {
  constructor(
    readonly kind: DecodeFailureKind,
    message: string
  ) {
    super(message)
    this.name = 'MotionTimelineDecodeFailureError'
  }
}

export interface DecodeBudget {
  entriesRemaining: number
  bytesRemaining: number
}

export function createDecodeBudget(): DecodeBudget {
  return {
    entriesRemaining: MOTION_TIMELINE_CRDT_LIMITS.maxValueEntriesPerNode,
    bytesRemaining: MOTION_TIMELINE_CRDT_LIMITS.maxValueBytesPerNode
  }
}

export function copyBudget(budget: DecodeBudget): DecodeBudget {
  return { ...budget }
}

export function commitBudget(target: DecodeBudget, source: DecodeBudget): void {
  target.entriesRemaining = source.entriesRemaining
  target.bytesRemaining = source.bytesRemaining
}

export function chargeBudget(budget: DecodeBudget, entries: number, bytes: number): void {
  if (entries > budget.entriesRemaining || bytes > budget.bytesRemaining) {
    throw new MotionTimelineDecodeFailureError(
      'resource',
      'Motion timeline payload budget exceeded'
    )
  }
  budget.entriesRemaining -= entries
  budget.bytesRemaining -= bytes
}

export function stringBytes(value: string): number {
  if (value.length > MOTION_TIMELINE_CRDT_LIMITS.maxStringCodeUnits) {
    throw new MotionTimelineDecodeFailureError('resource', 'Motion timeline string limit exceeded')
  }
  // Four bytes per UTF-16 code unit is a conservative, allocation-free UTF-8 upper bound.
  return value.length * 4
}

export function safeRecordId(value: string): boolean {
  return SAFE_RECORD_ID.test(value) && !DANGEROUS_RECORD_IDS.has(value.toLowerCase())
}

interface PrimitiveCloneResult {
  handled: boolean
  value: unknown
}

function cloneBoundedPrimitive(value: unknown, budget: DecodeBudget): PrimitiveCloneResult {
  if (value === null || value === undefined) {
    chargeBudget(budget, 1, 1)
    return { handled: true, value }
  }
  if (typeof value === 'string') {
    chargeBudget(budget, 1, stringBytes(value))
    return { handled: true, value }
  }
  if (typeof value === 'number') {
    chargeBudget(budget, 1, 8)
    return { handled: true, value }
  }
  if (typeof value === 'boolean') {
    chargeBudget(budget, 1, 1)
    return { handled: true, value }
  }
  return { handled: false, value }
}

function assertDensePlainArray(value: unknown[]): void {
  let fields = 0
  for (const key of Object.keys(value)) {
    fields++
    const numericKey = /^(0|[1-9][0-9]*)$/.test(key)
    if (fields > value.length || !numericKey || Number(key) >= value.length) {
      throw new MotionTimelineDecodeFailureError(
        'schema',
        'Sparse arrays and custom array fields are unsupported'
      )
    }
  }
  if (fields !== value.length) {
    throw new MotionTimelineDecodeFailureError(
      'schema',
      'Sparse Motion timeline arrays are unsupported'
    )
  }
}

function cloneBoundedArray(
  value: unknown[] | Y.Array<unknown>,
  budget: DecodeBudget,
  depth: number,
  seen: WeakSet<object>
): unknown[] {
  if (value.length > MOTION_TIMELINE_CRDT_LIMITS.maxArrayEntries) {
    throw new MotionTimelineDecodeFailureError('resource', 'Motion timeline array limit exceeded')
  }
  chargeBudget(budget, 1, 8)
  const result: unknown[] = []
  for (let index = 0; index < value.length; index++) {
    const item = Array.isArray(value) ? value[index] : value.get(index)
    result.push(cloneBoundedValue(item, budget, depth + 1, seen))
  }
  if (Array.isArray(value)) assertDensePlainArray(value)
  return result
}

function cloneBoundedYMap(
  value: Y.Map<unknown>,
  budget: DecodeBudget,
  depth: number,
  seen: WeakSet<object>
): Record<string, unknown> {
  if (value.size > MOTION_TIMELINE_CRDT_LIMITS.maxObjectEntries) {
    throw new MotionTimelineDecodeFailureError('resource', 'Motion timeline object limit exceeded')
  }
  const result: Record<string, unknown> = Object.create(null)
  chargeBudget(budget, 1, 8)
  for (const [key, item] of value.entries()) {
    chargeBudget(budget, 1, stringBytes(key))
    result[key] = cloneBoundedValue(item, budget, depth + 1, seen)
  }
  return result
}

function cloneBoundedPlainRecord(
  value: object,
  budget: DecodeBudget,
  depth: number,
  seen: WeakSet<object>
): Record<string, unknown> {
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new MotionTimelineDecodeFailureError(
      'schema',
      'Motion timeline values must use plain objects'
    )
  }
  const result: Record<string, unknown> = Object.create(null)
  chargeBudget(budget, 1, 8)
  let entries = 0
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue
    entries++
    if (entries > MOTION_TIMELINE_CRDT_LIMITS.maxObjectEntries) {
      throw new MotionTimelineDecodeFailureError(
        'resource',
        'Motion timeline object limit exceeded'
      )
    }
    chargeBudget(budget, 1, stringBytes(key))
    result[key] = cloneBoundedValue(Reflect.get(value, key), budget, depth + 1, seen)
  }
  return result
}

export function cloneBoundedValue(
  value: unknown,
  budget: DecodeBudget,
  depth = 0,
  seen = new WeakSet<object>()
): unknown {
  if (depth > MOTION_TIMELINE_CRDT_LIMITS.maxValueDepth) {
    throw new MotionTimelineDecodeFailureError('resource', 'Motion timeline nesting limit exceeded')
  }
  const primitive = cloneBoundedPrimitive(value, budget)
  if (primitive.handled) return primitive.value
  if (value === null || typeof value !== 'object') {
    throw new MotionTimelineDecodeFailureError('schema', 'Unsupported Motion timeline value')
  }
  if (seen.has(value)) {
    throw new MotionTimelineDecodeFailureError(
      'schema',
      'Cyclic Motion timeline values are unsupported'
    )
  }
  seen.add(value)
  try {
    if (Array.isArray(value) || value instanceof Y.Array) {
      return cloneBoundedArray(value, budget, depth, seen)
    }
    if (value instanceof Y.Map) return cloneBoundedYMap(value, budget, depth, seen)
    return cloneBoundedPlainRecord(value, budget, depth, seen)
  } finally {
    seen.delete(value)
  }
}
