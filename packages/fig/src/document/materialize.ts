import { uniq } from 'es-toolkit'

import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { generateId, SceneGraph } from '@open-pencil/scene-graph'
import { OPEN_PENCIL_PLUGIN_DATA } from '@open-pencil/scene-graph/plugin-data'

import type { FigArchiveLimits } from '../archive'
import { type MaterializeInstanceOptions } from '../instance-overrides/materialize-instance'
import type { InterpretInstanceOptions } from '../instance-overrides/occurrence/types'
import { type MaterializedComponentOccurrence } from '../instance-overrides/source-children'
import { nodeChangeToProps } from '../node-change'
import { readNodeChangePluginData } from '../node-change/plugin-data'
import { figArchiveRecordInfo, type FigArchiveRecordInfo } from '../record-patch'
import type { BindingReferenceDiagnostic } from './bindings/references'
import {
  checkpointComponent,
  type ComponentCheckpoint,
  restoreComponentCheckpoint
} from './component/checkpoint'
import { type PropertyCopies } from './component/links'
import { createSavedVariants, type SavedVariant } from './component/set-variants'
import type { SceneDependencyClosure, SourceDependencySelector } from './dependency-closure'
import { restoreImageAliases } from './image-aliases'
import { keepContainerOrder, loadPageTransaction } from './load-transaction'
import { mintImportedId, materializeReaderIntoState } from './materialize/pages'
import { applyDocumentMetadata } from './metadata'
import { createArchiveDocumentReader, createDocumentReader } from './read'
import { materializeSourceRecords } from './source-records'
import {
  materializeVariableResources,
  type UnsupportedVariableExpressionDiagnostic
} from './variables'

export interface DocumentAssemblyOptions extends InterpretInstanceOptions {
  archiveLimits?: FigArchiveLimits
  /** Reachability for host-owned metadata, using the reader's complete source index. */
  sourceDependencies?: SourceDependencySelector
  onArchiveParsed?: () => void
  /** Assemble a fresh full document once; lazy sessions still start with page shells. */
  initiallyPopulateAll?: boolean
  /** Decoded-record compatibility: authored nodes exist before occurrences expand. */
  initiallyMaterializeSourceRecords?: boolean
  afterMaterialize?: (
    graph: SceneGraph,
    sources: ReadonlyMap<string, string>,
    records: readonly NodeChange[],
    /** First-hydrated authored records, including the initial root. Fig always supplies this;
     * optional so existing host adapters may still invoke the callback with three arguments. */
    newSourceNodeIds?: ReadonlySet<string>
  ) => void
  /** Limit only the detached host callback snapshot; the reader retains complete records. */
  afterMaterializeSourceFields?: readonly (keyof NodeChange)[]
  afterMaterializeInstance?: MaterializeInstanceOptions['afterMaterializeInstance']
  /** Host-owned metadata conversion applied to every shell and occurrence through this reader. */
  mapNodeProps?: (
    change: NodeChange,
    converted: ReturnType<typeof nodeChangeToProps>
  ) => ReturnType<typeof nodeChangeToProps>
  /** Restrict scene population to these source pages plus required component ownership. */
  pageIds?: ReadonlySet<string>
  images?: ReadonlyMap<string, Uint8Array>
  /** A resource record the materializer does not convert; acknowledged rather than dropped. */
  onUnsupportedResource?: (resource: NodeChange) => void
  /** Explicitly preserve expression-valued variables without evaluating them. */
  onUnsupportedVariableExpression?: (diagnostic: UnsupportedVariableExpressionDiagnostic) => void
  /**
   * A variable of a type OpenPencil does not model, such as PAINT: left out, and kept in the file
   * by a save that has the archive. Without it, such a variable refuses the file.
   */
  onUnsupportedVariableType?: (resource: NodeChange) => void
  onUnresolvedBinding?: (diagnostic: BindingReferenceDiagnostic) => void
}

/** Assemble every page of an archive into one graph. */
export function materializeDocument(
  changes: readonly NodeChange[],
  blobs: Uint8Array[] = [],
  options: DocumentAssemblyOptions = {}
) {
  return materializeReader(
    assemblyReader(
      createDocumentReader(changes, options.pageIds, options.sourceDependencies),
      options
    ),
    blobs,
    options
  )
}

