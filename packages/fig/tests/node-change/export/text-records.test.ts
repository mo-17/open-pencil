import { describe, expect, test } from 'bun:test'

import { symbolDataOf } from '#fig/instance-overrides/types'
import {
  EMPTY_EXPORT_RUNTIME,
  sceneNodeToKiwi,
  type FigNodeChangeExportRuntime
} from '#fig/node-change/index'

import { SceneGraph } from '@open-pencil/scene-graph'
import { percentLength, pixelLength } from '@open-pencil/scene-graph/text'
import { expectDefined } from '@open-pencil/test-support/assert'

const ALIGNMENT_RUNTIME: FigNodeChangeExportRuntime = {
  getGlyphOutlineMetrics: () => [
    { commands: [{ type: 'M', x: 0, y: 0 }], x: 0, advance: 10 },
    { commands: [{ type: 'M', x: 0, y: 0 }], x: 10, advance: 10 }
  ],
  getFontVerticalMetrics: () => ({
    ascent: 14,
    descent: 2,
    naturalLineHeight: 16
  })
}

function required<T>(value: T | null | undefined, label: string): T {
  if (value == null) throw new Error(`Expected ${label}`)
  return value
}

function expectGeneratedTextAlignment(
  alignment: 'LEFT' | 'CENTER' | 'RIGHT',
  offset: number
): void {
  const graph = new SceneGraph()
  const text = graph.createNode('TEXT', graph.getPages()[0].id, {
    text: 'AB',
    width: 100,
    height: 40,
    fontSize: 16,
    textAlignHorizontal: alignment,
    textAlignVertical: 'CENTER'
  })
  const [change] = sceneNodeToKiwi(text, { sessionID: 1, localID: 1 }, 0, { value: 2 }, graph, [], {
    fontDigestMap: new Map([['Inter|Regular', new Uint8Array([1, 2, 3])]]),
    glyphBlobMap: new Map(),
    runtime: ALIGNMENT_RUNTIME
  })
  const derived = required(change.derivedTextData, 'derived text data')
  const glyphs = required(derived.glyphs, 'derived glyphs')
  const baseline = required(derived.baselines?.[0], 'derived baseline')

  expect(glyphs.map((glyph) => glyph.position.x)).toEqual([offset, offset + 10])
  expect(baseline.position).toEqual({ x: offset, y: 26 })
  expect(baseline.width).toBe(20)
  expect(baseline.lineY).toBe(10)
  expect(baseline.lineHeight).toBe(20)
  expect(baseline.endCharacter).toBe(2)
  expect(baseline.lineAscent).toBe(14)
  expect(glyphs.map((glyph) => glyph.position.y)).toEqual([26, 26])
  expect(glyphs.map((glyph) => glyph.advance)).toEqual([0.625, 0.625])
  expect(derived.logicalIndexToCharacterOffsetMap).toEqual([0, 10])
  expect(derived.layoutSize).toEqual({ x: 100, y: 40 })
}

