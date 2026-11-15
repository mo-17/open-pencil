import { validateExpression, validateStateName } from '@open-pencil/lowcode'
import type {
  ActionDef,
  BindingExpr,
  EventName,
  SceneNode,
  StateDef,
  StateValueType
} from '@open-pencil/scene-graph'

import { validateActionShape } from './actions/validate'
import { validateBindingExpr } from './bindings'
import { isPlainObject, fail, type FieldResult } from './validation'

const KNOWN_STATE_TYPES = new Set<StateValueType>([
  'string',
  'number',
  'boolean',
  'array',
  'object'
])

const KNOWN_EVENT_NAMES = new Set<EventName>([
  'onClick',
  'onChange',
  'onSubmit',
  'onFocus',
  'onBlur'
])

export function validateStateDecls(
  what: string,
  raw: unknown,
  rejectDollarPrefix: boolean,
  options: { allowPersistence?: boolean; allowComputed?: boolean } = {}
): { ok: true; decls: StateDef[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: `${what} must be an array` }
  const decls: StateDef[] = []
  const seenNames = new Set<string>()
  const seenIds = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i]
    if (!isPlainObject(entry)) return { ok: false, error: `${what}[${i}] must be an object` }
    if (typeof entry.id !== 'string' || entry.id === '') {
      return { ok: false, error: `${what}[${i}].id must be a non-empty string` }
    }
    if (seenIds.has(entry.id)) {
      return { ok: false, error: `${what}[${i}].id "${entry.id}" duplicates an earlier entry` }
    }
    seenIds.add(entry.id)
    if (typeof entry.name !== 'string') {
      return { ok: false, error: `${what}[${i}].name must be a string` }
    }
    // `validateStateName` already rejects `$`-prefixed names (Phase 3 §2 step 1).
    // `rejectDollarPrefix` toggles whether we ALSO short-circuit on `$` for a
    // clearer error message when AI tries to set $currentUser etc. as a
    // user-declared doc-state.
    if (rejectDollarPrefix && entry.name.startsWith('$')) {
      return {
        ok: false,
        error: `${what}[${i}].name "${entry.name}" starts with $ — that prefix is reserved for built-in states (e.g. $currentUser)`
      }
    }
    const nameCheck = validateStateName(entry.name)
    if (!nameCheck.ok) {
      return { ok: false, error: `${what}[${i}].name "${entry.name}" — ${nameCheck.reason}` }
    }
    if (seenNames.has(entry.name)) {
      return { ok: false, error: `${what}[${i}].name "${entry.name}" duplicates an earlier entry` }
    }
    seenNames.add(entry.name)
    if (typeof entry.type !== 'string' || !KNOWN_STATE_TYPES.has(entry.type as StateValueType)) {
      return {
        ok: false,
        error: `${what}[${i}].type must be one of ${[...KNOWN_STATE_TYPES].join(' / ')} (got ${JSON.stringify(entry.type)})`
      }
    }
    const persistence = validateStatePersistence(what, i, entry, options.allowPersistence === true)
    if (!persistence.ok) return persistence
    const computed = validateStateComputed(what, i, entry, options.allowComputed === true)
    if (!computed.ok) return computed
    decls.push({
      id: entry.id,
      name: entry.name,
      type: entry.type as StateValueType,
      defaultValue: entry.defaultValue,
      ...computed.data,
      ...persistence.data
    })
  }
  return { ok: true, decls }
}

function validateStateComputed(
  what: string,
  i: number,
  entry: Record<string, unknown>,
  allowComputed: boolean
): { ok: true; data: Pick<StateDef, 'computedExpr'> } | { ok: false; error: string } {
  if (!('computedExpr' in entry)) return { ok: true, data: {} }
  if (!allowComputed) {
    return fail(`${what}[${i}].computedExpr is only supported on page state`)
  }
  if (typeof entry.computedExpr !== 'string' || entry.computedExpr.trim() === '') {
    return fail(`${what}[${i}].computedExpr must be a non-empty string`)
  }
  const expr = validateExpression(entry.computedExpr)
  if (!expr.ok) return fail(`${what}[${i}].computedExpr — ${expr.reason}`)
  return { ok: true, data: { computedExpr: entry.computedExpr } }
}

