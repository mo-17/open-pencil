import { inferStateExpressionType } from '#compiler/ir/state-values'
import type {
  IRDocStateDecl,
  IREventHandler,
  IRSetVariableHandler,
  IRStateDecl,
  IRWarning,
  ValueUpdateMode
} from '#compiler/ir/types'

import {
  type ExprAst,
  hasPrevReference,
  parseExpression,
  PREV_IDENT,
  substitutePrev
} from '@open-pencil/lowcode'
import type { ActionDef, EventName, SceneNode } from '@open-pencil/scene-graph'

import { registerDocStateReads, unknownIdentifiers } from '../expression-scope'
import { recordBackendWrites } from './supabase'

/** Phase 2 §2: the formal parameter the adapter binds inside a functional
 *  updater (`setX((prev) => ...)`). Collector rewrites `$prev` → this name
 *  in the AST so emit can splice the AST verbatim. */
const PREV_FORMAL = 'prev'

/** Mirror what each handler kind writes into docState so the page emits the
 *  matching `setDocState` import. apiCall + setVariable both write a single
 *  target; supabase handlers may write a result and/or error target. */
export function recordWrites(
  handler: IREventHandler,
  docStateWrites: Set<string> | undefined
): void {
  if (!docStateWrites) return
  switch (handler.kind) {
    case 'setVariable':
      docStateWrites.add(handler.docStateName)
      return
    case 'apiCall':
      docStateWrites.add(handler.docStateName)
      // Phase 3 §10 v9: error capture target (nested onSuccess/onError writes
      // were recorded per-handler while their branches resolved).
      if (handler.errorTarget) docStateWrites.add(handler.errorTarget)
      return
    case 'supabaseQuery':
      docStateWrites.add(handler.resultTarget)
      if (handler.errorTarget) docStateWrites.add(handler.errorTarget)
      return
    case 'backendCommand':
    case 'backendCommandRecovery':
    case 'backendRequest':
      recordBackendWrites(handler, docStateWrites)
      return
    case 'supabaseMutation':
      if (handler.resultTarget) docStateWrites.add(handler.resultTarget)
      if (handler.errorTarget) docStateWrites.add(handler.errorTarget)
      return
    case 'backendAuth':
    case 'supabaseAuth':
      if (handler.errorTarget) docStateWrites.add(handler.errorTarget)
      return
    case 'stripeCheckout':
    case 'stripeCustomerPortal':
      if (handler.errorTarget) docStateWrites.add(handler.errorTarget)
      break
    default:
      // Non-writing handlers either read state only, write page-local state, or
      // have nested branches whose writes were recorded during resolveBranch.
      break
  }
}

/**
 * Phase 2 §2: derive the AST + references that emit a (functional-or-absolute)
 * setX call. `$prev` triggers functional mode; in functional mode the AST is
 * rewritten so `$prev` becomes the formal parameter `prev` and `$prev` is
 * stripped from the references list (it isn't a state name — it's a closure
 * argument). `extraScope` provides identifiers the adapter binds for free in
 * a functional updater body (currently just the formal parameter itself, used
 * only for setState's stateName when relevant).
 */
function buildValueUpdate(parsed: { ast: ExprAst; references: Set<string> }): {
  ast: ExprAst
  references: string[]
  mode: ValueUpdateMode
} {
  if (!hasPrevReference(parsed.ast)) {
    return {
      ast: parsed.ast,
      references: [...parsed.references],
      mode: 'absolute'
    }
  }
  const stripped = new Set(parsed.references)
  stripped.delete(PREV_IDENT)
  return {
    ast: substitutePrev(parsed.ast, PREV_FORMAL),
    references: [...stripped],
    mode: 'functional'
  }
}

function hasAmbiguousFunctionalPrevious(
  node: SceneNode,
  eventName: EventName,
  update: ReturnType<typeof buildValueUpdate>,
  warnings: IRWarning[]
): boolean {
  if (update.mode !== 'functional' || !update.references.includes(PREV_FORMAL)) return false
  warnings.push({
    code: 'action-functional-prev-ambiguous',
    message: `node ${node.id} ${eventName} valueExpr cannot reference both ${PREV_IDENT} and an in-scope identifier named "${PREV_FORMAL}"`,
    nodeId: node.id
  })
  return true
}

