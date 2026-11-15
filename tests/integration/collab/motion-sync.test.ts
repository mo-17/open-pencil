import { describe, test, expect } from 'bun:test'

import * as Y from 'yjs'

import {
  cloneMotionSpec,
  createMotionPreset,
  type MotionSpec
} from '@open-pencil/scene-graph/motion'
import { expectDefined, getNodeOrThrow } from '@open-pencil/test-support/assert'
import { generatedEffect } from '@open-pencil/test-support/motion/generated-effect'

import {
  withSyncedStores,
  firstPage,
  v3Motion,
  motionScene,
  motionDrivers,
  prototype
} from '#tests/helpers/collab/yjs-graph-sync'

describe('collab yjs Motion synchronization', () => {
  test('optional motion fields are deleted from Yjs and both peer graphs', async () => {
    await withSyncedStores(({ hostStore, peerStore, hostSync, peerSync }) => {
      const hostPage = firstPage(hostStore.graph)
      hostSync.syncAllNodesToYjs()

      const rect = hostStore.graph.createNode('RECTANGLE', hostPage.id, {
        width: 50,
        height: 50,
        motion: createMotionPreset('slide-up')
      })
      hostSync.syncNodeToYjs(rect.id)

      const peerMotion = getNodeOrThrow(peerStore.graph, rect.id).motion
      expect(peerMotion?.preset?.id).toBe('slide-up')
      expect(peerMotion).not.toBe(rect.motion)

      hostStore.graph.clearNodeFields(rect.id, ['motion'])
      hostSync.syncNodeToYjs(rect.id)
      expect(getNodeOrThrow(peerStore.graph, rect.id).motion).toBeUndefined()
      expect(Object.hasOwn(getNodeOrThrow(peerStore.graph, rect.id), 'motion')).toBe(false)

      peerStore.graph.updateNode(rect.id, { motion: createMotionPreset('press') })
      peerSync.syncNodeToYjs(rect.id)
      expect(getNodeOrThrow(hostStore.graph, rect.id).motion?.preset?.id).toBe('press')

      peerStore.graph.clearNodeFields(rect.id, ['motion'])
      peerSync.syncNodeToYjs(rect.id)
      expect(getNodeOrThrow(hostStore.graph, rect.id).motion).toBeUndefined()
      expect(Object.hasOwn(getNodeOrThrow(hostStore.graph, rect.id), 'motion')).toBe(false)
    })
  })

  test('personal Motion snapshots and root instance overrides sync in both directions', async () => {
    await withSyncedStores(({ hostStore, peerStore, hostSync, peerSync }) => {
      const hostPage = firstPage(hostStore.graph)
      hostSync.syncAllNodesToYjs()
      const component = hostStore.graph.createNode('COMPONENT', hostPage.id, {
        name: 'Motion component'
      })
      const instance = hostStore.graph.createInstance(component.id, hostPage.id)
      if (!instance) throw new Error('Expected component instance')
      const personal: MotionSpec = {
        version: 2,
        tracks: [
          {
            id: 'personal-enter',
            trigger: 'mount',
            keyframes: [
              {
                offset: 0,
                opacity: 0,
                y: 20,
                width: 120,
                fillColor: { r: 1, g: 0.2, b: 0, a: 1 },
                pathProgress: 0
              },
              {
                offset: 1,
                opacity: 1,
                y: 0,
                width: 180,
                fillColor: { r: 0, g: 0.4, b: 1, a: 1 },
                pathProgress: 1
              }
            ],
            timing: {
              durationMs: 420,
              easing: { type: 'inertia', velocity: 10, deceleration: 0.2 }
            },
            path: {
              points: [
                { x: 0, y: 0 },
                { x: 80, y: 20 }
              ],
              autoRotate: true
            }
          }
        ],
        preset: { id: 'user-team-enter', version: 3, parameters: {} }
      }
      hostStore.graph.updateNode(instance.id, {
        motion: cloneMotionSpec(personal),
        overrides: { ...instance.overrides, motion: cloneMotionSpec(personal) }
      })
      hostSync.syncNodeToYjs(component.id)
      hostSync.syncNodeToYjs(instance.id)

      const peerInstance = getNodeOrThrow(peerStore.graph, instance.id)
      expect(peerInstance.motion).toEqual(personal)
      expect(peerInstance.motion).not.toBe(personal)
      expect(peerInstance.overrides.motion).toEqual(personal)
      expect(peerInstance.overrides.motion).not.toBe(peerInstance.motion)

      const changed = cloneMotionSpec(personal)
      changed.preset = { id: 'user-team-enter', version: 4, parameters: {} }
      changed.tracks[0].timing.durationMs = 640
      peerStore.graph.updateNode(instance.id, {
        motion: cloneMotionSpec(changed),
        overrides: { ...peerInstance.overrides, motion: cloneMotionSpec(changed) }
      })
      peerSync.syncNodeToYjs(instance.id)

      const hostInstance = getNodeOrThrow(hostStore.graph, instance.id)
      expect(hostInstance.motion).toEqual(changed)
      expect(hostInstance.overrides.motion).toEqual(changed)
      expect(hostInstance.overrides.motion).not.toBe(hostInstance.motion)
    })
  })

  test('MotionSpec v3 migrates stable keyframe ids and syncs outside the opaque node map', async () => {
    await withSyncedStores(({ hostStore, peerStore, hostSync, hostNodes, hostMotions }) => {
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

      const hostMotion = getNodeOrThrow(hostStore.graph, rect.id).motion
      const peerMotion = getNodeOrThrow(peerStore.graph, rect.id).motion
      expect(hostMotion?.version).toBe(3)
      expect(hostMotion?.tracks[0].keyframes.every(({ id }) => Boolean(id))).toBe(true)
      expect(peerMotion).toEqual(hostMotion)
      expect(hostNodes.get(rect.id)?.has('motion')).toBe(false)
      expect(hostMotions.get(rect.id)?.get('tracks')).toBeInstanceOf(Y.Map)
    })
  })

  test('inherited P2 instance fields never become a stale collaborative second source', async () => {
    await withSyncedStores(
      ({ hostStore, peerStore, hostSync, peerSync, hostNodes, hostMotions, peerMotions }) => {
        const page = firstPage(hostStore.graph)
        hostSync.syncAllNodesToYjs()
        const initialMotion = v3Motion('master-initial', 24)
        const component = hostStore.graph.createNode('COMPONENT', page.id, {
          name: 'P2 collaboration master',
          motion: initialMotion,
          motionScene: motionScene(page.id, 'master-initial'),
          motionDrivers: motionDrivers(page.id, 'master-initial'),
          prototype: prototype(page.id),
          transitionKey: 'master-initial',
          generatedEffect: generatedEffect('noise')
        })
        const instance = expectDefined(
          hostStore.graph.createInstance(component.id, page.id),
          'inherited instance'
        )
        hostSync.syncNodeToYjs(component.id)
        hostSync.syncNodeToYjs(instance.id)

        const yinstance = expectDefined(hostNodes.get(instance.id), 'instance Y.Map')
        for (const field of [
          'motion',
          'motionScene',
          'motionDrivers',
          'prototype',
          'transitionKey',
          'generatedEffect'
        ]) {
          expect(yinstance.has(field)).toBe(false)
        }
        expect(hostMotions.has(instance.id)).toBe(false)
        expect(peerMotions.has(instance.id)).toBe(false)

        const updatedMotion = v3Motion('master-updated', 96)
        hostStore.graph.updateNode(component.id, {
          motion: updatedMotion,
          transitionKey: 'master-updated'
        })
        hostStore.graph.clearNodeFields(component.id, [
          'motionScene',
          'motionDrivers',
          'prototype',
          'generatedEffect'
        ])
        hostStore.graph.syncInstances(component.id)
        hostSync.syncNodeToYjs(component.id)

        const peerInstance = getNodeOrThrow(peerStore.graph, instance.id)
        peerStore.graph.updateNode(instance.id, { name: 'Unrelated remote rename' })
        peerSync.syncNodeToYjs(instance.id)

        const hostInstance = getNodeOrThrow(hostStore.graph, instance.id)
        expect(hostInstance.name).toBe('Unrelated remote rename')
        expect(hostInstance.motion).toEqual(updatedMotion)
        expect(hostInstance.transitionKey).toBe('master-updated')
        expect(hostInstance.motionScene).toBeUndefined()
        expect(hostInstance.motionDrivers).toBeUndefined()
        expect(hostInstance.prototype).toBeUndefined()
        expect(hostInstance.generatedEffect).toBeUndefined()
        expect(peerInstance.overrides).toEqual({})
        expect(hostMotions.has(instance.id)).toBe(false)
        expect(peerMotions.has(instance.id)).toBe(false)
        for (const field of [
          'motion',
          'motionScene',
          'motionDrivers',
          'prototype',
          'transitionKey',
          'generatedEffect'
        ]) {
          expect(yinstance.has(field)).toBe(false)
        }
      }
    )
  })

  test('explicit instance Motion and generated-effect overrides remain independent concurrently', async () => {
    await withSyncedStores(
      ({ hostStore, peerStore, hostSync, peerSync, hostNodes, hostMotions }) => {
        const page = firstPage(hostStore.graph)
        hostSync.syncAllNodesToYjs()
        const component = hostStore.graph.createNode('COMPONENT', page.id, {
          name: 'Explicit P2 master',
          motion: v3Motion('master', 16),
          generatedEffect: generatedEffect('noise')
        })
        const instance = expectDefined(
          hostStore.graph.createInstance(component.id, page.id),
          'explicit instance'
        )
        const customMotion = v3Motion('custom', 48)
        const customEffect = generatedEffect('shimmer')
        hostStore.graph.updateNode(instance.id, {
          motion: cloneMotionSpec(customMotion),
          generatedEffect: structuredClone(customEffect),
          overrides: {
            ...instance.overrides,
            motion: cloneMotionSpec(customMotion),
            generatedEffect: structuredClone(customEffect)
          }
        })
        hostSync.syncNodeToYjs(component.id)
        hostSync.syncNodeToYjs(instance.id)

        hostStore.graph.updateNode(component.id, { motion: v3Motion('master-updated', 120) })
        hostStore.graph.clearNodeFields(component.id, ['generatedEffect'])
        hostStore.graph.syncInstances(component.id)
        hostSync.syncNodeToYjs(component.id)

        const peerInstance = getNodeOrThrow(peerStore.graph, instance.id)
        const peerMotion = v3Motion('custom-peer', 72)
        const peerEffect = generatedEffect('particles')
        peerStore.graph.updateNode(instance.id, {
          name: 'Concurrent explicit edit',
          motion: cloneMotionSpec(peerMotion),
          generatedEffect: structuredClone(peerEffect),
          overrides: {
            ...peerInstance.overrides,
            motion: cloneMotionSpec(peerMotion),
            generatedEffect: structuredClone(peerEffect)
          }
        })
        peerSync.syncNodeToYjs(instance.id)

        const hostInstance = getNodeOrThrow(hostStore.graph, instance.id)
        expect(hostInstance.motion).toEqual(peerMotion)
        expect(hostInstance.generatedEffect).toEqual(peerEffect)
        expect(hostInstance.overrides.motion).toEqual(peerMotion)
        expect(hostInstance.overrides.generatedEffect).toEqual(peerEffect)
        expect(hostMotions.has(instance.id)).toBe(true)
        expect(hostNodes.get(instance.id)?.has('motion')).toBe(false)
        expect(hostNodes.get(instance.id)?.has('generatedEffect')).toBe(true)
      }
    )
  })
})
