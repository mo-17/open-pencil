import type { IRList, IRListOrder, IRListQuery, IRNode } from '#compiler/ir/types'
import { compact } from 'es-toolkit'

import { type ExprAst, lowcodeStateSetterName, validateStateName } from '@open-pencil/lowcode'
import { type SceneNode } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'
import type { BackendResourceDataSource } from '@open-pencil/scene-graph/backend-client'

import { collectBackendResourceQuery } from '../backend-client'
import { resolveSupabaseFilters } from '../bindings'
import type { WalkCtx } from './context'
import { CURRENT_USER_IDENT } from './document'
import { resolveReactiveExpr } from './expressions'

/** Phase 4 §17: an inline Supabase query config a LIST may carry as its
 *  datasource (`kind: 'supabaseQuery'`). Lives in the interactiveProps JSON blob
 *  (rides round-trip, zero codec). Filter `valueExpr` / order columns reuse the
 *  §2 expression sub-language, so filters can reference reactive doc-state. */
interface ListSupabaseQueryConfig {
  table?: string
  columns?: string
  filters?: { column: string; op: string; valueExpr: string }[]
  orderBy?: {
    column?: string
    ascending?: boolean
    /** Phase 4 §17.3: reactive column / direction expressions (dynamic sort). */
    columnExpr?: string
    ascendingExpr?: string
  }[]
  limit?: number
  /** Phase 4 §17.2: reactive offset expression for pagination (e.g.
   *  `$page * 20`). Requires `limit` (the page size); references a page-index
   *  doc-state driven by prev/next setState handlers. */
  offsetExpr?: string
}

/** A LIST datasource ref — a page-scoped array state (Phase 2 §9), a
 *  document-level array Document State (Phase 2 §3), or an inline Supabase query
 *  (Phase 4 §17, `kind: 'supabaseQuery'` + `query`). */
interface ListDataSourceRef {
  kind?: string
  resourceId?: string
  stateId?: string
  docStateName?: string
  query?: ListSupabaseQueryConfig
}

/**
 * Resolve a LIST's `dataSourceRef` to the identifier the emitted `.map()`
 * iterates. A `stateRef` resolves against page state; a `docStateRef`
 * resolves against the document's Document State and registers a read so
 * the page declares `const <name> = useDocState('<name>')`. Either way the
 * source must be array-typed. Returns null (with a warning) on any failure.
 */
function resolveListArrayName(
  node: SceneNode,
  ref: ListDataSourceRef | null | undefined,
  ctx: WalkCtx
): string | null {
  if (ref?.kind === 'stateRef' && typeof ref.stateId === 'string') {
    const state = ctx.states.get(ref.stateId)
    if (!state) {
      ctx.warnings.push({
        code: 'list-unknown-datasource',
        message: `LIST ${node.id} dataSourceRef points to unknown state ${ref.stateId}`,
        nodeId: node.id
      })
      return null
    }
    if (state.type !== 'array') {
      ctx.warnings.push({
        code: 'list-bad-datasource-type',
        message: `LIST ${node.id} dataSource state ${state.name} is type ${state.type}, expected array`,
        nodeId: node.id
      })
      return null
    }
    return state.name
  }
  if (ref?.kind === 'docStateRef' && typeof ref.docStateName === 'string') {
    const decl = ctx.docStates.get(ref.docStateName)
    if (!decl) {
      ctx.warnings.push({
        code: 'list-unknown-datasource',
        message: `LIST ${node.id} dataSourceRef points to unknown document state ${ref.docStateName}`,
        nodeId: node.id
      })
      return null
    }
    if (decl.type !== 'array') {
      ctx.warnings.push({
        code: 'list-bad-datasource-type',
        message: `LIST ${node.id} dataSource document state ${decl.name} is type ${decl.type}, expected array`,
        nodeId: node.id
      })
      return null
    }
    ctx.docStateReads.add(decl.name)
    return decl.name
  }
  ctx.warnings.push({
    code: 'list-no-datasource',
    message: `LIST ${node.id} has no array-typed dataSourceRef; authored children will render statically`,
    nodeId: node.id
  })
  return null
}

/**
 * Phase 2 §9: resolve a LIST node's interactiveProps datasource + template.
 * Returns an `IRList` when datasource is a valid array-typed state ref AND
 * the LIST has at least one visible child to use as the template; otherwise
 * warns and returns null (caller preserves the authored children statically).
 */
