import {
  reconcileLiveComponentEdits,
  syncSourceLayers
} from '#fig/instance-overrides/live-component-edits'
import { materializeInstance } from '#fig/instance-overrides/materialize-instance'
import type { InstanceOccurrence } from '#fig/instance-overrides/occurrence/types'
import { slotContentLayers } from '#fig/instance-overrides/slot-records'
import {
  linkInstanceSourceChildren,
  mapMaterializedComponentNodes,
  mapInstanceSourceChildren,
  type MaterializedComponentOccurrence,
  reconcileOccurrenceStructure
} from '#fig/instance-overrides/source-children'
import { generatedFrameCodec } from '#fig/node-change/generated/codecs'
import { nodeChangeToProps } from '#fig/node-change/index'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { remapStyleRunReferences } from '@open-pencil/scene-graph/text'

import { applyDocumentEffectBindings } from '../bindings/effects'
import { applyDocumentLayoutBindings } from '../bindings/layout'
import { linkSlideAnimations } from '#fig/node-change/slides/index'

import { applyDocumentPaintBindings } from '../bindings/paint'
import { applyDocumentTextStyleBindings } from '../bindings/style'
import { applyDocumentValueBindings } from '../bindings/values'
import { foldVariantPropertyCopies } from '../component/links'
import { linkComponentPropertyValues, resolveVariantPropertyValues } from '../component/values'
import type { AssemblyState, DocumentAssemblyOptions, PageLoad } from '../materialize'
import type { createDocumentReader } from '../read'
import { mergeSavedOrder } from '../saved-order'

/** Definition types already in the graph; only needed once, or after a resume. */
function seedDefinitionTypes(graph: SceneGraph): Map<string, string> {
  const types = new Map<string, string>()
  for (const node of graph.getAllNodes())
    for (const definition of node.componentPropertyDefinitions)
      types.set(definition.id, definition.type)
  return types
}

/**
 * The next id the import mints for a layer with no record of its own, such as a copy inside an
 * instance. It skips every GUID the archive's records keep, so a page loaded later still finds
 * its layers' GUIDs free.
 */
export function mintImportedId(state: Pick<AssemblyState, 'nextImportedId' | 'recordIds'>): string {
  let id: string
  do id = `0:${state.nextImportedId++}`
  while (state.recordIds.has(id))
  return id
}

/**
 * Syncing an edited graph's new instances copies their component's sizes over the sizes Figma
 * derived for them, such as a field filling its resized instance. Puts the derived sizes back,
 * except along an axis whose component layer was edited live, which syncing rightly carried over:
 * the layer an owning instance maps it to, or its own component.
 */
function restoreDerivedSizes(
  graph: SceneGraph,
  derivedSizes: ReadonlyMap<string, { width: number; height: number }>
): void {
  graph.preserveSourceMetadataDuring(() => {
    for (const [id, size] of derivedSizes) {
      const node = graph.getNode(id)
      if (!node) continue
      const edited = new Set(
        syncSourceLayers(graph, node).flatMap((layer) => layer.source.editedFields)
      )
      const updates: Partial<SceneNode> = {}
      if (node.width !== size.width && !edited.has('width')) updates.width = size.width
      if (node.height !== size.height && !edited.has('height')) updates.height = size.height
      if (Object.keys(updates).length > 0) graph.updateNode(id, updates)
    }
  })
}

function reportBindingDiagnostics(
  reader: ReturnType<typeof createDocumentReader>,
  options: DocumentAssemblyOptions
): void {
  for (const diagnostic of reader.bindingDiagnostics) {
    if (!options.onUnresolvedBinding)
      throw new Error(`Unresolved binding ${diagnostic.sourceId}: ${diagnostic.field}`)
    options.onUnresolvedBinding(diagnostic)
  }
}

function canvasShellSize(occurrence: InstanceOccurrence) {
  return {
    width: occurrence.properties.size?.x ?? 0,
    height: occurrence.properties.size?.y ?? 0,
    componentId: null
  }
}

function readMaterializationPlan(
  reader: ReturnType<typeof createDocumentReader>,
  options: DocumentAssemblyOptions,
  components: AssemblyState['components'],
  onProgress: PageLoad['onProgress']
) {
  const readOptions = onProgress ? { ...options, onProgress } : options
  const pages = reader.pages.map((page) => reader.readPage(page.id, readOptions))
  return { pages, plan: reader.planComponents(pages, readOptions, (id) => components.has(id)) }
}

