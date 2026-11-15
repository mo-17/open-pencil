import type {
  IRControlledInput,
  IRDocStateDecl,
  IRExpression,
  IRStateDecl,
  IRWarning
} from '#compiler/ir/types'

import { lowcodeInputRequiresString, parseExpression, PREV_IDENT } from '@open-pencil/lowcode'
import type { SceneNode } from '@open-pencil/scene-graph'

import { registerDocStateReads, unknownIdentifiers } from '../expression-scope'
import { EMPTY_SCOPE, EMPTY_DOCSTATES } from './context'
import { isComputedState } from './writes'

/** Build IR for a node's text binding. Returns null when the node has no
 *  text binding or the binding is unresolvable; the caller falls back to the
 *  static literal. Warnings are pushed for partial failures.
 *
 *  Phase 2 §9: when `bindings.text.kind === 'expr'`, the expression is parsed
 *  and its referenced identifiers are validated against the union of declared
 *  page states, in-scope identifiers (e.g. `item` / `index` inside a LIST
 *  template), and — Phase 2 §4 — Document State names. Unknown identifiers
 *  fall back to a literal text and warn. */
export function resolveTextBinding(
  node: SceneNode,
  states: Map<string, IRStateDecl>,
  warnings: IRWarning[],
  inScope: ReadonlySet<string> = EMPTY_SCOPE,
  docStates: ReadonlyMap<string, IRDocStateDecl> = EMPTY_DOCSTATES,
  docStateReads?: Set<string>
): IRExpression | null {
  const binding = node.bindings?.text
  if (!binding) return null
  if (binding.kind === 'literal') return null
  if (binding.kind === 'docState') {
    const name = binding.docStateName ?? ''
    if (name === '') {
      warnings.push({
        code: 'binding-docstate-missing-name',
        message: `node ${node.id} text binding has no docStateName`,
        nodeId: node.id
      })
      return null
    }
    if (!docStates.has(name)) {
      warnings.push({
        code: 'binding-docstate-unknown-name',
        message: `node ${node.id} text binding references unknown document state "${name}"`,
        nodeId: node.id
      })
      return null
    }
    docStateReads?.add(name)
    return {
      kind: 'expression',
      ast: { kind: 'ident', name },
      references: [name]
    }
  }
  if (binding.kind === 'expr') {
    const src = binding.expr ?? ''
    if (src === '') return null
    const parsed = parseExpression(src)
    if (!parsed.ok) {
      warnings.push({
        code: 'binding-invalid-expression',
        message: `node ${node.id} text binding expression "${src}" → ${parsed.error}`,
        nodeId: node.id
      })
      return null
    }
    if (parsed.references.has(PREV_IDENT)) {
      warnings.push({
        code: 'expression-prev-out-of-context',
        message: `node ${node.id} text binding expression references ${PREV_IDENT}; ${PREV_IDENT} is only valid inside setState / setVariable valueExpr`,
        nodeId: node.id
      })
      return null
    }
    const unknown = unknownIdentifiers(parsed.references, states, inScope, docStates)
    if (unknown.length > 0) {
      warnings.push({
        code: 'binding-unknown-identifier',
        message: `node ${node.id} text binding expression references unknown identifier(s): ${unknown.join(', ')}`,
        nodeId: node.id
      })
      return null
    }
    // Phase 2 §4: a docState referenced inside the expression needs a
    // `useDocState` local on the page.
    registerDocStateReads(parsed.references, docStates, docStateReads)
    return {
      kind: 'expression',
      ast: parsed.ast,
      references: [...parsed.references]
    }
  }
  // kind === 'ref'
  if (!binding.stateId) {
    warnings.push({
      code: 'binding-missing-state',
      message: `node ${node.id} text binding has no stateId`,
      nodeId: node.id
    })
    return null
  }
  const state = states.get(binding.stateId)
  if (!state) {
    warnings.push({
      code: 'binding-unknown-state',
      message: `node ${node.id} text binding references unknown state ${binding.stateId}`,
      nodeId: node.id
    })
    return null
  }
  return {
    kind: 'expression',
    ast: { kind: 'ident', name: state.name },
    references: [state.name]
  }
}

/** Phase 3 §3.v4: per-node valid `targetType` constraint for a controlled
 *  form control. INPUT supports both string and number; the text-like
 *  family (TEXTAREA / SELECT / RADIO / DATEPICKER) is string only;
 *  SWITCH is boolean only. CHECKBOX depends on `interactiveProps.options`
 *  presence — step 8: with options it becomes a multi-select group bound
 *  to an `array<string>` state; without options it stays a single boolean
 *  toggle (back-compat with §3.x). Returns the legal set; mismatches go
 *  through `binding-value-bad-state-type` (sourced from `resolveValueBinding`). */
type CtrlTargetType = 'string' | 'number' | 'boolean' | 'array'

function checkboxHasOptions(node: SceneNode): boolean {
  const raw = node.interactiveProps?.options
  if (Array.isArray(raw) && raw.length > 0) return true
  return (
    typeof node.interactiveProps?.optionsSource === 'object' &&
    node.interactiveProps.optionsSource !== null
  )
}