export function collectListDirective(
  node: SceneNode,
  ctx: WalkCtx,
  collectTemplate: (node: SceneNode, ctx: WalkCtx) => IRNode | null
): IRList | null {
  const ip = (node.interactiveProps ?? {}) as {
    dataSourceRef?: ListDataSourceRef | null
    itemName?: string
    indexName?: string
  }
  // Phase 4 §17: a Supabase query datasource emits its own fetch hook and the
  // `.map()` iterates the hook's rows; everything else resolves a named array.
  const arrayName = collectListSource(node, ip.dataSourceRef, ctx)
  if (arrayName === null) return null

  const { itemName, indexName } = iterationIdentifiers(node, ip.itemName, ip.indexName, 'list', ctx)

  const visibleChildren = ctx.graph.getChildren(node.id).filter((c) => c.visible)
  if (visibleChildren.length === 0) {
    ctx.warnings.push({
      code: 'list-no-template',
      message: `LIST ${node.id} has no visible child to use as the item template`,
      nodeId: node.id
    })
    return null
  }
  if (visibleChildren.length > 1) {
    ctx.warnings.push({
      code: 'list-multiple-templates',
      message: `LIST ${node.id} has ${visibleChildren.length} visible children; only the first is rendered as the item template`,
      nodeId: node.id
    })
  }

  // Push item / index onto inScope while collecting the template subtree so
  // expressions like `item.name` and `index + 1` resolve cleanly.
  ctx.inScope.add(itemName)
  ctx.inScope.add(indexName)
  const template = collectTemplate(visibleChildren[0], ctx)
  ctx.inScope.delete(itemName)
  ctx.inScope.delete(indexName)

  if (!template) return null
  return {
    kind: 'list',
    ...(ip.dataSourceRef?.kind === 'backendResource'
      ? { backendResourceId: ip.dataSourceRef.resourceId }
      : {}),
    arrayName,
    itemName,
    indexName,
    template
  }
}

/**
 * Phase 4 §17: resolve a LIST's inline Supabase query datasource into an
 * `IRListQuery` (pushed onto the page's `listQueries`) and return the rows
 * variable the emitted `.map()` iterates. Requires Supabase to be configured
 * (the `$currentUser` doc-state — same proxy the §16.3 auth guard uses) and a
 * non-empty table. Filters reuse the §2 resolver, so their `valueExpr` may
 * reference reactive doc-state (live filtering). Returns null (with a warning)
 * on any failure → the caller emits no list.
 */
function resolveListSupabaseQuery(
  node: SceneNode,
  query: ListSupabaseQueryConfig | undefined,
  ctx: WalkCtx
): string | null {
  if (!ctx.listQueries) {
    ctx.warnings.push({
      code: 'list-query-unsupported-here',
      message: `LIST ${node.id} Supabase query datasource is only supported on a page, not inside a reusable component`,
      nodeId: node.id
    })
    return null
  }
  if (!ctx.docStates.has(CURRENT_USER_IDENT)) {
    ctx.warnings.push({
      code: 'list-query-no-supabase',
      message: `LIST ${node.id} has a Supabase query datasource but the document has no Supabase config; authored children will render statically`,
      nodeId: node.id
    })
    return null
  }
  const table = typeof query?.table === 'string' ? query.table.trim() : ''
  if (table === '') {
    ctx.warnings.push({
      code: 'list-query-missing-table',
      message: `LIST ${node.id} Supabase query datasource has no table`,
      nodeId: node.id
    })
    return null
  }
  const filters = resolveSupabaseFilters(
    node,
    'list-datasource',
    query,
    'list-query',
    ctx.states,
    ctx.inScope,
    ctx.docStates,
    ctx.docStateReads,
    ctx.warnings
  )
  if (filters === null) return null
  const order = resolveListOrder(node, query?.orderBy, ctx)
  if (order === null) return null
  const limit =
    typeof query?.limit === 'number' && Number.isFinite(query.limit) && query.limit > 0
      ? Math.floor(query.limit)
      : undefined
  // §17.2/§17.3: offset + filter + dynamic-sort value-exprs all contribute their
  // reactive refs to the effect deps. Offset pagination requires a page size.
  const references: string[] = [...filters.flatMap((f) => f.references), ...order.references]
  const offsetAst = resolveListOffset(node, query?.offsetExpr, limit, ctx, references)
  if (offsetAst === null) return null
  const rowsName = uniqueListRowsName(node, ctx.listQueries)
  ctx.listQueries.push({
    rowsName,
    setterName: `set${rowsName[0].toUpperCase()}${rowsName.slice(1)}`,
    table,
    columns:
      typeof query?.columns === 'string' && query.columns.trim() !== ''
        ? query.columns.trim()
        : '*',
    filters,
    orderBy: order.orders,
    limit,
    offsetAst,
    deps: listQueryDeps(references)
  })
  return rowsName
}