/** The instances a definition holds itself, not those inside its instances or nested definitions. */
function definitionInstances(
  occurrence: InstanceOccurrence,
  nodes: ReadonlyMap<InstanceOccurrence, SceneNode>
): string[] {
  return occurrence.children.flatMap((child) => {
    if (child.properties.type === 'SYMBOL') {
      return []
    }
    if (child.mainComponentId === null) {
      return definitionInstances(child, nodes)
    }
    return nodes.get(child)?.id ?? []
  })
}

function materializePageShells(
  occurrence: InstanceOccurrence,
  parentId: string,
  state: AssemblyState,
  reader: ReturnType<typeof createDocumentReader>,
  blobs: Uint8Array[],
  options: DocumentAssemblyOptions,
  linked: Array<{ node: SceneNode; record: NodeChange }>
): void {
  const { graph, sources, componentIds, unexpandedInstanceSourceIds } = state
  const existingId = sources.get(occurrence.sourceId)
  if (existingId) {
    if (occurrence.mainComponentId === null)
      for (const child of occurrence.children)
        materializePageShells(child, existingId, state, reader, blobs, options, linked)
    return
  }
  const source = reader.sourceRecord(occurrence.sourceId)
  if (!source) throw new Error(`Missing authored source ${occurrence.sourceId}`)
  const converted = nodeChangeToProps(source, blobs, 'source', reader.resolveStyleReference)
  const { nodeType, ...props } = options.mapNodeProps?.(source, converted) ?? converted
  if (nodeType === 'DOCUMENT' || nodeType === 'VARIABLE')
    throw new Error(`Unsupported scene type ${nodeType}`)
  if (nodeType === 'CANVAS') Object.assign(props, canvasShellSize(occurrence))
  const id = graph.isEntityIdTaken(occurrence.sourceId) ? undefined : occurrence.sourceId
  const node = id
    ? graph.createNodeWithId(id, nodeType, parentId, props)
    : graph.createNode(nodeType, parentId, props)
  sources.set(occurrence.sourceId, node.id)
  if (node.type === 'COMPONENT') componentIds.set(occurrence.sourceId, node.id)
  const codec = generatedFrameCodec(node.type)
  codec?.read(graph, node, occurrence.properties, blobs)
  if (codec?.link || node.type === 'SLIDE') linked.push({ node, record: occurrence.properties })
  if (node.type === 'INSTANCE') unexpandedInstanceSourceIds.add(occurrence.sourceId)
  if (occurrence.mainComponentId === null)
    for (const child of occurrence.children)
      materializePageShells(child, node.id, state, reader, blobs, options, linked)
}

