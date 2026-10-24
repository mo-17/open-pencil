import { applicationEnterGuardSchema, applicationLeaveConfirmSchema } from './guards/schema'
export { applicationEnterGuardSchema, applicationLeaveConfirmSchema } from './guards/schema'
export * from './guards/validation'
import * as v from 'valibot'

import type {
  LowcodeApplicationEnterGuardV1,
  LowcodeApplicationLeaveConfirmV1
} from '@open-pencil/scene-graph'

import { applicationDataRecord } from './data'

export type LowcodeApplicationEnterGuardValidation =
  | { ok: true; value: LowcodeApplicationEnterGuardV1 }
  | { ok: false; reason: string }
export type LowcodeApplicationLeaveConfirmValidation =
  | { ok: true; value: LowcodeApplicationLeaveConfirmV1 }
  | { ok: false; reason: string }

export function validateLowcodeApplicationEnterGuard(
  value: unknown
): LowcodeApplicationEnterGuardValidation {
  const parsed = v.safeParse(applicationEnterGuardSchema, applicationDataRecord(value))
  return parsed.success
    ? { ok: true, value: parsed.output }
    : {
        ok: false,
        reason: 'Expected a safe condition expression and a concrete internal fallback.'
      }
}

export function validateLowcodeApplicationLeaveConfirm(
  value: unknown
): LowcodeApplicationLeaveConfirmValidation {
  const parsed = v.safeParse(applicationLeaveConfirmSchema, applicationDataRecord(value))
  return parsed.success
    ? { ok: true, value: parsed.output }
    : { ok: false, reason: 'Expected a safe dirty expression and a bounded confirmation message.' }
}