/** Phase 4 §17.2: resolve the optional pagination offset. Returns `undefined`
 *  (no offset — incl. an offset with no page-size limit, which warns) so the
 *  query still fetches, an `ExprAst` when valid (refs pushed to `references`),
 *  or `null` on a malformed expression (drops the whole list, like filters).
 *  Extracted to keep `resolveListSupabaseQuery` under the complexity gate. */
function resolveListOffset(
  node: SceneNode,
  rawOffsetExpr: string | undefined,
  limit: number | undefined,
  ctx: WalkCtx,
  references: string[]
): ExprAst | null | undefined {
  const src = typeof rawOffsetExpr === 'string' ? rawOffsetExpr.trim() : ''
  if (src === '') return undefined
  if (limit === undefined) {
    ctx.warnings.push({
      code: 'list-query-offset-needs-limit',
      message: `LIST ${node.id} Supabase query has an offset but no limit (page size); pagination ignored`,
      nodeId: node.id
    })
    return undefined
  }
  const resolved = resolveReactiveExpr(node, src, 'list-query-offset', ctx)
  if (resolved === null) return null
  appendAll(references, resolved.references)
  return resolved.ast
}

/** Phase 4 §17: resolve the ORDER BY clauses. A clause is static (`column` +
 *  `ascending`, §17.1) or reactive (`columnExpr` / `ascendingExpr` expressions,
 *  §17.3 dynamic sort — binding a control to the referenced doc-state re-sorts
 *  the list). Direction defaults ascending; only an explicit `false` flips it.
 *  A clause with neither static nor reactive column is skipped; a malformed
 *  reactive expression drops the whole list (consistent with the filter posture).
 *  Returns the clauses + every reactive ref they contribute to the effect deps. */
function resolveListOrder(
  node: SceneNode,
  raw: ListSupabaseQueryConfig['orderBy'],
  ctx: WalkCtx
): { orders: IRListOrder[]; references: string[] } | null {
  const orders: IRListOrder[] = []
  const references: string[] = []
  for (const o of raw ?? []) {
    const columnExpr = typeof o.columnExpr === 'string' ? o.columnExpr.trim() : ''
    const column = typeof o.column === 'string' ? o.column.trim() : ''
    let columnAst: ExprAst | undefined
    if (columnExpr !== '') {
      const resolved = resolveReactiveExpr(node, columnExpr, 'list-query-order', ctx)
      if (resolved === null) return null
      columnAst = resolved.ast
      appendAll(references, resolved.references)
    } else if (column === '') {
      continue
    }
    const ascendingExpr = typeof o.ascendingExpr === 'string' ? o.ascendingExpr.trim() : ''
    let ascendingAst: ExprAst | undefined
    if (ascendingExpr !== '') {
      const resolved = resolveReactiveExpr(node, ascendingExpr, 'list-query-order', ctx)
      if (resolved === null) return null
      ascendingAst = resolved.ast
      appendAll(references, resolved.references)
    }
    orders.push({ column, columnAst, ascending: o.ascending !== false, ascendingAst })
  }
  return { orders, references }
}

/** Phase 4 §17: the reactive identifiers a list query references (across its
 *  filters + offset), mapped to `useEffect` dep expressions. A `$`-prefixed
 *  built-in (`$params` / `$query`) is an object whose identity changes each
 *  render, so it enters stringified — otherwise the effect re-runs forever. */