export function materializeReaderIntoState(
  reader: ReturnType<typeof createDocumentReader>,
  blobs: Uint8Array[],
  options: DocumentAssemblyOptions,
  state: AssemblyState,
  previous?: AssemblyState,
  load: PageLoad = { edited: false }
) {
  reportBindingDiagnostics(reader, options)
  const { edited, onProgress } = load
  const { plan, pages } = readMaterializationPlan(reader, options, state.components, onProgress)
  const { graph, sources, components, savedSizeNodes, componentIds, unexpandedInstanceSourceIds } =
    state
  const existingNodeIds = new Set(graph.nodes.keys())
  const layoutScales = new Map<string, number>()
  /** The sizes Figma derived for this pass's instance layers, as materialized. */
  const derivedSizes = new Map<string, { width: number; height: number }>()
  const rememberDerivedSizes = (nodes: ReadonlyMap<InstanceOccurrence, SceneNode>): void => {
    for (const [occurrence, node] of nodes) {
      if (occurrence.derivedSize) {
        savedSizeNodes.add(node.id)
        derivedSizes.set(node.id, { width: node.width, height: node.height })
      }
      if (occurrence.layoutScale !== undefined) layoutScales.set(node.id, occurrence.layoutScale)
    }
  }
  /** A record's layer keeps the record's GUID, unless a layer has it already: a repeated record. */
  const recordId = ({ sourceId }: InstanceOccurrence): string | undefined =>
    graph.isEntityIdTaken(sourceId) ? undefined : sourceId
  /** Generated frames whose records name other layers, linked once the pass has made them. */
  const linked: Array<{ node: SceneNode; record: NodeChange }> = []
  for (const page of pages)
    materializePageShells(page, graph.rootId, state, reader, blobs, options, linked)
  const resync = new Set<string>()
  const keepSlotContentRecords = (
    occurrence: InstanceOccurrence,
    nodes: ReadonlyMap<InstanceOccurrence, SceneNode>
  ): void => {
    const { records, hidden } = slotContentLayers(occurrence, nodes)
    for (const [record, layer] of records) if (!sources.has(record)) sources.set(record, layer)
    for (const [layer, assignments] of hidden) {
      const node = graph.getNode(layer)
      if (node) node.source.fig.hiddenSlotAssignments = structuredClone(assignments)
    }
  }
  for (const item of plan) {
    onProgress?.()
    if (components.has(item.sourceId)) continue
    if (edited) reconcileOccurrenceStructure(item.occurrence, graph, components)
    const parentId = sources.get(item.parentSourceId)
    if (!parentId) throw new Error(`Unmaterialized component parent ${item.parentSourceId}`)
    const existingNodes = new Map<InstanceOccurrence, SceneNode>()
    /** Definitions an earlier step built inside this one: they keep the layers they have. */
    const nested: Array<[InstanceOccurrence, MaterializedComponentOccurrence]> = []
    const collectExisting = (node: InstanceOccurrence): void => {
      const id = sources.get(node.sourceId)
      const existing = id ? graph.getNode(id) : undefined
      if (existing) existingNodes.set(node, existing)
      // A definition deleted since it was built is built again, like any missing layer.
      const component =
        existing && node.properties.type === 'SYMBOL' ? components.get(node.sourceId) : undefined
      if (component) nested.push([node, component])
      else if (node.mainComponentId === null) node.children.forEach(collectExisting)
    }
    collectExisting(item.occurrence)
    const built = materializeInstance(graph, parentId, item.occurrence, componentIds, {
      blobs,
      resolveStyleReference: reader.resolveStyleReference,
      mapNodeProps: options.mapNodeProps,
      afterMaterializeInstance: options.afterMaterializeInstance,
      sourceNodes: sources,
      retainRootSourceMetadata: true,
      sourceChildren: mapInstanceSourceChildren(item.occurrence, components),
      existingNodes,
      recordId
    })
    rememberDerivedSizes(built.nodes)
    keepSlotContentRecords(item.occurrence, built.nodes)
    if (edited) {
      reconcileLiveComponentEdits(graph, built)
      for (const id of definitionInstances(item.occurrence, built.nodes)) resync.add(id)
    }
    // Linking and checkpoints address a nested definition's layers through this tree too.
    const nodes = new Map(built.nodes)
    for (const [node, component] of nested) {
      for (const [occurrence, layer] of mapMaterializedComponentNodes(node, component)) {
        nodes.set(occurrence, layer)
      }
    }
    const materialized = { root: built.root, nodes }
    linkInstanceSourceChildren(item.occurrence, materialized, components)
    components.set(item.sourceId, {
      occurrence: item.occurrence,
      materialized
    })
    componentIds.set(item.sourceId, materialized.root.id)
    sources.set(item.sourceId, materialized.root.id)
    for (const occurrence of materialized.nodes.keys())
      unexpandedInstanceSourceIds.delete(occurrence.sourceId)
  }
  /**
   * Instances a load into an edited graph must sync with their components, which may have
   * changed live since the file loaded. Only this page's new instances: syncing a whole component would copy its
   * sizes over the sizes Figma derived for instances earlier pages already placed.
   */
  const retainedSourceNode = (sourceId: string): SceneNode | undefined => {
    const id = sources.get(sourceId)
    const node = id ? graph.getNode(id) : undefined
    if (id && !node) throw new Error(`Missing retained instance ${sourceId}`)
    return node
  }
  const populateInstances = (occurrence: InstanceOccurrence): void => {
    if (occurrence.properties.type === 'SYMBOL') return
    const parentId = sources.get(occurrence.sourceId)
    if (!parentId) throw new Error(`Missing source container ${occurrence.sourceId}`)
    const ordered: string[] = []
    for (const child of occurrence.children) {
      if (edited && components.size) reconcileOccurrenceStructure(child, graph, components)
      if (
        child.mainComponentId !== null &&
        (!sources.has(child.sourceId) || unexpandedInstanceSourceIds.has(child.sourceId))
      ) {
        const existing = retainedSourceNode(child.sourceId)
        const materialized = materializeInstance(graph, parentId, child, componentIds, {
          blobs,
          resolveStyleReference: reader.resolveStyleReference,
          mapNodeProps: options.mapNodeProps,
          afterMaterializeInstance: options.afterMaterializeInstance,
          sourceNodes: sources,
          retainRootSourceMetadata: true,
          sourceChildren: mapInstanceSourceChildren(child, components),
          existingNodes: existing ? new Map([[child, existing]]) : undefined,
          recordId
        })
        rememberDerivedSizes(materialized.nodes)
        keepSlotContentRecords(child, materialized.nodes)
        linkInstanceSourceChildren(child, materialized, components)
        if (edited) {
          reconcileLiveComponentEdits(graph, materialized)
          if (materialized.root.componentId) resync.add(materialized.root.id)
        }
        sources.set(child.sourceId, materialized.root.id)
        unexpandedInstanceSourceIds.delete(child.sourceId)
      } else if (child.mainComponentId === null && child.properties.type !== 'SYMBOL')
        populateInstances(child)
      const id = sources.get(child.sourceId)
      if (!id) throw new Error(`Missing assembled child ${child.sourceId}`)
      // A layer moved live to another parent stays there; this only orders what the parent holds.
      if (graph.getNode(id)?.parentId === parentId) ordered.push(id)
    }
    const parent = graph.getNode(parentId)
    if (parent) parent.childIds = mergeSavedOrder(graph, parent.childIds, ordered, existingNodeIds)
  }
  for (const page of pages) populateInstances(page)
  // Before instances sync, so they bind and assign the set properties their variants' copies
  // stand for.
  const componentSources = new Map([...componentIds].map(([source, node]) => [node, source]))
  foldVariantPropertyCopies(
    graph,
    [...graph.nodes.values()].filter((node) => !existingNodeIds.has(node.id)),
    (variant) => state.propertyCopies(componentSources.get(variant.id) ?? variant.id)
  )
  for (const instanceId of resync) graph.syncInstance(instanceId)
  if (resync.size > 0) restoreDerivedSizes(graph, derivedSizes)
  // Records name other layers by GUID, so links wait until every layer of the pass exists,
  // instances and the layers inside them included.
  const layerOf = (sourceId: string) => sources.get(sourceId)
  for (const { node, record } of linked) {
    if (node.type === 'SLIDE') linkSlideAnimations(graph, record, layerOf)
    else generatedFrameCodec(node.type)?.link?.(graph, node, record, layerOf)
  }
  linkNewLayers(state, existingNodeIds, layoutScales, reader, options, !previous)
  return state
}

