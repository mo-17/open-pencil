import { describe, expect, mock, test } from 'bun:test'

import { canvasMock } from '#core-tests/canvas/effects/helpers'

import { SceneGraph } from '@open-pencil/scene-graph'
import type { Fill } from '@open-pencil/scene-graph'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'

import { applyFill } from '#core/canvas/fills/paint'
import { clearPatternTiles } from '#core/canvas/patterns/tiles'

import { asRenderer } from './helpers'

function createRenderer() {
  // The pattern cache owns the CanvasKit shader until the tile is invalidated.
  const patternShader = { id: 'pattern-shader', delete: mock(() => undefined) }
  const picture = {
    makeShader: mock(() => patternShader),
    delete: mock(() => undefined)
  }
  const recorder = {
    beginRecording: mock(() => ({
      drawRect: canvasMock('drawRect'),
      drawRRect: canvasMock('drawRRect'),
      restore: canvasMock('restore'),
      save: canvasMock('save'),
      scale: canvasMock('scale'),
      translate: canvasMock('translate')
    })),
    finishRecordingAsPicture: mock(() => picture),
    delete: mock(() => undefined)
  }

  return asRenderer({
    fontGeneration: 0,
    viewportImageRendering: false,
    renderingSceneBacking: false,
    worldViewport: { x: 0, y: 0, w: 0, h: 0 },
    renderNode: mock(() => undefined),
    fillPaint: {
      setShader: mock(() => undefined),
      setColor: mock(() => undefined),
      setColorComponents: mock(() => undefined),
      setAlphaf: mock(() => undefined),
      setBlendMode: mock(() => undefined)
    },
    ck: {
      BlendMode: { SrcOver: 'source-over' },
      Color4f: mock((r, g, b, a) => ['color', r, g, b, a]),
      FilterMode: { Linear: 'linear' },
      LTRBRect: mock((left, top, right, bottom) => [left, top, right, bottom]),
      PictureRecorder: mock(() => recorder),
      TileMode: { Repeat: 'repeat' }
    },
    images: { supersampledOutput: null },
    resolveFillColor: mock((fill: Fill) => fill.color),
    makeRRect: mock(() => 'rrect'),
    testShader: patternShader
  })
}

const node = createDefaultNode(() => '1:2', 'RECTANGLE', { width: 100, height: 100 })

describe('schema fill fallback rendering', () => {
  test('renders pattern fills from referenced source nodes', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const source = graph.createNode('RECTANGLE', page.id, {
      width: 10,
      height: 10,
      fills: [
        {
          type: 'SOLID',
          color: { r: 1, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true
        }
      ]
    })
    source.source.id = '12:34'
    const renderer = createRenderer()
    const fill: Fill = {
      type: 'PATTERN',
      sourceNodeId: '12:34',
      patternSpacing: { x: 0.25, y: 0.4 },
      color: { r: 0.2, g: 0.3, b: 0.4, a: 0.8 },
      opacity: 1,
      visible: true
    }

    expect(applyFill(renderer, fill, node, graph)).toBe(true)
    expect(renderer.fillPaint.setShader).toHaveBeenLastCalledWith(renderer.testShader)
    expect(renderer.testShader.delete).not.toHaveBeenCalled()
    clearPatternTiles(renderer)
    expect(renderer.testShader.delete).toHaveBeenCalledTimes(1)
    expect(renderer.fillPaint.setColorComponents).not.toHaveBeenCalledWith(0.2, 0.3, 0.4, 0.8)
  })

  test.each(['PATTERN', 'NOISE'] as const)('renders %s fills as solid fallback', (type) => {
    const renderer = createRenderer()
    const fill: Fill = {
      type,
      color: { r: 0.2, g: 0.3, b: 0.4, a: 0.8 },
      opacity: 1,
      visible: true
    }

    expect(applyFill(renderer, fill, node, new SceneGraph())).toBe(true)
    expect(renderer.fillPaint.setColorComponents).toHaveBeenCalledWith(0.2, 0.3, 0.4, 0.8)
  })
})
