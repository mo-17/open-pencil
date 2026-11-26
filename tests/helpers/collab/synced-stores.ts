import { expect } from 'bun:test'

import * as Y from 'yjs'

import {
  bindCollabGraphEvents,
  createYjsGraphSync,
  followRoomPages,
  registerYjsObservers
} from '@open-pencil/collab'
import type { MotionTimelineConflict } from '@open-pencil/collab/motion-timeline-yjs'
import { SceneGraph } from '@open-pencil/scene-graph'
import { getNodeOrThrow } from '@open-pencil/test-support/assert'

import { collabEditor } from '@/app/collab/editor'
import { createEditorStore } from '@/app/editor/session'

import { connectYDocs } from '#tests/helpers/yjs'

/** Host and peer editor stores whose Yjs documents sync through the app's collab code. */
export type SyncedStores = ReturnType<typeof createSyncedStores>

export type SyncedStoreOptions = {
  hostDoc?: Y.Doc
  peerDoc?: Y.Doc
  connectImmediately?: boolean
  /** Sync local graph edits to Yjs through graph events, as a collab session does. */
  bindGraphEvents?: boolean
  /** Page presentation is opt-in for graph-only tests without a canvas. */
  followPages?: boolean
  motionTimelines?: boolean
}

function createSyncPeer(doc: Y.Doc, options: SyncedStoreOptions) {
  const store = createEditorStore(new SceneGraph())
  const nodes = doc.getMap<Y.Map<unknown>>('nodes')
  const images = doc.getMap<Uint8Array>('images')
  const motions = options.motionTimelines
    ? doc.getMap<Y.Map<unknown>>('motionTimelines')
    : undefined
  const motionConflicts: MotionTimelineConflict[] = []
  const editor = collabEditor(store)
  const followPages = followRoomPages(editor, (message, error) => console.error(message, error))
  let suppressYjsEvents = false
  let suppressGraphSync = false
  const sync = createYjsGraphSync({
    getEditor: () => editor,
    getYdoc: () => doc,
    getYnodes: () => nodes,
    getYimages: () => images,
    ...(motions
      ? {
          getYmotions: () => motions,
          getSuppressYjsEvents: () => suppressYjsEvents,
          getMotionConflictHandler: () => (conflict: MotionTimelineConflict) =>
            motionConflicts.push(conflict)
        }
      : {}),
    setSuppressYjsEvents: (value) => {
      suppressYjsEvents = value
    },
    onApplied: () => {
      if (options.followPages) followPages()
    }
  })
  registerYjsObservers({
    editor,
    ynodes: nodes,
    yimages: images,
    ...(motions ? { ymotions: motions, applyYjsMotionToGraph: sync.applyYjsMotionToGraph } : {}),
    getSuppressYjsEvents: () => suppressYjsEvents,
    setSuppressGraphSync: (value) => {
      suppressGraphSync = value
    },
    applyYjsToGraph: sync.applyYjsToGraph
  })
  const unbind = options.bindGraphEvents
    ? bindCollabGraphEvents({
        editor,
        getYdoc: () => doc,
        getYnodes: () => nodes,
        getSuppressGraphSync: () => suppressGraphSync,
        syncLocalEdit: sync.syncLocalEdit
      })
    : undefined
  return {
    store,
    doc,
    nodes,
    motionConflicts,
    sync,
    unbind,
    get suppressGraphSync() {
      return suppressGraphSync
    }
  }
}

export function createSyncedStores(options: SyncedStoreOptions = {}) {
  const host = createSyncPeer(options.hostDoc ?? new Y.Doc(), options)
  const peer = createSyncPeer(options.peerDoc ?? new Y.Doc(), options)
  const disconnectYDocs =
    options.connectImmediately === false ? undefined : connectYDocs(host.doc, peer.doc)
  return {
    hostStore: host.store,
    peerStore: peer.store,
    hostSync: host.sync,
    peerSync: peer.sync,
    hostDoc: host.doc,
    peerDoc: peer.doc,
    hostNodes: host.nodes,
    hostMotionConflicts: host.motionConflicts,
    peerMotionConflicts: peer.motionConflicts,
    disconnectYDocs,
    get hostSuppressGraphSync() {
      return host.suppressGraphSync
    },
    get peerSuppressGraphSync() {
      return peer.suppressGraphSync
    },
    cleanup() {
      host.unbind?.()
      peer.unbind?.()
      host.store.preparationController.dispose()
      peer.store.preparationController.dispose()
      disconnectYDocs?.()
      host.doc.destroy()
      peer.doc.destroy()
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

/** Lets the sync a local edit schedules after its graph events run. */
export async function settleGraphSync() {
  await Promise.resolve()
}

/**
 * Both peers hold the same acyclic tree under `rootIds`, and every layer in it sits in its parent's
 * `childIds`. Returns the layers the tree reaches.
 */
export function expectSameLayerTree(
  { hostStore, peerStore }: SyncedStores,
  rootIds: string[]
): Set<string> {
  const host = hostStore.graph
  const peer = peerStore.graph
  const visited = new Set<string>()
  const pending = [...rootIds]
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    expect(visited.has(id)).toBe(false)
    visited.add(id)
    const hostNode = getNodeOrThrow(host, id)
    const peerNode = getNodeOrThrow(peer, id)
    expect(peerNode.parentId).toBe(hostNode.parentId)
    expect(peerNode.childIds).toEqual(hostNode.childIds)
    for (const childId of hostNode.childIds) {
      expect(getNodeOrThrow(host, childId).parentId).toBe(id)
      pending.push(childId)
    }
  }
  return visited
}
