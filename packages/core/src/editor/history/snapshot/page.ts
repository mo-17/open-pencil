import { isEqual, uniq } from 'es-toolkit'

import type { SceneGraph, SceneNode, Variable, VariableCollection } from '@open-pencil/scene-graph'

import { writeRecord } from '#core/editor/history/document-change'
import type { EditorContext } from '#core/editor/types'
import { computeAllLayouts } from '#core/layout'
import { reconcileVariableLayouts } from '#core/layout/variables'

export interface DocumentSnapshot {
  activeMode: Map<string, string>
  currentPageId: string
  documentColorSpace: SceneGraph['documentColorSpace']
  documentKind: SceneGraph['documentKind']
  figKiwiVersion: number | null
  figMessageObjectAnimations: unknown
  figSchemaDeflated: Uint8Array | null
  images: Map<string, Uint8Array>
  instanceIndex: Map<string, Set<string>>
  nodes: Map<string, SceneNode>
  positionPreviewVersion: number
  rootId: string
  variableCollections: Map<string, VariableCollection>
  variables: Map<string, Variable>
}

const STRUCTURAL_NODE_FIELDS = new Set<keyof SceneNode>(['id', 'type', 'parentId', 'childIds'])

export function pageSnapshotPageId(snapshot: PageSnapshot): string | undefined {
  return Array.from(snapshot.nodes.values()).find((node) => node.type === 'CANVAS')?.id
}

/**
 * A page's layers, page first, and the document's variables, which the layers bind. Restoring
 * puts both back as they were: the layers of that page, and every variable and collection, as
 * undo of an edit that defined variables needs. Snapshots stay whole so coalesced undo entries,
 * which keep the first inverse and the last forward, still restore a consistent state.
 */
export interface PageSnapshot {
  nodes: Map<string, SceneNode>
  variables: Map<string, Variable>
  collections: Map<string, VariableCollection>
  images?: Map<string, Uint8Array>
}

export function snapshotPage(graph: SceneGraph, pageId: string): PageSnapshot {
  const nodes = new Map<string, SceneNode>()
  const walk = (id: string) => {
    const node = graph.getNode(id)
    if (!node) return
    nodes.set(id, snapshotNode(node))
    for (const childId of node.childIds) walk(childId)
  }
  walk(pageId)
  const root = graph.getNode(graph.rootId)
  if (root) nodes.set(root.id, snapshotNode(root))
  return {
    nodes,
    images: new Map(graph.images),
    variables: structuredClone(graph.variables),
    collections: structuredClone(graph.variableCollections)
  }
}

export function snapshotDocument(graph: SceneGraph, currentPageId: string): DocumentSnapshot {
  return {
    activeMode: structuredClone(graph.activeMode),
    currentPageId,
    documentColorSpace: graph.documentColorSpace,
    documentKind: graph.documentKind,
    figKiwiVersion: graph.figKiwiVersion,
    figMessageObjectAnimations: structuredClone(graph.figMessageObjectAnimations),
    // Imported schema bytes follow the same immutable shared-reference contract as images.
    figSchemaDeflated: graph.figSchemaDeflated,
    images: new Map(graph.images),
    instanceIndex: structuredClone(graph.instanceIndex),
    nodes: snapshotNodes(graph.nodes),
    positionPreviewVersion: graph.positionPreviewVersion,
    rootId: graph.rootId,
    variableCollections: structuredClone(graph.variableCollections),
    variables: structuredClone(graph.variables)
  }
}

export function documentSnapshotChanged(graph: SceneGraph, snapshot: DocumentSnapshot): boolean {
  if (!isEqual(graph.variables, snapshot.variables)) return true
  if (!isEqual(graph.variableCollections, snapshot.variableCollections)) return true
  if (!isEqual(graph.activeMode, snapshot.activeMode)) return true
  if (graph.images.size !== snapshot.images.size) return true
  for (const [hash, bytes] of graph.images) {
    if (snapshot.images.get(hash)?.byteLength !== bytes.byteLength) return true
  }
  return (
    graph.rootId !== snapshot.rootId ||
    graph.figKiwiVersion !== snapshot.figKiwiVersion ||
    graph.documentColorSpace !== snapshot.documentColorSpace ||
    graph.documentKind !== snapshot.documentKind ||
    graph.positionPreviewVersion !== snapshot.positionPreviewVersion ||
    graph.figSchemaDeflated?.byteLength !== snapshot.figSchemaDeflated?.byteLength
  )
}

