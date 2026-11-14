import { beforeAll, expect, test } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'
import { uint8ArrayToArrayBuffer } from '@open-pencil/test-support/paths'
import { deflateSync } from 'fflate'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io'
import { parseFigBuffer } from '@open-pencil/fig'
import { figmaSchema } from '@open-pencil/kiwi/fig'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { guidToString } from '@open-pencil/kiwi/fig/guid'
import { encodeBinarySchema } from '@open-pencil/kiwi/schema-runtime'
import { SceneGraph, type Fill } from '@open-pencil/scene-graph'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import type { GUID } from '@open-pencil/scene-graph/primitives'

beforeAll(initCodec)

function pattern(sourceNodeId: string): Fill {
  return {
    type: 'PATTERN',
    sourceNodeId,
    color: { r: 0.2, g: 0.3, b: 0.4, a: 1 },
    opacity: 0.75,
    visible: true,
    scale: 1.5,
    patternTileType: 'RECTANGULAR',
    patternSpacing: { x: 0.25, y: 0.4 },
    horizontalAlignment: 'CENTER',
    verticalAlignment: 'CENTER'
  }
}

function findRecord(changes: readonly NodeChange[], name: string) {
  return expectDefined(
    changes.find((change) => change.name === name),
    name
  )
}

test('an explicit instance PATTERN override resolves its external source through edited saves and sync', async () => {
  const graph = new SceneGraph(),
    page = expectDefined(graph.getPages()[0]),
    external = graph.createNode('RECTANGLE', page.id, { name: 'External override source' }),
    component = graph.createNode('COMPONENT', page.id, { name: 'Pattern component' }),
    internal = graph.createNode('RECTANGLE', component.id, { name: 'Internal source' })
  graph.createNode('RECTANGLE', component.id, {
    name: 'Pattern artwork',
    fills: [pattern(internal.id)]
  })
  const instance = expectDefined(
      graph.createInstance(component.id, page.id, { name: 'Edited instance' })
    ),
    owner = expectDefined(
      graph.getChildren(instance.id).find((node) => node.name === 'Pattern artwork')
    )
  graph.updateNode(owner.id, {
    fills: [pattern(external.id)],
    strokes: [
      {
        ...pattern(external.id),
        weight: 2,
        align: 'INSIDE',
        cap: 'NONE',
        join: 'MITER',
        dashPattern: []
      }
    ]
  })
  recordInstanceOverride(graph, owner.id, ['fills', 'strokes'])
  let bytes = await exportFigFile(graph)
  for (let cycle = 0; cycle < 2; cycle++) {
    const reopened = await parseFigFile(uint8ArrayToArrayBuffer(bytes)),
      target = expectDefined(
        [...reopened.getAllNodes()].find((node) => node.name === external.name)
      ),
      savedInstance = expectDefined(
        [...reopened.getAllNodes()].find((node) => node.name === instance.name)
      ),
      savedOwner = expectDefined(
        reopened.getChildren(savedInstance.id).find((node) => node.name === owner.name)
      ),
      savedComponent = expectDefined(reopened.getNode(savedInstance.componentId ?? ''))
    expect(savedOwner.fills[0]?.sourceNodeId).toBe(target.id)
    expect(savedOwner.strokes[0]?.sourceNodeId).toBe(target.id)
    const editor = createEditor({ graph: reopened })
    try {
      const sourceOwner = expectDefined(
        reopened.getChildren(savedComponent.id).find((node) => node.name === owner.name)
      )
      reopened.updateNode(sourceOwner.id, { opacity: 0.5 })
      await Promise.resolve()
      expect(savedOwner.fills[0]?.sourceNodeId).toBe(target.id)
      expect(savedOwner.strokes[0]?.sourceNodeId).toBe(target.id)
      reopened.updateNode(target.id, { x: target.x + 1 })
      const edited = await exportFigFile(reopened)
      expect(edited).not.toEqual(bytes)
      bytes = edited
    } finally {
      editor.dispose()
    }
  }
})

