import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { createPaintNodeIdResolver, remapNodePaintReferences } from '@open-pencil/scene-graph/copy'
import { copyImages } from '@open-pencil/scene-graph/images'
import { layerDependencies } from '@open-pencil/scene-graph/transfer'
import {
  captureAppliedBoundPaints,
  type AppliedBoundPaints
} from '@open-pencil/scene-graph/variables'

import { collectClipboardNodeImageHashes } from '#core/clipboard/image-references'

import { clipboardPlacement, type ClipboardPlacement } from './placement'
import { captureClipboardVariables, type ClipboardVariables } from './variables'

export type ClipboardNodeTree = SceneNode & { children?: ClipboardNodeTree[] }

export interface ClipboardSnapshot {
  sourceRootId: string
  sourceDocumentId?: string
  componentDependencies: ClipboardNodeTree[]
  styleDefinitions: SceneNode[]
  variableDependencies: ClipboardVariables
  nodes: ClipboardNodeTree[]
  /** Where the copied layers sat on the canvas when they were copied. */
  placement: ClipboardPlacement
  images: Map<string, Uint8Array>
  /** The colors the copied layers' bound paints were last given, so a paste counts from those. */
  appliedBoundPaints: AppliedBoundPaints
  /** Written by Copy properties: Paste skips it and Paste properties reads it, as in Figma. */
  properties?: boolean
}

const documentIds = new WeakMap<SceneGraph, string>()

/** Runtime node/root IDs can repeat in another process; clipboard provenance must not. */
function clipboardDocumentId(graph: SceneGraph): string {
  let id = documentIds.get(graph)
  if (!id) {
    id = crypto.randomUUID()
    documentIds.set(graph, id)
  }
  return id
}

/** Reject incomplete cross-document paint fragments before any destination mutation. */
export function validateClipboardPaintReferences(
  graph: SceneGraph,
  roots: readonly ClipboardNodeTree[],
  dependencies: readonly ClipboardNodeTree[],
  sourceDocumentId?: string
): void {
  const nodes = new Map<string, SceneNode>()
  const visit = (node: ClipboardNodeTree) => {
    nodes.set(node.id, node)
    for (const child of node.children ?? []) visit(child)
  }
  for (const node of [...roots, ...dependencies]) visit(node)
  const identities = new Map([...nodes.keys()].map((id) => [id, id]))
  const copied = createPaintNodeIdResolver(nodes, identities)
  const local =
    sourceDocumentId === clipboardDocumentId(graph)
      ? createPaintNodeIdResolver(
          graph.nodes,
          new Map([...graph.nodes.keys()].map((id) => [id, id]))
        )
      : undefined
  for (const node of nodes.values())
    remapNodePaintReferences(node, (id) => {
      const resolved = copied(id) ?? local?.(id)
      if (!resolved)
        throw new Error(
          `Paint target is outside the copied document fragment: ${id}. Copy its source layer together with the painted layer.`
        )
      return resolved
    })
}

export function captureClipboardSnapshot(
  graph: SceneGraph,
  selectedNodes: SceneNode[]
): ClipboardSnapshot {
  const selectedIds = new Set(selectedNodes.map((node) => node.id))
  const roots = selectedNodes.filter((node) => !node.parentId || !selectedIds.has(node.parentId))
  const capturedNodes: SceneNode[] = []
  const imageHashes = new Set<string>()
  const resolvePaintNodeId = createPaintNodeIdResolver(
    graph.nodes,
    new Map([...graph.nodes.keys()].map((id) => [id, id]))
  )
  function capture(node: SceneNode): ClipboardNodeTree {
    capturedNodes.push(node)
    collectClipboardNodeImageHashes(node, imageHashes)
    const snapshot = structuredClone(node)
    Object.assign(snapshot, remapNodePaintReferences(snapshot, resolvePaintNodeId))
    return { ...snapshot, children: graph.getChildren(node.id).map(capture) }
  }
  const nodes = roots.map(capture)
  const componentDependencies = new Map<string, ClipboardNodeTree>()
  function captureComponent(id: string) {
    if (componentDependencies.has(id) || selectedIds.has(id)) return
    const component = graph.getNode(id)
    if (!component || (component.type !== 'COMPONENT' && component.type !== 'COMPONENT_SET')) return
    const tree = capture(component)
    componentDependencies.set(id, tree)
    visitReferences(tree)
  }
  function visitReferences(node: ClipboardNodeTree) {
    if (node.componentId) captureComponent(node.componentId)
    for (const child of node.children ?? []) visitReferences(child)
  }
  for (const node of nodes) visitReferences(node)
  const dependencies = layerDependencies(graph, capturedNodes)
  const images = new Map<string, Uint8Array>()
  for (const hash of dependencies.images) imageHashes.add(hash)
  copyImages(graph.images, images, imageHashes)
  return {
    sourceRootId: graph.rootId,
    sourceDocumentId: clipboardDocumentId(graph),
    componentDependencies: [...componentDependencies.values()],
    styleDefinitions: dependencies.styles.map((style) => structuredClone(style)),
    variableDependencies: captureClipboardVariables(graph, dependencies),
    nodes,
    placement: clipboardPlacement(graph, roots),
    images,
    appliedBoundPaints: captureAppliedBoundPaints(
      graph,
      capturedNodes.map((node) => node.id)
    )
  }
}