/**
 * The variables restoring `snapshot` changes: those whose record differs from the saved one,
 * and those of a collection that does, whose modes they resolve in.
 */
function changedVariables(graph: SceneGraph, snapshot: PageSnapshot): string[] {
  const differs = <T>(current: Map<string, T>, saved: Map<string, T>) =>
    uniq([...current.keys(), ...saved.keys()]).filter(
      (id) => !isEqual(current.get(id), saved.get(id))
    )
  const collections = new Set(differs(graph.variableCollections, snapshot.collections))
  const inChangedCollection = [...graph.variables.values(), ...snapshot.variables.values()]
    .filter((variable) => collections.has(variable.collectionId))
    .map((variable) => variable.id)
  return [...differs(graph.variables, snapshot.variables), ...inChangedCollection]
}

/** Make `target` hold exactly the records of `saved`. */
function restoreRecords<T extends object>(target: Map<string, T>, saved: Map<string, T>): void {
  for (const id of target.keys()) if (!saved.has(id)) writeRecord(target, id, null)
  for (const [id, value] of saved) writeRecord(target, id, value)
}

/** Restore the page the snapshot was taken of, whichever page is on screen, and its variables. */
export function restorePageFromSnapshot(
  ctx: EditorContext,
  snapshot: PageSnapshot,
  pageId = pageSnapshotPageId(snapshot)
): void {
  // `snapshotPage` records the page first.
  const pageSnap = pageId ? snapshot.nodes.get(pageId) : undefined
  if (!pageSnap) return
  const page = ctx.graph.getNode(pageSnap.id)
  if (!page) return

  const variables = changedVariables(ctx.graph, snapshot)
  restoreRecords(ctx.graph.variableCollections, snapshot.collections)
  restoreRecords(ctx.graph.variables, snapshot.variables)
  const rootSnap = snapshot.nodes.get(ctx.graph.rootId)
  if (rootSnap) restoreNodeFields(ctx.graph, ctx.graph.rootId, rootSnap)
  if (snapshot.images) replaceMapReferences(ctx.graph.images, snapshot.images)
  restoreNodeFields(ctx.graph, page.id, pageSnap)
  for (const childId of page.childIds.slice()) ctx.graph.deleteNode(childId)
  restoreChildren(ctx.graph, snapshot.nodes, page.id, pageSnap.childIds)

  ctx.graph.clearAbsPosCache()
  computeAllLayouts(ctx.graph, page.id)
  // Layers on other pages that bind a restored variable take its restored value.
  if (variables.length > 0) reconcileVariableLayouts(ctx.graph, { variables })
  if (page.id === ctx.state.currentPageId) {
    ctx.setSelectedIds(new Set())
    ctx.state.hoveredNodeId = null
  }
  ctx.requestRender()
}

type DocumentRestoreContext = Pick<
  EditorContext,
  'graph' | 'state' | 'emitEditorEvent' | 'getRenderer' | 'requestRender' | 'setSelectedIds'
>