export function resolveSetState(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'setState' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IREventHandler | null {
  if (!action.targetStateId) {
    warnings.push({
      code: 'action-missing-target',
      message: `node ${node.id} ${eventName} setState has no targetStateId`,
      nodeId: node.id
    })
    return null
  }
  const target = states.get(action.targetStateId)
  if (!target) {
    warnings.push({
      code: 'action-unknown-state',
      message: `node ${node.id} ${eventName} setState references unknown state ${action.targetStateId}`,
      nodeId: node.id
    })
    return null
  }
  if (isComputedState(target)) {
    warnings.push({
      code: 'action-setstate-computed-target',
      message: `node ${node.id} ${eventName} setState target "${target.name}" is computed and read-only`,
      nodeId: node.id
    })
    return null
  }
  const src = action.valueExpr ?? ''
  const parsed = parseExpression(src)
  if (!parsed.ok) {
    warnings.push({
      code: 'action-invalid-expression',
      message: `node ${node.id} ${eventName} setState valueExpr "${src}" → ${parsed.error}`,
      nodeId: node.id
    })
    return null
  }
  const readableReferences = new Set(parsed.references)
  readableReferences.delete(PREV_IDENT)
  const unknown = unknownIdentifiers(readableReferences, states, inScope, docStates)
  if (unknown.length > 0) {
    warnings.push({
      code: 'action-setstate-unknown-identifier',
      message: `node ${node.id} ${eventName} setState valueExpr references unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: node.id
    })
    return null
  }
  registerDocStateReads(readableReferences, docStates, docStateReads)
  const update = buildValueUpdate(parsed)
  if (hasAmbiguousFunctionalPrevious(node, eventName, update, warnings)) return null
  const { ast, references, mode } = update
  const inferred = inferStateExpressionType(ast, (name) => {
    if (mode === 'functional' && name === 'prev') return target.type
    if (inScope.has(name)) return undefined
    return (
      [...states.values()].find((state) => state.name === name)?.type ?? docStates.get(name)?.type
    )
  })
  return {
    kind: 'setState',
    stateName: target.name,
    ...(inferred === target.type ? {} : { validatedType: target.type }),
    ast,
    references,
    mode
  }
}

export function isComputedState(state: IRStateDecl): boolean {
  return state.computed !== undefined || state.computedInvalid === true
}

export function resolveSetVariable(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'setVariable' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  warnings: IRWarning[]
): IRSetVariableHandler | null {
  const name = action.targetName ?? ''
  if (name === '') {
    warnings.push({
      code: 'action-setvariable-missing-target',
      message: `node ${node.id} ${eventName} setVariable has no targetName`,
      nodeId: node.id
    })
    return null
  }
  if (!docStates.has(name)) {
    warnings.push({
      code: 'action-setvariable-unknown-target',
      message: `node ${node.id} ${eventName} setVariable references unknown document state "${name}"`,
      nodeId: node.id
    })
    return null
  }
  const src = action.valueExpr ?? ''
  const parsed = parseExpression(src)
  if (!parsed.ok) {
    warnings.push({
      code: 'action-setvariable-invalid-expression',
      message: `node ${node.id} ${eventName} setVariable valueExpr "${src}" → ${parsed.error}`,
      nodeId: node.id
    })
    return null
  }
  // Decision §2.2 #h: setVariable.valueExpr is identifier-resolved against
  // page states only (plus `$prev`). It does NOT resolve identifiers against
  // other doc-state names — that would invite docState→docState reference
  // graphs we don't want to validate this phase. `$prev` is removed by
  // `buildValueUpdate` (it's the closure parameter, not a real reference).
  const refsExcludingPrev = new Set(parsed.references)
  refsExcludingPrev.delete(PREV_IDENT)
  const stateNames = new Set<string>()
  for (const s of states.values()) stateNames.add(s.name)
  const unknown: string[] = []
  for (const ref of refsExcludingPrev) {
    if (!stateNames.has(ref) && !inScope.has(ref)) unknown.push(ref)
  }
  if (unknown.length > 0) {
    warnings.push({
      code: 'action-setvariable-unknown-identifier',
      message: `node ${node.id} ${eventName} setVariable valueExpr references unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: node.id
    })
    return null
  }
  const update = buildValueUpdate(parsed)
  if (hasAmbiguousFunctionalPrevious(node, eventName, update, warnings)) return null
  const { ast, references, mode } = update
  return {
    kind: 'setVariable',
    docStateName: name,
    ast,
    references,
    mode
  }
}
