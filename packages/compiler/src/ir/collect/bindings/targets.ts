import type { IRDocStateDecl, IRStateDecl, IRSupabaseFilter, IRWarning } from '#compiler/ir/types'

import { parseExpression, PREV_IDENT } from '@open-pencil/lowcode'
import type { EventName, SceneNode } from '@open-pencil/scene-graph'

import { registerDocStateReads, unknownIdentifiers } from '../expression-scope'

/** Phase 3 §2: parse `SupabaseFilter[]` into `IRSupabaseFilter[]`. Returns
 *  `null` (and warns) on the first failing filter so the whole action drops
 *  rather than silently emitting a partial chain. Validates each value
 *  expression against state / inScope / docState — same allow-set as
 *  apiCall URL templates — and records reachable docStates as reads. */
export function resolveSupabaseFilters(
  node: SceneNode,
  eventName: string,
  source: { filters?: { column: string; op: string; valueExpr: string }[] } | undefined,
  code: string,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRSupabaseFilter[] | null {
  const raw = source?.filters ?? []
  const out: IRSupabaseFilter[] = []
  for (let i = 0; i < raw.length; i++) {
    const f = raw[i]
    if (!f.column || f.column.trim() === '') {
      warnings.push({
        code: `${code}-filter-missing-column`,
        message: `node ${node.id} ${eventName} ${code} filter[${i}] has no column`,
        nodeId: node.id
      })
      return null
    }
    const expr = f.valueExpr.trim()
    if (expr === '') {
      warnings.push({
        code: `${code}-filter-missing-value`,
        message: `node ${node.id} ${eventName} ${code} filter[${i}] "${f.column}" has no valueExpr`,
        nodeId: node.id
      })
      return null
    }
    const parsed = parseExpression(expr)
    if (!parsed.ok) {
      warnings.push({
        code: `${code}-filter-invalid-value`,
        message: `node ${node.id} ${eventName} ${code} filter[${i}] valueExpr "${expr}" → ${parsed.error}`,
        nodeId: node.id
      })
      return null
    }
    const refCtx = `${eventName} ${code} filter[${i}]`
    if (
      !checkExprRefs(parsed.references, states, inScope, docStates, node, refCtx, code, warnings)
    ) {
      return null
    }
    registerDocStateReads(parsed.references, docStates, docStateReads)
    out.push({
      column: f.column,
      op: f.op as IRSupabaseFilter['op'],
      ast: parsed.ast,
      references: [...parsed.references]
    })
  }
  return out
}

/** Phase 3 §2: shared `$prev` + unknown-identifier check. Pushes the right
 *  warning code/message on failure (callers per-context still own the gate
 *  for parse + missing-target). */
export function checkExprRefs(
  references: ReadonlySet<string>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  node: SceneNode,
  ctxLabel: string,
  code: string,
  warnings: IRWarning[]
): boolean {
  if (references.has(PREV_IDENT)) {
    warnings.push({
      code: 'expression-prev-out-of-context',
      message: `node ${node.id} ${ctxLabel} references ${PREV_IDENT}; ${PREV_IDENT} is only valid inside setState / setVariable valueExpr`,
      nodeId: node.id
    })
    return false
  }
  const unknown = unknownIdentifiers(references, states, inScope, docStates)
  if (unknown.length > 0) {
    warnings.push({
      code: `${code}-unknown-identifier`,
      message: `node ${node.id} ${ctxLabel} references unknown identifier(s): ${unknown.join(', ')}`,
      nodeId: node.id
    })
    return false
  }
  return true
}

export function resolveDocStateTarget(
  node: SceneNode,
  eventName: EventName,
  code: string,
  name: string | undefined,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  warnings: IRWarning[],
  required: boolean
): string | undefined | null {
  const trimmed = (name ?? '').trim()
  if (trimmed === '') {
    if (!required) return undefined
    warnings.push({
      code: `${code}-missing-target`,
      message: `node ${node.id} ${eventName} ${code} has no resultTarget`,
      nodeId: node.id
    })
    return null
  }
  if (!docStates.has(trimmed)) {
    warnings.push({
      code: `${code}-unknown-target`,
      message: `node ${node.id} ${eventName} ${code} references unknown document state "${trimmed}"`,
      nodeId: node.id
    })
    return null
  }
  return trimmed
}
