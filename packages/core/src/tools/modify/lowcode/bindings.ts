import { validateExpression } from '@open-pencil/lowcode'
import type { BindingExpr } from '@open-pencil/scene-graph'

import { isPlainObject } from './validation'

type BindingKind = BindingExpr['kind']

const KNOWN_BINDING_KINDS = new Set<BindingKind>(['literal', 'ref', 'expr', 'docState'])

export function validateBindingExpr(
  channel: string,
  value: unknown
): { ok: true; binding: BindingExpr } | { ok: false; error: string } {
  if (!isPlainObject(value)) {
    return { ok: false, error: `bindings.${channel} must be an object` }
  }
  const kind = value.kind
  if (typeof kind !== 'string' || !KNOWN_BINDING_KINDS.has(kind as BindingKind)) {
    return {
      ok: false,
      error: `bindings.${channel}.kind must be one of literal / ref / expr / docState (got ${JSON.stringify(kind)})`
    }
  }
  const kindNarrowed = kind as BindingKind
  if (kindNarrowed === 'ref') {
    if (typeof value.stateId !== 'string' || value.stateId === '') {
      return { ok: false, error: `bindings.${channel}.stateId must be a non-empty string` }
    }
    return { ok: true, binding: { kind: 'ref', stateId: value.stateId } }
  }
  if (kindNarrowed === 'docState') {
    if (typeof value.docStateName !== 'string' || value.docStateName === '') {
      return { ok: false, error: `bindings.${channel}.docStateName must be a non-empty string` }
    }
    return { ok: true, binding: { kind: 'docState', docStateName: value.docStateName } }
  }
  if (kindNarrowed === 'expr') {
    if (typeof value.expr !== 'string') {
      return { ok: false, error: `bindings.${channel}.expr must be a string` }
    }
    const r = validateExpression(value.expr)
    if (!r.ok) return { ok: false, error: `bindings.${channel}.expr — ${r.reason}` }
    return { ok: true, binding: { kind: 'expr', expr: value.expr } }
  }
  // `literal` — literalValue is pass-through (any JSON value is valid).
  return { ok: true, binding: { kind: 'literal', literalValue: value.literalValue } }
}
