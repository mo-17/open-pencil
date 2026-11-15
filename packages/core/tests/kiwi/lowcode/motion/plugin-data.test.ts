import { beforeAll, describe, expect, spyOn, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io'
import {
  decodeFigmaMotionSharedEnvelope,
  decodeFigmaMotionSharedPayload,
  encodeFigmaMotionSharedEnvelope,
  FIGMA_MOTION_SHARED_KEY,
  FIGMA_MOTION_SHARED_NAMESPACE,
  parseFigBuffer
} from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import type { PluginDataEntry } from '@open-pencil/scene-graph'
import { OPEN_PENCIL_PLUGIN_ID } from '@open-pencil/scene-graph/plugin-data'
import { advancedMotionSpec } from '@open-pencil/test-support/motion/v3-advanced'
import { uint8ArrayToArrayBuffer } from '@open-pencil/test-support/paths'

import {
  extractLowcodeAndPluginData,
  LOWCODE_MOTION_KEY,
  LOWCODE_MOTION_SCENE_KEY,
  serializeLowcodeFields
} from '#core/kiwi/fig/node-change/lowcode/plugin-data'

import {
  makeNode,
  validMotion,
  motionEntry,
  validMotionScene,
  motionSceneEntry,
  sharedMotionEntry,
  archivedSharedValues,
  findNode,
  userPresetMotion
} from './plugin-data/fixture'

describe('MotionSpec pluginData persistence', () => {
  beforeAll(async () => {
    await initCodec()
  })

  test('omits lowcode/motion when a node has no motion', () => {
    expect(serializeLowcodeFields(makeNode())).toEqual([])
  })

  test('serializes and strictly extracts a valid MotionSpec', () => {
    const motion = validMotion()
    const entries = serializeLowcodeFields(makeNode({ motion }))
    expect(entries).toEqual([
      {
        pluginId: OPEN_PENCIL_PLUGIN_ID,
        key: LOWCODE_MOTION_KEY,
        value: JSON.stringify(motion)
      },
      {
        pluginId: FIGMA_MOTION_SHARED_NAMESPACE,
        key: `${FIGMA_MOTION_SHARED_NAMESPACE}/${FIGMA_MOTION_SHARED_KEY}`,
        value: encodeFigmaMotionSharedEnvelope(motion)
      }
    ])

    const extracted = extractLowcodeAndPluginData({
      pluginData: [motionEntry(entries[0].value)]
    } as Pick<NodeChange, 'pluginData'>)
    expect(extracted.motion).toEqual(motion)
    expect(extracted.motion).not.toBe(motion)
    expect(extracted.pluginData).toEqual([])
  })

  test('serializes and strictly extracts a valid MotionSceneSpec independently', () => {
    const motionScene = validMotionScene()
    const entries = serializeLowcodeFields(makeNode({ motionScene }))
    expect(entries).toEqual([
      {
        pluginId: OPEN_PENCIL_PLUGIN_ID,
        key: LOWCODE_MOTION_SCENE_KEY,
        value: JSON.stringify(motionScene)
      }
    ])

    const extracted = extractLowcodeAndPluginData({
      pluginData: [motionSceneEntry(entries[0].value)]
    } as Pick<NodeChange, 'pluginData'>)
    expect(extracted.motionScene).toEqual(motionScene)
    expect(extracted.motionScene).not.toBe(motionScene)
    expect(extracted.pluginData).toEqual([])
  })

  test('keeps malformed scenes inert without blocking an independent shared Motion mirror', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const motion = validMotion()
      const malformedScene = motionSceneEntry('{not json')
      const extracted = extractLowcodeAndPluginData({
        pluginData: [malformedScene, sharedMotionEntry(encodeFigmaMotionSharedEnvelope(motion))]
      } as Pick<NodeChange, 'pluginData'>)

      expect(extracted.motion).toEqual(motion)
      expect(extracted.motionScene).toBeUndefined()
      expect(extracted.pluginData).toContainEqual({
        pluginId: malformedScene.pluginID,
        key: malformedScene.key,
        value: malformedScene.value
      })
    } finally {
      warn.mockRestore()
    }
  })

  test('imports a strict shared Motion mirror when private canonical data is absent', () => {
    const motion = validMotion()
    const extracted = extractLowcodeAndPluginData({
      pluginData: [sharedMotionEntry(encodeFigmaMotionSharedEnvelope(motion))]
    } as Pick<NodeChange, 'pluginData'>)

    expect(extracted.motion).toEqual(motion)
    expect(extracted.pluginData).toEqual([])
  })

  test('removes a matching shared mirror and preserves conflicting mirrors inertly', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const motion = validMotion()
      const matching = extractLowcodeAndPluginData({
        pluginData: [
          motionEntry(JSON.stringify(motion)),
          sharedMotionEntry(encodeFigmaMotionSharedEnvelope(motion))
        ]
      } as Pick<NodeChange, 'pluginData'>)
      expect(matching.motion).toEqual(motion)
      expect(matching.pluginData).toEqual([])

      const other = validMotion()
      other.tracks[0].timing.durationMs += 1
      const shared = sharedMotionEntry(encodeFigmaMotionSharedEnvelope(other))
      const conflicting = extractLowcodeAndPluginData({
        pluginData: [motionEntry(JSON.stringify(motion)), shared]
      } as Pick<NodeChange, 'pluginData'>)
      expect(conflicting.motion).toEqual(motion)
      expect(archivedSharedValues(conflicting.pluginData)).toContain(shared.value)
    } finally {
      warn.mockRestore()
    }
  })

  test('keeps the private canonical MotionSpec when an inert shared mirror conflicts', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const canonical = validMotion()
      const conflicting = validMotion()
      conflicting.tracks[0].timing.durationMs += 1
      const rawShared: PluginDataEntry = {
        pluginId: FIGMA_MOTION_SHARED_NAMESPACE,
        key: `${FIGMA_MOTION_SHARED_NAMESPACE}/${FIGMA_MOTION_SHARED_KEY}`,
        value: encodeFigmaMotionSharedEnvelope(conflicting)
      }
      const graph = new SceneGraph()
      const page = graph.getPages()[0]
      const node = graph.createNode('RECTANGLE', page.id, {
        name: 'Conflicting shared motion mirror',
        motion: canonical,
        pluginData: [rawShared]
      })

      const firstBytes = await exportFigFile(graph)
      const raw = parseFigBuffer(uint8ArrayToArrayBuffer(firstBytes))
      const exported = raw.nodeChanges.find((candidate) => candidate.name === node.name)
      const activeShared = (exported?.pluginData ?? []).filter(
        (entry) =>
          entry.pluginID === FIGMA_MOTION_SHARED_NAMESPACE &&
          entry.key === `${FIGMA_MOTION_SHARED_NAMESPACE}/${FIGMA_MOTION_SHARED_KEY}`
      )
      expect(activeShared).toHaveLength(1)
      expect(decodeFigmaMotionSharedEnvelope(activeShared[0].value)).toEqual({
        ok: true,
        value: { schema: 'openpencil.motion', version: 1, motion: canonical }
      })
      const first = await parseFigFile(uint8ArrayToArrayBuffer(firstBytes))
      const firstNode = findNode(first, node.name)
      expect(firstNode.motion).toEqual(canonical)
      expect(archivedSharedValues(firstNode.pluginData)).toContain(rawShared.value)

      const second = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(first)))
      const secondNode = findNode(second, node.name)
      expect(secondNode.motion).toEqual(canonical)
      expect(archivedSharedValues(secondNode.pluginData)).toContain(rawShared.value)
      expect(warn).toHaveBeenCalledWith(
        '[lowcode] structured motion conflicts with an active shared mirror; archiving the raw payload and replacing the active mirror with the private canonical value'
      )
    } finally {
      warn.mockRestore()
    }
  })

  test('does not resurrect a conflicting shared mirror after Motion is explicitly cleared', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const canonical = validMotion()
      const conflicting = validMotion()
      conflicting.tracks[0].timing.durationMs += 320
      const rawShared: PluginDataEntry = {
        pluginId: FIGMA_MOTION_SHARED_NAMESPACE,
        key: `${FIGMA_MOTION_SHARED_NAMESPACE}/${FIGMA_MOTION_SHARED_KEY}`,
        value: encodeFigmaMotionSharedEnvelope(conflicting)
      }
      const graph = new SceneGraph()
      const page = graph.getPages()[0]
      const source = graph.createNode('RECTANGLE', page.id, {
        name: 'Cleared shared conflict',
        motion: canonical,
        pluginData: [rawShared]
      })

      graph.clearNodeFields(source.id, ['motion'])
      const clearedBytes = await exportFigFile(graph)
      const decoded = parseFigBuffer(uint8ArrayToArrayBuffer(clearedBytes))
      const exported = decoded.nodeChanges.find((candidate) => candidate.name === source.name)
      const activeShared = (exported?.pluginData ?? []).filter(
        (entry) =>
          entry.pluginID === FIGMA_MOTION_SHARED_NAMESPACE &&
          entry.key === `${FIGMA_MOTION_SHARED_NAMESPACE}/${FIGMA_MOTION_SHARED_KEY}`
      )
      expect(activeShared).toHaveLength(1)
      expect(decodeFigmaMotionSharedPayload(activeShared[0].value)).toEqual({
        ok: true,
        value: {
          kind: 'cleared',
          value: { schema: 'openpencil.motion', version: 1, cleared: true }
        }
      })

      const reopened = await parseFigFile(uint8ArrayToArrayBuffer(clearedBytes))
      const reopenedNode = findNode(reopened, source.name)
      expect(reopenedNode.motion).toBeUndefined()
      expect(archivedSharedValues(reopenedNode.pluginData)).toContain(rawShared.value)

      const resavedBytes = await exportFigFile(reopened)
      expect(resavedBytes).toEqual(clearedBytes)
      const resavedRaw = parseFigBuffer(uint8ArrayToArrayBuffer(resavedBytes))
      const resaved = resavedRaw.nodeChanges.find((candidate) => candidate.name === source.name)
      const resavedShared = (resaved?.pluginData ?? []).filter(
        (entry) =>
          entry.pluginID === FIGMA_MOTION_SHARED_NAMESPACE &&
          entry.key === `${FIGMA_MOTION_SHARED_NAMESPACE}/${FIGMA_MOTION_SHARED_KEY}`
      )
      // An unchanged imported archive retains its inert clear marker byte-for-byte.
      expect(resavedShared).toHaveLength(1)
      expect(decodeFigmaMotionSharedPayload(resavedShared[0].value)).toEqual(
        decodeFigmaMotionSharedPayload(activeShared[0].value)
      )
      const reopenedAgain = await parseFigFile(uint8ArrayToArrayBuffer(resavedBytes))
      expect(findNode(reopenedAgain, source.name).motion).toBeUndefined()
    } finally {
      warn.mockRestore()
    }
  })

  test('preserves malformed and future-version motion entries as inert pluginData', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const malformed = motionEntry('{not json')
      const malformedResult = extractLowcodeAndPluginData({
        pluginData: [malformed]
      } as Pick<NodeChange, 'pluginData'>)
      expect(malformedResult.motion).toBeUndefined()
      expect(malformedResult.pluginData).toEqual([
        { pluginId: malformed.pluginID, key: malformed.key, value: malformed.value }
      ])

      const future = motionEntry(JSON.stringify({ version: 99, tracks: [] }))
      const futureResult = extractLowcodeAndPluginData({
        pluginData: [future]
      } as Pick<NodeChange, 'pluginData'>)
      expect(futureResult.motion).toBeUndefined()
      expect(futureResult.pluginData).toEqual([
        { pluginId: future.pluginID, key: future.key, value: future.value }
      ])
    } finally {
      warn.mockRestore()
    }
  })

  test('keeps foreign pluginData beside a structured motion entry', () => {
    const motion = validMotion()
    const foreign = { pluginID: 'foreign-plugin', key: 'animation-hint', value: 'keep-me' }
    const extracted = extractLowcodeAndPluginData({
      pluginData: [foreign, motionEntry(JSON.stringify(motion))]
    } as Pick<NodeChange, 'pluginData'>)

    expect(extracted.motion).toEqual(motion)
    expect(extracted.pluginData).toEqual([
      { pluginId: foreign.pluginID, key: foreign.key, value: foreign.value }
    ])
  })

  test('preserves valid motion and foreign data through G0 to G1 to G2', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const node = graph.createNode('RECTANGLE', page.id, {
      name: 'Motion roundtrip node',
      width: 120,
      height: 80,
      motion: userPresetMotion(),
      pluginData: [{ pluginId: 'foreign-plugin', key: 'keep', value: 'yes' }]
    })
    const expected = node.motion
    expect(expected?.preset).toEqual({ id: 'user-card-enter', version: 3, parameters: {} })

    const g1 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(graph)))
    const g1Node = findNode(g1, node.name)
    expect(g1Node.motion).toEqual(expected)
    expect(g1Node.pluginData).toContainEqual({
      pluginId: 'foreign-plugin',
      key: 'keep',
      value: 'yes'
    })

    const g2 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(g1)))
    const g2Node = findNode(g2, node.name)
    expect(g2Node.motion).toEqual(expected)
    expect(g2Node.motion).toEqual(g1Node.motion)
    expect(g2Node.pluginData).toContainEqual({
      pluginId: 'foreign-plugin',
      key: 'keep',
      value: 'yes'
    })
  })

  test('preserves every MotionSpec v3 structured channel through G0 to G1 to G2', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const expected = advancedMotionSpec()
    const node = graph.createNode('RECTANGLE', page.id, {
      name: 'Structured Motion roundtrip node',
      width: 120,
      height: 80,
      motion: expected
    })

    const g1 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(graph)))
    const g1Node = findNode(g1, node.name)
    expect(g1Node.motion).toEqual(expected)
    expect(g1Node.motion).not.toBe(expected)

    const g2 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(g1)))
    const g2Node = findNode(g2, node.name)
    expect(g2Node.motion).toEqual(expected)
    expect(g2Node.motion).toEqual(g1Node.motion)
  })

  test('preserves scene choreography through G0 to G1 to G2', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const target = graph.createNode('RECTANGLE', page.id, {
      name: 'Scene target',
      motion: validMotion()
    })
    const owner = graph.createNode('FRAME', page.id, {
      name: 'Scene choreography owner',
      motionScene: validMotionScene(target.id)
    })
    const g1 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(graph)))
    const g1Owner = findNode(g1, owner.name)
    const g1Target = findNode(g1, target.name)
    expect(g1Owner.motionScene).toEqual(validMotionScene(g1Target.id))
    expect(g1Owner.source.editedFields).toEqual([])

    const g2 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(g1)))
    const g2Owner = findNode(g2, owner.name)
    const g2Target = findNode(g2, target.name)
    expect(g2Owner.motionScene).toEqual(validMotionScene(g2Target.id))
    expect(g2Owner.source.editedFields).toEqual([])
  })
})
