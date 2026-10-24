import { parseExpression, type ExprAst } from '#lowcode/expression'
import { validateLowcodeBackFallback } from '#lowcode/routes'
export const LOWCODE_APPLICATION_GUARD_EXPRESSION_MAX_LENGTH = 2048
export const LOWCODE_APPLICATION_GUARD_FALLBACK_MAX_LENGTH = 2048
export const LOWCODE_APPLICATION_GUARD_MESSAGE_MAX_LENGTH = 1024

const unsafeMemberNames = new Set(['__proto__', 'prototype', 'constructor'])

/** Syntax and portable AST safety only; the compiler resolves the allowed state/route scope. */
export function validateLowcodeApplicationGuardExpression(value: unknown): boolean {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > LOWCODE_APPLICATION_GUARD_EXPRESSION_MAX_LENGTH
  )
    return false
  const parsed = parseExpression(value)
  if (!parsed.ok) return false
  const pending: ExprAst[] = [parsed.ast]
  while (pending.length) {
    const ast = pending.pop()
    if (!ast) continue
    if (ast.kind === 'ident' && unsafeMemberNames.has(ast.name)) return false
    if (ast.kind === 'member') {
      if (unsafeMemberNames.has(ast.property)) return false
      pending.push(ast.object)
    } else if (ast.kind === 'binary') pending.push(ast.left, ast.right)
    else if (ast.kind === 'unary') pending.push(ast.arg)
    else if (ast.kind === 'ternary') pending.push(ast.test, ast.consequent, ast.alternate)
    else if (ast.kind === 'template') return false
  }
  return true
}

export function validateLowcodeApplicationGuardFallback(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length <= LOWCODE_APPLICATION_GUARD_FALLBACK_MAX_LENGTH &&
    value.trim() === value &&
    validateLowcodeBackFallback(value).ok
  )
}

export function validateLowcodeApplicationGuardMessage(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    value.length <= LOWCODE_APPLICATION_GUARD_MESSAGE_MAX_LENGTH
  )
}