async function decode(graph: SceneGraph) {
  const bytes = await exportFigFile(graph)
  return { bytes, changes: parseFigBuffer(uint8ArrayToArrayBuffer(bytes)).nodeChanges }
}

test('encoded canvas background source follows a reassigned reserved GUID and preserves its metadata', async () => {
  const graph = new SceneGraph(),
    page = graph.getPages()[0]
  page.source.id = '41:1'
  page.source.format = 'fig'
  const target = graph.createNode('RECTANGLE', page.id, { name: 'Background source' })
  target.source.id = '0:0'
  target.source.format = 'fig'
  page.source.fig.rawNodeFields.backgroundPaints = [
    {
      type: 'PATTERN',
      sourceNodeId: { sessionID: 0, localID: 0 },
      opacity: 0.75,
      patternTileType: 'RECTANGULAR',
      patternSpacing: { x: 0.25, y: 0.4 }
    }
  ]
  const before = structuredClone([...graph.nodes]),
    result = await decode(graph),
    targetRecord = findRecord(result.changes, target.name),
    pageRecord = findRecord(result.changes, page.name)
  expect(guidToString(expectDefined(targetRecord.guid))).not.toBe('0:0')
  expect(pageRecord.backgroundPaints?.[0]).toMatchObject({
    sourceNodeId: targetRecord.guid,
    opacity: 0.75,
    patternTileType: 'RECTANGULAR'
  })
  expect([...graph.nodes]).toEqual(before)
  const reopened = await parseFigFile(uint8ArrayToArrayBuffer(result.bytes)),
    reopenedTarget = expectDefined(
      Array.from(reopened.getAllNodes()).find((node) => node.name === target.name)
    )
  reopened.updateNode(reopenedTarget.id, { x: reopenedTarget.x + 1 })
  const second = await decode(reopened)
  expect(second.bytes).not.toEqual(result.bytes)
  expect(findRecord(second.changes, page.name).backgroundPaints?.[0]?.sourceNodeId).toEqual(
    findRecord(second.changes, target.name).guid
  )
})

