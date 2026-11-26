import { beforeAll, describe, expect, test } from 'bun:test'

import { initCanvasKit } from '@open-pencil/core/io'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import { SkiaRenderer } from '#core/canvas'
import { drawShapeThroughNodePicture } from '#core/canvas/renderer/node-pictures'

function expectRgbaPixels(value: Uint8Array | Float32Array | null, label: string): Uint8Array {
  if (!(value instanceof Uint8Array)) throw new TypeError(label)
  return value
}

let ck: Awaited<ReturnType<typeof initCanvasKit>>

beforeAll(async () => {
  ck = await initCanvasKit()
})

function createEffectGraph(effectType: 'DROP_SHADOW' | 'BACKGROUND_BLUR') {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  if (!page) throw new Error('Expected default page')
  const effect =
    effectType === 'DROP_SHADOW'
      ? {
          type: 'DROP_SHADOW' as const,
          color: { r: 0.05, g: 0.1, b: 0.2, a: 0.7 },
          offset: { x: 8, y: 10 },
          radius: 12,
          spread: 2,
          visible: true
        }
      : {
          type: 'BACKGROUND_BLUR' as const,
          color: { r: 0, g: 0, b: 0, a: 0 },
          offset: { x: 0, y: 0 },
          radius: 12,
          spread: 0,
          visible: true
        }
  graph.createNode('RECTANGLE', page.id, {
    x: 50,
    y: 50,
    width: 100,
    height: 80,
    fills: [
      {
        type: 'SOLID',
        color: { r: 0.3, g: 0.6, b: 0.9, a: 1 },
        opacity: 1,
        visible: true
      }
    ],
    effects: [effect]
  })
  return { graph, pageId: page.id }
}

function renderPixels(renderer: SkiaRenderer, graph: SceneGraph): Uint8Array {
  let buildSteps = 0
  do {
    renderer.render(graph, new Set(), {}, 1, 'scene')
    buildSteps++
    if (buildSteps > 128) throw new Error('Scene tiles did not settle')
  } while (renderer.tiledScenePending || !renderer.tiledSceneCovered)
  const image = renderer.surface.makeImageSnapshot()
  const pixels = image.readPixels(0, 0, {
    width: 256,
    height: 192,
    colorType: ck.ColorType.RGBA_8888,
    alphaType: ck.AlphaType.Unpremul,
    colorSpace: ck.ColorSpace.SRGB
  })
  image.delete()
  return expectRgbaPixels(pixels, 'retained backing pixels')
}

function differingChannels(a: Uint8Array, b: Uint8Array, tolerance: number): number {
  let different = 0
  for (let index = 0; index < a.length; index++) {
    if (Math.abs(a[index] - b[index]) > tolerance) different++
  }
  return different
}

