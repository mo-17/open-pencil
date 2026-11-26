import { describe, expect, mock, test } from 'bun:test'

import { textVerticalOffset } from '@open-pencil/scene-graph/text'
import { repoPath } from '@open-pencil/test-support/paths'

import { renderText } from '#core/canvas/scene'
import { buildParagraph, isNodeFontLoaded } from '#core/canvas/text'
import { transformTextCase } from '#core/text/case'
import { fontManager } from '#core/text/font/manager'
import { fontFaceDemand, fontResolver } from '#core/text/resolver'

import {
  createMockCanvas,
  createMockRenderer,
  createTextRenderer,
  squareCommandsBlob,
  textNode
} from './render/fixture'

describe('text case and vertical alignment', () => {
  test('transforms display text without changing the source', () => {
    expect(transformTextCase('hello WORLD', 'ORIGINAL')).toBe('hello WORLD')
    expect(transformTextCase('hello World', 'UPPER')).toBe('HELLO WORLD')
    expect(transformTextCase('Hello WORLD', 'LOWER')).toBe('hello world')
    expect(transformTextCase('hello WORLD 42nd', 'TITLE')).toBe('Hello World 42nd')
  })

  test('computes top, center, and bottom paragraph offsets', () => {
    expect(textVerticalOffset(textNode({ height: 100, textAlignVertical: 'TOP' }), 20)).toBe(0)
    expect(textVerticalOffset(textNode({ height: 100, textAlignVertical: 'CENTER' }), 20)).toBe(40)
    expect(textVerticalOffset(textNode({ height: 100, textAlignVertical: 'BOTTOM' }), 20)).toBe(80)
  })

  test('lets text taller than its box overflow away from its alignment', () => {
    expect(textVerticalOffset(textNode({ height: 12, textAlignVertical: 'TOP' }), 20)).toBe(0)
    expect(textVerticalOffset(textNode({ height: 12, textAlignVertical: 'CENTER' }), 20)).toBe(-4)
    expect(textVerticalOffset(textNode({ height: 12, textAlignVertical: 'BOTTOM' }), 20)).toBe(-8)
  })
})

