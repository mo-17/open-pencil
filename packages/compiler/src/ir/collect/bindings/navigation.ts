import type {
  IRDocStateDecl,
  IREventHandler,
  IRNavigateParam,
  IRStateDecl,
  IRWarning
} from '#compiler/ir/types'

import {
  parseExpression,
  validateLowcodeBackFallback,
  validateLowcodeNavigationHistory,
  validateLowcodeNavigationTarget
} from '@open-pencil/lowcode'
import type { ActionDef, EventName, SceneNode } from '@open-pencil/scene-graph'

import { registerDocStateReads } from '../expression-scope'
import type { ResolveCtx } from './context'
import { checkExprRefs } from './targets'

export function resolveBack(
  action: Extract<ActionDef, { kind: 'back' }>,
  ctx: ResolveCtx
): IREventHandler | null {
  const fallback = typeof action.fallback === 'string' ? action.fallback.trim() : ''
  const validation = validateLowcodeBackFallback(
    typeof action.fallback === 'string' ? action.fallback : ''
  )
  if (!validation.ok) {
    ctx.warnings.push({
      code: 'action-back-invalid-fallback',
      message: `Back fallback is invalid: ${validation.reason ?? 'unsupported target'}`,
      nodeId: ctx.node.id
    })
    return null
  }
  return { kind: 'back', fallback }
}

export function resolveNavigate(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'navigate' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IREventHandler | null {
  const to = action.to?.trim() ?? ''
  if (to === '') {
    warnings.push({
      code: 'action-navigate-missing-to',
      message: `node ${node.id} ${eventName} navigate has no target path`,
      nodeId: node.id
    })
    return null
  }
  const targetValidation = validateLowcodeNavigationTarget(to)
  if (!targetValidation.ok) {
    warnings.push({
      code: 'action-navigate-invalid-to',
      message: `node ${node.id} ${eventName} navigate target is invalid: ${targetValidation.reason ?? 'unsupported target'}`,
      nodeId: node.id
    })
    return null
  }
  if (!validateLowcodeNavigationHistory(action.history).ok) {
    warnings.push({
      code: 'action-navigate-invalid-history',
      message: 'Unknown navigation history mode was omitted.',
      nodeId: node.id
    })
    return null
  }
  // Phase 4 §16.2: resolve route params (param name → value expression). A bad
  // param expr drops the whole navigate handler (same posture as supabase
  // filters) — a broken target link is worse than no navigation.
  const params: IRNavigateParam[] = []
  for (const [name, rawExpr] of Object.entries(action.params ?? {})) {
    const expr = rawExpr.trim()
    if (expr === '') {
      warnings.push({
        code: 'action-navigate-param-missing-value',
        message: `node ${node.id} ${eventName} navigate param "${name}" has no value expression`,
        nodeId: node.id
      })
      return null
    }
    const parsed = parseExpression(expr)
    if (!parsed.ok) {
      warnings.push({
        code: 'action-navigate-param-invalid-value',
        message: `node ${node.id} ${eventName} navigate param "${name}" "${expr}" → ${parsed.error}`,
        nodeId: node.id
      })
      return null
    }
    if (
      !checkExprRefs(
        parsed.references,
        states,
        inScope,
        docStates,
        node,
        `${eventName} navigate param "${name}"`,
        'action-navigate-param',
        warnings
      )
    ) {
      return null
    }
    registerDocStateReads(parsed.references, docStates, docStateReads)
    params.push({ name, ast: parsed.ast, references: [...parsed.references] })
  }
  return {
    kind: 'navigate',
    to,
    ...(params.length > 0 ? { params } : {}),
    ...(action.history !== undefined ? { history: action.history } : {})
  }
}
