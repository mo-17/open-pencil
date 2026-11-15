import { describe, test, expect } from 'bun:test'

import * as Y from 'yjs'

import { createYjsGraphSync, registerYjsObservers } from '@open-pencil/collab'
import {
  MOTION_TIMELINE_CRDT_LIMITS,
  syncMotionSpecToYMap,
  type MotionTimelineConflict
} from '@open-pencil/collab/motion-timeline-yjs'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined, getNodeOrThrow } from '@open-pencil/test-support/assert'

import { collabEditor } from '@/app/collab/editor'
import { createEditorStore } from '@/app/editor/session'

import {
  withSyncedStores,
  firstPage,
  addStoredTimeline,
  v3Motion
} from '#tests/helpers/collab/yjs-graph-sync'

describe('collab yjs Motion timeline limits', () => {
  test('remote Motion updates checkpoint live caps and unsafe payloads without observer re-entry', async () => {
    await withSyncedStores((stores) => {
      const {
        hostStore,
        peerStore,
        hostDoc,
        hostSync,
        hostMotions,
        peerMotions,
        hostMotionConflicts
      } = stores
      const hostPage = firstPage(hostStore.graph)
      hostSync.syncAllNodesToYjs()
      const rect = hostStore.graph.createNode('RECTANGLE', hostPage.id, {
        motion: {
          version: 3,
          tracks: [
            {
              id: 'enter',
              trigger: 'mount',
              keyframes: [
                { offset: 0, opacity: 0 },
                { offset: 1, opacity: 1 }
              ],
              timing: { durationMs: 300 }
            }
          ]
        }
      })
      hostSync.syncNodeToYjs(rect.id)

      const attacker = new Y.Doc()
      Y.applyUpdate(attacker, Y.encodeStateAsUpdate(hostDoc))
      const attackerTimeline = attacker
        .getMap<Y.Map<unknown>>('motionTimelines')
        .get(rect.id) as Y.Map<unknown>
      const attackerTracks = attackerTimeline.get('tracks') as Y.Map<Y.Map<unknown>>
      attacker.transact(() => {
        const enter = attackerTracks.get('enter') as Y.Map<unknown>
        enter.set('unknownExecutableField', { source: 'alert(1)' })
        enter.set(
          'path',
          Array.from({ length: MOTION_TIMELINE_CRDT_LIMITS.maxArrayEntries + 1 }, () => 0)
        )
        for (
          let index = 0;
          index < MOTION_TIMELINE_CRDT_LIMITS.maxStoredTracksPerNode + 5;
          index++
        ) {
          const track = new Y.Map<unknown>()
          track.set('id', `remote-${index}`)
          track.set('order', index + 1)
          track.set('trigger', 'mount')
          const timing = new Y.Map<unknown>()
          timing.set('durationMs', 300)
          track.set('timing', timing)
          const frames = new Y.Map<Y.Map<unknown>>()
          for (let frameIndex = 0; frameIndex < 2; frameIndex++) {
            const frame = new Y.Map<unknown>()
            frame.set('id', `remote-${index}-frame-${frameIndex}`)
            frame.set('order', frameIndex)
            frame.set('offset', frameIndex)
            frame.set('opacity', frameIndex)
            frames.set(`remote-${index}-frame-${frameIndex}`, frame)
          }
          track.set('keyframes', frames)
          attackerTracks.set(`remote-${index}`, track)
        }
      })

      Y.applyUpdate(hostDoc, Y.encodeStateAsUpdate(attacker), 'remote-test')

      const hostTracks = hostMotions.get(rect.id)?.get('tracks') as Y.Map<Y.Map<unknown>>
      const peerTracks = peerMotions.get(rect.id)?.get('tracks') as Y.Map<Y.Map<unknown>>
      expect(hostTracks.size).toBe(MOTION_TIMELINE_CRDT_LIMITS.maxStoredTracksPerNode)
      expect(peerTracks.size).toBe(MOTION_TIMELINE_CRDT_LIMITS.maxStoredTracksPerNode)
      expect([...hostTracks.keys()].sort()).toEqual([...peerTracks.keys()].sort())
      expect(hostTracks.get('enter')?.has('unknownExecutableField')).toBe(false)
      expect(hostTracks.get('enter')?.has('path')).toBe(false)
      expect(getNodeOrThrow(hostStore.graph, rect.id).motion?.tracks[0].id).toBe('enter')
      expect(getNodeOrThrow(peerStore.graph, rect.id).motion).toEqual(
        getNodeOrThrow(hostStore.graph, rect.id).motion
      )
      expect(hostMotionConflicts.some(({ code }) => code === 'resource-limit')).toBe(true)
      expect(hostMotionConflicts.some(({ code }) => code === 'invalid-timeline')).toBe(true)
      expect(stores.hostSuppressGraphSync).toBe(false)
      expect(stores.peerSuppressGraphSync).toBe(false)
      attacker.destroy()
    })
  })

  test('observer registration checkpoints and hydrates pre-existing Motion timelines', () => {
    const store = createEditorStore(new SceneGraph())
    const page = firstPage(store.graph)
    const rect = store.graph.createNode('RECTANGLE', page.id)
    const doc = new Y.Doc()
    const ynodes = doc.getMap<Y.Map<unknown>>('nodes')
    const yimages = doc.getMap<Uint8Array>('images')
    const ymotions = doc.getMap<Y.Map<unknown>>('motionTimelines')
    const timeline = new Y.Map<unknown>()
    ymotions.set(rect.id, timeline)
    syncMotionSpecToYMap(
      {
        version: 3,
        tracks: [
          {
            id: 'hydrate',
            trigger: 'mount',
            keyframes: [
              { offset: 0, opacity: 0 },
              { offset: 1, opacity: 1 }
            ],
            timing: { durationMs: 300 }
          }
        ]
      },
      timeline
    )
    const track = (timeline.get('tracks') as Y.Map<Y.Map<unknown>>).get('hydrate') as Y.Map<unknown>
    track.set('unknownExecutableField', { source: 'alert(1)' })
    track.set(
      'path',
      Array.from({ length: MOTION_TIMELINE_CRDT_LIMITS.maxArrayEntries + 1 }, () => 0)
    )

    let suppressYjsEvents = false
    let suppressGraphSync = false
    const conflicts: MotionTimelineConflict[] = []
    const sync = createYjsGraphSync({
      getEditor: () => collabEditor(store),
      getYdoc: () => doc,
      getYnodes: () => ynodes,
      getYimages: () => yimages,
      getYmotions: () => ymotions,
      getSuppressYjsEvents: () => suppressYjsEvents,
      setSuppressYjsEvents: (value) => {
        suppressYjsEvents = value
      },
      getMotionConflictHandler: () => (conflict) => conflicts.push(conflict)
    })

    registerYjsObservers({
      editor: collabEditor(store),
      ynodes,
      yimages,
      ymotions,
      getSuppressYjsEvents: () => suppressYjsEvents,
      setSuppressGraphSync: (value) => {
        suppressGraphSync = value
      },
      applyYjsToGraph: sync.applyYjsToGraph,
      applyYjsMotionToGraph: sync.applyYjsMotionToGraph
    })

    expect(track.has('unknownExecutableField')).toBe(false)
    expect(track.has('path')).toBe(false)
    expect(getNodeOrThrow(store.graph, rect.id).motion?.tracks[0].id).toBe('hydrate')
    expect(conflicts.some(({ code }) => code === 'resource-limit')).toBe(true)
    expect(conflicts.some(({ code }) => code === 'invalid-timeline')).toBe(true)
    expect(suppressYjsEvents).toBe(false)
    expect(suppressGraphSync).toBe(false)
    doc.destroy()
  })

  test('hydrate bounds timeline owners before decode and removes hundreds of orphans', () => {
    const store = createEditorStore(new SceneGraph())
    const page = firstPage(store.graph)
    const doc = new Y.Doc()
    const ynodes = doc.getMap<Y.Map<unknown>>('nodes')
    const yimages = doc.getMap<Uint8Array>('images')
    const ymotions = doc.getMap<Y.Map<unknown>>('motionTimelines')
    const graphIds = Array.from(
      { length: 4 },
      (_, index) => `zz-graph-${String(index).padStart(4, '0')}`
    )
    for (const nodeId of graphIds) {
      store.graph.createNodeWithId(nodeId, 'RECTANGLE', page.id, { name: nodeId })
      addStoredTimeline(ymotions, nodeId)
    }

    const component = store.graph.createNode('COMPONENT', page.id, {
      motion: v3Motion('legacy-master', 12)
    })
    const legacyInstance = expectDefined(
      store.graph.createInstance(component.id, page.id),
      'legacy derived instance'
    )
    addStoredTimeline(ymotions, legacyInstance.id, v3Motion('legacy-derived', 99))

    const pendingCount = MOTION_TIMELINE_CRDT_LIMITS.maxStoredTimelineNodes - graphIds.length + 1
    const pendingIds = Array.from(
      { length: pendingCount },
      (_, index) => `aa-pending-${String(index).padStart(4, '0')}`
    )
    doc.transact(() => {
      for (const nodeId of pendingIds.toReversed()) {
        const ynode = new Y.Map<unknown>()
        ynodes.set(nodeId, ynode)
        ynode.set('type', 'RECTANGLE')
        addStoredTimeline(ymotions, nodeId)
      }
      for (let index = 0; index < 400; index++) {
        ymotions.set(`orphan-${String(index).padStart(4, '0')}`, new Y.Map<unknown>())
      }
    })

    let suppressYjsEvents = false
    let suppressGraphSync = false
    const conflicts: MotionTimelineConflict[] = []
    const sync = createYjsGraphSync({
      getEditor: () => collabEditor(store),
      getYdoc: () => doc,
      getYnodes: () => ynodes,
      getYimages: () => yimages,
      getYmotions: () => ymotions,
      getSuppressYjsEvents: () => suppressYjsEvents,
      setSuppressYjsEvents: (value) => {
        suppressYjsEvents = value
      },
      getMotionConflictHandler: () => (conflict) => conflicts.push(conflict)
    })

    registerYjsObservers({
      editor: collabEditor(store),
      ynodes,
      yimages,
      ymotions,
      getSuppressYjsEvents: () => suppressYjsEvents,
      setSuppressGraphSync: (value) => {
        suppressGraphSync = value
      },
      applyYjsToGraph: sync.applyYjsToGraph,
      applyYjsMotionToGraph: sync.applyYjsMotionToGraph
    })

    const pendingCapacity = MOTION_TIMELINE_CRDT_LIMITS.maxStoredTimelineNodes - graphIds.length
    const expectedIds = [...graphIds, ...pendingIds.slice(0, pendingCapacity)].sort()
    expect([...ymotions.keys()].sort()).toEqual(expectedIds)
    expect(ymotions.size).toBe(MOTION_TIMELINE_CRDT_LIMITS.maxStoredTimelineNodes)
    expect(ymotions.has(pendingIds[pendingIds.length - 1])).toBe(false)
    expect(ymotions.has(legacyInstance.id)).toBe(false)
    expect([...ymotions.keys()].some((nodeId) => nodeId.startsWith('orphan-'))).toBe(false)
    expect(getNodeOrThrow(store.graph, graphIds[0]).motion?.tracks[0].id).toBe('bounded')
    const documentConflicts = conflicts.filter(
      ({ nodeId, code }) => nodeId === '$document' && code === 'resource-limit'
    )
    expect(documentConflicts).toHaveLength(1)
    expect(documentConflicts[0].message).toContain('400 orphan')
    expect(documentConflicts[0].message).toContain('1 derived instance')
    expect(suppressYjsEvents).toBe(false)
    expect(suppressGraphSync).toBe(false)
    doc.destroy()
  })

  test('remote top-level timeline flood converges to the physical document cap', async () => {
    await withSyncedStores((stores) => {
      const {
        hostStore,
        hostDoc,
        peerDoc,
        hostSync,
        hostMotions,
        peerMotions,
        hostMotionConflicts,
        peerMotionConflicts
      } = stores
      const page = firstPage(hostStore.graph)
      hostSync.syncAllNodesToYjs()
      const attacker = new Y.Doc()
      Y.applyUpdate(attacker, Y.encodeStateAsUpdate(hostDoc))
      const attackerNodes = attacker.getMap<Y.Map<unknown>>('nodes')
      const attackerMotions = attacker.getMap<Y.Map<unknown>>('motionTimelines')
      const remoteIds = Array.from(
        { length: MOTION_TIMELINE_CRDT_LIMITS.maxStoredTimelineNodes + 1 },
        (_, index) => `remote-${String(index).padStart(4, '0')}`
      )
      attacker.transact(() => {
        for (const nodeId of remoteIds.toReversed()) {
          const ynode = new Y.Map<unknown>()
          attackerNodes.set(nodeId, ynode)
          ynode.set('type', 'RECTANGLE')
          ynode.set('parentId', page.id)
          ynode.set('name', nodeId)
          addStoredTimeline(attackerMotions, nodeId)
        }
        for (let index = 0; index < 300; index++) {
          attackerMotions.set(
            `remote-orphan-${String(index).padStart(4, '0')}`,
            new Y.Map<unknown>()
          )
        }
      })

      Y.applyUpdate(hostDoc, Y.encodeStateAsUpdate(attacker), 'remote-document-flood')
      Y.applyUpdate(hostDoc, Y.encodeStateAsUpdate(peerDoc))
      Y.applyUpdate(peerDoc, Y.encodeStateAsUpdate(hostDoc))

      const expectedIds = remoteIds.slice(0, -1).sort()
      expect([...hostMotions.keys()].sort()).toEqual(expectedIds)
      expect([...peerMotions.keys()].sort()).toEqual(expectedIds)
      expect(hostMotions.size).toBe(MOTION_TIMELINE_CRDT_LIMITS.maxStoredTimelineNodes)
      expect(peerMotions.size).toBe(MOTION_TIMELINE_CRDT_LIMITS.maxStoredTimelineNodes)
      expect([...hostMotions.keys()].some((nodeId) => nodeId.startsWith('remote-orphan-'))).toBe(
        false
      )
      expect(hostMotionConflicts.filter(({ nodeId }) => nodeId === '$document')).toHaveLength(1)
      expect(peerMotionConflicts.filter(({ nodeId }) => nodeId === '$document')).toHaveLength(1)
      expect(stores.hostSuppressGraphSync).toBe(false)
      expect(stores.peerSuppressGraphSync).toBe(false)
      attacker.destroy()
    })
  })
})
