import { mapValues, omitBy } from 'es-toolkit/object'
import { isEqual, isPlainObject } from 'es-toolkit/predicate'

import {
  type DocumentColorSpace,
  type DocumentKind,
  type EnabledLibraryBinding,
  type NodeMutationOrigin,
  type SceneGraph,
  type SceneNode,
  type Variable,
  type VariableCollection
} from '@open-pencil/scene-graph'

/**
 * How a document opened from a `.fig` archive has diverged from it, for writing only what
 * changed. Layers loading from the archive are not changes, nor is the layout a page gets as
 * it loads or as its fonts arrive; the layout an edit causes is, since it moves the layers
 * around the edit.
 */
interface ArchiveChanges {
  touched: Set<string>
  refreshedPaints: Set<string>
  /** Layers an edit changed, as they were before it: the archive's state of them. */
  before: Map<string, SceneNode>
  /** Layers added since the archive opened, which it does not hold. */
  created: Set<string>
  /**
   * Layers loaded from the archive after an edit, so the edit may already show in them, as in
   * instances of an edited component: their state before it is unknown.
   */
  loadedAfterEdits: Set<string>
  /** The variables, collections and modes the archive holds. */
  resourceIds: Set<string>
  variables: Map<string, Variable>
  collections: CollectionsSnapshot
  settings: SettingsSnapshot
}

/** The document's own settings, which its record holds rather than any layer. */
export interface SettingsSnapshot {
  colorSpace: DocumentColorSpace
  kind: DocumentKind
  libraries: Array<[string, EnabledLibraryBinding]>
}

/** The variable collections, with their modes. */
type CollectionsSnapshot = Array<[string, VariableCollection]>

const changes = new WeakMap<SceneGraph, ArchiveChanges>()

export function settingsSnapshot(graph: SceneGraph): SettingsSnapshot {
  return structuredClone({
    colorSpace: graph.documentColorSpace,
    kind: graph.documentKind,
    libraries: [...graph.enabledLibraries]
  })
}

function collectionsSnapshot(graph: SceneGraph): CollectionsSnapshot {
  return structuredClone([...graph.variableCollections])
}

function resourceIdsOf(graph: SceneGraph): Set<string> {
  const ids = new Set(graph.variables.keys())
  for (const [id, collection] of graph.variableCollections) {
    ids.add(id)
    for (const mode of collection.modes) ids.add(mode.modeId)
  }
  return ids
}

export function trackArchiveChanges(graph: SceneGraph): void {
  const entry: ArchiveChanges = {
    touched: new Set(),
    refreshedPaints: new Set(),
    before: new Map(),
    created: new Set(),
    loadedAfterEdits: new Set(),
    resourceIds: resourceIdsOf(graph),
    variables: new Map(
      [...graph.variables].map(([id, variable]) => [id, structuredClone(variable)])
    ),
    collections: collectionsSnapshot(graph),
    settings: settingsSnapshot(graph)
  }
  const touch = (id: string, origin?: NodeMutationOrigin) => {
    if (origin === 'source-hydration' || origin === 'derived-component-sync') return
    // Ordinary layout after an edit has an authored before-snapshot. Imported/font
    // hydration is scoped as derived state and does not capture one.
    if (origin === 'derived-layout' && !entry.before.has(id)) return
    if (!edits()) return
    if (origin === 'derived-variable-paint') entry.refreshedPaints.add(id)
    else entry.touched.add(id)
  }
  const edits = () =>
    !graph.isApplyingImportedState &&
    !graph.isApplyingDerivedLayout &&
    !graph.isApplyingComponentDerived
  graph.observeNodeChanges({
    before: (node) => {
      if (!edits() || entry.created.has(node.id) || entry.before.has(node.id)) return
      entry.before.set(node.id, structuredClone(node))
    },
    created: (node) => {
      if (edits()) entry.created.add(node.id)
      else if (entry.touched.size > 0) entry.loadedAfterEdits.add(node.id)
    }
  })
  graph.onNodeEvents({
    created: (node, origin) => touch(node.id, origin),
    updated: (id, _changes, origin) => touch(id, origin),
    reparented: (id, _oldParent, _newParent, origin) => touch(id, origin),
    reordered: (id, _parent, _index, _oldParent, origin) => touch(id, origin),
    // A removed layer has no record of its own to write: the instance or component holding it
    // changes, and the parent leads there.
    deleted: (_id, parentId, origin) => {
      if (parentId) touch(parentId, origin)
    }
  })
  changes.set(graph, entry)
}

export interface ArchiveChangeSummary {
  /**
   * Layers created, updated or moved since the archive opened, and the parents of layers
   * removed; some may be gone since.
   */
  touched: ReadonlySet<string>
  /** Layers whose bound paints were refreshed without editing the component definition. */
  refreshedPaints: ReadonlySet<string>
  resourceIds: ReadonlySet<string>
  /** Variables whose value, binding or presence changed. */
  changedVariables: ReadonlySet<string>
  collectionsChanged: boolean
  documentChanged: boolean
}

/** A value without its unset keys: a field set to `undefined` and one removed are the same. */
function withoutUnset(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutUnset)
  if (!isPlainObject(value)) return value
  return mapValues(
    omitBy(value, (field) => field === undefined),
    withoutUnset
  )
}

export function archiveChanges(graph: SceneGraph): ArchiveChangeSummary | undefined {
  const entry = changes.get(graph)
  if (!entry) return undefined
  const changedVariables = new Set<string>()
  for (const [id, variable] of graph.variables)
    if (!isEqual(withoutUnset(entry.variables.get(id)), withoutUnset(variable)))
      changedVariables.add(id)
  for (const id of entry.variables.keys()) if (!graph.variables.has(id)) changedVariables.add(id)
  return {
    touched: entry.touched,
    refreshedPaints: entry.refreshedPaints,
    resourceIds: entry.resourceIds,
    changedVariables,
    collectionsChanged: !isEqual(
      withoutUnset(entry.collections),
      withoutUnset(collectionsSnapshot(graph))
    ),
    documentChanged: !isEqual(entry.settings, settingsSnapshot(graph))
  }
}

/** The document as the archive holds it, for the layers that have loaded. */
export interface ArchiveBaseline {
  /** Layers edits changed, as they were before. */
  before: ReadonlyMap<string, SceneNode>
  /** Layers added since, which the archive does not hold. */
  created: ReadonlySet<string>
  /** Layers loaded after an edit, whose state before it is unknown. */
  loadedAfterEdits: ReadonlySet<string>
  variables: ReadonlyMap<string, Variable>
  collections: CollectionsSnapshot
  settings: SettingsSnapshot
}

export function archiveBaseline(graph: SceneGraph): ArchiveBaseline | undefined {
  const entry = changes.get(graph)
  if (!entry) return undefined
  return {
    before: entry.before,
    created: entry.created,
    loadedAfterEdits: entry.loadedAfterEdits,
    variables: entry.variables,
    collections: entry.collections,
    settings: entry.settings
  }
}
