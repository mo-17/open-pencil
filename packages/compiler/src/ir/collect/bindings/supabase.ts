import type {
  IRBackendCommandHandler,
  IRBackendCommandRecoveryHandler,
  IRBackendRequestHandler
} from '#compiler/ir/backend-types'
import type {
  IRDocStateDecl,
  IRStateDecl,
  IRSupabaseAuthHandler,
  IRSupabaseMutationHandler,
  IRSupabasePayloadEntry,
  IRSupabaseQueryHandler,
  IRWarning
} from '#compiler/ir/types'

import {
  type ExprAst,
  normalizeSupabaseMutationPayloadJSON,
  parseExpression,
  PAYLOAD_ENTRY_KEY_RE
} from '@open-pencil/lowcode'
import type { ActionDef, EventName, SceneNode } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import { registerDocStateReads } from '../expression-scope'
import { resolveDocStateTarget, resolveSupabaseFilters, checkExprRefs } from './targets'

/** Phase 3 §2: validate + lower a `supabaseQuery` action. Mirrors
 *  `resolveApiCall`'s shape — drops the handler on any partial failure so
 *  emit stays compilable. */
export function resolveSupabaseQuery(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseQuery' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRSupabaseQueryHandler | null {
  const table = action.table.trim()
  if (table === '') {
    warnings.push({
      code: 'action-supabase-query-missing-table',
      message: `node ${node.id} ${eventName} supabaseQuery has no table`,
      nodeId: node.id
    })
    return null
  }
  const resultTarget = resolveDocStateTarget(
    node,
    eventName,
    'action-supabase-query',
    action.resultTarget,
    docStates,
    warnings,
    true
  )
  if (resultTarget === null) return null
  const errorTarget =
    action.errorTarget === undefined
      ? undefined
      : resolveDocStateTarget(
          node,
          eventName,
          'action-supabase-query',
          action.errorTarget,
          docStates,
          warnings,
          false
        )
  if (errorTarget === null) return null
  const filters = resolveSupabaseFilters(
    node,
    eventName,
    action,
    'action-supabase-query',
    states,
    inScope,
    docStates,
    docStateReads,
    warnings
  )
  if (filters === null) return null
  return {
    kind: 'supabaseQuery',
    table,
    columns: action.columns?.trim() ? action.columns.trim() : '*',
    filters,
    single: !!action.single,
    resultTarget: resultTarget as string,
    errorTarget
  }
}

/** Phase 3 §2: validate + lower a `supabaseMutation` action.
 *  - insert / upsert: payloadJson required (row to write)
 *  - update: payloadJson required + filters required (which rows)
 *  - delete: payloadJson forbidden + filters required
 *  payloadJson is re-serialised compact (same as apiCall body) so emit
 *  splices it verbatim. resultTarget / errorTarget both optional. */
export function resolveSupabaseMutation(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseMutation' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRSupabaseMutationHandler | null {
  const table = action.table.trim()
  if (table === '') {
    warnings.push({
      code: 'action-supabase-mutation-missing-table',
      message: `node ${node.id} ${eventName} supabaseMutation has no table`,
      nodeId: node.id
    })
    return null
  }
  const hasEntries = (action.payloadEntries?.length ?? 0) > 0
  const normalizedJSON = normalizeSupabaseMutationPayloadJSON(action.payloadJson)
  if (hasEntries && (normalizedJSON ?? '') !== '') {
    warnings.push({
      code: 'action-supabase-mutation-payload-source-conflict',
      message: `node ${node.id} ${eventName} supabaseMutation has both payloadEntries and payloadJson — payloadEntries wins, payloadJson dropped (decision §3.v2.2 #e)`,
      nodeId: node.id
    })
  }
  let payload: string | undefined
  let payloadEntries: IRSupabasePayloadEntry[] | undefined
  if (hasEntries) {
    const resolved = resolvePayloadEntries(
      node,
      eventName,
      action,
      states,
      inScope,
      docStates,
      docStateReads,
      warnings
    )
    if (resolved === null) return null
    payloadEntries = resolved
  } else {
    const literal = resolveMutationPayload(node, eventName, action, warnings)
    if (literal === null) return null
    payload = literal
  }
  if (!ensureMutationFilters(node, eventName, action, warnings)) return null
  const filters = resolveSupabaseFilters(
    node,
    eventName,
    action,
    'action-supabase-mutation',
    states,
    inScope,
    docStates,
    docStateReads,
    warnings
  )
  if (filters === null) return null
  const resultTarget = resolveOptionalTarget(
    node,
    eventName,
    'action-supabase-mutation',
    action.resultTarget,
    docStates,
    warnings
  )
  if (resultTarget === null) return null
  const errorTarget = resolveOptionalTarget(
    node,
    eventName,
    'action-supabase-mutation',
    action.errorTarget,
    docStates,
    warnings
  )
  if (errorTarget === null) return null
  return {
    kind: 'supabaseMutation',
    operation: action.operation,
    table,
    payload,
    payloadEntries,
    filters,
    resultTarget,
    errorTarget
  }
}