describe('@open-pencil/fig text record export', () => {
  test('merges edited text into an existing override path', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const component = graph.createNode('COMPONENT', page.id)
    const sourceText = graph.createNode('TEXT', component.id, {
      overrideKey: '2:20',
      text: 'Default'
    })
    const created = graph.createInstance(component.id, page.id)
    expect(created).toBeDefined()
    const instance = expectDefined(created, 'instance')
    const targetText = graph.getChildren(instance.id)[0]
    expect(targetText).toBeDefined()
    const originalOverride = {
      guidPath: { guids: [{ sessionID: 2, localID: 20 }] },
      textData: { characters: 'Stale' },
      opacity: 0.5
    }
    graph.updateNode(instance.id, {
      instanceOverrides: {
        self: new Map(),
        descendants: new Map([[targetText.id, new Map([['text', 'Edited']])]])
      },
      source: {
        ...instance.source,
        fig: {
          ...instance.source.fig,
          symbolOverrides: [originalOverride]
        }
      }
    })

    const [change] = sceneNodeToKiwi(
      graph.getNode(instance.id) ?? instance,
      { sessionID: 1, localID: 1 },
      0,
      { value: 2 },
      graph,
      []
    )

    expect(sourceText.overrideKey).toBe('2:20')
    // Figma writes a text claim with its lines, as the layer's own record has them.
    expect(symbolDataOf(change)?.symbolOverrides).toEqual([
      {
        ...originalOverride,
        textData: {
          characters: 'Edited',
          lines: [
            {
              indentationLevel: 0,
              isFirstLineOfList: false,
              lineType: 'PLAIN',
              listStartOffset: 0,
              sourceDirectionality: 'AUTO',
              styleId: 0
            }
          ]
        }
      }
    ])
  })

  // Recorded in Figma 126's clipboard: 150% line height as RAW 1.5, 10% letter spacing as PERCENT.
  test('writes percent lengths as Figma does, on the text and its ranges', () => {
    const graph = new SceneGraph()
    const text = graph.createNode('TEXT', graph.getPages()[0].id, {
      text: 'Hello',
      fontSize: 20,
      lineHeight: percentLength(150),
      letterSpacing: percentLength(10),
      styleRuns: [{ start: 0, length: 2, style: { lineHeight: pixelLength(30) } }]
    })
    const [change] = sceneNodeToKiwi(text, { sessionID: 1, localID: 1 }, 0, { value: 2 }, graph, [])
    expect(change.lineHeight).toEqual({ value: 1.5, units: 'RAW' })
    expect(change.letterSpacing).toEqual({ value: 10, units: 'PERCENT' })
    expect(change.textData?.styleOverrideTable).toEqual([
      expect.objectContaining({ lineHeight: { value: 30, units: 'PIXELS' } })
    ])
  })

  test('writes styled ranges with the characters of a text claim, as Figma does', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const component = graph.createNode('COMPONENT', page.id)
    graph.createNode('TEXT', component.id, {
      overrideKey: '2:20',
      text: 'Hello world',
      fontSize: 12
    })
    const instance = expectDefined(graph.createInstance(component.id, page.id), 'instance')
    const [text] = graph.getChildren(instance.id)
    // Recorded by a script that restyles the first word only; the characters are unchanged.
    graph.updateNode(text.id, {
      styleRuns: [{ start: 0, length: 5, style: { fontSize: 30 } }]
    })
    graph.updateNode(instance.id, {
      instanceOverrides: {
        self: new Map(),
        descendants: new Map([[text.id, new Map<string, unknown>([['styleRuns', text.styleRuns]])]])
      }
    })

    const [change] = sceneNodeToKiwi(
      instance,
      { sessionID: 1, localID: 1 },
      0,
      { value: 2 },
      graph,
      []
    )

    const [claim] = symbolDataOf(change)?.symbolOverrides ?? []
    // The first word takes style 1; the rest keep the layer's own style, 0.
    expect(claim.textData).toMatchObject({
      characters: 'Hello world',
      characterStyleIDs: [1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0],
      styleOverrideTable: [expect.objectContaining({ styleID: 1, fontSize: 30 })]
    })
  })

  test('writes style overrides as the layer’s own record claims them, in the component’s scale', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const component = graph.createNode('COMPONENT', page.id)
    graph.createNode('RECTANGLE', component.id, { overrideKey: '2:20', strokeWeight: 2 })
    graph.createNode('TEXT', component.id, {
      overrideKey: '2:21',
      text: 'A',
      lineHeight: pixelLength(30)
    })
    const instance = expectDefined(graph.createInstance(component.id, page.id), 'instance')
    const [rect, text] = graph.getChildren(instance.id)
    // Placed at twice the component's size, as a scaled instance is.
    graph.updateNode(instance.id, { componentScale: 2 })
    graph.updateNode(rect.id, { strokeWeight: 8, strokeAlign: 'CENTER', cornerSmoothing: 0.6 })
    graph.updateNode(text.id, { lineHeight: null, letterSpacing: pixelLength(4) })
    graph.updateNode(instance.id, {
      instanceOverrides: {
        self: new Map(),
        descendants: new Map([
          [
            rect.id,
            new Map<string, unknown>([
              ['strokeWeight', 8],
              ['strokeAlign', 'CENTER'],
              ['cornerSmoothing', 0.6]
            ])
          ],
          [
            text.id,
            new Map<string, unknown>([
              ['lineHeight', null],
              ['letterSpacing', pixelLength(4)]
            ])
          ]
        ])
      },
      source: {
        ...instance.source,
        fig: {
          ...instance.source.fig,
          // A stale claim read from the file, replaced by the edit.
          symbolOverrides: [
            {
              guidPath: { guids: [{ sessionID: 2, localID: 20 }] },
              strokeWeight: 1
            }
          ]
        }
      }
    })

    const [change] = sceneNodeToKiwi(
      graph.getNode(instance.id) ?? instance,
      { sessionID: 1, localID: 1 },
      0,
      { value: 2 },
      graph,
      []
    )

    expect(symbolDataOf(change)?.symbolOverrides).toEqual([
      {
        guidPath: { guids: [{ sessionID: 2, localID: 20 }] },
        strokeWeight: 4,
        // Figma reads a missing alignment as centred, so the claim spells it out.
        strokeAlign: 'CENTER',
        cornerSmoothing: 0.6
      },
      {
        guidPath: { guids: [{ sessionID: 2, localID: 21 }] },
        lineHeight: { value: 100, units: 'PERCENT' },
        letterSpacing: { value: 2, units: 'PIXELS' }
      }
    ])
  })

  test('writes text shaped by the runtime as derived text data', () => {
    const graph = new SceneGraph()
    const text = graph.createNode('TEXT', graph.getPages()[0].id, {
      text: 'A',
      width: 20,
      height: 20,
      fontSize: 16
    })
    const blobs: Uint8Array[] = []
    const runtime: FigNodeChangeExportRuntime = {
      ...EMPTY_EXPORT_RUNTIME,
      shapeText: () => ({
        glyphs: [
          {
            commands: [{ type: 'M', x: 0, y: 0 }, { type: 'L', x: 8, y: 16 }, { type: 'Z' }],
            x: 0,
            y: 15,
            fontSize: 16,
            firstCharacter: 0,
            advance: 10
          }
        ],
        baselines: [
          {
            firstCharacter: 0,
            endCharacter: 1,
            position: { x: 0, y: 15 },
            width: 10,
            lineY: 0,
            lineHeight: 19,
            lineAscent: 15
          }
        ],
        logicalIndexToCharacterOffsetMap: [0]
      })
    }

    const [change] = sceneNodeToKiwi(
      text,
      { sessionID: 1, localID: 1 },
      0,
      { value: 2 },
      graph,
      blobs,
      {
        fontDigestMap: new Map([['Inter|Regular', new Uint8Array([1, 2, 3])]]),
        glyphBlobMap: new Map(),
        runtime
      }
    )

    expect(change.derivedTextData?.glyphs).toHaveLength(1)
    expect(change.derivedTextData?.baselines?.[0]?.position.y).toBe(15)
    expect(blobs).toHaveLength(1)
  })

  test('bakes horizontal text alignment into generated glyph positions', () => {
    const expectedOffsets = { LEFT: 0, CENTER: 40, RIGHT: 80 } as const
    for (const [alignment, offset] of Object.entries(expectedOffsets)) {
      expectGeneratedTextAlignment(alignment as keyof typeof expectedOffsets, offset)
    }
  })

  test('excludes trailing whitespace and uses Unicode code-point indices', () => {
    const graph = new SceneGraph()
    const text = graph.createNode('TEXT', graph.getPages()[0].id, {
      text: '🐸 ',
      width: 100,
      height: 40,
      fontSize: 16,
      textAlignHorizontal: 'CENTER',
      textAlignVertical: 'CENTER'
    })
    const [change] = sceneNodeToKiwi(
      text,
      { sessionID: 1, localID: 1 },
      0,
      { value: 2 },
      graph,
      [],
      {
        fontDigestMap: new Map([['Inter|Regular', new Uint8Array([1, 2, 3])]]),
        glyphBlobMap: new Map(),
        runtime: ALIGNMENT_RUNTIME
      }
    )
    const derived = required(change.derivedTextData, 'derived text data')
    const glyphs = required(derived.glyphs, 'derived glyphs')
    const baseline = required(derived.baselines?.[0], 'derived baseline')

    expect(glyphs.map((glyph) => glyph.position.x)).toEqual([45, 55])
    expect(baseline.position.x).toBe(45)
    expect(baseline.width).toBe(20)
    expect(baseline.endCharacter).toBe(2)
    expect(glyphs.map((glyph) => glyph.firstCharacter)).toEqual([0, 1])
    expect(derived.logicalIndexToCharacterOffsetMap).toEqual([0, 10])
  })

  test('preserves zero-advance generated glyph metrics', () => {
    const graph = new SceneGraph()
    const text = graph.createNode('TEXT', graph.getPages()[0].id, {
      text: 'A\u0301',
      width: 100,
      height: 20,
      fontSize: 16,
      textAlignHorizontal: 'CENTER'
    })
    const runtime: FigNodeChangeExportRuntime = {
      getGlyphOutlineMetrics: () => [
        { commands: [{ type: 'M', x: 0, y: 0 }], x: 0, advance: 10 },
        { commands: [{ type: 'M', x: 0, y: 0 }], x: 10, advance: 0 }
      ]
    }
    const [change] = sceneNodeToKiwi(
      text,
      { sessionID: 1, localID: 1 },
      0,
      { value: 2 },
      graph,
      [],
      {
        fontDigestMap: new Map([['Inter|Regular', new Uint8Array([1, 2, 3])]]),
        glyphBlobMap: new Map(),
        runtime: runtime
      }
    )
    const glyphs = required(change.derivedTextData?.glyphs, 'derived glyphs')

    expect(glyphs.map((glyph) => glyph.position.x)).toEqual([45, 55])
    expect(glyphs.map((glyph) => glyph.advance)).toEqual([0.625, 0])
  })

  test('keeps derived text metadata but omits the glyph field when outlines are unavailable', () => {
    const graph = new SceneGraph()
    const text = graph.createNode('TEXT', graph.getPages()[0].id, {
      text: '整理行囊',
      width: 80,
      height: 20,
      fontSize: 16
    })
    const blobs: Uint8Array[] = []

    const [change] = sceneNodeToKiwi(
      text,
      { sessionID: 1, localID: 1 },
      0,
      { value: 2 },
      graph,
      blobs,
      {
        fontDigestMap: new Map([['Inter|Regular', new Uint8Array([1, 2, 3])]])
      }
    )

    expect(change.textData?.characters).toBe('整理行囊')
    expect(change.derivedTextData).toBeDefined()
    expect(change.derivedTextData?.glyphs).toEqual([])
    expect(change.derivedTextData?.fontMetaData).toHaveLength(1)
    expect(change.derivedTextData?.layoutSize).toEqual({ x: 80, y: 20 })
    expect(blobs).toHaveLength(0)
  })

  test('preserves imported derived glyphs without runtime outlines', () => {
    const graph = new SceneGraph()
    const commandsBlob = new Uint8Array([1, 2, 3])
    const text = graph.createNode('TEXT', graph.getPages()[0].id, {
      text: 'A',
      width: 20,
      height: 20,
      fontSize: 16,
      textAlignHorizontal: 'CENTER',
      derivedTextGlyphs: [{ commandsBlob, x: 0, y: 16, fontSize: 16, rotation: 0 }]
    })
    const blobs: Uint8Array[] = []

    const [change] = sceneNodeToKiwi(
      text,
      { sessionID: 1, localID: 1 },
      0,
      { value: 2 },
      graph,
      blobs,
      {
        fontDigestMap: new Map([['Inter|Regular', new Uint8Array([1, 2, 3])]])
      }
    )

    expect(change.derivedTextData?.glyphs).toHaveLength(1)
    expect(change.derivedTextData?.glyphs?.[0]?.position?.x).toBe(0)
    expect(blobs).toEqual([commandsBlob])
  })
})
