import { beforeAll, describe, expect, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io'
import { effectiveFigmaRawNodeFields } from '@open-pencil/fig'
import { FIGMA_OPAQUE_NODE_TYPES } from '@open-pencil/fig/node-change'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import type { NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { SceneGraph } from '@open-pencil/scene-graph'
import { uint8ArrayToArrayBuffer } from '@open-pencil/test-support/paths'

import { importNodeChanges } from '#core/kiwi/fig/import'

import { decodeExport, metadataRecord, savedGuidOf } from './fixture'

describe('fig roundtrip opaque records and saved GUIDs', () => {
  beforeAll(async () => {
    await initCodec()
  })

  test('preserves opaque Figma node types and structural field presence through G0 to G1 to G2', async () => {
    const opaqueTypes = FIGMA_OPAQUE_NODE_TYPES
    const documentGuid = { sessionID: 0, localID: 0 }
    const canvasGuid = { sessionID: 0, localID: 1 }
    const graph = importNodeChanges(
      [
        {
          guid: documentGuid,
          phase: 'CREATED',
          type: 'DOCUMENT',
          name: 'Document'
        },
        {
          guid: canvasGuid,
          parentIndex: { guid: documentGuid, position: 'a' },
          phase: 'CREATED',
          type: 'CANVAS',
          name: 'Opaque node page'
        },
        ...opaqueTypes.map((type, index): NodeChange => ({
          guid: { sessionID: 8, localID: 300 + index },
          parentIndex: {
            guid: canvasGuid,
            position: String.fromCharCode(97 + index)
          },
          phase: 'CREATED',
          type
        })),
        {
          guid: { sessionID: 8, localID: 399 },
          parentIndex: { guid: canvasGuid, position: 'z' },
          phase: 'CREATED',
          type: 'MEDIA',
          name: 'Explicit media',
          visible: false,
          opacity: 0.5,
          size: { x: 80, y: 40 },
          transform: { m00: 1, m01: 0, m02: 12, m10: 0, m11: 1, m12: 24 },
          frameMaskDisabled: false
        }
      ],
      []
    )

    const expectOpaqueNodes = (decoded: ReturnType<typeof decodeExport>) => {
      for (const [index, type] of opaqueTypes.entries()) {
        const exported = decoded.nodeChanges.find(
          (nodeChange) => nodeChange.guid && guidToString(nodeChange.guid) === `8:${300 + index}`
        )
        expect(exported?.type).toBe(type)
        if (!exported) throw new Error(`Expected exported ${type}`)
        for (const field of [
          'name',
          'visible',
          'opacity',
          'size',
          'transform',
          'frameMaskDisabled'
        ]) {
          expect(field in exported).toBe(false)
        }
      }

      const explicitMedia = decoded.nodeChanges.find(
        (nodeChange) => nodeChange.guid && guidToString(nodeChange.guid) === '8:399'
      )
      expect(explicitMedia).toMatchObject({
        type: 'MEDIA',
        name: 'Explicit media',
        visible: false,
        opacity: 0.5,
        size: { x: 80, y: 40 },
        transform: { m00: 1, m01: 0, m02: 12, m10: 0, m11: 1, m12: 24 },
        frameMaskDisabled: false
      })
    }

    const g1Bytes = await exportFigFile(graph)
    expectOpaqueNodes(decodeExport(g1Bytes))

    const g2Graph = await parseFigFile(uint8ArrayToArrayBuffer(g1Bytes))
    expectOpaqueNodes(decodeExport(await exportFigFile(g2Graph)))
  })

  test('preserves unrelated raw metadata when visual fields are edited', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const frame = graph.createNode('FRAME', page.id, {
      name: 'Edited metadata frame'
    })
    frame.source.format = 'fig'
    frame.source.id = '4:506'
    frame.source.fig.rawNodeFields.fillPaints = [{ type: 'SOLID' }]
    frame.source.fig.rawNodeFields.layoutGrids = [{ type: 'MIN', axis: 'X', visible: true }]
    frame.source.fig.rawNodeFields.exportSettings = [{ suffix: '@2x' }]
    frame.source.fig.rawNodeFields.prototypeInteractions = [{ trigger: 'ON_CLICK' }]

    graph.updateNode(frame.id, {
      fills: [
        {
          type: 'SOLID',
          color: { r: 0.2, g: 0.4, b: 0.8, a: 1 },
          opacity: 1,
          visible: true
        }
      ]
    })

    expect(effectiveFigmaRawNodeFields(frame)).toEqual({
      layoutGrids: [{ type: 'MIN', axis: 'X', visible: true }],
      exportSettings: [{ suffix: '@2x' }],
      prototypeInteractions: [{ trigger: 'ON_CLICK' }]
    })
    expect(frame.source.fig.rawNodeFields.fillPaints).toEqual([{ type: 'SOLID' }])
  })

  test('preserves imported unsupported effect payloads for round-trip', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const rect = graph.createNode('RECTANGLE', page.id, {
      name: 'Noise effect metadata',
      effects: [
        {
          type: 'DROP_SHADOW',
          color: { r: 0, g: 0, b: 0, a: 0.25 },
          offset: { x: 0, y: 2 },
          radius: 4,
          spread: 0,
          visible: true
        }
      ]
    })
    rect.source.format = 'fig'
    rect.source.id = '4:503'
    rect.source.fig.rawNodeFields.effects = [
      {
        type: 'NOISE',
        visible: true,
        offset: { x: 0, y: 0 },
        radius: 0,
        spread: 0,
        noiseSize: { x: 0.5, y: 0.5 },
        noiseType: 'MONOTONE',
        color: { r: 0, g: 0, b: 0, a: 1 },
        density: 0.4
      }
    ]

    const decoded = decodeExport(await exportFigFile(graph))
    const exported = decoded.nodeChanges.find(
      (nodeChange) => nodeChange.guid && guidToString(nodeChange.guid) === '4:503'
    )

    const effect = metadataRecord(exported?.effects?.[0])
    expect(effect.type).toBe('NOISE')
    expect(effect.noiseType).toBe('MONOTONE')
    expect(effect.noiseSize).toEqual({ x: 0.5, y: 0.5 })
    expect(effect.density).toBeCloseTo(0.4)
  })

  test('ignores raw unsupported effects when normalized effects are edited', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const rect = graph.createNode('RECTANGLE', page.id, {
      name: 'Edited effect metadata'
    })
    rect.source.format = 'fig'
    rect.source.id = '4:504'
    rect.source.fig.rawNodeFields.effects = [
      {
        type: 'NOISE',
        visible: true,
        offset: { x: 0, y: 0 },
        radius: 0,
        spread: 0,
        noiseSize: { x: 0.5, y: 0.5 },
        noiseType: 'MONOTONE',
        color: { r: 0, g: 0, b: 0, a: 1 },
        density: 0.4
      }
    ]

    graph.updateNode(rect.id, {
      effects: [
        {
          type: 'DROP_SHADOW',
          color: { r: 0, g: 0, b: 0, a: 0.2 },
          offset: { x: 0, y: 4 },
          radius: 8,
          spread: 0,
          visible: true
        }
      ]
    })

    expect(effectiveFigmaRawNodeFields(rect).effects).toBeUndefined()
    expect(rect.source.fig.rawNodeFields.effects).toBeDefined()
  })

  test('ignores raw geometry payloads when independent stroke weights are edited', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const rect = graph.createNode('RECTANGLE', page.id, {
      name: 'Independent stroke metadata'
    })
    rect.source.format = 'fig'
    rect.source.id = '4:507'
    rect.source.fig.rawNodeFields.fillGeometry = [{ windingRule: 'NONZERO', commands: [] }]
    rect.source.fig.rawNodeFields.strokeGeometry = [{ windingRule: 'NONZERO', commands: [] }]

    graph.updateNode(rect.id, {
      independentStrokeWeights: true,
      borderTopWeight: 2,
      borderRightWeight: 4,
      borderBottomWeight: 6,
      borderLeftWeight: 8
    })

    expect(effectiveFigmaRawNodeFields(rect)).toEqual({
      fillGeometry: [{ windingRule: 'NONZERO', commands: [] }]
    })
    expect(rect.source.fig.rawNodeFields.strokeGeometry).toBeDefined()
  })

  test('ignores raw font variation payloads when normalized axes are edited', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const text = graph.createNode('TEXT', page.id, {
      name: 'Variable font text',
      text: 'Axis',
      fontVariations: [{ axis: 'wght', value: 400 }]
    })
    text.source.format = 'fig'
    text.source.id = '4:501'
    text.source.fig.rawNodeFields.fontVariations = [{ axisName: 'wght', value: 900 }]

    graph.updateNode(text.id, {
      fontVariations: [{ axis: 'wght', value: 650 }]
    })

    const decoded = decodeExport(await exportFigFile(graph))
    const exported = decoded.nodeChanges.find(
      (nodeChange) => nodeChange.guid && guidToString(nodeChange.guid) === '4:501'
    )

    expect(effectiveFigmaRawNodeFields(text).fontVariations).toBeUndefined()
    expect(text.source.fig.rawNodeFields.fontVariations).toBeDefined()
    expect(exported?.fontVariations).toEqual([
      { axisTag: 0x77676874, axisName: 'wght', value: 650 }
    ])
  })

  test('exports imported raw vector payloads without regenerating vector data', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const rawVectorBlob = new Uint8Array([1, 2, 3, 4, 5])

    const vector = graph.createNode('VECTOR', page.id, {
      name: 'Imported vector',
      vectorNetwork: {
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0 }
        ],
        segments: [
          {
            start: 0,
            end: 1,
            tangentStart: { x: 0, y: 0 },
            tangentEnd: { x: 0, y: 0 }
          }
        ],
        regions: []
      }
    })
    vector.source.format = 'fig'
    vector.source.id = '4:465'
    vector.source.fig.rawNodeFields.vectorData = {
      normalizedSize: { x: 0, y: 0 },
      vectorNetworkBlob: { __openPencilFigmaBlob: rawVectorBlob }
    }

    const decoded = decodeExport(await exportFigFile(graph))
    const exported = decoded.nodeChanges.find(
      (nodeChange) => nodeChange.guid && guidToString(nodeChange.guid) === '4:465'
    )

    expect(metadataRecord(exported?.vectorData).normalizedSize).toEqual({
      x: 0,
      y: 0
    })
    const blobIndex = metadataRecord(exported?.vectorData).vectorNetworkBlob
    expect(typeof blobIndex).toBe('number')
    expect(decoded.blobs[blobIndex as number]).toEqual(rawVectorBlob)
  })

  test('keeps saved GUIDs of reopened nodes when a sibling is inserted before them', async () => {
    const graph = new SceneGraph()
    graph.createNode('FRAME', graph.getPages()[0].id, { name: 'Card' })
    const saved = await exportFigFile(graph)

    const reopened = await parseFigFile(saved.slice().buffer)
    const page = reopened.getPages()[0]
    const inserted = reopened.createNode('RECTANGLE', page.id, { name: 'Inserted' })
    reopened.insertChildAt(inserted.id, page.id, 0)
    const resaved = await exportFigFile(reopened)

    const cardGuid = savedGuidOf(saved, 'Card')
    expect(cardGuid).toBeDefined()
    expect(savedGuidOf(resaved, 'Card')).toBe(cardGuid)
    const insertedGuid = savedGuidOf(resaved, 'Inserted')
    expect(insertedGuid).toBeDefined()
    expect(insertedGuid).not.toBe(cardGuid)
  })

  test('keeps the GUIDs of new layers across saves when a sibling is inserted before them', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('FRAME', page.id, { name: 'Card' })
    const cardGuid = savedGuidOf(await exportFigFile(graph), 'Card')

    const inserted = graph.createNode('RECTANGLE', page.id, { name: 'Inserted' })
    graph.insertChildAt(inserted.id, page.id, 0)
    const resaved = await exportFigFile(graph)

    expect(cardGuid).toBeDefined()
    expect(savedGuidOf(resaved, 'Card')).toBe(cardGuid)
    const insertedGuid = savedGuidOf(resaved, 'Inserted')
    expect(insertedGuid).toBeDefined()
    expect(insertedGuid).not.toBe(cardGuid)
  })

  test('gives an opened layer its saved GUID when a new layer has the same ID', async () => {
    let next = 0
    const graph = new SceneGraph(() => `9:${++next}`)
    const page = graph.getPages()[0]
    const created = graph.createNode('FRAME', page.id, { name: 'Created' })
    const opened = graph.createNode('FRAME', page.id, { name: 'Opened' })
    graph.updateNode(opened.id, {
      source: { ...opened.source, id: created.id }
    })
    const saved = await exportFigFile(graph)

    expect(savedGuidOf(saved, 'Opened')).toBe(created.id)
    expect(savedGuidOf(saved, 'Created')).toBeDefined()
    expect(savedGuidOf(saved, 'Created')).not.toBe(created.id)
  })
})