/** Own parsed archive records; do not create a second full source tree. */
export function materializeFigArchive(bytes: ArrayBuffer, options: DocumentAssemblyOptions = {}) {
  const { reader, blobs, images, objectAnimations } = createArchiveDocumentReader(
    bytes,
    options.pageIds,
    {
      limits: options.archiveLimits
    },
    options.sourceDependencies
  )
  const result = materializeReader(
    assemblyReader(reader, options),
    blobs,
    withArchiveImages(options, images)
  )
  result.graph.figMessageObjectAnimations = objectAnimations
  return result
}

/** Standalone whole-archive assembly selects internal pages explicitly, as sessions do. */
function assemblyReader(
  reader: ReturnType<typeof createDocumentReader>,
  options: DocumentAssemblyOptions
) {
  return options.initiallyPopulateAll && !options.pageIds
    ? reader.selectPages(new Set(reader.pages.map((page) => page.id)))
    : reader
}

export interface ReaderAssemblyOptions extends DocumentAssemblyOptions {
  archiveImages?: ReadonlyArray<[string, Uint8Array]>
}

export function withArchiveImages(
  options: DocumentAssemblyOptions,
  archiveImages: Array<[string, Uint8Array]>
): ReaderAssemblyOptions {
  return options.images ? options : { ...options, archiveImages }
}

export interface AssemblyState {
  graph: SceneGraph
  nextImportedId: number
  /** Every GUID the archive's records keep, on pages loaded or not; minted ids skip them. */
  recordIds: ReadonlySet<string>
  sources: Map<string, string>
  components: Map<string, MaterializedComponentOccurrence>
  componentIds: Map<string, string>
  savedSizeNodes: Set<string>
  unexpandedInstanceSourceIds: Set<string>
  /** Component property types by definition id, carried across page loads. */
  definitionTypes?: Map<string, string>
  /** A variant's copies of its set's properties, read from its record by GUID. */
  propertyCopies: (sourceId: string) => PropertyCopies
}

export interface FigSessionCheckpoint {
  /** Continuation of the import's counter ids, including ids consumed then deleted. */
  nextImportedId?: number
  sources: Array<[string, string]>
  componentIds: Array<[string, string]>
  savedSizeNodeIds: string[]
  unexpandedInstanceSourceIds?: string[]
  savedVariants?: Array<[string, SavedVariant[]]>
  droppedRecordIds?: string[]
  loadedPageIds: string[]
  components: Array<[string, ComponentCheckpoint]>
}

/**
 * The layer each archive record became, by record GUID: layers, pages, instances, and the
 * layers inside components down to the instances they nest, whose contents are no records.
 */
export function figCheckpointRecords(checkpoint: FigSessionCheckpoint): Map<string, string> {
  const records = new Map(checkpoint.sources)
  for (const [componentId, component] of checkpoint.components) {
    records.set(componentId, component.rootId)
    const instances: string[][] = []
    for (const entry of component.nodes) {
      const sourceId = entry.path.at(-1)
      if (!sourceId) continue
      const inInstance = instances.some(
        (prefix) =>
          prefix.length < entry.path.length && prefix.every((id, index) => entry.path[index] === id)
      )
      if (inInstance) continue
      records.set(sourceId, entry.nodeId)
      if (entry.mainComponentId !== null) instances.push(entry.path)
    }
  }
  return records
}

export interface FigSessionResume {
  graph: SceneGraph
  checkpoint: FigSessionCheckpoint
}

/** Compatibility with checkpoints saved before they carried the import counter. */
function inferNextImportedId(graph: SceneGraph): number {
  let next = 3
  const ids = [
    ...graph.nodes.keys(),
    ...graph.variables.keys(),
    ...graph.variableCollections.keys(),
    ...[...graph.variableCollections.values()].flatMap((collection) =>
      collection.modes.map((mode) => mode.modeId)
    )
  ]
  for (const id of ids) {
    if (!/^0:\d+$/.test(id)) continue
    next = Math.max(next, Number(id.slice(2)) + 1)
  }
  return next
}