/** Phase 3 §2.v2: validate + lower a `supabaseAuth` action. §2.v3 adds signUp;
 *  §2.v4 adds resetPassword + updatePassword. Per-operation credential gating
 *  (decision §2.v4.2 b): signIn / signUp need email + password; resetPassword
 *  needs email only; updatePassword needs password only; signOut needs neither.
 *  Each required expr (same sub-language as filter values, so it can read a
 *  controlled INPUT's docState) is parsed; an empty / unparseable required
 *  expr drops the handler with a warning. No resultTarget — `$currentUser`
 *  stays synced via the runtime's `onAuthStateChange` (decision §2.v2.2 e).
 *  `errorTarget` is the only optional docState write. */
export function resolveSupabaseAuth(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseAuth' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRSupabaseAuthHandler | null {
  const errorTarget = resolveOptionalTarget(
    node,
    eventName,
    'action-supabase-auth',
    action.errorTarget,
    docStates,
    warnings
  )
  if (errorTarget === null) return null
  if (action.operation === 'signOut') {
    return { kind: 'supabaseAuth', operation: 'signOut', references: [], errorTarget }
  }
  // Per-op credential gating (§2.v4 decision b): signIn/signUp need both,
  // resetPassword needs email only, updatePassword needs password only.
  const op = action.operation
  const needsEmail = op === 'signIn' || op === 'signUp' || op === 'resetPassword'
  const needsPassword = op === 'signIn' || op === 'signUp' || op === 'updatePassword'
  const references: string[] = []
  let emailAst: ExprAst | undefined
  let passwordAst: ExprAst | undefined
  if (needsEmail) {
    const email = resolveAuthCredential(
      node,
      eventName,
      op,
      'email',
      action.emailExpr,
      states,
      inScope,
      docStates,
      docStateReads,
      warnings
    )
    if (email === null) return null
    emailAst = email.ast
    appendAll(references, email.references)
  }
  if (needsPassword) {
    const password = resolveAuthCredential(
      node,
      eventName,
      op,
      'password',
      action.passwordExpr,
      states,
      inScope,
      docStates,
      docStateReads,
      warnings
    )
    if (password === null) return null
    passwordAst = password.ast
    appendAll(references, password.references)
  }
  return { kind: 'supabaseAuth', operation: op, emailAst, passwordAst, references, errorTarget }
}

/** Parse one signIn / signUp credential expression. Empty →
 *  missing-credentials warn; bad parse / unknown reference → drop the handler. */
function resolveAuthCredential(
  node: SceneNode,
  eventName: EventName,
  operation: 'signIn' | 'signUp' | 'resetPassword' | 'updatePassword',
  which: 'email' | 'password',
  exprSrc: string | undefined,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): { ast: ExprAst; references: string[] } | null {
  const src = (exprSrc ?? '').trim()
  if (src === '') {
    warnings.push({
      code: 'action-supabase-auth-missing-credentials',
      message: `node ${node.id} ${eventName} supabaseAuth ${operation} has no ${which} expression`,
      nodeId: node.id
    })
    return null
  }
  const parsed = parseExpression(src)
  if (!parsed.ok) {
    warnings.push({
      code: 'action-supabase-auth-invalid-credential',
      message: `node ${node.id} ${eventName} supabaseAuth ${operation} ${which} "${src}" → ${parsed.error}`,
      nodeId: node.id
    })
    return null
  }
  const refCtx = `${eventName} action-supabase-auth ${which}`
  if (
    !checkExprRefs(
      parsed.references,
      states,
      inScope,
      docStates,
      node,
      refCtx,
      'action-supabase-auth',
      warnings
    )
  ) {
    return null
  }
  registerDocStateReads(parsed.references, docStates, docStateReads)
  return { ast: parsed.ast, references: [...parsed.references] }
}

/** Phase 3 §3.v2: parse + validate `SupabaseMutationAction.payloadEntries`.
 *  Per-entry: `key` must be a JS identifier (column-safe); `valueExpr`
 *  must parse + reference only in-scope identifiers (same rules as
 *  filter values). Duplicate keys drop the whole handler. `delete` +
 *  non-empty entries reuses the existing
 *  `action-supabase-mutation-unexpected-payload` code so editor / AI
 *  tooling can surface both payload channels with one filter. */