describe('renderText', () => {
  test('uses buildParagraph when fonts are loaded and node font is available', () => {
    const r = createMockRenderer()
    const canvas = createMockCanvas()

    renderText(r, canvas as never, textNode())

    expect(r.buildParagraph).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      halfLeading: true
    })
    expect(canvas.drawParagraph).toHaveBeenCalledTimes(1)
    expect(canvas.drawText).not.toHaveBeenCalled()
    expect(r._paragraph.delete).toHaveBeenCalledTimes(1)
  })

  test('skips text while the node font is not available', () => {
    const r = createMockRenderer({ nodeFontReadiness: mock(() => 'pending') })
    const canvas = createMockCanvas()

    renderText(r, canvas as never, textNode())

    expect(r.buildParagraph).not.toHaveBeenCalled()
    expect(canvas.drawParagraph).not.toHaveBeenCalled()
    expect(canvas.drawText).not.toHaveBeenCalled()
  })

  test('paints gradients through native paragraphs without outline font data', () => {
    const r = createMockRenderer()
    const canvas = createMockCanvas()

    renderText(r, canvas as never, textNode(), {
      type: 'GRADIENT_LINEAR',
      visible: true,
      opacity: 1,
      color: { r: 0, g: 0, b: 0, a: 1 },
      gradientStops: [],
      gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
    })

    expect(r.buildParagraph).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      halfLeading: true,
      foregroundPaint: r.fillPaint
    })
    expect(canvas.saveLayer).not.toHaveBeenCalled()
    expect(canvas.drawParagraph).toHaveBeenCalledTimes(1)
    expect(canvas.drawRect).not.toHaveBeenCalled()
    expect(r._paragraph.delete).toHaveBeenCalledTimes(1)
  })

  test('keeps native paragraph layout even when outline font data is available', async () => {
    const interData = await Bun.file(
      repoPath('packages/core/assets/InterVariable.ttf')
    ).arrayBuffer()
    await fontManager.markLoaded('Inter', 'Regular', interData)
    const r = createMockRenderer()
    const canvas = createMockCanvas()

    renderText(
      r,
      canvas as never,
      textNode({ text: 'OPEN', fontFamily: 'Inter', width: 120, height: 40 }),
      {
        type: 'GRADIENT_LINEAR',
        visible: true,
        opacity: 1,
        color: { r: 0, g: 0, b: 0, a: 1 },
        gradientStops: [],
        gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
      }
    )

    expect(canvas.drawPath).not.toHaveBeenCalled()
    expect(r.buildParagraph).toHaveBeenCalledTimes(1)
    expect(canvas.saveLayer).not.toHaveBeenCalled()
  })

  test('lays text out live when its fonts are loaded, and draws saved glyphs for a substituted face', () => {
    const node = textNode({
      derivedTextGlyphs: [
        { commandsBlob: new Uint8Array(), x: 0, y: 12, fontSize: 12, firstCharacter: 0, advance: 8 }
      ]
    })
    const ready = createMockRenderer()
    const readyCanvas = createMockCanvas()
    renderText(ready, readyCanvas as never, node)
    expect(ready.buildParagraph).toHaveBeenCalledTimes(1)
    expect(readyCanvas.drawPath).not.toHaveBeenCalled()

    const base = createMockRenderer()
    const substituted = createMockRenderer({
      nodeFontReadiness: mock(() => 'substituted'),
      ck: { ...base.ck, FillType: { EvenOdd: 0, Winding: 1 } }
    })
    const substitutedCanvas = createMockCanvas()
    renderText(substituted, substitutedCanvas as never, node)
    expect(substituted.buildParagraph).not.toHaveBeenCalled()
    expect(substitutedCanvas.drawPath).toHaveBeenCalled()
  })

  test('draws the text being edited from its live layout, not its saved glyphs', () => {
    const node = textNode({
      derivedTextGlyphs: [
        { commandsBlob: new Uint8Array(), x: 0, y: 12, fontSize: 12, firstCharacter: 0, advance: 8 }
      ]
    })
    const edited = createMockRenderer({ editingTextId: node.id })
    const editedCanvas = createMockCanvas()
    renderText(edited, editedCanvas as never, node)
    expect(edited.buildParagraph).toHaveBeenCalledTimes(1)
    expect(editedCanvas.drawPath).not.toHaveBeenCalled()

    const base = createMockRenderer()
    const other = createMockRenderer({
      editingTextId: 'another',
      nodeFontReadiness: mock(() => 'substituted'),
      ck: { ...base.ck, FillType: { EvenOdd: 0, Winding: 1 } }
    })
    const otherCanvas = createMockCanvas()
    renderText(other, otherCanvas as never, node)
    expect(other.buildParagraph).not.toHaveBeenCalled()
    expect(otherCanvas.drawPath).toHaveBeenCalled()
  })

  test('prefers resolved fonts over baked text pictures', () => {
    const r = createMockRenderer()
    const canvas = createMockCanvas()
    const node = textNode({ textPicture: new Uint8Array([1, 2, 3]) })

    renderText(r, canvas as never, node)

    expect(canvas.drawPicture).not.toHaveBeenCalled()
    expect(r.buildParagraph).toHaveBeenCalledTimes(1)
  })

  test('keeps derived glyph placement authoritative for text on a path', () => {
    const r = createMockRenderer()
    const canvas = createMockCanvas()
    const node = textNode({
      textPathBox: { x: 0, y: 0, width: 20, height: 20 },
      textPathData: {
        network: { vertices: [], segments: [], regions: [] },
        normalizedSize: { x: 20, y: 20 },
        tValue: 0,
        forward: true
      },
      derivedTextGlyphs: [
        {
          commandsBlob: squareCommandsBlob(),
          x: 2,
          y: 12,
          fontSize: 10,
          rotation: Math.PI / 4
        }
      ]
    })

    renderText(r, canvas as never, node)

    expect(canvas.drawPath).toHaveBeenCalledTimes(1)
    expect(canvas.rotate).toHaveBeenCalledTimes(1)
    expect(r.buildParagraph).not.toHaveBeenCalled()
    expect(canvas.drawParagraph).not.toHaveBeenCalled()
  })

  test('renders a live paragraph for finalized default-family substitution', () => {
    const r = createMockRenderer({ nodeFontReadiness: mock(() => 'substituted') })
    const canvas = createMockCanvas()
    const node = textNode({
      fontFamily: 'Geist',
      text: 'Edited text',
      textPicture: null,
      derivedTextGlyphs: null
    })

    renderText(r, canvas as never, node)

    expect(r.buildParagraph).toHaveBeenCalledTimes(1)
    expect(canvas.drawParagraph).toHaveBeenCalledTimes(1)
  })

  test.each(['ready', 'substituted'] as const)(
    'keeps derived path-text glyphs when its face is %s',
    (readiness) => {
      const base = createMockRenderer()
      const r = createMockRenderer({
        nodeFontReadiness: mock(() => readiness),
        ck: { ...base.ck, FillType: { EvenOdd: 0, Winding: 1 } }
      })
      const canvas = createMockCanvas()
      const node = textNode({
        fontFamily: 'Missing Path Font',
        textPathData: {
          network: { vertices: [], segments: [], regions: [] },
          normalizedSize: { x: 100, y: 20 },
          tValue: 0,
          forward: true
        },
        derivedTextGlyphs: [
          {
            commandsBlob: new Uint8Array(),
            x: 0,
            y: 0,
            rotation: 0,
            fontSize: 12
          }
        ]
      })

      renderText(r, canvas as never, node)

      expect(r.buildParagraph).not.toHaveBeenCalled()
    }
  )
  test('uses baked text pictures after font resolution is exhausted', () => {
    const r = createMockRenderer({ nodeFontReadiness: mock(() => 'exhausted') })
    const canvas = createMockCanvas()
    const node = textNode({ textPicture: new Uint8Array([1, 2, 3]) })

    renderText(r, canvas as never, node)

    expect(canvas.drawPicture).toHaveBeenCalledTimes(1)
    expect(r.buildParagraph).not.toHaveBeenCalled()
  })

  test('falls back to drawText only when fonts are NOT loaded', () => {
    const r = createMockRenderer({ fontsLoaded: false, fontProvider: null })
    const canvas = createMockCanvas()

    renderText(r, canvas as never, textNode())

    expect(canvas.drawText).toHaveBeenCalledTimes(1)
    expect(r.buildParagraph).not.toHaveBeenCalled()
  })

  test('does nothing for empty text', () => {
    const r = createMockRenderer()
    const canvas = createMockCanvas()

    renderText(r, canvas as never, textNode({ text: '' }))

    expect(r.buildParagraph).not.toHaveBeenCalled()
    expect(canvas.drawText).not.toHaveBeenCalled()
    expect(canvas.drawPicture).not.toHaveBeenCalled()
  })
})

