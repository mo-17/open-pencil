import { mock } from 'bun:test'

import { canvasMock } from '#core-tests/canvas/effects/helpers'
import { asDouble } from '#core-tests/canvas/helpers'

import { SkiaRenderer as SkiaRendererClass } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { type SceneNode } from '@open-pencil/scene-graph'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'
import { pixelLength } from '@open-pencil/scene-graph/text'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { createDerivedGlyphPathCache } from '#core/canvas/text/derived'

export function createMockCanvas() {
  return {
    drawParagraph: canvasMock('drawParagraph'),
    drawPicture: canvasMock('drawPicture'),
    drawText: canvasMock('drawText'),
    drawPath: canvasMock('drawPath'),
    drawRect: canvasMock('drawRect'),
    save: canvasMock('save'),
    saveLayer: mock(() => undefined),
    restore: canvasMock('restore'),
    clipRect: canvasMock('clipRect'),
    translate: canvasMock('translate'),
    scale: canvasMock('scale'),
    rotate: canvasMock('rotate')
  }
}

function createMockParagraph() {
  const paragraph = {
    delete: mock(() => undefined),
    getHeight: mock(() => 20),
    draw: mock((canvas: { drawParagraph: (...args: unknown[]) => void }, x: number, y: number) =>
      canvas.drawParagraph(paragraph, x, y)
    )
  }
  return paragraph
}

function createMockPicture() {
  return { delete: mock(() => undefined) }
}

export function createMockRenderer(overrides: Partial<Record<string, unknown>> = {}) {
  const paragraph = createMockParagraph()
  return asDouble<SkiaRenderer & { _paragraph: ReturnType<typeof createMockParagraph> }>({
    fontsLoaded: true,
    fontProvider: {},
    chromeFonts: { text: {} },
    textCaches: { derivedGlyphPaths: createDerivedGlyphPathCache() },
    fillPaint: { getColor: () => new Float32Array([0, 0, 0, 1]) },
    effectLayerPaint: {
      setBlendMode: mock(() => undefined),
      setColorFilter: mock(() => undefined),
      setImageFilter: mock(() => undefined)
    },
    ck: {
      MakePicture: mock(() => createMockPicture()),
      PathBuilder: class {
        moveTo = mock(() => this)
        lineTo = mock(() => this)
        cubicTo = mock(() => this)
        quadTo = mock(() => this)
        close = mock(() => this)
        setFillType = mock(() => this)
        delete = mock(() => undefined)
        detachAndDelete = mock(() => ({
          countPoints: mock(() => 0),
          delete: mock(() => undefined),
          setFillType: mock(() => undefined)
        }))
      },
      LTRBRect: mock((...args: number[]) => args),
      Color4f: mock((...args: number[]) => new Float32Array(args)),
      BlendMode: { SrcOver: 0, SrcIn: 1 },
      FillType: { EvenOdd: 0, Winding: 1 },
      ClipOp: { Intersect: 0 }
    },
    DEFAULT_FONT_SIZE: 14,
    isNodeFontLoaded: mock(() => true),
    nodeFontReadiness: mock(() => 'ready'),
    isTextPictureCurrent: mock(() => true),
    buildParagraph: mock(() => paragraph),
    _paragraph: paragraph,
    ...overrides
  })
}

export function textNode(overrides: Partial<SceneNode> = {}): SceneNode {
  return createDefaultNode(() => '0:1', 'TEXT', {
    text: 'Hello 你好',
    fontSize: 16,
    fontFamily: 'Arial',
    fontWeight: 400,
    italic: false,
    letterSpacing: pixelLength(0),
    lineHeight: null,
    textAlignHorizontal: 'LEFT',
    textAlignVertical: 'TOP',
    textAutoResize: 'NONE',
    textDecoration: 'NONE',
    textDirection: 'AUTO',
    styleRuns: [],
    ...overrides
  })
}

export function squareCommandsBlob(): Uint8Array {
  const blob = new Uint8Array(1 + 4 * 9 + 1)
  const view = new DataView(blob.buffer)
  let offset = 0
  for (const { command, x, y } of [
    { command: 1, x: 0, y: 0 },
    { command: 2, x: 1, y: 0 },
    { command: 2, x: 1, y: 1 },
    { command: 2, x: 0, y: 1 }
  ]) {
    blob[offset] = command
    view.setFloat32(offset + 1, x, true)
    view.setFloat32(offset + 5, y, true)
    offset += 9
  }
  blob[offset] = 0
  return blob
}

export async function createTextRenderer() {
  const ck = await getCanvasKit()
  const surface = expectDefined(ck.MakeSurface(400, 120), 'surface')
  const renderer = new SkiaRendererClass(ck, surface)
  return { renderer, surface }
}