function resolvePayloadEntries(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseMutation' }>,
  states: Map<string, IRStateDecl>,
  inScope: ReadonlySet<string>,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  docStateReads: Set<string> | undefined,
  warnings: IRWarning[]
): IRSupabasePayloadEntry[] | null {
  const raw = action.payloadEntries ?? []
  if (action.operation === 'delete' && raw.length > 0) {
    warnings.push({
      code: 'action-supabase-mutation-unexpected-payload',
      message: `node ${node.id} ${eventName} supabaseMutation operation "delete" must not have payloadEntries`,
      nodeId: node.id
    })
    return null
  }
  const out: IRSupabasePayloadEntry[] = []
  const seenKeys = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i]
    const key = entry.key.trim()
    if (key === '') {
      warnings.push({
        code: 'action-supabase-mutation-entry-missing-key',
        message: `node ${node.id} ${eventName} supabaseMutation payloadEntries[${i}] has no key`,
        nodeId: node.id
      })
      return null
    }
    if (!PAYLOAD_ENTRY_KEY_RE.test(key)) {
      warnings.push({
        code: 'action-supabase-mutation-entry-invalid-key',
        message: `node ${node.id} ${eventName} supabaseMutation payloadEntries[${i}] key "${key}" must be a JS identifier (column name)`,
        nodeId: node.id
      })
      return null
    }
    if (seenKeys.has(key)) {
      warnings.push({
        code: 'action-supabase-mutation-entry-duplicate-key',
        message: `node ${node.id} ${eventName} supabaseMutation payloadEntries[${i}] duplicates key "${key}"`,
        nodeId: node.id
      })
      return null
    }
    seenKeys.add(key)
    const exprSrc = entry.valueExpr.trim()
    if (exprSrc === '') {
      warnings.push({
        code: 'action-supabase-mutation-entry-missing-value',
        message: `node ${node.id} ${eventName} supabaseMutation payloadEntries[${i}] "${key}" has no valueExpr`,
        nodeId: node.id
      })
      return null
    }
    const parsed = parseExpression(exprSrc)
    if (!parsed.ok) {
      warnings.push({
        code: 'action-supabase-mutation-entry-invalid-value',
        message: `node ${node.id} ${eventName} supabaseMutation payloadEntries[${i}] "${key}" valueExpr "${exprSrc}" → ${parsed.error}`,
        nodeId: node.id
      })
      return null
    }
    const refCtx = `${eventName} action-supabase-mutation payloadEntries[${i}]`
    if (
      !checkExprRefs(
        parsed.references,
        states,
        inScope,
        docStates,
        node,
        refCtx,
        'action-supabase-mutation',
        warnings
      )
    ) {
      return null
    }
    registerDocStateReads(parsed.references, docStates, docStateReads)
    out.push({ key, ast: parsed.ast, references: [...parsed.references] })
  }
  return out
}

/** Per-operation payload rules:
 *   insert / update / upsert require a non-empty JSON literal,
 *   delete forbids one. Returns the compact JSON on success, `undefined`
 *   when no payload is expected, or `null` to abort the whole handler.
 *   Mirrors `resolveApiCall`'s POST-body re-serialisation. */
function resolveMutationPayload(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseMutation' }>,
  warnings: IRWarning[]
): string | undefined | null {
  const raw = (normalizeSupabaseMutationPayloadJSON(action.payloadJson) ?? '').trim()
  if (action.operation === 'delete') {
    if (raw !== '') {
      warnings.push({
        code: 'action-supabase-mutation-unexpected-payload',
        message: `node ${node.id} ${eventName} supabaseMutation operation "delete" must not have payloadJson`,
        nodeId: node.id
      })
      return null
    }
    return undefined
  }
  if (raw === '') {
    warnings.push({
      code: 'action-supabase-mutation-missing-payload',
      message: `node ${node.id} ${eventName} supabaseMutation operation "${action.operation}" requires payloadJson`,
      nodeId: node.id
    })
    return null
  }
  try {
    return JSON.stringify(JSON.parse(raw))
  } catch (err) {
    warnings.push({
      code: 'action-supabase-mutation-invalid-payload',
      message: `node ${node.id} ${eventName} supabaseMutation payloadJson is not valid JSON: ${
        err instanceof Error ? err.message : String(err)
      }`,
      nodeId: node.id
    })
    return null
  }
}

/** update / delete must carry at least one filter (where clause); otherwise
 *  the mutation would touch every row in the table. Returns `false` and
 *  warns to drop the handler when violated. */
function ensureMutationFilters(
  node: SceneNode,
  eventName: EventName,
  action: Extract<ActionDef, { kind: 'supabaseMutation' }>,
  warnings: IRWarning[]
): boolean {
  if (action.operation !== 'update' && action.operation !== 'delete') return true
  if (action.filters !== undefined && action.filters.length > 0) return true
  warnings.push({
    code: 'action-supabase-mutation-missing-filters',
    message: `node ${node.id} ${eventName} supabaseMutation operation "${action.operation}" requires filters (where clause)`,
    nodeId: node.id
  })
  return false
}

/** Wrap `resolveDocStateTarget` for optional fields so callers can chain
 *  uniform `=== null` aborts. */
function resolveOptionalTarget(
  node: SceneNode,
  eventName: EventName,
  code: string,
  name: string | undefined,
  docStates: ReadonlyMap<string, IRDocStateDecl>,
  warnings: IRWarning[]
): string | undefined | null {
  if (name === undefined) return undefined
  return resolveDocStateTarget(node, eventName, code, name, docStates, warnings, false)
}

export function recordBackendWrites(
  handler: IRBackendCommandHandler | IRBackendCommandRecoveryHandler | IRBackendRequestHandler,
  writes: Set<string>
): void {
  const extra =
    handler.kind === 'backendRequest' ? handler.cursorTarget : handler.idempotencyKeyTarget
  for (const name of [extra, handler.resultTarget, handler.errorTarget]) if (name) writes.add(name)
}
