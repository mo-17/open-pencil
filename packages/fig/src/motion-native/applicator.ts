import { errorMessage } from '@open-pencil/std/errors'

import type {
  FigmaNativeMotionFieldName,
  FigmaNativeMotionOperation,
  FigmaNativeMotionPlan,
  FigmaNativeMotionWarning
} from './index'
import { runFigmaMotionTransaction } from './transaction/run'
import { createFigmaMotionTransactionTools } from './transaction/tools'

export const FIGMA_MOTION_API_REVISION = 130 as const
export const FIGMA_NATIVE_MOTION_OWNERSHIP_NAMESPACE = 'openpencil'
export const FIGMA_NATIVE_MOTION_OWNERSHIP_KEY = 'nativeMotionAdapterV1'
export const FIGMA_NATIVE_MOTION_APPLICATOR_SCHEMA =
  'openpencil.figma-native-motion-applicator' as const

export const FIGMA_NATIVE_MOTION_FIELDS: readonly FigmaNativeMotionFieldName[] = [
  'OPACITY',
  'TRANSLATION_X',
  'TRANSLATION_Y',
  'ROTATION',
  'SCALE_X',
  'SCALE_Y'
]

export type FigmaNativeMotionConflictPolicy = 'replace-owned' | 'replace-all'

export interface FigmaNativeMotionOwnershipRecord {
  version: 1
  apiRevision: typeof FIGMA_MOTION_API_REVISION
  sourceSignature: string
  durationSeconds: number
  operations: FigmaNativeMotionOperation[]
}

export interface FigmaNativeMotionApplyRequest {
  schema: typeof FIGMA_NATIVE_MOTION_APPLICATOR_SCHEMA
  version: 1
  apiRevision: typeof FIGMA_MOTION_API_REVISION
  conflictPolicy: FigmaNativeMotionConflictPolicy
  allowTimelineGrowth: boolean
  ownershipNamespace: typeof FIGMA_NATIVE_MOTION_OWNERSHIP_NAMESPACE
  ownershipKey: typeof FIGMA_NATIVE_MOTION_OWNERSHIP_KEY
  supportedFields: FigmaNativeMotionFieldName[]
  ownership: FigmaNativeMotionOwnershipRecord
}

export interface FigmaNativeMotionApplyOptions {
  /** Replace only verified OpenPencil-owned tracks by default. */
  conflictPolicy?: FigmaNativeMotionConflictPolicy
  /** Explicitly permit extending a pre-existing, top-level-frame-owned timeline. */
  allowTimelineGrowth?: boolean
}

type SafeFigmaNativeMotionPlan = FigmaNativeMotionPlan & {
  supported: true
  durationSeconds: number
  sourceSignature: string
}

export interface FigmaNativeMotionTransactionHost {
  commitUndo(): void
  triggerUndo(): void
}

/** Structural surface shared by official Figma nodes and isolated test doubles. */
export interface FigmaNativeMotionTransactionTarget {
  readonly id: string
  readonly animationStyles: unknown
  readonly manualKeyframeTracks: unknown
  readonly timelines: unknown
  getSharedPluginData(namespace: string, key: string): string
  setSharedPluginData(namespace: string, key: string, value: string): void
  applyManualKeyframeTrack(
    field: FigmaNativeMotionOperation['field'],
    track: FigmaNativeMotionOperation['track']
  ): void
  removeManualKeyframeTrack(field: { type: 'PROPERTY'; name: string }): void
  removeAnimationStyle?(id: string): void
  setTimelineDuration(id: string, duration: number): void
}

export type FigmaNativeMotionTransactionStatus = 'applied' | 'unchanged' | 'conflict' | 'failed'

export interface FigmaNativeMotionTransactionResult {
  status: FigmaNativeMotionTransactionStatus
  code: string | null
  message: string | null
  nodeId: string | null
  timelineId: string | null
  durationSeconds: number | null
  managedFields: FigmaNativeMotionFieldName[]
  replacedForeignMotion: boolean
  rolledBack: boolean
  /** Diagnostic identifier for the canonical enumerable state captured before mutation. */
  preflightFingerprint: string | null
}

/**
 * Build the data-only request consumed by both the development plugin and generated scripts.
 * Runtime validation still happens inside the transaction; this guard rejects unsafe generation
 * inputs before any executable script is emitted.
 */
export function createFigmaNativeMotionApplyRequest(
  plan: FigmaNativeMotionPlan,
  options: FigmaNativeMotionApplyOptions = {}
): FigmaNativeMotionApplyRequest {
  assertSafeApplyOptions(options)
  const ownership = ownershipFromPlan(plan)
  return {
    schema: FIGMA_NATIVE_MOTION_APPLICATOR_SCHEMA,
    version: 1,
    apiRevision: FIGMA_MOTION_API_REVISION,
    conflictPolicy: options.conflictPolicy ?? 'replace-owned',
    allowTimelineGrowth: options.allowTimelineGrowth ?? false,
    ownershipNamespace: FIGMA_NATIVE_MOTION_OWNERSHIP_NAMESPACE,
    ownershipKey: FIGMA_NATIVE_MOTION_OWNERSHIP_KEY,
    supportedFields: [...FIGMA_NATIVE_MOTION_FIELDS],
    ownership
  }
}

