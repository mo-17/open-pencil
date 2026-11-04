import { expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { getAbsolutePositionFull } from '@open-pencil/scene-graph/coordinate'

import { computeContentBounds } from '#core/canvas/renderer/visual-bounds'

test('subtree visual bounds include descendants transformed by rotated ancestors', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  if (!page) throw new Error('Expected the default page')
  const parent = graph.createNode('INSTANCE', page.id, {
    x: 100,
    y: 100,
    width: 100,
    height: 100,
    rotation: 90
  })
  const child = graph.createNode('VECTOR', parent.id, {
    x: 1000,
    y: 0,
    width: 100,
    height: 10
  })

  const exact = getAbsolutePositionFull(child, graph)
  const bounds = computeContentBounds(graph, [parent.id])

  if (!bounds) throw new Error('Expected subtree visual bounds')
  expect(bounds.minX).toBeLessThanOrEqual(exact.boundX)
  expect(bounds.minY).toBeLessThanOrEqual(exact.boundY)
  expect(bounds.maxX).toBeGreaterThanOrEqual(exact.boundX + exact.width)
  expect(bounds.maxY).toBeGreaterThanOrEqual(exact.boundY + exact.height)
})

test('subtree visual bounds rotate directional effect overflow into world space', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  if (!page) throw new Error('Expected the default page')
  const node = graph.createNode('RECTANGLE', page.id, {
    x: 100,
    y: 100,
    width: 100,
    height: 50,
    rotation: 90,
    effects: [
      {
        type: 'DROP_SHADOW',
        color: { r: 0, g: 0, b: 0, a: 1 },
        offset: { x: 20, y: 0 },
        radius: 0,
        spread: 0,
        visible: true
      }
    ]
  })

  const base = getAbsolutePositionFull(node, graph)
  const bounds = computeContentBounds(graph, [node.id])

  if (!bounds) throw new Error('Expected subtree visual bounds')
  expect(bounds.maxY).toBeCloseTo(base.boundY + base.height + 20)
})