function restoreAssemblyState(
  resume: FigSessionResume,
  reader: ReturnType<typeof createDocumentReader>,
  options: DocumentAssemblyOptions
): AssemblyState {
  const { graph, checkpoint } = resume
  const components = new Map<string, MaterializedComponentOccurrence>()
  for (const [id, entry] of checkpoint.components) {
    components.set(id, restoreComponentCheckpoint(graph, reader.readComponent(id, options), entry))
  }
  return {
    graph,
    nextImportedId: checkpoint.nextImportedId ?? inferNextImportedId(graph),
    recordIds: reader.recordIds,
    components,
    sources: new Map(checkpoint.sources),
    componentIds: new Map(checkpoint.componentIds),
    savedSizeNodes: new Set(checkpoint.savedSizeNodeIds),
    unexpandedInstanceSourceIds: new Set(checkpoint.unexpandedInstanceSourceIds),
    propertyCopies: (sourceId) => reader.propertyCopies(sourceId)
  }
}

export function createFigDocumentSession(
  bytes: ArrayBuffer,
  options: DocumentAssemblyOptions = {},
  resume?: FigSessionResume
) {
  const archive = createArchiveDocumentReader(
    bytes,
    new Set(),
    { limits: options.archiveLimits },
    options.sourceDependencies
  )
  options.onArchiveParsed?.()
  const session = createReaderSession(
    archive.reader,
    archive.blobs,
    withArchiveImages(options, archive.images),
    resume,
    archive.records,
    archive.images.map(([hash]) => hash)
  )
  if (!resume) {
    session.graph.documentKind = archive.kind
    session.graph.figKiwiVersion = archive.figKiwiVersion
    session.graph.figSchemaDeflated = archive.figSchemaDeflated
    session.graph.figMessageObjectAnimations = archive.objectAnimations
  }
  return session
}

/** Already decoded records use precisely the same document materializer as archive IO. */
export function createFigRecordSession(
  changes: readonly NodeChange[],
  blobs: Uint8Array[] = [],
  options: DocumentAssemblyOptions = {},
  resume?: FigSessionResume
) {
  return createReaderSession(
    createDocumentReader(changes, new Set(), options.sourceDependencies),
    blobs,
    options,
    resume
  )
}

