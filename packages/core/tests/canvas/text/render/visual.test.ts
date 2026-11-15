import { describe, expect, spyOn, test } from 'bun:test'

import { attachFontProvider, expectRgbaPixels } from '#core-tests/canvas/helpers'

import { SkiaRenderer as SkiaRendererClass } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { SceneGraph } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'
import { detectTextDirection, resolveTextDirection } from '@open-pencil/scene-graph/text/direction'
import { expectDefined } from '@open-pencil/test-support/assert'
import { repoPath } from '@open-pencil/test-support/paths'

import { renderText } from '#core/canvas/scene'
import { buildParagraph, isNodeFontLoaded, nodeFontReadiness } from '#core/canvas/text'
import { fontManager } from '#core/text/font/manager'
import { fontFaceDemand, fontResolver, missingGlyphCharacters } from '#core/text/resolver'

import { textNode } from './fixture'

describe('renderText headless visual', () => {
  test('detects base direction for Arabic and mixed text', () => {
    expect(detectTextDirection('مرحبا')).toBe('RTL')
    expect(resolveTextDirection('AUTO', 'مرحبا world')).toBe('RTL')
    expect(resolveTextDirection('AUTO', 'Hello مرحبا')).toBe('LTR')
    expect(resolveTextDirection('RTL', 'Hello')).toBe('RTL')
  })

  test('observes CanvasKit notdef glyphs for unsupported CJK text', async () => {
    const ck = await getCanvasKit()
    const fontProvider = attachFontProvider(ck)
    const interData = await Bun.file(
      repoPath('packages/core/assets/InterVariable.ttf')
    ).arrayBuffer()
    fontProvider.registerFont(interData, 'Inter')
    await fontManager.markLoaded('Inter', 'Regular', interData)
    const fallbackFamilies = fontManager.getCJKFallbackFamilies()
    const originalFallbacks = [...fallbackFamilies]
    fallbackFamilies.length = 0
    const surface = expectDefined(ck.MakeSurface(200, 50), 'CanvasKit surface')

    try {
      const renderer = new SkiaRendererClass(ck, surface)
      renderer.fontsLoaded = true
      renderer.fontProvider = fontProvider
      const paragraph = buildParagraph(
        renderer,
        textNode({ text: 'A𠀀B', fontFamily: 'Inter', fontWeight: 400 })
      )
      paragraph.layout(200)

      expect(missingGlyphCharacters('A𠀀B', paragraph.getShapedLines())).toEqual(['𠀀'])
      paragraph.delete()
    } finally {
      fallbackFamilies.length = 0
      appendAll(fallbackFamilies, originalFallbacks)
      surface.delete()
    }
  })

  test('requests a CJK fallback for text whose face is substituted', async () => {
    const ck = await getCanvasKit()
    const fontProvider = attachFontProvider(ck)
    const interData = await Bun.file(
      repoPath('packages/core/assets/InterVariable.ttf')
    ).arrayBuffer()
    await fontManager.markLoaded('Inter', 'Regular', interData)
    const fallbackFamilies = fontManager.getCJKFallbackFamilies()
    const originalFallbacks = [...fallbackFamilies]
    fallbackFamilies.length = 0
    const fallbackPack = spyOn(fontManager, 'ensureFallbackPack').mockResolvedValue({})
    const face = fontFaceDemand('Undrawable Sans', 'Regular')
    fontResolver.exhaust(face)
    const surface = expectDefined(ck.MakeSurface(200, 50), 'CanvasKit surface')

    try {
      const renderer = new SkiaRendererClass(ck, surface)
      renderer.fontsLoaded = true
      renderer.fontProvider = fontProvider
      const node = textNode({ text: '按钮', fontFamily: 'Undrawable Sans', fontWeight: 400 })

      expect(nodeFontReadiness(renderer, node)).toBe('pending')
      await Promise.resolve()
      expect(fallbackPack).toHaveBeenCalled()
      expect(fallbackPack.mock.calls[0]?.[0]?.some((script) => script.startsWith('cjk'))).toBe(true)
    } finally {
      fallbackPack.mockRestore()
      fontResolver.reset(face)
      fallbackFamilies.length = 0
      appendAll(fallbackFamilies, originalFallbacks)
      surface.delete()
    }
  })

  test('does not require fallback families when the primary font covers CJK glyphs', async () => {
    const notoPath = repoPath('tests/fixtures/fonts/NotoSansSC-Regular.ttf')
    const notoData = await Bun.file(notoPath).arrayBuffer()
    await fontManager.markLoaded('Noto Sans SC', 'Regular', notoData)
    const fallbackFamilies = fontManager.getCJKFallbackFamilies()
    const originalFallbacks = [...fallbackFamilies]
    fallbackFamilies.length = 0

    try {
      const loaded = isNodeFontLoaded(
        { fontProvider: {}, fontsLoaded: true } as never,
        textNode({ text: '你好世界', fontFamily: 'Noto Sans SC', fontWeight: 400 })
      )

      expect(loaded).toBe(true)
    } finally {
      fallbackFamilies.length = 0
      appendAll(fallbackFamilies, originalFallbacks)
    }
  })

  test('renders CJK text via fallback font through paragraph shaper', async () => {
    const ck = await getCanvasKit()
    const fontProvider = attachFontProvider(ck)

    const interData = await Bun.file(
      repoPath('packages/core/assets/InterVariable.ttf')
    ).arrayBuffer()
    await fontManager.markLoaded('Inter', 'Regular', interData)

    const notoPath = repoPath('tests/fixtures/fonts/NotoSansSC-Regular.ttf')
    const notoData = await Bun.file(notoPath).arrayBuffer()
    await fontManager.markLoaded('Noto Sans SC', 'Regular', notoData)
    fontManager.setCJKFallbackFamily('Noto Sans SC')
    for (let attempt = 0; attempt < 5; attempt++) {
      await fontManager.markLoaded('Noto Sans SC', 'Regular', notoData)
    }

    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const node = graph.createNode('TEXT', page.id, {
      text: '你好世界',
      fontFamily: 'Inter',
      fontSize: 32,
      fontWeight: 400,
      width: 200,
      height: 50,
      fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }]
    })

    const surface = expectDefined(ck.MakeSurface(200, 50), 'CanvasKit surface')
    const renderer = new SkiaRendererClass(ck, surface)
    renderer.viewportWidth = 200
    renderer.viewportHeight = 50
    renderer.dpr = 1
    renderer.fontsLoaded = true
    renderer.fontProvider = fontProvider

    const canvas = surface.getCanvas()
    canvas.clear(ck.WHITE)
    renderText(renderer, canvas, expectDefined(graph.getNode(node.id), 'text node'))
    surface.flush()

    const image = surface.makeImageSnapshot()
    const encoded = expectDefined(image.encodeToBytes(ck.ImageFormat.PNG, 100), 'encoded PNG')
    image.delete()
    surface.delete()

    expect(encoded.length).toBeGreaterThan(200)

    const decodedImage = expectDefined(ck.MakeImageFromEncoded(encoded), 'decoded PNG image')
    const pixels = expectRgbaPixels(
      decodedImage.readPixels(0, 0, {
        width: 200,
        height: 50,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Unpremul,
        colorSpace: ck.ColorSpace.SRGB
      }),
      'decoded CJK pixels'
    )
    decodedImage.delete()

    let darkPixels = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 128 && pixels[i + 1] < 128 && pixels[i + 2] < 128) {
        darkPixels++
      }
    }
    // CJK characters are dense — should have many dark pixels if rendering correctly
    // Tofu boxes would have far fewer (just outlines)
    expect(darkPixels).toBeGreaterThan(500)
  })

  test('renders linear gradient text through the canvas scene fill path', async () => {
    const ck = await getCanvasKit()
    const fontProvider = attachFontProvider(ck)

    const interData = await Bun.file(
      repoPath('packages/core/assets/InterVariable.ttf')
    ).arrayBuffer()
    fontProvider.registerFont(interData, 'Inter')
    await fontManager.markLoaded('Inter', 'Regular', interData)

    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const node = graph.createNode('TEXT', page.id, {
      text: 'OPEN',
      fontFamily: 'Inter',
      fontSize: 64,
      fontWeight: 400,
      width: 220,
      height: 80,
      fills: [
        {
          type: 'GRADIENT_LINEAR',
          opacity: 1,
          visible: true,
          color: { r: 1, g: 0, b: 0, a: 1 },
          gradientStops: [
            { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
            { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }
          ],
          gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
        }
      ]
    })

    const surface = expectDefined(ck.MakeSurface(220, 80), 'CanvasKit surface')
    const renderer = new SkiaRendererClass(ck, surface)
    renderer.viewportWidth = 220
    renderer.viewportHeight = 80
    renderer.dpr = 1
    renderer.fontsLoaded = true
    renderer.fontProvider = fontProvider

    const canvas = surface.getCanvas()
    canvas.clear(ck.WHITE)
    renderer.renderShape(canvas, expectDefined(graph.getNode(node.id), 'text node'), graph)
    surface.flush()

    const image = surface.makeImageSnapshot()
    const pixels = expectRgbaPixels(
      image.readPixels(0, 0, {
        width: 220,
        height: 80,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Unpremul,
        colorSpace: ck.ColorSpace.SRGB
      }),
      'gradient text pixels'
    )
    image.delete()
    surface.delete()

    let redTextPixels = 0
    let blueTextPixels = 0
    for (let y = 0; y < 80; y++) {
      for (let x = 0; x < 220; x++) {
        const i = (y * 220 + x) * 4
        const r = pixels[i]
        const g = pixels[i + 1]
        const b = pixels[i + 2]
        if (g > 220) continue
        // Figma's identity transform runs left to right: the first stop, red, is on the left.
        if (x < 110 && r > b + 40) redTextPixels++
        if (x >= 110 && b > r + 40) blueTextPixels++
      }
    }

    expect(redTextPixels).toBeGreaterThan(40)
    expect(blueTextPixels).toBeGreaterThan(40)
  })

  test('renders Arabic text via fallback font through paragraph shaper', async () => {
    const ck = await getCanvasKit()
    const fontProvider = attachFontProvider(ck)

    const interData = await Bun.file(
      repoPath('packages/core/assets/InterVariable.ttf')
    ).arrayBuffer()
    fontProvider.registerFont(interData, 'Inter')
    await fontManager.markLoaded('Inter', 'Regular', interData)

    const arabicPath = repoPath('tests/fixtures/fonts/NotoNaskhArabic-Regular.ttf')
    const arabicData = await Bun.file(arabicPath).arrayBuffer()
    fontProvider.registerFont(arabicData, 'Noto Naskh Arabic')
    fontManager.setArabicFallbackFamily('Noto Naskh Arabic')

    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const node = graph.createNode('TEXT', page.id, {
      text: 'مرحبا بالعالم',
      textDirection: 'AUTO',
      fontFamily: 'Inter',
      fontSize: 32,
      fontWeight: 400,
      width: 220,
      height: 60,
      fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }]
    })

    const surface = expectDefined(ck.MakeSurface(220, 60), 'CanvasKit surface')
    const renderer = new SkiaRendererClass(ck, surface)
    renderer.viewportWidth = 220
    renderer.viewportHeight = 60
    renderer.dpr = 1
    renderer.fontsLoaded = true
    renderer.fontProvider = fontProvider

    const canvas = surface.getCanvas()
    canvas.clear(ck.WHITE)
    renderText(renderer, canvas, expectDefined(graph.getNode(node.id), 'text node'))
    surface.flush()

    const image = surface.makeImageSnapshot()
    const encoded = expectDefined(image.encodeToBytes(ck.ImageFormat.PNG, 100), 'encoded PNG')
    image.delete()
    surface.delete()

    expect(encoded.length).toBeGreaterThan(200)

    const decodedImage = expectDefined(ck.MakeImageFromEncoded(encoded), 'decoded PNG image')
    const pixels = expectRgbaPixels(
      decodedImage.readPixels(0, 0, {
        width: 220,
        height: 60,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Unpremul,
        colorSpace: ck.ColorSpace.SRGB
      }),
      'decoded text pixels'
    )
    decodedImage.delete()

    let darkPixels = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 128 && pixels[i + 1] < 128 && pixels[i + 2] < 128) {
        darkPixels++
      }
    }
    expect(darkPixels).toBeGreaterThan(450)
  })
})