describe('retained effect pictures', () => {
  test('settled tiles preserve direct drop-shadow pixels', () => {
    const { graph, pageId } = createEffectGraph('DROP_SHADOW')
    const directSurface = expectDefined(ck.MakeSurface(256, 192), 'direct surface')
    const backingSurface = expectDefined(ck.MakeSurface(256, 192), 'backing surface')
    const direct = new SkiaRenderer(ck, directSurface)
    const retained = new SkiaRenderer(ck, backingSurface)
    for (const renderer of [direct, retained]) {
      renderer.viewportWidth = 256
      renderer.viewportHeight = 192
      renderer.pageId = pageId
      renderer.pageColor = { r: 1, g: 1, b: 1, a: 1 }
      renderer.dpr = 1
      renderer.zoom = 1
    }

    try {
      direct.surface.getCanvas().clear(ck.WHITE)
      direct.renderSceneToCanvas(direct.surface.getCanvas(), graph, pageId)
      direct.surface.flush()
      const directImage = direct.surface.makeImageSnapshot()
      const directPixels = expectRgbaPixels(
        directImage.readPixels(0, 0, {
          width: 256,
          height: 192,
          colorType: ck.ColorType.RGBA_8888,
          alphaType: ck.AlphaType.Unpremul,
          colorSpace: ck.ColorSpace.SRGB
        }),
        'direct pixels'
      )
      directImage.delete()

      const retainedPixels = renderPixels(retained, graph)
      expect(retained.nodePictures.size).toBeGreaterThan(0)
      expect(differingChannels(directPixels, retainedPixels, 12)).toBeLessThan(
        directPixels.length * 0.02
      )
    } finally {
      direct.destroy()
      retained.destroy()
    }
  })

  test('effect pictures remain owned until invalidated and are replaced with fresh state', () => {
    const { graph, pageId } = createEffectGraph('DROP_SHADOW')
    const node = graph.getChildren(pageId)[0]
    const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(256, 192)))
    renderer.pageId = pageId
    try {
      renderer.renderShape(renderer.surface.getCanvas(), node, graph)
      const picture = expectDefined(renderer.nodePictures.get(node.id)).picture
      expect(picture.isDeleted()).toBe(false)
      renderer.invalidateNodePicture(node.id)
      expect(picture.isDeleted()).toBe(true)
      renderer.renderShape(renderer.surface.getCanvas(), node, graph)
      expect(renderer.nodePictures.get(node.id)?.picture).not.toBe(picture)
      const replacement = expectDefined(renderer.nodePictures.get(node.id)).picture
      renderer.destroy()
      expect(replacement.isDeleted()).toBe(true)
    } catch (error) {
      renderer.destroy()
      throw error
    }
  })
  test('state invalidation follows picture dependencies even when parents were cached first', () => {
    const renderer = new SkiaRenderer(ck, expectDefined(ck.MakeSurface(16, 16)))
    const picture = () => {
      const recorder = new ck.PictureRecorder()
      try {
        recorder.beginRecording(ck.LTRBRect(0, 0, 16, 16))
        return recorder.finishRecordingAsPicture()
      } finally {
        recorder.delete()
      }
    }
    const parent = picture(),
      control = picture(),
      unrelated = picture()
    renderer.nodePictures.set('parent', {
      picture: parent,
      fontGeneration: 0,
      dependencies: ['control']
    })
    renderer.nodePictures.set('control', {
      picture: control,
      fontGeneration: 0,
      dependencies: ['document']
    })
    renderer.nodePictures.set('other', { picture: unrelated, fontGeneration: 0 })
    try {
      renderer.invalidateNodePicture('document')
      expect(parent.isDeleted()).toBe(true)
      expect(control.isDeleted()).toBe(true)
      expect(unrelated.isDeleted()).toBe(false)
      expect([...renderer.nodePictures.keys()]).toEqual(['other'])
    } finally {
      renderer.destroy()
    }
  })
})

const SIZE = 100

// Figma 126 lets a bottom-aligned text's lines run up past its box, with their shadow.
test('a node picture keeps the lines above a text box that lies off the canvas', () => {
  const surface = expectDefined(ck.MakeSurface(SIZE, SIZE), 'surface')
  const renderer = new SkiaRenderer(ck, surface)
  const graph = new SceneGraph()
  const text = graph.createNode('TEXT', graph.getPages()[0].id, {
    width: 100,
    height: 12,
    text: 'abc',
    textAutoResize: 'NONE',
    textAlignVertical: 'BOTTOM',
    derivedTextHeight: 60,
    effects: [
      {
        type: 'DROP_SHADOW',
        color: { r: 0, g: 0, b: 0, a: 1 },
        offset: { x: 0, y: 0 },
        radius: 0,
        spread: 0,
        visible: true,
        blendMode: 'NORMAL'
      }
    ]
  })
  const canvas = surface.getCanvas()
  const paint = new ck.Paint()
  paint.setColor(ck.BLACK)
  canvas.clear(ck.TRANSPARENT)
  canvas.save()
  canvas.translate(0, SIZE + 20)

  drawShapeThroughNodePicture(renderer, canvas, text, (target) => {
    target.drawRect(ck.LTRBRect(0, -45, 20, -35), paint)
    target.drawRect(ck.LTRBRect(30, -45, 50, -35), paint)
  })

  canvas.restore()
  surface.flush()
  const pixels = expectDefined(
    canvas.readPixels(0, 0, {
      alphaType: ck.AlphaType.Unpremul,
      colorType: ck.ColorType.RGBA_8888,
      colorSpace: ck.ColorSpace.SRGB,
      width: SIZE,
      height: SIZE
    }),
    'pixels'
  )
  paint.delete()
  renderer.destroy()
  expect(pixels[(80 * SIZE + 10) * 4 + 3]).toBe(255)
})