export function applyFigmaNativeMotionTransaction(
  host: FigmaNativeMotionTransactionHost,
  target: FigmaNativeMotionTransactionTarget | null,
  requestInput: unknown
): FigmaNativeMotionTransactionResult {
  return runFigmaMotionTransaction(
    host,
    target,
    requestInput,
    createFigmaMotionTransactionTools(errorMessage)
  )
}

/** A standalone expression for the same validation, mutation, and rollback used by package callers. */
export function getFigmaNativeMotionTransactionSource(): string {
  const run = Function.prototype.toString.call(runFigmaMotionTransaction)
  const createTools = Function.prototype.toString.call(createFigmaMotionTransactionTools)
  const messageOf = Function.prototype.toString.call(errorMessage)
  if ([run, createTools, messageOf].some((source) => source.includes('[native code]'))) {
    throw new Error('Figma Motion transaction source is not serializable')
  }
  return `(function applyFigmaNativeMotionTransaction(host, target, requestInput) {
    return (${run})(host, target, requestInput, (${createTools})(${messageOf}));
  })`
}

function ownershipFromPlan(plan: FigmaNativeMotionPlan): FigmaNativeMotionOwnershipRecord {
  assertSafeNativeMotionPlan(plan)
  return {
    version: 1,
    apiRevision: FIGMA_MOTION_API_REVISION,
    sourceSignature: plan.sourceSignature,
    durationSeconds: plan.durationSeconds,
    operations: plan.operations
  }
}

function assertSafeApplyOptions(value: unknown): asserts value is FigmaNativeMotionApplyOptions {
  if (!isPlainRecord(value)) {
    throw new TypeError('Figma Motion script options must be an object')
  }
  const unknownKeys = Object.keys(value).filter(
    (key) => !['conflictPolicy', 'allowTimelineGrowth'].includes(key)
  )
  if (unknownKeys.length > 0) {
    throw new TypeError(`Unknown Figma Motion script option: ${unknownKeys.join(', ')}`)
  }
  if (
    value.conflictPolicy !== undefined &&
    value.conflictPolicy !== 'replace-owned' &&
    value.conflictPolicy !== 'replace-all'
  ) {
    throw new TypeError('Figma Motion conflictPolicy must be replace-owned or replace-all')
  }
  if (value.allowTimelineGrowth !== undefined && typeof value.allowTimelineGrowth !== 'boolean') {
    throw new TypeError('Figma Motion allowTimelineGrowth must be a boolean')
  }
}

// oxlint-disable-next-line eslint/complexity -- The complete fail-closed schema guard is intentionally kept together so every executable plan field is audited before script generation.
function assertSafeNativeMotionPlan(value: unknown): asserts value is SafeFigmaNativeMotionPlan {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(value, [
      'apiRevision',
      'durationPolicy',
      'durationSeconds',
      'issues',
      'managedFields',
      'operations',
      'sourceSignature',
      'supported',
      'version',
      'warnings'
    ])
  ) {
    throw new TypeError('Cannot build a Figma Motion script for an unsupported or malformed plan')
  }
  const duration = value.durationSeconds
  const operations = value.operations
  if (
    value.version !== 1 ||
    value.apiRevision !== FIGMA_MOTION_API_REVISION ||
    value.supported !== true ||
    value.durationPolicy !== 'grow-only' ||
    typeof duration !== 'number' ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > 120 ||
    !Array.isArray(operations) ||
    operations.length === 0 ||
    operations.length > FIGMA_NATIVE_MOTION_FIELDS.length ||
    !Array.isArray(value.managedFields) ||
    !Array.isArray(value.issues) ||
    value.issues.length !== 0 ||
    !Array.isArray(value.warnings) ||
    value.warnings.length > 2 ||
    !value.warnings.every(validWarning) ||
    typeof value.sourceSignature !== 'string' ||
    value.sourceSignature.length === 0 ||
    value.sourceSignature.length > 100_000
  ) {
    throw new TypeError('Cannot build a Figma Motion script for an unsupported or malformed plan')
  }

  const names: string[] = []
  for (const operation of operations) {
    if (!validOperation(operation, duration)) {
      throw new TypeError('Figma Motion plan contains an unsupported native track')
    }
    names.push(operation.field.name)
  }
  if (new Set(names).size !== names.length) {
    throw new TypeError('Figma Motion plan contains duplicate native fields')
  }
  const managedNames = value.managedFields.map((field) =>
    isPlainRecord(field) &&
    hasExactKeys(field, ['name', 'type']) &&
    field.type === 'PROPERTY' &&
    typeof field.name === 'string'
      ? field.name
      : undefined
  )
  if (
    managedNames.length !== names.length ||
    !names.every((name, index) => managedNames[index] === name)
  ) {
    throw new TypeError('Figma Motion managed fields do not match its operations')
  }
  const signature = JSON.stringify({
    version: 1,
    apiRevision: FIGMA_MOTION_API_REVISION,
    durationSeconds: duration,
    operations
  })
  if (value.sourceSignature !== signature) {
    throw new TypeError('Figma Motion plan signature does not match its operations')
  }
}