function createReaderSession(
  reader: ReturnType<typeof createDocumentReader>,
  blobs: Uint8Array[],
  sessionOptions: ReaderAssemblyOptions,
  resume?: FigSessionResume,
  archiveRecords?: readonly NodeChange[],
  archivedImageHashes?: readonly string[]
) {
  const sourceImageHashes = archivedImageHashes ?? [...(sessionOptions.images?.keys() ?? [])]
  let recordInfo: FigArchiveRecordInfo | undefined
  const initialReader = sessionOptions.initiallyPopulateAll
    ? reader.selectPages(new Set(reader.pages.map((page) => page.id)))
    : reader
  let state
  if (resume) state = restoreAssemblyState(resume, reader, sessionOptions)
  else if (sessionOptions.initiallyMaterializeSourceRecords) {
    state = materializeSourceRecords(
      reader,
      blobs,
      sessionOptions,
      createAssemblyState(reader, sessionOptions, blobs)
    )
  } else state = materializeReader(initialReader, blobs, sessionOptions)
  const loaded = new Set<string>(
    resume?.checkpoint.loadedPageIds ??
      (sessionOptions.initiallyPopulateAll ? reader.pages.map((page) => page.id) : [])
  )
  const edits = watchGraphEdits(state.graph, resume !== undefined)
  const savedVariants = createSavedVariants({
    sets: () => reader.componentSetVariants,
    layerOf: () => state.sources,
    isBuilt: (id) => state.components.has(id),
    header: (id) => reader.recordHeader(id)
  })
  const isDeleted = (id: string | undefined) => id !== undefined && !state.graph.getNode(id)
  const needsDeletedLayer = ({ contentIds, ancestorIds }: SceneDependencyClosure) =>
    [...contentIds].some((id) => isDeleted(state.componentIds.get(id))) ||
    [...ancestorIds].some((id) => isDeleted(state.sources.get(id)))
  const loadComponents = (
    ids: readonly string[],
    accept: () => void = () => undefined,
    onProgress?: () => void
  ): boolean => {
    const pending = ids.filter((id) => !state.components.has(id))
    if (!pending.length) return true
    const selected = reader.selectComponents(pending)
    if (needsDeletedLayer(selected.dependencyClosure)) return false
    loadPageTransaction(state, selected.dependencyClosure, () => {
      keepContainerOrder(state, selected, selected.dependencyClosure.ancestorIds, () =>
        materializeReader(selected, blobs, sessionOptions, state, {
          edited: edits.edited,
          onProgress
        })
      )
      accept()
    })
    return true
  }
  const loadPages = (ids: readonly string[], onProgress?: () => void): void => {
    const pending = ids.filter((id) => !loaded.has(id))
    if (pending.length === 0) return
    const selectedReader = reader.selectPages(new Set(pending))
    const closure = selectedReader.dependencyClosure
    const includesInternal = reader.pages.some(
      (page) => page.internalOnly && pending.includes(page.id)
    )
    if (includesInternal && needsDeletedLayer(closure))
      throw new Error('Page nests a component that was deleted after the file opened')
    const keptContainers = includesInternal ? [...closure.contentIds, ...closure.ancestorIds] : []
    state.graph.withNodeMutationOrigin('source-hydration', () =>
      state.graph.applyImportedStateDuring(() =>
        loadPageTransaction(state, selectedReader.dependencyClosure, () => {
          keepContainerOrder(state, selectedReader, keptContainers, () =>
            materializeReader(selectedReader, blobs, sessionOptions, state, {
              edited: edits.edited,
              onProgress
            })
          )
          for (const id of pending) loaded.add(id)
        })
      )
    )
  }
  return {
    checkpoint(): FigSessionCheckpoint {
      return structuredClone({
        nextImportedId: state.nextImportedId,
        sources: [...state.sources],
        componentIds: [...state.componentIds],
        savedSizeNodeIds: [...state.savedSizeNodes],
        unexpandedInstanceSourceIds: [...state.unexpandedInstanceSourceIds],
        loadedPageIds: [...loaded],
        savedVariants: savedVariants.bySetLayer(),
        droppedRecordIds: uniq([
          ...(resume?.checkpoint.droppedRecordIds ?? []),
          ...reader.droppedRecords()
        ]),
        components: [...state.components].map(([id, component]) => [
          id,
          checkpointComponent(component)
        ])
      } satisfies FigSessionCheckpoint)
    },
    loadComponents,
    savedVariants(setLayerId: string): readonly SavedVariant[] {
      return savedVariants.ofSetLayer(setLayerId)
    },
    layerOf(sourceId: string): string | undefined {
      return state.sources.get(sourceId)
    },
    graph: state.graph,
    graphPageId(sourcePageId: string): string | undefined {
      return reader.pages.some((page) => page.id === sourcePageId)
        ? state.sources.get(sourcePageId)
        : undefined
    },
    pages: reader.pages,
    archiveRecordInfo(): FigArchiveRecordInfo {
      recordInfo ??= figArchiveRecordInfo({
        records: archiveRecords ?? reader.sourceRecords,
        resources: reader.resources,
        slotContent: reader.slotContent,
        blobs,
        imageHashes: sourceImageHashes
      })
      return recordInfo
    },
    /** `onProgress` is called as the load advances, so a caller can tell a slow load from a stuck one. */
    loadPage(id: string, onProgress?: () => void): void {
      loadPages([id], onProgress)
    },
    /** Materialize a group in one transaction, sharing component planning and reconciliation. */
    loadPages,
    get loadedPageIds(): ReadonlySet<string> {
      return new Set(loaded)
    }
  }
}

/**
 * Whether the graph may hold edits made since the file loaded, which a page load has to
 * reconcile its new instances with. A resumed session's graph may; a fresh one's does once a
 * layer changes outside page loads and derived layout, the edits the archive tracker counts.
 */
function watchGraphEdits(graph: SceneGraph, resumed: boolean): { readonly edited: boolean } {
  let edited = resumed
  if (edited) return { edited }
  const isEdit = () =>
    !graph.isApplyingImportedState && !graph.isApplyingDerivedLayout && !graph.isApplyingPreview
  const markEdited = () => {
    if (!isEdit()) return
    edited = true
    stop()
  }
  const stop = graph.observeNodeChanges({ before: markEdited, created: markEdited })
  return {
    get edited() {
      return edited
    }
  }
}