function listQueryDeps(references: Iterable<string>): string[] {
  const seen = new Set<string>()
  const deps: string[] = []
  for (const ref of references) {
    if (seen.has(ref)) continue
    seen.add(ref)
    deps.push(ref.startsWith('$') ? `JSON.stringify(${ref})` : ref)
  }
  return deps
}

/** Phase 4 §17: a unique camelCase rows variable for a list query, derived from
 *  the LIST node name (`Products` → `productsRows`), de-duplicated against the
 *  page's other list queries. */
function uniqueListRowsName(node: SceneNode, existing: readonly IRListQuery[]): string {
  const words = compact(
    (node.name || 'list')
      .replace(/[^a-zA-Z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
  )
  const camel = words
    .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join('')
  const ident = /^[a-zA-Z]/.test(camel) ? camel : `list${camel}`
  const base = `${ident || 'list'}Rows`
  const used = new Set(existing.map((q) => q.rowsName))
  if (!used.has(base)) return base
  let i = 2
  while (used.has(`${base}${i}`)) i++
  return `${base}${i}`
}

export function iterationIdentifiers(
  node: SceneNode,
  rawItemName: unknown,
  rawIndexName: unknown,
  warningPrefix: 'list' | 'options-source',
  ctx: WalkCtx
): { itemName: string; indexName: string } {
  const reserved = new Set(ctx.inScope)
  // Functional setState/setVariable expressions lower `$prev` to the formal
  // identifier `prev`. Keeping that name out of iterator scope prevents an
  // authored row local from becoming indistinguishable from the updater value.
  reserved.add('prev')
  for (const state of ctx.states.values()) {
    reserved.add(state.name)
    reserved.add(lowcodeStateSetterName(state.name))
  }
  for (const name of ctx.docStates.keys()) reserved.add(name)
  const itemName = iterationIdentifier(
    node,
    rawItemName,
    'item',
    'item',
    warningPrefix,
    reserved,
    ctx
  )
  reserved.add(itemName)
  const rawIndexCandidate =
    typeof rawIndexName === 'string' && rawIndexName !== '' ? rawIndexName : 'index'
  if (rawIndexCandidate === itemName) {
    const indexName = allocateIterationFallback('index', reserved)
    ctx.warnings.push({
      code: `${warningPrefix}-duplicate-local-name`,
      message: `${node.type} ${node.id} item and index names must differ; using ${JSON.stringify(indexName)} for the index`,
      nodeId: node.id
    })
    return { itemName, indexName }
  }
  const indexName = iterationIdentifier(
    node,
    rawIndexName,
    'index',
    'index',
    warningPrefix,
    reserved,
    ctx
  )
  return { itemName, indexName }
}

function iterationIdentifier(
  node: SceneNode,
  rawName: unknown,
  role: 'item' | 'index',
  fallback: string,
  warningPrefix: 'list' | 'options-source',
  reserved: ReadonlySet<string>,
  ctx: WalkCtx
): string {
  const candidate = typeof rawName === 'string' && rawName !== '' ? rawName : fallback
  const validation = validateStateName(candidate)
  if (validation.ok && !reserved.has(candidate)) return candidate
  const replacement = allocateIterationFallback(fallback, reserved)
  const reason = reserved.has(candidate)
    ? 'collides with an enclosing state, setter, document state, or iterator'
    : (validation.reason ?? 'invalid identifier')
  ctx.warnings.push({
    code: `${warningPrefix}-invalid-${role}-name`,
    message: `${node.type} ${node.id} ${role} name ${JSON.stringify(candidate)} is unsafe (${reason}); using ${JSON.stringify(replacement)}`,
    nodeId: node.id
  })
  return replacement
}

function allocateIterationFallback(base: string, reserved: ReadonlySet<string>): string {
  if (!reserved.has(base)) return base
  let suffix = 2
  while (reserved.has(`${base}${suffix}`)) suffix++
  return `${base}${suffix}`
}

function collectListSource(
  node: SceneNode,
  source: ListDataSourceRef | null | undefined,
  ctx: WalkCtx
): string | null {
  if (source?.kind === 'backendResource')
    return collectBackendResourceQuery(source as BackendResourceDataSource, ctx, ctx.backendQueries)
  if (source?.kind === 'supabaseQuery') return resolveListSupabaseQuery(node, source.query, ctx)
  return resolveListArrayName(node, source, ctx)
}
