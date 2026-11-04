import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'

import { htmlPreviewText, renderHTMLModulePreview } from '#core/canvas/modules'
import { renderShapeUncached } from '#core/canvas/scene'
import { createHTMLModuleFrameOverrides } from '#core/plugins/html'

import {
  canvasMock,
  createMockCanvas,
  createMockRenderer
} from '#tests/engine/render/canvas/effects/helpers'
import { asCanvas } from '#tests/engine/render/canvas/helpers'

function htmlFrame(overrides: Partial<SceneNode> = {}): SceneNode {
  return createDefaultNode(() => 'html-1', 'FRAME', {
    ...createHTMLModuleFrameOverrides({
      html: '<style>p{color:red}</style><main><h1>Guide</h1><p>Safe &amp; visible</p></main>'
    }),
    width: 640,
    height: 400,
    ...overrides
  })
}

function rendererWithFont() {
  const labelFont = {
    getGlyphIDs: (value: string) => Array.from(value, (_, index) => index),
    getGlyphWidths: (glyphs: number[]) => glyphs.map(() => 6)
  }
  return createMockRenderer({
    zoom: 1,
    chromeFonts: {
      text: null,
      label: labelFont as never,
      size: null,
      value: null,
      sectionTitle: null,
      componentLabel: null
    }
  })
}

describe('HTML module canvas preview', () => {
  test('reduces markup to an inert deterministic summary', () => {
    expect(
      htmlPreviewText(
        '<!-- hidden --><style>.x{color:red}</style><h1>Title</h1><p>A &amp; B</p><script>alert(1)</script>'
      )
    ).toBe('Title · A & B')
  })

  test('draws the module badge and summary through the registered preview', () => {
    const canvas = { ...createMockCanvas(), drawText: canvasMock('drawText') }
    const renderer = rendererWithFont()

    expect(renderHTMLModulePreview(renderer, asCanvas(canvas), htmlFrame())).toBe(true)
    expect(canvas.drawText.mock.calls.map((call) => call[0])).toEqual([
      '</> HTML',
      'Guide · Safe & visible'
    ])
    expect(canvas.save).toHaveBeenCalledTimes(1)
    expect(canvas.clipRRect).toHaveBeenCalledTimes(1)
    expect(canvas.restore).toHaveBeenCalledTimes(1)
  })

  test('regular FRAME dispatches HTML while an unknown identity fails closed', () => {
    const renderer = rendererWithFont()
    const validCanvas = { ...createMockCanvas(), drawText: canvasMock('drawText') }
    renderShapeUncached(renderer, asCanvas(validCanvas), htmlFrame(), new SceneGraph())
    expect(validCanvas.drawText).toHaveBeenCalled()

    const invalidCanvas = { ...createMockCanvas(), drawText: canvasMock('drawText') }
    const invalid = htmlFrame({
      interactiveProps: {
        module: {
          version: 1,
          pluginId: 'unknown.plugin',
          moduleType: 'html',
          configVersion: 1,
          config: { html: '<p>x</p>' }
        }
      }
    })
    expect(renderHTMLModulePreview(renderer, asCanvas(invalidCanvas), invalid)).toBe(false)
    expect(invalidCanvas.drawText).not.toHaveBeenCalled()
  })
})