function validateStatePersistence(
  what: string,
  i: number,
  entry: Record<string, unknown>,
  allowPersistence: boolean
):
  | { ok: true; data: Pick<StateDef, 'persist' | 'storageKey' | 'storageVersion'> }
  | { ok: false; error: string } {
  const hasPersistence = 'persist' in entry || 'storageKey' in entry || 'storageVersion' in entry
  if (!hasPersistence) return { ok: true, data: {} }
  if (!allowPersistence) {
    return fail(`${what}[${i}] persistence fields are only supported on lowcodeDocumentState`)
  }
  const data: Pick<StateDef, 'persist' | 'storageKey' | 'storageVersion'> = {}
  if ('persist' in entry) {
    if (typeof entry.persist !== 'boolean') {
      return fail(`${what}[${i}].persist must be a boolean`)
    }
    data.persist = entry.persist
  }
  if ('storageKey' in entry) {
    if (typeof entry.storageKey !== 'string' || entry.storageKey === '') {
      return fail(`${what}[${i}].storageKey must be a non-empty string`)
    }
    data.storageKey = entry.storageKey
  }
  if ('storageVersion' in entry) {
    if (typeof entry.storageVersion !== 'string' || entry.storageVersion === '') {
      return fail(`${what}[${i}].storageVersion must be a non-empty string`)
    }
    data.storageVersion = entry.storageVersion
  }
  return { ok: true, data }
}

function validateRenderCondition(
  value: unknown
): { ok: true; expr: string } | { ok: false; error: string } {
  if (typeof value !== 'string') return { ok: false, error: 'renderCondition must be a string' }
  if (value === '') return { ok: true, expr: '' }
  const r = validateExpression(value)
  if (!r.ok) return { ok: false, error: `renderCondition — ${r.reason}` }
  return { ok: true, expr: value }
}

export function applyStateField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('state' in raw)) return { ok: true }
  if (raw.state === null) {
    patch.state = undefined
    return { ok: true }
  }
  const r = validateStateDecls('state', raw.state, false, { allowComputed: true })
  if (!r.ok) return r
  patch.state = r.decls
  return { ok: true }
}

export function applyBindingsField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('bindings' in raw)) return { ok: true }
  if (raw.bindings === null) {
    patch.bindings = undefined
    return { ok: true }
  }
  if (!isPlainObject(raw.bindings)) return fail('bindings must be an object')
  const out: Record<string, BindingExpr> = {}
  for (const [channel, value] of Object.entries(raw.bindings)) {
    const r = validateBindingExpr(channel, value)
    if (!r.ok) return r
    out[channel] = r.binding
  }
  patch.bindings = out
  return { ok: true }
}

export function applyEventsField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('events' in raw)) return { ok: true }
  if (raw.events === null) {
    patch.events = undefined
    return { ok: true }
  }
  if (!isPlainObject(raw.events)) return fail('events must be an object')
  const out: Partial<Record<EventName, ActionDef[]>> = {}
  for (const [eventName, value] of Object.entries(raw.events)) {
    if (!KNOWN_EVENT_NAMES.has(eventName as EventName)) {
      return fail(
        `events.${eventName} is not a known event name — allowed: ${[...KNOWN_EVENT_NAMES].join(' / ')}`
      )
    }
    if (!Array.isArray(value)) return fail(`events.${eventName} must be an array of actions`)
    const actions: ActionDef[] = []
    for (let i = 0; i < value.length; i++) {
      const r = validateActionShape(eventName, i, value[i])
      if (!r.ok) return r
      actions.push(r.action)
    }
    out[eventName as EventName] = actions
  }
  patch.events = out
  return { ok: true }
}

export function applyRenderConditionField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('renderCondition' in raw)) return { ok: true }
  if (raw.renderCondition === null) {
    patch.renderCondition = undefined
    return { ok: true }
  }
  const r = validateRenderCondition(raw.renderCondition)
  if (!r.ok) return r
  patch.renderCondition = r.expr
  return { ok: true }
}

export function applyDocStateField(
  raw: Record<string, unknown>,
  patch: Partial<SceneNode>
): FieldResult {
  if (!('lowcodeDocumentState' in raw)) return { ok: true }
  if (raw.lowcodeDocumentState === null) {
    patch.lowcodeDocumentState = undefined
    return { ok: true }
  }
  const r = validateStateDecls('lowcodeDocumentState', raw.lowcodeDocumentState, true, {
    allowPersistence: true
  })
  if (!r.ok) return r
  patch.lowcodeDocumentState = r.decls
  return { ok: true }
}
