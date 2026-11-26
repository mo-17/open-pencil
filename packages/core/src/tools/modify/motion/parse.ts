import { MotionValidationError, MotionSceneValidationError } from '@open-pencil/scene-graph/motion'
import { errorMessage } from '@open-pencil/std/errors'

export type ModifyResult<T> = { ok: true; data: T } | { ok: false; error: string }

const MAX_MOTION_SPEC_JSON_BYTES = 1024 * 1024

export function fail<T = never>(error: string): ModifyResult<T> {
  return { ok: false, error }
}

export function validationError(error: unknown): string {
  if (error instanceof MotionValidationError || error instanceof MotionSceneValidationError) {
    return error.message
  }
  return errorMessage(error)
}

export function parseBoundedJSON<T>(
  value: string,
  fieldName: string,
  label: string,
  parse: (input: unknown) => T
): ModifyResult<T> {
  if (
    value.length > MAX_MOTION_SPEC_JSON_BYTES ||
    new TextEncoder().encode(value).byteLength > MAX_MOTION_SPEC_JSON_BYTES
  ) {
    return fail(`${fieldName} must not exceed ${MAX_MOTION_SPEC_JSON_BYTES} UTF-8 bytes`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch (error) {
    return fail(`${fieldName} must be valid JSON: ${validationError(error)}`)
  }
  try {
    return { ok: true, data: parse(parsed) }
  } catch (error) {
    return fail(`Invalid ${label}: ${validationError(error)}`)
  }
}
