import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import type { FontFamilyStyle } from '@open-pencil/scene-graph/font-style'
import { internalCanvas } from '@open-pencil/scene-graph/shared-styles'

import { assertExpandedGraphShape, assertExpandedNodeCapacity } from '../graph-limits'
import { createImageStore } from '../images'
import { importedComponentsInUse, withImports, type PenImports } from '../imports'
import { inAncestorThemes, populateInstances } from '../instances'
import { spreadAround } from '../layout'
import { assertPenByteLength, resolvePenParseLimits, type PenParseLimits } from '../limits'
import { createSceneNode, redrawIconAtLaidOutSize, type Build, type PenIconSource } from '../nodes'
import { placeLayers } from '../placement'
import type { PenDocument, PenNode } from '../schema'
import { registerPenSource } from '../source'
import { parsePenDocument } from '../validation'
import { isSeoMetadata } from './metadata'

export { parsePenDocument } from '../validation'
import { pathNetwork } from '../geometry'
import { removeUnusedIconComponents } from '../icons'
import { buildVarContext } from '../variables'

/** Options for reading a document. */
export interface PenReadOptions {
  limits?: PenParseLimits
  /** Original validated source, when building a separately parsed document. */
  sourceText?: string
  /**
   * Lays out the graph's auto layout and text, as `layoutAuthoredNodes` in Core does. Turned and
   * mirrored layers are placed after it, since where they land depends on their final size.
   */
  layout?: (graph: SceneGraph) => void
  /** The image files the document's paints name, by their URL in it; see `penAssets`. */
  images?: ReadonlyMap<string, Uint8Array>
  /** Where icon glyphs come from; icons are empty frames without it. */
  icons?: PenIconSource
  /**
   * The family and style each bundled font file names itself with, by its `name` in the
   * document's `fonts`. pen.dev registers a bundled file under that name, such as
   * `Geist-SemiBold`, and its text uses it as the family; the text takes the file's own names.
   */
  fonts?: ReadonlyMap<string, FontFamilyStyle>
  /**
   * The documents the document imports, by alias, as `importedDocument` gives them. Their
   * components and variables are the document's under `<alias>:`. The components it uses go on
   * the internal page, as a `.fig` file keeps the library components it uses; the rest of their
   * layers are left out.
   */
  imports?: PenImports
}

function collectComponents(nodes: PenNode[], components: Map<string, PenNode>): void {
  for (const node of nodes) {
    if (node.reusable) components.set(node.id, node)
    if (node.children) collectComponents(node.children, components)
  }
}

/** Whether a group sits in an auto layout's flow, where fitting it changes the layout. */
function groupsInFlow(graph: SceneGraph, groupIds: Iterable<string>): boolean {
  for (const id of groupIds) {
    const group = graph.getNode(id)
    const parent = group?.parentId ? graph.getNode(group.parentId) : undefined
    if (parent && parent.layoutMode !== 'NONE') return true
  }
  return false
}

/**
 * Draws each path in its box once boxes have their final size, which fill and fit sizing only give
 * once laid out, and redraws each icon laying out sized.
 */
function drawAtFinalSize(build: Build, laidOut: boolean): void {
  for (const [id, pen] of build.effective) {
    const node = build.graph.getNode(id)
    if (!node) continue
    if (pen.type === 'path') {
      const network = pathNetwork(pen, node.width, node.height)
      if (network) node.vectorNetwork = network
    } else if (pen.type === 'icon' && laidOut) {
      // In the themes the icon was read in, which its colour and glyph may take variables from.
      inAncestorThemes(build, node, () => {
        const leave = pen.theme ? build.ctx.enterTheme(pen.theme) : undefined
        try {
          redrawIconAtLaidOutSize(node, pen, build)
        } finally {
          leave?.()
        }
      })
    }
  }
}

function applyDocumentMetadata(graph: SceneGraph, page: SceneNode, doc: PenDocument): void {
  const root = graph.getNode(graph.rootId)
  if (root && isSeoMetadata(doc.lowcodeSeoMetadata))
    root.lowcodeSeoMetadata = doc.lowcodeSeoMetadata
  if (isSeoMetadata(doc.pageSeoMetadata)) page.lowcodeSeoMetadata = doc.pageSeoMetadata
}

function finishPenLayout(build: Build, layout: PenReadOptions['layout']): void {
  const { graph } = build
  layout?.(graph)
  drawAtFinalSize(build, layout !== undefined)
  const spread = layout ? spreadAround(graph, [...build.aroundIds]) : false
  placeLayers(graph, build.placements, [...build.groupIds])
  if (layout && (spread || groupsInFlow(graph, build.groupIds))) {
    layout(graph)
    drawAtFinalSize(build, true)
  }
}

/** Builds the scene graph of a document `parsePenDocument` read. */
export function buildPenGraph(doc: PenDocument, options: PenReadOptions = {}): SceneGraph {
  const limits = options.limits ? resolvePenParseLimits(options.limits) : undefined
  const graph = new SceneGraph(
    limits ? { maxNodes: limits.maxExpandedNodes, maxDepth: limits.maxExpandedDepth } : {}
  )

  for (const page of graph.getPages(true)) {
    graph.deleteNode(page.id)
  }

  const imports = options.imports ?? new Map<string, PenDocument>()
  const build: Build = {
    graph,
    limits,
    ctx: buildVarContext(graph, withImports(doc, imports)),
    images: createImageStore(graph, options.images),
    icons: options.icons,
    fonts: options.fonts ?? new Map(),
    components: new Map(),
    effective: new Map(),
    instances: new Map(),
    placements: new Map(),
    groupIds: new Set(),
    aroundIds: new Set(),
    iconComponents: new Map(),
    iconPageId: null,
    replaced: new Set()
  }
  const importedComponents = new Map<string, PenNode>()
  for (const imported of imports.values()) collectComponents(imported.children, importedComponents)
  collectComponents(doc.children, build.components)
  for (const [id, component] of importedComponents) build.components.set(id, component)

  const page = graph.addPage(doc.children[0]?.name ?? 'Page 1')
  applyDocumentMetadata(graph, page, doc)
  for (const child of doc.children) createSceneNode(child, page.id, build)
  const used = importedComponentsInUse(doc, importedComponents)
  if (used.length > 0) {
    const internal = internalCanvas(graph)
    // In document order, so a component defined inside another comes with it, not on its own.
    for (const component of used) {
      if (!graph.getNode(component.id)) createSceneNode(component, internal.id, build)
    }
  }
  assertExpandedNodeCapacity(graph, 0, limits)
  populateInstances(build)
  assertExpandedGraphShape(graph, limits)

  finishPenLayout(build, options.layout)
  removeUnusedIconComponents(build)

  if (graph.getPages(true).length === 0) {
    graph.addPage('Page 1')
  }

  registerPenSource(graph, doc, options.sourceText ?? JSON.stringify(doc))
  return graph
}

export function parsePenFile(json: string, options: PenReadOptions = {}): SceneGraph {
  return buildPenGraph(parsePenDocument(json, options.limits), { ...options, sourceText: json })
}

export async function readPenFile(file: File, options?: PenReadOptions): Promise<SceneGraph> {
  if (options?.limits) assertPenByteLength(file.size, resolvePenParseLimits(options.limits))
  return parsePenFile(await file.text(), options)
}

/** Compatibility name for bounded reads. */
export type ParsePenFileOptions = PenReadOptions
