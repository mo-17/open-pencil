import { writeFile } from 'node:fs/promises'

import type { Browser, Page } from '@playwright/test'
import { toUint8Array } from 'js-base64'

import {
  compareTextHistoryPixels,
  type SolidTextAaRegion
} from '@open-pencil/test-support/canvas/text-history'

import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'

async function compareHistoryPNGs(page: Page, expectedPNG: string, actualPNG: string) {
  // This page only decodes PNGs in 2D; both scene captures keep their own cold GL contexts.
  const regions: readonly SolidTextAaRegion[] = [
    {
      x: 192,
      y: 176,
      width: 1120,
      height: 192,
      foreground: [0, 0, 0],
      background: [245, 247, 252]
    }
  ]
  const pixels = await page.evaluateHandle(
    async ({ expectedPNG, actualPNG, regions }) => {
      const read = async (png: string) => {
        const image = new Image()
        image.src = png
        await image.decode()
        const copy = document.createElement('canvas')
        copy.width = image.naturalWidth
        copy.height = image.naturalHeight
        const context = copy.getContext('2d', { colorSpace: 'srgb' })
        if (!context) throw new Error('RGBA comparison unavailable')
        context.drawImage(image, 0, 0)
        return {
          width: copy.width,
          height: copy.height,
          pixels: context.getImageData(0, 0, copy.width, copy.height).data
        }
      }
      const [expected, actual] = await Promise.all([read(expectedPNG), read(actualPNG)])
      return { expected, actual, regions, inkMask: { channel: 0 as const, below: 40 } }
    },
    { expectedPNG, actualPNG, regions }
  )
  try {
    return await page.evaluate(compareTextHistoryPixels, pixels)
  } finally {
    await pixels.dispose()
  }
}

async function captureText(
  browser: Browser,
  baseURL: string | undefined,
  gamut: 'srgb' | 'p3',
  tiled: boolean
) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2
  })
  try {
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'color-gamut', value: gamut }]
    })
    await page.goto('/?test&no-chrome&no-rulers')
    const canvas = new CanvasHelper(page)
    await canvas.waitForInit()
    await canvas.clearCanvas()
    const lease = await page.evaluateHandle(async (tiled) => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

      const store = window.openPencil?.getStore?.()
      const renderer = store?.canvasRenderers.find((candidate) => candidate.tracksSceneSettlement)
      if (!store || !renderer) throw new Error('Scene renderer unavailable')
      // An edit in progress draws the scene directly; otherwise the text lands in tiles first.
      const release = tiled ? undefined : store.beginInteractiveEdit()
      const parent = store.state.currentPageId
      store.graph.createNode('FRAME', parent, {
        x: 64,
        y: 56,
        width: 660,
        height: 220,
        cornerRadius: 22,
        fills: [
          { type: 'SOLID', color: { r: 0.96, g: 0.97, b: 0.99, a: 1 }, visible: true, opacity: 1 }
        ]
      })
      store.graph.createNode('TEXT', parent, {
        name: 'Raster history subject',
        x: 96,
        y: 88,
        width: 560,
        height: 96,
        text: 'OPEN',
        fontFamily: 'Inter',
        fontSize: 88,
        fontWeight: 700,
        textAutoResize: 'NONE',
        fills: [
          {
            type: 'GRADIENT_LINEAR',
            color: { r: 0, g: 0, b: 0, a: 1 },
            visible: true,
            opacity: 1,
            gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
            gradientStops: [
              { position: 0, color: { r: 0.23, g: 0.51, b: 0.96, a: 1 } },
              { position: 1, color: { r: 0.58, g: 0.27, b: 0.95, a: 1 } }
            ]
          }
        ]
      })
      store.graph.createNode('TEXT', parent, {
        x: 100,
        y: 188,
        width: 520,
        height: 34,
        text: 'solid text remains paragraph-rendered',
        fontFamily: 'Inter',
        fontSize: 24,
        fontWeight: 500,
        textAutoResize: 'HEIGHT',
        fills: [
          { type: 'SOLID', color: { r: 0.08, g: 0.1, b: 0.18, a: 1 }, visible: true, opacity: 1 }
        ]
      })
      store.clearSelection()
      await store.loadFontsForNodes(store.graph.getPages().flatMap((page) => page.childIds))
      store.requestRender()
      return release
    }, tiled)
    try {
      await canvas.waitForRender()
      await canvas.waitForRender()
      for (const solid of [false, true]) {
        await page.evaluate((solid) => {
          if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

          const store = window.openPencil?.getStore?.()
          const node = [...(store?.graph.getAllNodes() ?? [])].find(
            (node) => node.name === 'Raster history subject'
          )
          if (!store || !node) throw new Error('Text subject unavailable')
          store.updateNode(node.id, {
            fills: solid
              ? [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, visible: true, opacity: 1 }]
              : node.fills.map((fill) => ({
                  ...fill,
                  gradientStops: fill.gradientStops?.map((stop) => ({
                    ...stop,
                    color: { r: 0, g: 0, b: 0, a: 1 }
                  }))
                }))
          })
        }, solid)
        await canvas.waitForRender()
        await canvas.waitForRender()
      }
      const result = await page.evaluate(() => {
        if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

        const store = window.openPencil?.getStore?.()
        const renderer = store?.canvasRenderers.find((candidate) => candidate.tracksSceneSettlement)
        const source = document.querySelector<HTMLCanvasElement>(
          '[data-test-id="scene-canvas-element"]'
        )
        const node = [...(store?.graph.getAllNodes() ?? [])].find(
          (node) => node.name === 'Raster history subject'
        )
        if (!store || !renderer || !source || !node) throw new Error('Scene unavailable')
        const paragraph = renderer.buildParagraph(node)
        let glyphs: number[]
        try {
          glyphs = paragraph
            .getShapedLines()
            .flatMap((line) => line.runs.flatMap((run) => Array.from(run.glyphs)))
        } finally {
          paragraph.delete()
        }
        const hadTiles = !store.isInteractiveEditing() && renderer.tiledSceneCovered
        const copy = document.createElement('canvas')
        copy.width = source.width
        copy.height = source.height
        const context = copy.getContext('2d', { colorSpace: 'srgb' })
        if (!context) throw new Error('Pixel capture unavailable')
        renderer.renderFromEditorState(
          store.state,
          store.graph,
          store.textEditor,
          renderer.viewportWidth,
          renderer.viewportHeight,
          false,
          'scene',
          true
        )
        context.drawImage(source, 0, 0)
        const data = context.getImageData(192, 176, 1120, 192).data
        let ink = 0
        for (let i = 0; i < data.length; i += 4) if (data[i] < 40 && data[i + 3] === 255) ink++
        return {
          png: copy.toDataURL(),
          glyphs,
          ink,
          hadTiles,
          pixels: Array.from(data),
          viewport: {
            panX: renderer.panX,
            panY: renderer.panY,
            zoom: renderer.zoom,
            dpr: renderer.dpr
          }
        }
      })
      canvas.assertNoErrors()
      expect(result.glyphs).toHaveLength(4)
      expect(result.glyphs.every((glyph) => glyph > 0)).toBe(true)
      expect(result.ink).toBeGreaterThan(100)
      expect(result.hadTiles).toBe(tiled)
      expect(result.viewport).toEqual({ panX: 0, panY: 0, zoom: 1, dpr: 2 })
      await cdp.detach()
      return {
        png: Buffer.from(toUint8Array(result.png.split(',')[1])),
        dataURL: result.png,
        glyphs: result.glyphs
      }
    } finally {
      await lease.evaluate((release) => release?.())
      await lease.dispose()
    }
  } finally {
    await context.close()
  }
}

