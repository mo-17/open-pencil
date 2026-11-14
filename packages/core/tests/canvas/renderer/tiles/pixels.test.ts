import { beforeAll, expect, spyOn, test } from 'bun:test'

import { expectDefined } from '@open-pencil/test-support/assert'
import type { CanvasKit } from 'canvaskit-wasm'

import { SceneGraph } from '@open-pencil/scene-graph'

import { SkiaRenderer } from '#core/canvas'
import { render } from '#core/canvas/renderer/pipeline'
import { initCanvasKit } from '#core/io/formats/raster/headless'

let ck: CanvasKit
beforeAll(async () => {
  ck = await initCanvasKit()
})

function fixture() {
  const graph = new SceneGraph()
  const pageId = graph.getPages()[0].id
  for (const x of [20, 40.25, 60.5, 80.75])
    graph.createNode('RECTANGLE', pageId, {
      x,
      y: 20,
      width: 1,
      height: 80,
      fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }]
    })
  return { graph, pageId }
}
function renderer(pageId: string) {
  const result = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(640, 480)))
  result.viewportWidth = 320
  result.viewportHeight = 240
  result.dpr = 2
  result.pageId = pageId
  result.pageColor = { r: 1, g: 1, b: 1, a: 1 }
  return result
}
function pixels(r: SkiaRenderer): Uint8Array {
  r.surface.flush()
  const image = r.surface.makeImageSnapshot()
  try {
    const data = expectDefined(
      image.readPixels(0, 0, {
        width: 200,
        height: 220,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Unpremul,
        colorSpace: ck.ColorSpace.SRGB
      })
    )
    if (!(data instanceof Uint8Array)) throw new TypeError('Expected RGBA bytes')
    return data
  } finally {
    image.delete()
  }
}
function directPixels(r: SkiaRenderer, graph: SceneGraph, pageId: string) {
  const canvas = r.surface.getCanvas()
  canvas.clear(ck.WHITE)
  canvas.save()
  try {
    canvas.scale(r.dpr, r.dpr)
    canvas.translate(r.panX, r.panY)
    canvas.scale(r.zoom, r.zoom)
    r.renderSceneToCanvas(canvas, graph, pageId)
  } finally {
    canvas.restore()
  }
  return pixels(r)
}
function settle(r: SkiaRenderer, graph: SceneGraph, version = 1) {
  for (let frame = 0; frame < 256; frame++) {
    r.render(graph, new Set(), {}, version, 'scene')
    if (r.tiledSceneCovered && !r.tiledScenePending) return
  }
  throw new Error('Tiles did not settle in the bounded frame count')
}

test('fractional navigation confines raster differences to antialiased shape edges', () => {
  const { graph, pageId } = fixture()
  const expected = renderer(pageId)
  const actual = renderer(pageId)
  try {
    for (const [pan, dpr, zoom] of [
      [0, 2, 1],
      [0.125, 2, 1],
      [0.25, 2, 1],
      [0.25, 1, 1],
      [0.1, 1.25, 1],
      [0.3, 1.5, 1],
      [0.3, 1.5, 1.00001]
    ]) {
      for (const r of [expected, actual]) {
        r.panX = pan
        r.panY = pan === 0 ? 0 : 0.375
        r.dpr = dpr
        r.zoom = zoom
      }
      settle(actual, graph)
      const tiled = pixels(actual)
      const direct = directPixels(expected, graph, pageId)
      let differencesAwayFromEdges = 0
      for (let offset = 0; offset < tiled.length; offset += 4) {
        if ([0, 1, 2, 3].every((channel) => tiled[offset + channel] === direct[offset + channel]))
          continue
        const x = ((offset / 4) % 200) + 0.5
        const y = Math.floor(offset / 4 / 200) + 0.5
        const nearEdge = [20, 40.25, 60.5, 80.75].some((left) => {
          const x1 = (left * zoom + pan) * dpr
          const x2 = ((left + 1) * zoom + pan) * dpr
          const y1 = (20 * zoom + actual.panY) * dpr
          const y2 = (100 * zoom + actual.panY) * dpr
          return (
            x >= x1 - 1.5 &&
            x <= x2 + 1.5 &&
            y >= y1 - 1.5 &&
            y <= y2 + 1.5 &&
            Math.min(Math.abs(x - x1), Math.abs(x - x2), Math.abs(y - y1), Math.abs(y - y2)) <= 1.5
          )
        })
        if (!nearEdge) differencesAwayFromEdges++
      }
      expect(differencesAwayFromEdges).toBe(0)
      if (pan === 0) expect(tiled.every((value, index) => value === direct[index])).toBe(true)
    }
  } finally {
    expected.destroy()
    actual.destroy()
  }
}, 30_000)

test.each(['scene', 'position-preview'] as const)(
  'a completed tile cannot erase a newer live %s frame',
  (changed) => {
    const { graph, pageId } = fixture()
    const r = renderer(pageId)
    try {
      settle(r, graph)
      const rect = graph.getChildren(pageId)[0]
      if (changed === 'scene') graph.updateNode(rect.id, { width: 30 })
      else graph.updateNodePreview(rect.id, { width: 30 })
      r.invalidateNodePicture(rect.id, ['width'])
      r.tiledScene.invalidateNode(rect.id, graph)
      render(r, graph, new Set(), {}, 2, 'scene', true)
      const live = pixels(r)
      const flush = r.surface.flush.bind(r.surface)
      const seen: Uint8Array[] = []
      const observe = spyOn(r.surface, 'flush').mockImplementation(() => {
        flush()
        const image = r.surface.makeImageSnapshot()
        try {
          const data = image.readPixels(0, 0, {
            width: 200,
            height: 220,
            colorType: ck.ColorType.RGBA_8888,
            alphaType: ck.AlphaType.Unpremul,
            colorSpace: ck.ColorSpace.SRGB
          })
          if (data instanceof Uint8Array) seen.push(data)
        } finally {
          image.delete()
        }
      })
      try {
        settle(r, graph, 3)
      } finally {
        observe.mockRestore()
      }
      expect(seen.length).toBeGreaterThan(0)
      for (const frame of seen) expect(frame).toEqual(live)
    } finally {
      r.destroy()
    }
  },
  30_000
)

test('recovery restores only the current page and never reports an overlay clear as recovered', () => {
  const { graph, pageId } = fixture()
  const r = renderer(pageId)
  try {
    r.render(graph, new Set(), {}, 1, 'full')
    const expected = pixels(r)
    r.surface.getCanvas().clear(ck.RED)
    expect(r.recoverLastGoodFrame()).toBe(true)
    expect(pixels(r)).toEqual(expected)
    expect(r.recoverLastGoodFrame('overlays')).toBe(false)
    r.pageId = graph.addPage('Other').id
    expect(r.recoverLastGoodFrame()).toBe(false)
    const broken = spyOn(r.surface, 'getCanvas').mockImplementation(() => {
      throw new Error('Surface lost')
    })
    try {
      expect(r.recoverLastGoodFrame()).toBe(false)
    } finally {
      broken.mockRestore()
    }
  } finally {
    r.destroy()
  }
})
