import { beforeAll, expect, spyOn, test } from 'bun:test'

import type { CanvasKit } from '@open-pencil/canvaskit'
import { initCanvasKit } from '@open-pencil/core/io'
import { SceneGraph } from '@open-pencil/scene-graph'
import { maxOf } from '@open-pencil/scene-graph/arrays'
import { expectDefined } from '@open-pencil/test-support/assert'

import { SkiaRenderer } from '#core/canvas'

let ck: CanvasKit
beforeAll(async () => {
  ck = await initCanvasKit()
})

function fixture() {
  const graph = new SceneGraph()
  const pageId = graph.getPages()[0].id
  const node = graph.createNode('RECTANGLE', pageId, {
    width: 100,
    height: 100,
    fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, visible: true, opacity: 1 }]
  })
  const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(128, 128)))
  renderer.pageId = pageId
  renderer.pageColor = { r: 1, g: 1, b: 1, a: 1 }
  renderer.viewportWidth = 128
  renderer.viewportHeight = 128
  return { graph, node, renderer }
}

function pixel(renderer: SkiaRenderer) {
  const image = renderer.surface.makeImageSnapshot()
  try {
    return Array.from(
      expectDefined(
        image.readPixels(20, 20, {
          width: 1,
          height: 1,
          colorType: ck.ColorType.RGBA_8888,
          alphaType: ck.AlphaType.Unpremul,
          colorSpace: ck.ColorSpace.SRGB
        })
      )
    )
  } finally {
    image.delete()
  }
}

test.each(['null', 'exception'] as const)(
  'tile allocation %s presents current live pixels and completes presentation',
  (failure) => {
    const { graph, node, renderer } = fixture()
    const originalAllocate = renderer.surface.makeSurface
    Object.defineProperty(renderer.surface, 'makeSurface', {
      configurable: true,
      value: () => {
        if (failure === 'exception') throw new Error('Allocation unavailable')
        return null
      }
    })
    try {
      renderer.render(graph, new Set(), {}, 1, 'scene')
      expect(pixel(renderer)).toEqual([255, 0, 0, 255])
      expect(renderer.tiledSceneCovered).toBe(true)
      expect(renderer.tiledScenePending).toBe(false)
      expect(renderer.tiledSceneBackgroundPending).toBe(false)
      graph.updateNode(node.id, {
        fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 }, visible: true, opacity: 1 }]
      })
      renderer.redrawNode(node.id, graph)
      renderer.render(graph, new Set(), {}, 2, 'scene')
      expect(pixel(renderer)).toEqual([0, 0, 255, 255])
      expect(renderer.recoverLastGoodFrame()).toBe(true)
      expect(pixel(renderer)).toEqual([0, 0, 255, 255])
    } finally {
      Object.defineProperty(renderer.surface, 'makeSurface', { value: originalAllocate })
      renderer.destroy()
    }
  }
)

test('wide HiDPI views allocate bounded tiles rather than a viewport-sized backing', () => {
  const { graph, node, renderer } = fixture()
  const original = renderer.surface.makeSurface.bind(renderer.surface)
  const sizes: number[] = []
  const allocate = spyOn(renderer.surface, 'makeSurface').mockImplementation((info) => {
    sizes.push(info.width, info.height)
    return original(info)
  })
  graph.updateNode(node.id, { x: 1500, y: 1000 })
  renderer.viewportWidth = 3000
  renderer.viewportHeight = 2000
  renderer.dpr = 3
  try {
    for (let frame = 0; frame < 128 && sizes.length === 0; frame++)
      renderer.render(graph, new Set(), {}, 1, 'scene')
    expect(sizes.length).toBeGreaterThan(0)
    expect(maxOf(sizes)).toBeLessThanOrEqual(512)
  } finally {
    allocate.mockRestore()
    renderer.destroy()
  }
})