describe('paragraph font weights', () => {
  test('bold Inter paragraph is wider than regular Inter', async () => {
    const { renderer, surface } = await createTextRenderer()
    await renderer.loadFonts()
    const regular = await Bun.file(repoPath('packages/core/assets/InterVariable.ttf')).arrayBuffer()
    const bold = await Bun.file(repoPath('packages/core/assets/InterVariable.ttf')).arrayBuffer()
    await fontManager.markLoaded('Inter', 'Regular', regular)
    await fontManager.markLoaded('Inter', 'Bold', bold)

    const base = textNode({
      text: 'World largest design',
      fontFamily: 'Inter',
      fontSize: 64,
      width: 1000,
      height: 100,
      fontWeight: 400,
      italic: false
    })
    const regularParagraph = buildParagraph(renderer, base)
    const boldParagraph = buildParagraph(renderer, { ...base, fontWeight: 700 })

    expect(boldParagraph.getLongestLine()).toBeGreaterThan(regularParagraph.getLongestLine())
    regularParagraph.delete()
    boldParagraph.delete()
    surface.delete()
  })

  test('shapes italic text when only the regular family face is available', async () => {
    const { renderer, surface } = await createTextRenderer()
    await renderer.loadFonts()
    const regular = await Bun.file(repoPath('packages/core/assets/InterVariable.ttf')).arrayBuffer()
    await fontManager.markLoaded('Inter', 'Regular', regular)
    const demand = fontFaceDemand('Inter', 'Regular Italic', 'Synthetic italic')
    fontResolver.reset(demand)
    fontResolver.exhaust(demand)
    const node = textNode({
      text: 'Synthetic italic',
      fontFamily: 'Inter',
      italic: true,
      width: 300,
      height: 40
    })

    expect(isNodeFontLoaded(renderer, node)).toBe(true)
    const paragraph = buildParagraph(renderer, node)
    paragraph.layout(300)
    expect(paragraph.getLongestLine()).toBeGreaterThan(0)

    paragraph.delete()
    fontResolver.reset(demand)
    surface.delete()
  })
})
