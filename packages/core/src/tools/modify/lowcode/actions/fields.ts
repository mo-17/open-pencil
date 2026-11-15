import {
  validateExpression,
  validateLowcodeBackFallback,
  validateLowcodeNavigationHistory,
  validateLowcodeNavigationTarget,
  validateSupabasePayloadEntries,
  validateURLTemplate
} from '@open-pencil/lowcode'
import type { ActionKind } from '@open-pencil/scene-graph'

import { failAt, isPlainObject, PARAM_NAME_RE } from '#core/tools/modify/lowcode/validation'

// `SupabaseFilter.op` is an inline literal union on the interface; mirror
// it as a Set here for runtime validation. Keep this in sync with
// `SupabaseFilter.op` in `scene-graph/types.ts` (Phase 3 §2).
type FilterOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'in'

const KNOWN_FILTER_OPS = new Set<FilterOp>(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'in'])

const KNOWN_MUTATION_OPS = new Set<string>(['insert', 'upsert', 'update', 'delete'])

export function validateValueExpr(
  where: string,
  raw: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  const valueExpr = raw.valueExpr
  if (typeof valueExpr !== 'string') return failAt(where, '.valueExpr must be a string')
  const r = validateExpression(valueExpr)
  if (!r.ok) return failAt(where, `.valueExpr — ${r.reason}`)
  return { ok: true }
}

export function validateAPICallURL(
  where: string,
  raw: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  const url = raw.url
  if (typeof url !== 'string') return failAt(where, '.url must be a string')
  const r = validateURLTemplate(url)
  if (!r.ok) return failAt(where, `.url — ${r.reason}`)
  return { ok: true }
}

function validateSupabaseFilters(
  where: string,
  filters: unknown
): { ok: true } | { ok: false; error: string } {
  if (filters === undefined) return { ok: true }
  if (!Array.isArray(filters)) return failAt(where, '.filters must be an array')
  for (let i = 0; i < filters.length; i++) {
    const f = filters[i]
    if (!isPlainObject(f) || typeof f.column !== 'string' || typeof f.op !== 'string') {
      return failAt(where, `.filters[${i}] must have string column + op`)
    }
    if (!KNOWN_FILTER_OPS.has(f.op as FilterOp)) {
      return failAt(where, `.filters[${i}].op invalid (got ${JSON.stringify(f.op)})`)
    }
  }
  return { ok: true }
}

export function validateSupabaseAction(
  where: string,
  kind: 'supabaseQuery' | 'supabaseMutation',
  raw: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (typeof raw.table !== 'string' || raw.table === '') {
    return failAt(where, '.table must be a non-empty string')
  }
  const f = validateSupabaseFilters(where, raw.filters)
  if (!f.ok) return f
  if (kind === 'supabaseMutation') {
    if (typeof raw.operation !== 'string' || !KNOWN_MUTATION_OPS.has(raw.operation)) {
      return failAt(
        where,
        `.operation must be one of insert / upsert / update / delete (got ${JSON.stringify(raw.operation)})`
      )
    }
    const e = validateSupabasePayloadEntries(where, raw.payloadEntries)
    if (!e.ok) return e
  }
  return { ok: true }
}

const SUPABASE_AUTH_OPS = new Set([
  'signIn',
  'signOut',
  'signUp',
  'resetPassword',
  'updatePassword'
])

/** Phase 3 §2.v2: a `supabaseAuth` action. `operation` must be signIn /
 *  signOut. §2.v3 adds signUp; §2.v4 adds resetPassword / updatePassword.
 *  Whichever of `emailExpr` / `passwordExpr` is present must be a parseable
 *  expression (bad → reject, decision §2.v2.2 g); a missing credential is left
 *  for IR collect to warn on per-operation, not rejected here, so the tool
 *  boundary mirrors the §3.v2 "malformed = reject, missing = warn" split. */
export function validateSupabaseAuthAction(
  where: string,
  raw: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (typeof raw.operation !== 'string' || !SUPABASE_AUTH_OPS.has(raw.operation)) {
    return failAt(
      where,
      `.operation must be one of ${[...SUPABASE_AUTH_OPS].join(' / ')} (got ${JSON.stringify(raw.operation)})`
    )
  }
  if (raw.operation === 'signOut') return { ok: true }
  for (const field of ['emailExpr', 'passwordExpr'] as const) {
    const expr = raw[field]
    if (expr === undefined) continue
    if (typeof expr !== 'string') return failAt(where, `.${field} must be a string`)
    if (expr.trim() === '') continue
    const r = validateExpression(expr)
    if (!r.ok) return failAt(where, `.${field} — ${r.reason}`)
  }
  return { ok: true }
}

