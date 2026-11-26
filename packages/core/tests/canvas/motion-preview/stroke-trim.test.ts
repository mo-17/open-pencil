import { describe, spyOn, expect, test } from 'bun:test'

import { asCanvas } from '#core-tests/canvas/helpers'

import { initCanvasKit } from '@open-pencil/core/io'
import type { MotionVisualState } from '@open-pencil/motion'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'

import { renderBooleanOperation } from '#core/canvas/boolean'
import { motionProjectionFlags, motionTrimProjection } from '#core/canvas/motion-projection'
import { SkiaRenderer } from '#core/canvas/renderer/skia'
import { renderNode } from '#core/canvas/scene'

import { pageId, createRenderer, createCanvas, calls, visual } from './fixture'

describe('CanvasKit motion stroke trim', () => {
  test('projects curved trim length, normalized phase, full visibility, and zero visibility', () => {
    const graph = new SceneGraph()
    const vector = graph.createNode('VECTOR', pageId(graph), {
      width: 100,
      height: 100,
      vectorNetwork: {
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0 }
        ],
        segments: [
          {
            start: 0,
            end: 1,
            tangentStart: { x: 0, y: 100 },
            tangentEnd: { x: 0, y: 100 }
          }
        ],
        regions: []
      },
      strokes: [
        {
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          weight: 2,
          align: 'CENTER',
          dashPattern: [2, 3]
        }
      ]
    })
    const authored = structuredClone(graph.getNode(vector.id))
    const projected = (state: MotionVisualState): SceneNode => {
      const renderer = createRenderer()
      renderNode(renderer, asCanvas(createCanvas()), graph, vector.id, {
        motionVisualStates: new Map([[vector.id, state]])
      })
      return calls(renderer.renderShape)[0]?.[1] as SceneNode
    }

    const partial = projected(visual({ trimStart: 0.75, trimEnd: 1, trimOffset: 0.5 }))
    const dash = partial.strokes[0]?.dashPattern ?? []
    expect(dash).toHaveLength(2)
    expect(dash[0] + dash[1]).toBeGreaterThan(150)
    expect(
      Object.getOwnPropertySymbols(partial)
        .map((symbol) => Reflect.get(partial, symbol))
        .some((value) => typeof value === 'number' && value < 0)
    ).toBe(true)

    const full = projected(visual({ trimStart: 0, trimEnd: 1, trimOffset: 0.75 }))
    expect(full.strokes[0]?.dashPattern).toEqual([])
    expect(motionTrimProjection(full)).toEqual({ visibleFraction: 1, phase: 0.75 })
    const hidden = projected(visual({ trimStart: 0.4, trimEnd: 0.4 }))
    expect(hidden.strokes[0]?.opacity).toBe(0)
    expect(graph.getNode(vector.id)).toEqual(authored)
  })

  test('full trim overrides authored dashes for LINE, STAR, and POLYGON', () => {
    for (const type of ['LINE', 'STAR', 'POLYGON'] as const) {
      const graph = new SceneGraph()
      const node = graph.createNode(type, pageId(graph), {
        width: 80,
        height: 40,
        strokes: [
          {
            color: { r: 0, g: 0, b: 0, a: 1 },
            opacity: 1,
            visible: true,
            weight: 2,
            align: 'CENTER',
            dashPattern: [2, 3]
          }
        ]
      })
      const renderer = createRenderer()

      renderNode(renderer, asCanvas(createCanvas()), graph, node.id, {
        motionVisualStates: new Map([[node.id, visual({ trimStart: 0, trimEnd: 1 })]])
      })

      const projected = calls(renderer.renderShape)[0]?.[1] as SceneNode
      expect(projected.strokes[0]?.dashPattern).toEqual([])
    }
  })

  test('measures BOOLEAN trim against the final CanvasKit path', async () => {
    const ck = await initCanvasKit()
    const surface = ck.MakeSurface(128, 128)
    if (!surface) throw new Error('Boolean trim surface unavailable')
    const renderer = new SkiaRenderer(ck, surface)
    const graph = new SceneGraph()
    const authored = graph.createNode('BOOLEAN_OPERATION', pageId(graph), {
      width: 100,
      height: 100,
      booleanOperation: 'UNION',
      fills: [],
      strokes: [
        { color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 1, visible: true, weight: 2, align: 'CENTER' }
      ]
    })
    graph.createNode('RECTANGLE', authored.id, {
      width: 50,
      height: 50,
      fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, visible: true, opacity: 1 }]
    })
    const projected = {
      ...authored,
      ...motionProjectionFlags(-1, true, { visibleFraction: 0.25, phase: 0.6 })
    }
    const dash = spyOn(ck.PathEffect, 'MakeDash')
    const setEffect = spyOn(renderer.strokePaint, 'setPathEffect')
    const canvas = surface.getCanvas()
    const draw = spyOn(canvas, 'drawPath')
    try {
      renderBooleanOperation(renderer, canvas, projected, graph)
      expect(dash).toHaveBeenCalledWith([50, 150], -120)
      expect(draw).toHaveBeenCalled()
      expect(setEffect).toHaveBeenLastCalledWith(null)
    } finally {
      draw.mockRestore()
      setEffect.mockRestore()
      dash.mockRestore()
      renderer.destroy()
    }
  })
})