/**
 * A graph whose root takes the document record's GUID and whose first page an imported id, and
 * every later entity the production allocator's. The graph keeps its generator for life, and a
 * closure keeps every variable its scope shares with other closures, so the generator lives
 * here, away from the archive reader.
 */
function createImportedGraph(
  rootId: string | undefined,
  recordIds: ReadonlySet<string>,
  limits?: FigArchiveLimits
): { graph: SceneGraph; nextImportedId: number } {
  let initializing = true
  let root = rootId
  const counter = { nextImportedId: 1, recordIds }
  const graph = new SceneGraph({
    maxNodes: limits?.maxGraphNodes,
    maxDepth: limits?.maxTreeDepth,
    idGenerator: () => {
      if (!initializing) return generateId()
      const id = root ?? mintImportedId(counter)
      root = undefined
      return id
    }
  })
  initializing = false
  return { graph, nextImportedId: counter.nextImportedId }
}

/**
 * The root's id: the one OpenPencil saved it under, or else the document record's GUID, which
 * Figma always saves as `0:0`.
 */
function documentRootId(document: NodeChange, recordIds: ReadonlySet<string>): string | undefined {
  const saved = readNodeChangePluginData(document, OPEN_PENCIL_PLUGIN_DATA.documentId)
  if (saved && !recordIds.has(saved)) return saved
  return document.guid && guidToString(document.guid)
}

function createAssemblyState(
  reader: ReturnType<typeof createDocumentReader>,
  options: ReaderAssemblyOptions,
  blobs: Uint8Array[]
): AssemblyState {
  // Layers take their records' GUIDs and the rest counter ids, the same on every run, for CLI
  // inspection, patches, and rooms. Authored entities use the production allocator even when
  // created in a previously imported graph.
  const document = reader.documentRecord
  const { recordIds } = reader
  const imported = createImportedGraph(
    document && documentRootId(document, recordIds),
    recordIds,
    options.archiveLimits
  )
  const { graph } = imported
  const state: AssemblyState = {
    graph,
    nextImportedId: imported.nextImportedId,
    recordIds,
    sources: new Map(document?.guid ? [[guidToString(document.guid), graph.rootId]] : []),
    components: new Map(),
    componentIds: new Map(),
    savedSizeNodes: new Set(),
    unexpandedInstanceSourceIds: new Set(),
    propertyCopies: (sourceId) => reader.propertyCopies(sourceId)
  }
  applyDocumentMetadata(graph, document, blobs)
  const root = graph.getNode(graph.rootId)
  if (document && root && options.mapNodeProps) {
    const { nodeType: _type, ...props } = options.mapNodeProps(
      document,
      nodeChangeToProps(document, blobs)
    )
    Object.assign(root, props, {
      width: document.size?.x ?? 0,
      height: document.size?.y ?? 0,
      componentId: null
    })
  }
  for (const [hash, bytes] of options.images ?? []) graph.images.set(hash, bytes.slice())
  for (const [hash, bytes] of options.archiveImages ?? []) {
    graph.images.set(hash, bytes)
  }
  restoreImageAliases(graph, options.archiveLimits)
  graph.applyImportedStateDuring(
    () =>
      materializeVariableResources(graph, reader.resources, {
        onUnsupported: options.onUnsupportedResource,
        onUnsupportedExpression: options.onUnsupportedVariableExpression,
        onUnsupportedType: options.onUnsupportedVariableType
      }),
    () => mintImportedId(state)
  )
  for (const page of graph.getPages()) graph.deleteNode(page.id)
  return state
}

/** How a page load joins a graph that earlier loads built. */
export interface PageLoad {
  /** The graph may hold edits made since the file loaded, which new instances must take. */
  edited: boolean
  onProgress?: () => void
}

/** Materialize what a reader selected into a new graph, or into `previous` for a page load. */
export function materializeReader(
  reader: ReturnType<typeof createDocumentReader>,
  blobs: Uint8Array[],
  options: ReaderAssemblyOptions,
  previous?: AssemblyState,
  load: PageLoad = { edited: false }
) {
  const state = previous ?? createAssemblyState(reader, options, blobs)
  state.graph.withNodeMutationOrigin('source-hydration', () =>
    state.graph.applyImportedStateDuring(
      () => materializeReaderIntoState(reader, blobs, options, state, previous, load),
      () => mintImportedId(state)
    )
  )
  return state
}