/** Phase 4 §16.2: a navigate's optional `params` — an object mapping a route
 *  param name (a plain identifier filling a `:id` segment) to a value
 *  expression in the same sub-language as `setState.valueExpr`. Identifier +
 *  parse checks happen here; identifier resolution against state / docState /
 *  `$params` happens at IR collect. */
export function validateBackAction(
  where: string,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (typeof value.fallback !== 'string')
    return failAt(where, '.fallback must be a concrete internal route')
  const validation = validateLowcodeBackFallback(value.fallback)
  return validation.ok ? { ok: true } : failAt(where, `.fallback — ${validation.reason}`)
}

export function validateNavigateAction(
  where: string,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (typeof value.to !== 'string') return failAt(where, '.to must be an internal route')
  const target = validateLowcodeNavigationTarget(value.to)
  if (!target.ok) return failAt(where, `.to — ${target.reason}`)
  if (!validateLowcodeNavigationHistory(value.history).ok)
    return failAt(where, '.history must be push or replace')
  if (value.params === undefined) return { ok: true }
  if (!isPlainObject(value.params)) {
    return failAt(`${where}.params`, 'must be an object of { paramName: expressionString }')
  }
  for (const [name, expr] of Object.entries(value.params)) {
    if (!PARAM_NAME_RE.test(name)) {
      return failAt(
        `${where}.params`,
        `param name "${name}" must be a valid identifier (fills a :segment)`
      )
    }
    if (typeof expr !== 'string')
      return failAt(`${where}.params.${name}`, 'must be a string expression')
    const r = validateExpression(expr)
    if (!r.ok) return failAt(`${where}.params.${name}`, `— ${r.reason}`)
  }
  return { ok: true }
}

/** Phase 3 §10 v4: `callWorkflow.workflowId`, when present, must be a string.
 *  Existence + cycle checks happen at IR collect (which holds the workflow map
 *  and the call site together), so the tool only validates the shape. Phase 3
 *  §10 v6: `args`, when present, must be an object of `{ param: exprString }`;
 *  argument parsing + missing/extra/unknown checks happen at IR collect. */
export function validateCallWorkflowAction(
  where: string,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (value.workflowId !== undefined && typeof value.workflowId !== 'string') {
    return failAt(where, '.workflowId must be a string')
  }
  if (value.args !== undefined) {
    if (!isPlainObject(value.args)) {
      return failAt(`${where}.args`, 'must be an object of { param: expressionString }')
    }
    for (const [param, expr] of Object.entries(value.args)) {
      if (typeof expr !== 'string')
        return failAt(`${where}.args.${param}`, 'must be a string expression')
    }
  }
  return { ok: true }
}

/** Motion actions reference a graph node and optionally one of its track ids.
 *  This tool boundary validates the JSON shape; graph-aware existence and
 *  MotionSpec checks are surfaced by the editor and compiler contexts that own
 *  the current graph snapshot. */
export function validateMotionAction(
  where: string,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (typeof value.targetNodeId !== 'string' || value.targetNodeId.trim() === '') {
    return failAt(where, '.targetNodeId must be a non-empty string')
  }
  if (
    value.trackId !== undefined &&
    (typeof value.trackId !== 'string' || value.trackId.trim() === '')
  ) {
    return failAt(where, '.trackId must be a non-empty string when provided')
  }
  if (
    value.kind === 'awaitMotion' &&
    value.timeoutMs !== undefined &&
    (typeof value.timeoutMs !== 'number' ||
      !Number.isFinite(value.timeoutMs) ||
      value.timeoutMs < 0 ||
      value.timeoutMs > 120_000)
  ) {
    return failAt(where, '.timeoutMs must be a finite number from 0 to 120000')
  }
  if (
    value.kind === 'awaitMotion' &&
    value.stopOnTimeout !== undefined &&
    typeof value.stopOnTimeout !== 'boolean'
  ) {
    return failAt(where, '.stopOnTimeout must be a boolean when provided')
  }
  return { ok: true }
}