for (const gamut of ['srgb', 'p3'] as const) {
  test(`solid text is independent of tile history in emulated ${gamut}`, async ({
    browser,
    baseURL,
    browserName,
    page
  }, testInfo) => {
    test.skip(browserName !== 'chromium', 'Color-gamut emulation requires Chromium CDP')
    // Independent histories have no ordering dependency; drain both cleanups on failure.
    const [directCapture, retainedCapture] = await Promise.allSettled([
      captureText(browser, baseURL, gamut, false),
      captureText(browser, baseURL, gamut, true)
    ])
    if (directCapture.status === 'rejected') throw directCapture.reason
    if (retainedCapture.status === 'rejected') throw retainedCapture.reason
    const direct = directCapture.value
    const retained = retainedCapture.value
    const comparison = await compareHistoryPNGs(page, direct.dataURL, retained.dataURL)
    const report = JSON.stringify(
      { exactPNGMatch: retained.png.equals(direct.png), ...comparison },
      null,
      2
    )
    // Preserve the original exact mismatch, even when it satisfies the AA-edge contract.
    await Promise.all([
      writeFile(testInfo.outputPath('direct-first.png'), direct.png),
      writeFile(testInfo.outputPath('backing-first.png'), retained.png),
      writeFile(testInfo.outputPath('history-pixel-comparison.json'), report)
    ])
    await testInfo.attach('history-pixel-comparison', {
      body: report,
      contentType: 'application/json'
    })
    expect(retained.glyphs).toEqual(direct.glyphs)
    expect(comparison).toMatchObject({
      matches: true,
      sameDimensions: true,
      rejectedPixels: 0,
      alphaDifferences: 0,
      inkMaskDifferences: 0,
      outsideTextDifferences: 0,
      solidEndpointDifferences: 0,
      flatPixelDifferences: 0
    })
    expect(comparison.maxRgbDelta).toBeLessThanOrEqual(1)
  })
}
