import { beforeAll, describe, expect, spyOn, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io'
import {
  decodeFigmaMotionSharedEnvelope,
  FIGMA_MOTION_SHARED_KEY,
  FIGMA_MOTION_SHARED_NAMESPACE,
  parseFigBuffer
} from '@open-pencil/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import type { PluginDataEntry } from '@open-pencil/scene-graph'
import {
  OPEN_PENCIL_PLUGIN_ID,
  OPEN_PENCIL_PLUGIN_DATA
} from '@open-pencil/scene-graph/plugin-data'
import { uint8ArrayToArrayBuffer } from '@open-pencil/test-support/paths'

import {
  LOWCODE_MOTION_KEY,
  LOWCODE_MOTION_SCENE_KEY
} from '#core/kiwi/fig/node-change/lowcode/plugin-data'

import { findNode, userPresetMotion, validMotion } from './fixture'

describe('Motion pluginData in ordinary saves', () => {
  beforeAll(async () => {
    await initCodec()
  })

  test('preserves malformed and future scene choreography inertly across ordinary saves', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const future: PluginDataEntry = {
      pluginId: OPEN_PENCIL_PLUGIN_ID,
      key: LOWCODE_MOTION_SCENE_KEY,
      value: JSON.stringify({ version: 2, id: 'futureScene', sequences: [] })
    }
    const node = graph.createNode('FRAME', page.id, {
      name: 'Future scene choreography',
      pluginData: [future]
    })

    const g1 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(graph)))
    const g1Node = findNode(g1, node.name)
    expect(g1Node.motionScene).toBeUndefined()
    expect(g1Node.pluginData).toContainEqual(future)

    const g2 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(g1)))
    const g2Node = findNode(g2, node.name)
    expect(g2Node.motionScene).toBeUndefined()
    expect(g2Node.pluginData).toContainEqual(future)
  })

  test('exports exactly one Figma-readable shared Motion mirror', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const motion = userPresetMotion()
    const node = graph.createNode('RECTANGLE', page.id, {
      name: 'Shared Motion mirror',
      width: 120,
      height: 80,
      motion
    })

    const bytes = await exportFigFile(graph)
    const decoded = parseFigBuffer(uint8ArrayToArrayBuffer(bytes))
    const exported = decoded.nodeChanges.find((candidate) => candidate.name === node.name)
    const shared = (exported?.pluginData ?? []).filter(
      (entry) =>
        entry.pluginID === FIGMA_MOTION_SHARED_NAMESPACE &&
        entry.key === `${FIGMA_MOTION_SHARED_NAMESPACE}/${FIGMA_MOTION_SHARED_KEY}`
    )

    expect(shared).toHaveLength(1)
    expect(decodeFigmaMotionSharedEnvelope(shared[0].value)).toEqual({
      ok: true,
      value: { schema: 'openpencil.motion', version: 1, motion }
    })
  })

  test('ordinary save keeps malformed motion pluginData without executing it', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const malformed: PluginDataEntry = {
      pluginId: OPEN_PENCIL_PLUGIN_ID,
      key: LOWCODE_MOTION_KEY,
      value: JSON.stringify({ version: 99, tracks: [] })
    }
    const node = graph.createNode('RECTANGLE', page.id, {
      name: 'Future motion node',
      width: 120,
      height: 80,
      pluginData: [malformed]
    })

    const g1 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(graph)))
    const g1Node = findNode(g1, node.name)
    expect(g1Node.motion).toBeUndefined()
    expect(g1Node.pluginData).toContainEqual(malformed)

    const g2 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(g1)))
    const g2Node = findNode(g2, node.name)
    expect(g2Node.motion).toBeUndefined()
    expect(g2Node.pluginData).toContainEqual(malformed)
  })

  test('DOCUMENT and CANVAS preserve inert motion pluginData without structured lowcode', async () => {
    const graph = new SceneGraph()
    const root = graph.getNode(graph.rootId)
    const page = graph.getPages()[0]
    if (!root) throw new Error('Expected document root')

    const documentMalformed: PluginDataEntry = {
      pluginId: OPEN_PENCIL_PLUGIN_ID,
      key: LOWCODE_MOTION_KEY,
      value: JSON.stringify({ version: 1, tracks: 'malformed' })
    }
    const canvasFuture: PluginDataEntry = {
      pluginId: OPEN_PENCIL_PLUGIN_ID,
      key: LOWCODE_MOTION_KEY,
      value: JSON.stringify({ version: 99, tracks: [], scope: 'canvas' })
    }
    root.pluginData = [documentMalformed]
    page.pluginData = [canvasFuture]

    const g1 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(graph)))
    const g1Root = g1.getNode(g1.rootId)
    const g1Page = g1.getPages()[0]
    expect(g1Root?.motion).toBeUndefined()
    expect(
      g1Root?.pluginData?.filter(
        (entry) =>
          entry.pluginId !== OPEN_PENCIL_PLUGIN_ID ||
          entry.key !== OPEN_PENCIL_PLUGIN_DATA.documentId.key
      )
    ).toEqual([documentMalformed])
    expect(g1Page.motion).toBeUndefined()
    expect(g1Page.pluginData).toEqual([canvasFuture])

    const g2 = await parseFigFile(uint8ArrayToArrayBuffer(await exportFigFile(g1)))
    const g2Root = g2.getNode(g2.rootId)
    const g2Page = g2.getPages()[0]
    expect(g2Root?.motion).toBeUndefined()
    expect(
      g2Root?.pluginData?.filter(
        (entry) =>
          entry.pluginId !== OPEN_PENCIL_PLUGIN_ID ||
          entry.key !== OPEN_PENCIL_PLUGIN_DATA.documentId.key
      )
    ).toEqual([documentMalformed])
    expect(g2Page.motion).toBeUndefined()
    expect(g2Page.pluginData).toEqual([canvasFuture])
  })

  test('inert raw motion wins deterministically over conflicting structured motion', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const graph = new SceneGraph()
      const page = graph.getPages()[0]
      const future: PluginDataEntry = {
        pluginId: OPEN_PENCIL_PLUGIN_ID,
        key: LOWCODE_MOTION_KEY,
        value: JSON.stringify({ version: 99, tracks: [] })
      }
      const node = graph.createNode('RECTANGLE', page.id, {
        name: 'Conflicting motion node',
        width: 120,
        height: 80,
        motion: validMotion(),
        pluginData: [future]
      })

      const bytes = await exportFigFile(graph)
      const decoded = parseFigBuffer(uint8ArrayToArrayBuffer(bytes))
      const exported = decoded.nodeChanges.find((candidate) => candidate.name === node.name)
      const canonicalMotionEntries = (exported?.pluginData ?? []).filter(
        (entry) => entry.pluginID === OPEN_PENCIL_PLUGIN_ID && entry.key === LOWCODE_MOTION_KEY
      )
      expect(canonicalMotionEntries).toEqual([
        {
          pluginID: future.pluginId,
          key: future.key,
          value: future.value
        }
      ])

      const imported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
      const importedNode = findNode(imported, node.name)
      expect(importedNode.motion).toBeUndefined()
      expect(importedNode.pluginData).toContainEqual(future)
      expect(warn).toHaveBeenCalledWith(
        '[lowcode] structured motion conflicts with inert private motion data; preserving the raw payload and suppressing the structured value'
      )
    } finally {
      warn.mockRestore()
    }
  })
})