// oxlint-disable-next-line eslint/complexity -- Native operation validation mirrors the strict wire schema and is clearer as one auditable fail-closed predicate.
function validOperation(value: unknown, duration: number): value is FigmaNativeMotionOperation {
  if (!isPlainRecord(value) || !hasExactKeys(value, ['field', 'track'])) return false
  const field = value.field
  const track = value.track
  if (
    !isPlainRecord(field) ||
    !hasExactKeys(field, ['name', 'type']) ||
    field.type !== 'PROPERTY' ||
    typeof field.name !== 'string' ||
    !FIGMA_NATIVE_MOTION_FIELDS.includes(field.name as FigmaNativeMotionFieldName) ||
    !isPlainRecord(track) ||
    !hasExactKeys(track, ['baseValue', 'keyframes']) ||
    !validFieldFloat(field.name, track.baseValue) ||
    !Array.isArray(track.keyframes) ||
    track.keyframes.length < 2 ||
    track.keyframes.length > 32
  ) {
    return false
  }
  let previousPosition = -Infinity
  for (const keyframe of track.keyframes) {
    if (!isPlainRecord(keyframe)) return false
    const keys = Object.keys(keyframe).sort().join(',')
    if (keys !== 'timelinePosition,value' && keys !== 'easing,timelinePosition,value') return false
    if (
      typeof keyframe.timelinePosition !== 'number' ||
      !Number.isFinite(keyframe.timelinePosition) ||
      keyframe.timelinePosition < 0 ||
      keyframe.timelinePosition <= previousPosition ||
      keyframe.timelinePosition > duration ||
      !validFieldFloat(field.name, keyframe.value) ||
      (keyframe.easing !== undefined && !validNativeEasing(keyframe.easing))
    ) {
      return false
    }
    previousPosition = keyframe.timelinePosition
  }
  return true
}

function validFieldFloat(field: string, value: unknown): boolean {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(value, ['type', 'value']) ||
    value.type !== 'FLOAT' ||
    typeof value.value !== 'number' ||
    !Number.isFinite(value.value)
  ) {
    return false
  }
  if (field === 'OPACITY') return value.value >= 0 && value.value <= 1
  if (field === 'ROTATION') return value.value >= -36_000 && value.value <= 36_000
  if (field === 'SCALE_X' || field === 'SCALE_Y') {
    return value.value >= 0 && value.value <= 100
  }
  return value.value >= -100_000 && value.value <= 100_000
}

// oxlint-disable-next-line eslint/complexity -- Cubic-bezier bounds are intentionally explicit to make unsafe values visible during review.
function validNativeEasing(value: unknown): boolean {
  if (!isPlainRecord(value) || typeof value.type !== 'string') return false
  if (value.type !== 'CUSTOM_CUBIC_BEZIER') {
    return (
      hasExactKeys(value, ['type']) &&
      ['LINEAR', 'EASE_IN', 'EASE_OUT', 'EASE_IN_AND_OUT'].includes(value.type)
    )
  }
  const curve = value.easingFunctionCubicBezier
  return (
    hasExactKeys(value, ['easingFunctionCubicBezier', 'type']) &&
    isPlainRecord(curve) &&
    hasExactKeys(curve, ['x1', 'x2', 'y1', 'y2']) &&
    typeof curve.x1 === 'number' &&
    Number.isFinite(curve.x1) &&
    curve.x1 >= 0 &&
    curve.x1 <= 1 &&
    typeof curve.y1 === 'number' &&
    Number.isFinite(curve.y1) &&
    curve.y1 >= -100 &&
    curve.y1 <= 100 &&
    typeof curve.x2 === 'number' &&
    Number.isFinite(curve.x2) &&
    curve.x2 >= 0 &&
    curve.x2 <= 1 &&
    typeof curve.y2 === 'number' &&
    Number.isFinite(curve.y2) &&
    curve.y2 >= -100 &&
    curve.y2 <= 100
  )
}

function validWarning(value: unknown): value is FigmaNativeMotionWarning {
  return (
    isPlainRecord(value) &&
    hasExactKeys(value, ['code', 'message']) &&
    (value.code === 'reduced-motion-plugin-data' ||
      value.code === 'preset-provenance-plugin-data') &&
    typeof value.message === 'string' &&
    value.message.length <= 256
  )
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  return Object.keys(value).sort().join(',') === [...expected].sort().join(',')
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