export function restoreDocumentFromSnapshot(
  ctx: DocumentRestoreContext,
  snapshot: DocumentSnapshot
): void {
  const previousPageId = ctx.state.currentPageId
  const previousSelection = [...ctx.state.selectedIds]
  const previousHoveredNodeId = ctx.state.hoveredNodeId
  replaceMap(ctx.graph.nodes, snapshot.nodes)
  replaceMapReferences(ctx.graph.images, snapshot.images)
  replaceMap(ctx.graph.variables, snapshot.variables)
  replaceMap(ctx.graph.variableCollections, snapshot.variableCollections)
  replaceMap(ctx.graph.activeMode, snapshot.activeMode)
  replaceMap(ctx.graph.instanceIndex, snapshot.instanceIndex)
  ctx.graph.rootId = snapshot.rootId
  ctx.graph.figKiwiVersion = snapshot.figKiwiVersion
  ctx.graph.figSchemaDeflated = snapshot.figSchemaDeflated
  ctx.graph.figMessageObjectAnimations = structuredClone(snapshot.figMessageObjectAnimations)
  ctx.graph.documentColorSpace = snapshot.documentColorSpace
  ctx.graph.documentKind = snapshot.documentKind
  ctx.graph.positionPreviewVersion = snapshot.positionPreviewVersion
  ctx.graph.clearAbsPosCache()
  ctx.getRenderer()?.invalidateAllPictures()

  const previousPage = ctx.graph.getNode(previousPageId)
  const snapshotPage = ctx.graph.getNode(snapshot.currentPageId)
  if (previousPage?.type === 'CANVAS') {
    ctx.state.currentPageId = previousPageId
  } else if (snapshotPage?.type === 'CANVAS') {
    ctx.state.currentPageId = snapshot.currentPageId
  } else {
    ctx.state.currentPageId = ctx.graph.getPages()[0]?.id ?? ctx.graph.rootId
  }
  ctx.setSelectedIds(
    new Set(
      previousSelection.filter(
        (nodeId) => pageIdForNode(ctx.graph, nodeId) === ctx.state.currentPageId
      )
    )
  )
  ctx.state.hoveredNodeId =
    previousHoveredNodeId &&
    pageIdForNode(ctx.graph, previousHoveredNodeId) === ctx.state.currentPageId
      ? previousHoveredNodeId
      : null
  ctx.emitEditorEvent('graph:replaced', ctx.graph)
  if (previousPageId !== ctx.state.currentPageId) {
    ctx.emitEditorEvent('page:changed', ctx.state.currentPageId, previousPageId)
  }
  ctx.requestRender()
}

function pageIdForNode(graph: SceneGraph, nodeId: string): string | undefined {
  let node = graph.getNode(nodeId)
  while (node) {
    if (node.type === 'CANVAS') return node.id
    node = node.parentId ? graph.getNode(node.parentId) : undefined
  }
  return undefined
}

function restoreNodeFields(graph: SceneGraph, nodeId: string, snapshot: SceneNode): void {
  const current = graph.getNode(nodeId)
  if (!current) return

  const fieldsToClear = Object.keys(current).filter(
    (key) => !STRUCTURAL_NODE_FIELDS.has(key as keyof SceneNode) && !Object.hasOwn(snapshot, key)
  ) as (keyof SceneNode)[]
  graph.clearNodeFields(nodeId, fieldsToClear)

  const changes: Partial<SceneNode> = {}
  for (const [key, value] of Object.entries(snapshot)) {
    if (STRUCTURAL_NODE_FIELDS.has(key as keyof SceneNode)) continue
    Object.assign(changes, { [key]: structuredClone(value) })
  }
  graph.updateNode(nodeId, changes)
}

function replaceMap<K, V>(target: Map<K, V>, source: Map<K, V>): void {
  target.clear()
  for (const [key, value] of source) target.set(key, structuredClone(value))
}

function replaceMapReferences<K, V>(target: Map<K, V>, source: Map<K, V>): void {
  target.clear()
  for (const [key, value] of source) target.set(key, value)
}

function snapshotNode(node: SceneNode): SceneNode {
  return structuredClone({ ...node, textPicture: null })
}

function snapshotNodes(nodes: Map<string, SceneNode>): Map<string, SceneNode> {
  const snapshot = new Map<string, SceneNode>()
  for (const [id, node] of nodes) snapshot.set(id, snapshotNode(node))
  return snapshot
}

function restoreChildren(
  graph: SceneGraph,
  snapshot: PageSnapshot['nodes'],
  parentId: string,
  childIds: string[]
): void {
  for (const childId of childIds) {
    const snap = snapshot.get(childId)
    if (!snap) continue
    const { parentId: _snapParentId, childIds: snapChildIds, ...rest } = snap
    graph.createNode(snap.type, parentId, { ...structuredClone(rest), childIds: [] })
    graph.insertChildAt(snap.id, parentId, childIds.indexOf(childId))
    restoreChildren(graph, snapshot, snap.id, snapChildIds)
  }
}