function allowedTargetTypes(node: SceneNode): ReadonlySet<CtrlTargetType> {
  if (node.type === 'INPUT' && !lowcodeInputRequiresString(node.interactiveProps))
    return new Set(['string', 'number'])
  if (node.type === 'SWITCH') return new Set(['boolean'])
  if (node.type === 'SELECT' && node.interactiveProps?.multiple === true) return new Set(['array'])
  if (node.type === 'CHECKBOX') {
    return new Set([checkboxHasOptions(node) ? 'array' : 'boolean'])
  }
  return new Set(['string'])
}

function asCtrlTargetType(
  t: 'string' | 'number' | 'boolean' | 'object' | 'array'
): CtrlTargetType | null {
  return t === 'string' || t === 'number' || t === 'boolean' || t === 'array' ? t : null
}

/** Phase 3 §3.x + §3.v4: resolve a form control's `bindings.value` to a
 *  controlled descriptor the adapter can emit as a two-way binding.
 *  Returns null when there is no value binding or the binding cannot be
 *  wired (kind / type validation failures push a warning and fall back to
 *  the uncontrolled emit path).
 *
 *  Supported `kind`s: `'docState'` (write through `setDocState`), `'ref'`
 *  (write through the page-state setter). `'literal'` and `'expr'` are
 *  rejected because the writer needs an addressable target. The resolved
 *  state type must be in `allowedTargetTypes(node)`: INPUT accepts
 *  string|number; TEXTAREA/SELECT/RADIO/DATEPICKER accept string only;
 *  SWITCH accepts boolean only; CHECKBOX accepts boolean (single mode)
 *  or array (group mode — when `interactiveProps.options` is set).
 *  Mismatches fall back to uncontrolled with `binding-value-bad-state-type`.
 *  Resolving against a
 *  docState additionally registers a read + write so the page scaffolds
 *  `useDocState` / `setDocState` imports. */
export function resolveValueBinding(
  node: SceneNode,
  states: Map<string, IRStateDecl>,
  warnings: IRWarning[],
  docStates: ReadonlyMap<string, IRDocStateDecl> = EMPTY_DOCSTATES,
  docStateReads?: Set<string>,
  docStateWrites?: Set<string>
): IRControlledInput | null {
  const binding = node.bindings?.value
  if (!binding) return null
  if (binding.kind === 'literal' || binding.kind === 'expr') {
    warnings.push({
      code: 'binding-value-unsupported-kind',
      message: `node ${node.id} bindings.value kind "${binding.kind}" is not addressable; only docState / ref are supported for controlled inputs`,
      nodeId: node.id
    })
    return null
  }
  const allowed = allowedTargetTypes(node)
  const allowedList = [...allowed].join('|')
  if (binding.kind === 'docState') {
    const name = binding.docStateName ?? ''
    if (name === '') {
      warnings.push({
        code: 'binding-value-docstate-missing-name',
        message: `node ${node.id} bindings.value has no docStateName`,
        nodeId: node.id
      })
      return null
    }
    const decl = docStates.get(name)
    if (!decl) {
      warnings.push({
        code: 'binding-value-docstate-unknown-name',
        message: `node ${node.id} bindings.value references unknown document state "${name}"`,
        nodeId: node.id
      })
      return null
    }
    const ctrlType = asCtrlTargetType(decl.type)
    if (ctrlType === null || !allowed.has(ctrlType)) {
      warnings.push({
        code: 'binding-value-bad-state-type',
        message: `node ${node.id} (${node.type}) bindings.value docState "${name}" is type ${decl.type}; controlled ${node.type} requires type=${allowedList}`,
        nodeId: node.id
      })
      return null
    }
    docStateReads?.add(name)
    docStateWrites?.add(name)
    return { read: name, write: { kind: 'docState', name, targetType: ctrlType } }
  }
  // kind === 'ref'
  if (!binding.stateId) {
    warnings.push({
      code: 'binding-value-missing-state',
      message: `node ${node.id} bindings.value has no stateId`,
      nodeId: node.id
    })
    return null
  }
  const state = states.get(binding.stateId)
  if (!state) {
    warnings.push({
      code: 'binding-value-unknown-state',
      message: `node ${node.id} bindings.value references unknown state ${binding.stateId}`,
      nodeId: node.id
    })
    return null
  }
  if (isComputedState(state)) {
    warnings.push({
      code: 'binding-value-computed-state',
      message: `node ${node.id} bindings.value state "${state.name}" is computed and read-only; controlled inputs require writable state`,
      nodeId: node.id
    })
    return null
  }
  const ctrlType = asCtrlTargetType(state.type)
  if (ctrlType === null || !allowed.has(ctrlType)) {
    warnings.push({
      code: 'binding-value-bad-state-type',
      message: `node ${node.id} (${node.type}) bindings.value state "${state.name}" is type ${state.type}; controlled ${node.type} requires type=${allowedList}`,
      nodeId: node.id
    })
    return null
  }
  return { read: state.name, write: { kind: 'state', name: state.name, targetType: ctrlType } }
}
