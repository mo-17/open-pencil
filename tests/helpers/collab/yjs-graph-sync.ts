import * as Y from 'yjs'

import { syncMotionSpecToYMap } from '@open-pencil/collab/motion-timeline-yjs'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import {
  ensureMotionTimelineIds,
  type MotionDriverSpecV1,
  type MotionSceneSpec,
  type MotionSpec,
  type PrototypeSpecV1
} from '@open-pencil/scene-graph/motion'
import { expectDefined } from '@open-pencil/test-support/assert'

import {
  withSyncedStores as withGraphStores,
  type SyncedStores,
  type SyncedStoreOptions
} from './synced-stores'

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

function motionMaps(stores: SyncedStores) {
  return Object.assign(stores, {
    hostMotions: stores.hostDoc.getMap<Y.Map<unknown>>('motionTimelines'),
    peerMotions: stores.peerDoc.getMap<Y.Map<unknown>>('motionTimelines')
  })
}

export function withSyncedStores(
  run: (stores: ReturnType<typeof motionMaps>) => void | Promise<void>,
  options: SyncedStoreOptions = {}
) {
  return withGraphStores((stores) => run(motionMaps(stores)), { ...options, motionTimelines: true })
}