test('an encoded embedded-schema paint and opaque payload survive edited re-encoding', async () => {
  const schema = structuredClone(figmaSchema),
    node = expectDefined(schema.definitions.find((definition) => definition.name === 'NodeChange')),
    paint = expectDefined(schema.definitions.find((definition) => definition.name === 'Paint')),
    fills = expectDefined(node.fields.find((field) => field.name === 'fillPaints'))
  schema.definitions.push(
    { ...paint, name: 'OpaquePaint', fields: structuredClone(paint.fields) },
    { ...node, name: 'OpaquePayload', fields: [{ ...fills, type: 'OpaquePaint' }] }
  )
  node.fields.push(
    { ...fills, name: 'futurePaint', value: 60000, type: 'Paint', isArray: false },
    { ...fills, name: 'opaquePaintMetadata', value: 60001, type: 'OpaquePayload', isArray: false }
  )
  const graph = new SceneGraph(),
    page = graph.getPages()[0]
  graph.figSchemaDeflated = deflateSync(encodeBinarySchema(schema))
  const root = expectDefined(graph.getNode(graph.rootId))
  const target = graph.createNode('RECTANGLE', page.id, { name: 'Embedded source' }),
    owner = graph.createNode('RECTANGLE', page.id, { name: 'Embedded owner' }),
    originalGUID: GUID = { sessionID: 0, localID: 0 }
  target.source.id = '0:0'
  target.source.format = owner.source.format = 'fig'
  owner.source.id = '42:2'
  owner.source.fig.rawNodeFields.futurePaint = { type: 'PATTERN', sourceNodeId: originalGUID }
  owner.source.fig.rawNodeFields.opaquePaintMetadata = {
    fillPaints: [{ type: 'PATTERN', sourceNodeId: originalGUID }]
  }
  for (const container of [root, page]) {
    container.source.fig.rawNodeFields.futurePaint = {
      type: 'PATTERN',
      sourceNodeId: originalGUID
    }
    container.source.fig.rawNodeFields.opaquePaintMetadata = {
      fillPaints: [{ type: 'PATTERN', sourceNodeId: originalGUID }]
    }
  }
  owner.pluginData = [{ pluginId: 'guid-fixture', key: 'binding', value: 'preserve-42:2' }]
  const before = structuredClone([...graph.nodes])
  let previousBytes: Uint8Array | undefined
  for (let cycle = 0, current = graph; cycle < 2; cycle++) {
    if (cycle > 0) {
      // Check passthrough separately; the following edit must exercise the encoder.
      expect((await decode(current)).bytes).toEqual(expectDefined(previousBytes))
      const reopenedTarget = expectDefined(
        Array.from(current.getAllNodes()).find((node) => node.name === target.name)
      )
      current.updateNode(reopenedTarget.id, { x: reopenedTarget.x + 1 })
    }
    const result = await decode(current),
      targetRecord = findRecord(result.changes, target.name),
      ownerRecord = findRecord(result.changes, owner.name) as NodeChange & {
        futurePaint?: { sourceNodeId?: GUID }
        opaquePaintMetadata?: { fillPaints?: Array<{ sourceNodeId?: GUID }> }
      }
    if (previousBytes) expect(result.bytes).not.toEqual(previousBytes)
    expect(ownerRecord.futurePaint?.sourceNodeId).toEqual(targetRecord.guid)
    expect(ownerRecord.opaquePaintMetadata?.fillPaints?.[0]?.sourceNodeId).toEqual(originalGUID)
    for (const type of ['DOCUMENT', 'CANVAS']) {
      const container = expectDefined(
        result.changes.find((change) => change.type === type)
      ) as typeof ownerRecord
      expect(container.futurePaint?.sourceNodeId).toEqual(targetRecord.guid)
      expect(container.opaquePaintMetadata?.fillPaints?.[0]?.sourceNodeId).toEqual(originalGUID)
    }
    expect(ownerRecord.pluginData).toContainEqual({
      pluginID: 'guid-fixture',
      key: 'binding',
      value: 'preserve-42:2'
    })
    current = await parseFigFile(uint8ArrayToArrayBuffer(result.bytes))
    previousBytes = result.bytes
  }
  expect([...graph.nodes]).toEqual(before)
})

test('same local ID in distinct native sessions stays distinct through export and reimport', async () => {
  const graph = new SceneGraph(),
    page = graph.getPages()[0],
    first = graph.createNode('RECTANGLE', page.id, { name: 'Session A' }),
    second = graph.createNode('RECTANGLE', page.id, { name: 'Session B' })
  first.source.id = '43:44'
  second.source.id = '44:44'
  first.source.format = second.source.format = 'fig'
  const owner = graph.createNode('RECTANGLE', page.id, {
    name: 'Session owner',
    fills: [pattern(second.id), pattern(first.id)]
  })
  const before = structuredClone([...graph.nodes]),
    result = await decode(graph),
    record = findRecord(result.changes, owner.name)
  expect(record.fillPaints?.map((paint) => paint.sourceNodeId)).toEqual([
    findRecord(result.changes, second.name).guid,
    findRecord(result.changes, first.name).guid
  ])
  const reopened = await parseFigFile(uint8ArrayToArrayBuffer(result.bytes)),
    reopenedOwner = expectDefined(
      Array.from(reopened.getAllNodes()).find((node) => node.name === owner.name)
    )
  expect(
    reopenedOwner.fills.map((paint) => reopened.getNode(paint.sourceNodeId ?? '')?.name)
  ).toEqual([second.name, first.name])
  expect([...graph.nodes]).toEqual(before)
})

