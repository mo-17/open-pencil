import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'

import { buildFigmaClipboardHTML, buildOpenPencilClipboardHTML } from '#core/clipboard'
import type { EditorContext } from '#core/editor/types'

import {
  captureClipboardSnapshot,
  type ClipboardNodeTree,
  type ClipboardSnapshot
} from './snapshot'

export type { ClipboardSnapshot } from './snapshot'

export interface CopyOptions {
  /** Copy properties: the same layers, marked so Paste skips them and Paste properties reads them. */
  properties?: boolean
}

export interface ClipboardPayload {
  snapshot?: ClipboardSnapshot
  html: string
  plainText: string
}

/**
 * The Figma payload is encoded from the snapshot alone, so everything the encoder resolves
 * by id — component dependencies, styles, variables — has to be indexed alongside the nodes.
 */
function graphForSnapshot(ctx: EditorContext, snapshot: ClipboardSnapshot): SceneGraph {
  const graph = new SceneGraph()
  graph.documentColorSpace = ctx.graph.documentColorSpace
  graph.images = snapshot.images
  function index(node: ClipboardNodeTree) {
    graph.nodes.set(node.id, node)
    for (const child of node.children ?? []) index(child)
  }
  for (const node of snapshot.nodes) index(node)
  for (const node of snapshot.componentDependencies) index(node)
  for (const node of snapshot.styleDefinitions) index(node)
  for (const collection of snapshot.variableDependencies.collections)
    graph.variableCollections.set(collection.id, collection)
  for (const variable of snapshot.variableDependencies.variables)
    graph.variables.set(variable.id, variable)
  return graph
}

export function createClipboardCopyActions(ctx: EditorContext) {
  async function prepareCopy(
    selectedNodes: SceneNode[],
    options: CopyOptions = {}
  ): Promise<ClipboardPayload> {
    if (selectedNodes.length === 0) return { html: '', plainText: '' }
    const snapshot = captureClipboardSnapshot(ctx.graph, selectedNodes)
    if (options.properties) snapshot.properties = true
    const plainText = snapshot.nodes.map((node) => node.name).join('\n')
    const graph = graphForSnapshot(ctx, snapshot)
    const openPencilHTML = buildOpenPencilClipboardHTML(
      snapshot.nodes,
      graph,
      undefined,
      snapshot.sourceDocumentId
    )
    const figmaHTML = await buildFigmaClipboardHTML(
      snapshot.nodes,
      graph,
      options.properties ? 'STYLE_PROPERTIES' : 'UNKNOWN'
    )
    // Keep the lossless carrier for another process; the memory snapshot is session-local.
    const documentHTML = figmaHTML ? `${openPencilHTML}${figmaHTML}` : openPencilHTML
    const html = options.properties ? figmaHTML : documentHTML
    if (!html) throw new Error('Could not encode selection for the clipboard')
    return { html, plainText, snapshot }
  }
  return { prepareCopy }
}
