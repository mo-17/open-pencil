import { uniq } from 'es-toolkit/array'

import type { SceneGraph } from '@open-pencil/scene-graph'

import { applyDocumentChange, type DocumentChange } from '#core/editor/history/document-change'
import { extractPageContext } from '#core/io/subgraph'

import type { PageSnapshot } from './page'
import { pageSnapshotPageId } from './page'

function pageContext(source: SceneGraph, pageId: string, nodeIds: string[]): SceneGraph {
  const graph = extractPageContext(source, pageId, nodeIds)
  graph.images = new Map(source.images)
  graph.variables = structuredClone(source.variables)
  graph.variableCollections = structuredClone(source.variableCollections)
  return graph
}

/**
 * A standalone copy of the document whose snapshot page is as it was when taken, so a past
 * state can be rendered or diffed next to the live one. Other pages are left empty.
 */
export function graphFromPageSnapshot(
  source: SceneGraph,
  snapshot: PageSnapshot
): SceneGraph | null {
  const pageId = pageSnapshotPageId(snapshot)
  if (!pageId || !source.getNode(pageId)) return null
  const graph = extractPageContext(source, pageId, [])
  graph.images = new Map(snapshot.images ?? source.images)
  graph.variables = structuredClone(source.variables)
  graph.variableCollections = structuredClone(source.variableCollections)
  for (const node of snapshot.values()) graph.nodes.set(node.id, structuredClone(node))
  graph.rebuildInstanceIndex()
  graph.clearAbsPosCache()
  return graph
}

/**
 * A standalone copy of the document with the pages a change touched, and the page it ran on, on
 * one side of the change. The source must be as the change left it, as it is right after the
 * edit. Other pages are left empty.
 */
export function graphFromDocumentChange(
  source: SceneGraph,
  change: DocumentChange,
  side: 'before' | 'after'
): SceneGraph | null {
  // A page's own id brings its whole subtree; a layer moved between pages can then move back.
  const pageIds = uniq([change.pageId, ...change.pageIds]).filter((id) => source.getNode(id))
  // A change that removed every page it touched still needs one to build on; the past side
  // brings the removed ones back.
  const host = pageIds[0] ?? source.getPages()[0]?.id
  if (!host) return null
  const graph = pageContext(source, host, pageIds)
  if (side === 'before') applyDocumentChange(graph, change, 'before')
  graph.clearAbsPosCache()
  return graph
}
