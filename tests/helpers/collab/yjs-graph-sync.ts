import * as Y from 'yjs'

import { createYjsGraphSync, registerYjsObservers } from '@open-pencil/collab'
import {
  syncMotionSpecToYMap,
  type MotionTimelineConflict
} from '@open-pencil/collab/motion-timeline-yjs'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import {
  ensureMotionTimelineIds,
  type MotionDriverSpecV1,
  type MotionSceneSpec,
  type MotionSpec,
  type PrototypeSpecV1
} from '@open-pencil/scene-graph/motion'
import { expectDefined } from '@open-pencil/test-support/assert'

import { collabEditor, followRoomPages } from '@/app/collab/editor'
import { createEditorStore } from '@/app/editor/session'

import { connectYDocs } from '#tests/helpers/yjs'

export function firstPage(graph: SceneGraph): SceneNode {
  return expectDefined(graph.getPages()[0], 'first page')
}

export function v3Motion(id: string, distance: number): MotionSpec {
  return ensureMotionTimelineIds({
    version: 3,
    tracks: [
      {
        id,
        trigger: 'mount',
        keyframes: [
          { offset: 0, x: 0 },
          { offset: 1, x: distance }
        ],
        timing: { durationMs: 300 }
      }
    ]
  })
}

export function motionScene(targetNodeId: string, trackId: string): MotionSceneSpec {
  return {
    version: 1,
    id: 'collab-scene',
    sequences: [
      {
        id: 'collab-sequence',
        trigger: 'manual',
        cues: [{ id: 'collab-cue', targetNodeId, trackId, startMs: 0 }]
      }
    ]
  }
}

export function motionDrivers(nodeId: string, trackId: string): MotionDriverSpecV1 {
  return {
    version: 1,
    drivers: [
      {
        id: 'collab-driver',
        source: { kind: 'scroll', sourceNodeId: nodeId, axis: 'y', metric: 'progress' },
        target: { targetNodeId: nodeId, trackId },
        mapping: { inputMin: 0, inputMax: 1 }
      }
    ]
  }
}

export function prototype(targetNodeId: string): PrototypeSpecV1 {
  return {
    version: 1,
    connections: [
      {
        id: 'collab-prototype',
        trigger: { kind: 'click' },
        action: { kind: 'navigate', targetNodeId },
        transition: { kind: 'instant' }
      }
    ]
  }
}

export function addStoredTimeline(
  timelines: Y.Map<Y.Map<unknown>>,
  nodeId: string,
  motion: MotionSpec = v3Motion('bounded', 8)
): void {
  const value = new Y.Map<unknown>()
  timelines.set(nodeId, value)
  syncMotionSpecToYMap(motion, value)
}

type SyncedStores = ReturnType<typeof createSyncedStores>

type SyncedStoreOptions = {
  hostDoc?: Y.Doc
  peerDoc?: Y.Doc
  connectImmediately?: boolean
  followPages?: boolean
}

function createSyncedStores(options: SyncedStoreOptions = {}) {
  const hostStore = createEditorStore(new SceneGraph())
  const peerStore = createEditorStore(new SceneGraph())
  const hostDoc = options.hostDoc ?? new Y.Doc()
  const peerDoc = options.peerDoc ?? new Y.Doc()
  const hostNodes = hostDoc.getMap<Y.Map<unknown>>('nodes')
  const peerNodes = peerDoc.getMap<Y.Map<unknown>>('nodes')
  const hostImages = hostDoc.getMap<Uint8Array>('images')
  const peerImages = peerDoc.getMap<Uint8Array>('images')
  const hostMotions = hostDoc.getMap<Y.Map<unknown>>('motionTimelines')
  const peerMotions = peerDoc.getMap<Y.Map<unknown>>('motionTimelines')
  let hostSuppressYjsEvents = false
  let peerSuppressYjsEvents = false
  let hostSuppressGraphSync = false
  let peerSuppressGraphSync = false
  const hostMotionConflicts: MotionTimelineConflict[] = []
  const peerMotionConflicts: MotionTimelineConflict[] = []

  const followHostPages = followRoomPages(hostStore)
  const hostSync = createYjsGraphSync({
    onApplied: () => {
      if (options.followPages) followHostPages()
    },
    getEditor: () => collabEditor(hostStore),
    getYdoc: () => hostDoc,
    getYnodes: () => hostNodes,
    getYimages: () => hostImages,
    getYmotions: () => hostMotions,
    getSuppressYjsEvents: () => hostSuppressYjsEvents,
    setSuppressYjsEvents: (value) => {
      hostSuppressYjsEvents = value
    },
    getMotionConflictHandler: () => (conflict) => hostMotionConflicts.push(conflict)
  })
  const followPeerPages = followRoomPages(peerStore)
  const peerSync = createYjsGraphSync({
    onApplied: () => {
      if (options.followPages) followPeerPages()
    },
    getEditor: () => collabEditor(peerStore),
    getYdoc: () => peerDoc,
    getYnodes: () => peerNodes,
    getYimages: () => peerImages,
    getYmotions: () => peerMotions,
    getSuppressYjsEvents: () => peerSuppressYjsEvents,
    setSuppressYjsEvents: (value) => {
      peerSuppressYjsEvents = value
    },
    getMotionConflictHandler: () => (conflict) => peerMotionConflicts.push(conflict)
  })

  registerYjsObservers({
    editor: collabEditor(hostStore),
    ynodes: hostNodes,
    yimages: hostImages,
    ymotions: hostMotions,
    getSuppressYjsEvents: () => hostSuppressYjsEvents,
    setSuppressGraphSync: (value) => {
      hostSuppressGraphSync = value
    },
    applyYjsToGraph: hostSync.applyYjsToGraph,
    applyYjsMotionToGraph: hostSync.applyYjsMotionToGraph
  })
  registerYjsObservers({
    editor: collabEditor(peerStore),
    ynodes: peerNodes,
    yimages: peerImages,
    ymotions: peerMotions,
    getSuppressYjsEvents: () => peerSuppressYjsEvents,
    setSuppressGraphSync: (value) => {
      peerSuppressGraphSync = value
    },
    applyYjsToGraph: peerSync.applyYjsToGraph,
    applyYjsMotionToGraph: peerSync.applyYjsMotionToGraph
  })

  const disconnectYDocs =
    options.connectImmediately === false ? undefined : connectYDocs(hostDoc, peerDoc)

  return {
    hostStore,
    peerStore,
    hostDoc,
    peerDoc,
    hostSync,
    peerSync,
    hostNodes,
    hostMotions,
    peerMotions,
    hostMotionConflicts,
    peerMotionConflicts,
    get hostSuppressGraphSync() {
      return hostSuppressGraphSync
    },
    get peerSuppressGraphSync() {
      return peerSuppressGraphSync
    },
    cleanup: () => {
      hostStore.preparationController.dispose()
      peerStore.preparationController.dispose()
      disconnectYDocs?.()
      hostDoc.destroy()
      peerDoc.destroy()
    }
  }
}

export async function withSyncedStores(
  run: (stores: SyncedStores) => void | Promise<void>,
  options: SyncedStoreOptions = {}
) {
  const stores = createSyncedStores(options)
  try {
    await run(stores)
  } finally {
    stores.cleanup()
  }
}
