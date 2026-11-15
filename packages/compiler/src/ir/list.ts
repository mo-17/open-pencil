/**
 * Framework-neutral IR. Modules under `ir/` MUST NOT import from
 * `adapters/**`; the data flow is one-way (SceneGraph → IR → adapter).
 */
import type { ExprAst } from '@open-pencil/lowcode'

import type { IRSupabaseFilter } from './events'
import type { IRNode } from './types'

/** Phase 2 §9: list-rendering directive. Adapter emits
 *  `{(<arrayName>).map((<itemName>, <indexName>) => <template>)}`. Generated
 *  for LIST nodes with a valid array-typed state datasource and at least
 *  one visible child (which becomes the template). */
export interface IRList {
  kind: 'list'
  /** Compiler-owned Backend LIST status; not an authored or persisted setting. */
  backendResourceId?: string
  arrayName: string
  itemName: string
  indexName: string
  template: IRNode
}

/** Phase 4 §17: one ORDER BY clause on a LIST's Supabase query datasource.
 *  A static column + direction (§17.1), or a reactive `columnAst` / `ascendingAst`
 *  expression (§17.3 dynamic sort) — binding a control to the referenced
 *  doc-state lets the user re-sort the list. `columnAst`, when set, supersedes
 *  the static `column`; `ascendingAst` supersedes `ascending`. */
export interface IRListOrder {
  column: string
  columnAst?: ExprAst
  ascending: boolean
  ascendingAst?: ExprAst
}

/** Phase 4 §17: a LIST node bound directly to a Supabase query (Bubble
 *  "repeating group"). The adapter emits a `const [<rowsName>, <setterName>] =
 *  useState([])` + a `useEffect` that runs
 *  `getSupabaseClient().from(table).select(columns)<filters><order><limit>` and
 *  stores the rows; the LIST's `.map()` then iterates `<rowsName>`. The effect
 *  re-runs whenever a reactive value referenced by a filter changes (`deps`),
 *  so binding a control to a filter's doc-state gives live filtering with no
 *  extra wiring. */
export interface IRListQuery {
  rowsName: string
  setterName: string
  table: string
  columns: string
  filters: IRSupabaseFilter[]
  orderBy: IRListOrder[]
  limit?: number
  /** Phase 4 §17.2: offset pagination. When set (together with `limit`), the
   *  adapter emits `.range(<offset>, <offset> + <limit> - 1)` instead of
   *  `.limit(<limit>)`. The expression typically references a page-index
   *  doc-state the user drives with prev/next setState handlers, so paging
   *  re-runs the fetch (the offset's refs join `deps`). */
  offsetAst?: ExprAst
  /** Reactive dependency expressions for the effect's deps array (page-state /
   *  doc-state value identifiers from filters + offset; `$params` / `$query`
   *  enter stringified so object identity doesn't re-trigger every render). */
  deps: string[]
}