test('copied subtree paints follow copied sources while external sources and original paints stay intact', async () => {
  const graph = new SceneGraph(),
    page = graph.getPages()[0],
    external = graph.createNode('RECTANGLE', page.id, { name: 'External tile' }),
    root = graph.createNode('FRAME', page.id, { name: 'Original group' }),
    tile = graph.createNode('RECTANGLE', root.id, { name: 'Internal tile' }),
    owner = graph.createNode('RECTANGLE', root.id, {
      name: 'Pattern owner',
      fills: [pattern(tile.id), pattern(external.id)],
      strokes: [
        {
          ...pattern(tile.id),
          weight: 2,
          align: 'INSIDE',
          cap: 'NONE',
          join: 'MITER',
          dashPattern: [4, 2]
        }
      ]
    }),
    originalPaints = structuredClone({ fills: owner.fills, strokes: owner.strokes }),
    copy = expectDefined(graph.cloneTree(root.id, page.id, { name: 'Copied group' })),
    copiedTile = expectDefined(graph.getChildren(copy.id).find((node) => node.name === tile.name)),
    copiedOwner = expectDefined(graph.getChildren(copy.id).find((node) => node.name === owner.name))
  expect(copiedOwner.fills.map((paint) => paint.sourceNodeId)).toEqual([copiedTile.id, external.id])
  expect(copiedOwner.strokes[0].sourceNodeId).toBe(copiedTile.id)
  graph.updateNode(copiedOwner.id, { name: 'Copied owner' })
  graph.updateNode(copiedTile.id, { name: 'Copied tile' })
  graph.reorderChild(copy.id, page.id, 0)
  expect(graph.getChildren(page.id)[0].id).toBe(copy.id)
  const beforeExport = structuredClone([...graph.nodes]),
    result = await decode(graph),
    record = findRecord(result.changes, copiedOwner.name)
  expect(record.fillPaints?.map((paint) => paint.sourceNodeId)).toEqual([
    findRecord(result.changes, copiedTile.name).guid,
    findRecord(result.changes, external.name).guid
  ])
  expect(record.strokePaints?.[0]?.sourceNodeId).toEqual(
    findRecord(result.changes, copiedTile.name).guid
  )
  const reopened = await parseFigFile(uint8ArrayToArrayBuffer(result.bytes)),
    reopenedOwner = expectDefined(
      Array.from(reopened.getAllNodes()).find((node) => node.name === copiedOwner.name)
    )
  expect(
    reopenedOwner.fills.map((paint) => reopened.getNode(paint.sourceNodeId ?? '')?.name)
  ).toEqual([copiedTile.name, external.name])
  expect({ fills: owner.fills, strokes: owner.strokes }).toEqual(originalPaints)
  expect([...graph.nodes]).toEqual(beforeExport)
})

test('a dangling paint GUID survives local encoding without binding to unrelated nodes', async () => {
  const graph = new SceneGraph(),
    page = graph.getPages()[0],
    owner = graph.createNode('RECTANGLE', page.id, {
      name: 'Unresolved owner',
      fills: [pattern('45:404')]
    }),
    before = structuredClone([...graph.nodes]),
    result = await decode(graph)
  expect(findRecord(result.changes, owner.name).fillPaints?.[0]?.sourceNodeId).toEqual({
    sessionID: 45,
    localID: 404
  })
  expect(
    result.changes.some((change) => change.guid && guidToString(change.guid) === '45:404')
  ).toBe(false)
  const reopened = await parseFigFile(uint8ArrayToArrayBuffer(result.bytes)),
    reopenedOwner = expectDefined(
      Array.from(reopened.getAllNodes()).find((node) => node.name === owner.name)
    )
  expect(reopenedOwner.fills[0].sourceNodeId).toBe('45:404')
  expect(reopened.getNode('45:404')).toBeUndefined()
  expect([...graph.nodes]).toEqual(before)
})