/** Phase 3 §10 v3: `clipboard.valueExpr`, when present, must be a string
 *  (collect parses + validates it as an expression). */
export function validateClipboardAction(
  where: string,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (value.valueExpr !== undefined && typeof value.valueExpr !== 'string') {
    return failAt(where, '.valueExpr must be a string')
  }
  return { ok: true }
}

/** Phase 5 §10: `trackEvent.eventNameExpr` and each property value are
 * expressions, so malformed analytics events are rejected before persistence. */
export function validateTrackEventAction(
  where: string,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (value.eventNameExpr !== undefined) {
    if (typeof value.eventNameExpr !== 'string') {
      return failAt(where, '.eventNameExpr must be a string')
    }
    const r = validateExpression(value.eventNameExpr)
    if (!r.ok) return failAt(where, `.eventNameExpr — ${r.reason}`)
  }
  if (value.properties === undefined) return { ok: true }
  if (!isPlainObject(value.properties)) return failAt(where, '.properties must be an object')
  for (const [key, expr] of Object.entries(value.properties)) {
    if (!/^[A-Za-z_$][\w$]*$/.test(key)) {
      return failAt(where, `.properties.${key} key must be a JS identifier`)
    }
    if (typeof expr !== 'string') return failAt(where, `.properties.${key} must be a string`)
    const r = validateExpression(expr)
    if (!r.ok) return failAt(where, `.properties.${key} — ${r.reason}`)
  }
  return { ok: true }
}

export function validateStripeRedirectAction(
  where: string,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (typeof value.endpoint !== 'string' || value.endpoint.trim() === '') {
    return failAt(where, '.endpoint must be a non-empty string')
  }
  const endpoint = validateURLTemplate(value.endpoint)
  if (!endpoint.ok) return failAt(where, `.endpoint — ${endpoint.reason}`)
  const entries = validateSupabasePayloadEntries(where, value.payloadEntries)
  if (!entries.ok) return entries
  if (value.includeAuthToken !== undefined && typeof value.includeAuthToken !== 'boolean') {
    return failAt(where, '.includeAuthToken must be a boolean')
  }
  if (value.errorTarget !== undefined && typeof value.errorTarget !== 'string') {
    return failAt(where, '.errorTarget must be a string')
  }
  return { ok: true }
}

/** Phase 3 §10: `delay.ms`, when present, must be a finite non-negative
 *  number (collect also re-checks and drops invalid values with a warning). */
export function validateDelayAction(
  where: string,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  const ms = value.ms
  if (ms !== undefined && (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0)) {
    return failAt(where, '.ms must be a finite non-negative number')
  }
  return { ok: true }
}

const TOAST_VARIANTS = new Set(['info', 'success', 'error'])

const TOAST_POSITIONS = new Set([
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right'
])

/** Phase 3 §10 v2 / v5: `toast.messageExpr`, when present, must be a string
 *  (collect parses + validates it as an expression); `toast.variant`, when
 *  present, must be one of info / success / error; `toast.position` (§10 v5) must
 *  be one of the six corners; `toast.durationMs` must be a finite non-negative
 *  number (collect re-checks and falls back to the default on a bad value). */
export function validateToastAction(
  where: string,
  value: Record<string, unknown>
): { ok: true } | { ok: false; error: string } {
  if (value.messageExpr !== undefined && typeof value.messageExpr !== 'string') {
    return failAt(where, '.messageExpr must be a string')
  }
  if (value.variant !== undefined && !TOAST_VARIANTS.has(value.variant as string)) {
    return failAt(where, '.variant must be one of info / success / error')
  }
  if (value.position !== undefined && !TOAST_POSITIONS.has(value.position as string)) {
    return failAt(where, '.position must be one of ' + [...TOAST_POSITIONS].join(' / '))
  }
  const ms = value.durationMs
  if (ms !== undefined && (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0)) {
    return failAt(where, '.durationMs must be a finite non-negative number')
  }
  return { ok: true }
}

export type MotionActionKind = Extract<
  ActionKind,
  'playMotion' | 'stopMotion' | 'toggleMotion' | 'awaitMotion'
>

export function isMotionActionKind(kind: ActionKind): kind is MotionActionKind {
  return (
    kind === 'playMotion' ||
    kind === 'stopMotion' ||
    kind === 'toggleMotion' ||
    kind === 'awaitMotion'
  )
}
