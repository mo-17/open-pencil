import * as v from 'valibot'

import {
  validateLowcodeApplicationGuardExpression,
  validateLowcodeApplicationGuardFallback,
  validateLowcodeApplicationGuardMessage
} from './validation'
export const applicationEnterGuardSchema = v.strictObject({
  conditionExpr: v.custom<string>(validateLowcodeApplicationGuardExpression),
  fallback: v.custom<string>(validateLowcodeApplicationGuardFallback)
})
export const applicationLeaveConfirmSchema = v.strictObject({
  dirtyExpr: v.custom<string>(validateLowcodeApplicationGuardExpression),
  message: v.custom<string>(validateLowcodeApplicationGuardMessage)
})