function linkNewLayers(
  state: AssemblyState,
  existingNodeIds: ReadonlySet<string>,
  layoutScales: ReadonlyMap<string, number>,
  reader: ReturnType<typeof createDocumentReader>,
  options: DocumentAssemblyOptions,
  initial: boolean
): void {
  const { graph, sources, savedSizeNodes } = state
  // Layers and ranges name their styles by the styles' own IDs, which the records' GUIDs are,
  // so only links to other layers are renamed to the layers this page added.
  for (const node of graph.getAllNodes()) {
    if (existingNodeIds.has(node.id) || node.styleRuns.length === 0) continue
    node.styleRuns = remapStyleRunReferences(node.styleRuns, {
      variable: (id) => id,
      style: (id) => id,
      node: (id) => sources.get(id) ?? id
    })
  }
  // These passes apply to the nodes this page added, not to the whole graph.
  const materialized = [...graph.nodes.values()].filter((node) => !existingNodeIds.has(node.id))
  state.definitionTypes ??= seedDefinitionTypes(graph)
  linkComponentPropertyValues(graph, sources, materialized, state.definitionTypes)
  graph.preserveSourceMetadataDuring(() => {
    resolveVariantPropertyValues(graph, materialized)
    applyDocumentLayoutBindings(graph, savedSizeNodes, materialized, layoutScales)
    applyDocumentTextStyleBindings(graph, materialized)
    applyDocumentPaintBindings(graph, materialized)
    applyDocumentEffectBindings(graph, materialized)
    applyDocumentValueBindings(graph, materialized)
    options.afterMaterialize?.(
      graph,
      sources,
      options.afterMaterializeSourceFields
        ? reader.sourceRecordsFor(options.afterMaterializeSourceFields)
        : reader.sourceRecords,
      new Set([...sources.values()].filter((id) => initial || !existingNodeIds.has(id)))
    )
  })
}
