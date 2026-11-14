import { afterEach, expect, test } from 'bun:test'

import { unzipSync } from 'fflate'

import {
  exportFigFile,
  setFigCanvasCompressor,
  type FigCanvasParts
} from '@open-pencil/core/io/formats/fig'
import { SceneGraph } from '@open-pencil/scene-graph'

afterEach(() => setFigCanvasCompressor(null))

test('a host compressor packs the canvas from the parts the export prepared', async () => {
  const graph = new SceneGraph()
  graph.documentKind = 'board'
  graph.createNode('RECTANGLE', graph.getPages()[0].id, { name: 'Card', width: 40, height: 20 })
  const received: FigCanvasParts[] = []
  const packed = new Uint8Array([1, 2, 3])
  setFigCanvasCompressor(async (parts) => {
    received.push(parts)
    return packed
  })

  const entries = unzipSync(await exportFigFile(graph, { documentName: 'Board' }))
  expect(entries['canvas.fig']).toEqual(packed)
  expect(received).toHaveLength(1)
  const [parts] = received
  expect(parts.kind).toBe('board')
  expect(parts.kiwiData.length).toBeGreaterThan(0)
  expect(parts.schemaDeflated.length).toBeGreaterThan(0)
  expect(JSON.parse(new TextDecoder().decode(entries['meta.json']))).toMatchObject({ file_name: 'Board' })
})

test('without a host compressor the export packs the archive itself', async () => {
  const graph = new SceneGraph()
  const entries = unzipSync(await exportFigFile(graph))
  expect(Object.keys(entries)).toContain('canvas.fig')
  expect(entries['canvas.fig'].length).toBeGreaterThan(0)
})
