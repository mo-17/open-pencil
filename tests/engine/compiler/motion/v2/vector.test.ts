import { describe, expect, test } from 'bun:test'

import { instrumentVectorMotionHTML } from '#compiler/adapters/react/motion/target'
import * as v from 'valibot'

import { compile, withDefaults } from '@open-pencil/compiler'
import { collectTree } from '@open-pencil/compiler/ir/collect/tree'
import type { IRElement } from '@open-pencil/compiler/ir/types'
import type { MotionSpec } from '@open-pencil/scene-graph/motion'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

import { requireMotion, rectangleCommandsBlob } from './fixture'

describe('compiler — MotionSpec vector geometry', () => {
  test('targets every source VECTOR geometry and preserves combined effect baselines', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const spec: MotionSpec = {
      version: 2,
      reducedMotion: 'allow',
      tracks: [
        {
          id: 'vector-hover',
          trigger: 'hover',
          keyframes: [
            {
              offset: 0,
              fillColor: { r: 1, g: 0, b: 0, a: 1 },
              strokeColor: { r: 0, g: 0, b: 0, a: 1 },
              strokeWidth: 2,
              width: 100,
              height: 40,
              trimStart: 0,
              trimEnd: 0.5,
              blur: 0
            },
            {
              offset: 1,
              fillColor: { r: 0, g: 0, b: 1, a: 1 },
              strokeColor: { r: 0, g: 1, b: 0, a: 1 },
              strokeWidth: 6,
              width: 150,
              height: 80,
              trimStart: 0,
              trimEnd: 1,
              blur: 12
            }
          ],
          timing: { durationMs: 200, fill: 'none' }
        }
      ]
    }
    const vector = graph.createNode('VECTOR', pageId, {
      width: 100,
      height: 40,
      vectorNetwork: {
        vertices: [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
          { x: 60, y: 20 },
          { x: 100, y: 20 }
        ],
        segments: [
          { start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
          { start: 2, end: 3, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }
        ],
        regions: [
          { windingRule: 'NONZERO', loops: [[0]] },
          { windingRule: 'NONZERO', loops: [[1]] }
        ]
      },
      fills: [
        {
          type: 'GRADIENT_LINEAR',
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          gradientStops: [
            { position: 0, color: { r: 1, g: 1, b: 0, a: 1 } },
            { position: 1, color: { r: 0, g: 1, b: 1, a: 1 } }
          ],
          gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
        },
        {
          type: 'SOLID',
          color: { r: 0.2, g: 0.3, b: 0.4, a: 1 },
          opacity: 0.8,
          visible: true
        }
      ],
      strokes: [
        {
          color: { r: 0.1, g: 0.2, b: 0.3, a: 1 },
          opacity: 0.75,
          visible: true,
          weight: 2,
          align: 'CENTER',
          dashPattern: [2, 3]
        }
      ],
      effects: [
        {
          type: 'LAYER_BLUR',
          visible: true,
          radius: 6,
          spread: 0,
          offset: { x: 0, y: 0 },
          color: { r: 0, g: 0, b: 0, a: 0 }
        },
        {
          type: 'DROP_SHADOW',
          visible: true,
          radius: 4,
          spread: 3,
          offset: { x: 2, y: 3 },
          color: { r: 0, g: 0, b: 0, a: 0.4 }
        },
        {
          type: 'INNER_SHADOW',
          visible: true,
          radius: 2,
          spread: 0,
          offset: { x: 1, y: 1 },
          color: { r: 0, g: 0, b: 0, a: 0.2 }
        }
      ],
      motion: spec
    })
    const ir = collectTree(graph, pageId)
    const element = ir.children[0] as IRElement
    expect(element.motion?.target?.fillIndex).toBe(1)
    expect(element.rawHtml).not.toContain('<feDropShadow')
    expect(element.rawHtml).toContain('<feGaussianBlur')
    const instrumented = instrumentVectorMotionHTML(
      element.rawHtml ?? '',
      requireMotion(element),
      vector.id
    )
    expect((instrumented.match(/var\(--op-motion-vector-fill/g) ?? []).length).toBe(2)
    expect((instrumented.match(/var\(--op-motion-vector-stroke,/g) ?? []).length).toBe(2)
    expect(instrumented).not.toContain('stroke-opacity="0.75"')
    expect((instrumented.match(/pathLength="1"/g) ?? []).length).toBe(2)
    expect(instrumented).toContain(
      'stroke-dasharray="var(--op-motion-vector-trim-visible) var(--op-motion-vector-trim-hidden)"'
    )
    expect(instrumented).toContain('preserveAspectRatio="none"')

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ packageName: 'motion-vector-target', devMode: false })
    })
    const css = out.files.get('src/__motion.css') as string
    expect(css).toContain('filter: blur(6px) drop-shadow(2px 3px 7px')
    const runtime = out.files.get('src/__motion-runtime.ts') as string
    const registrySource = /const registry: Record<string, MotionSpec> = (.+)\n/.exec(runtime)?.[1]
    expect(registrySource).toBeDefined()
    const registry = v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.record(
          v.string(),
          v.looseObject({
            tracks: v.array(
              v.looseObject({
                keyframes: v.array(v.looseObject({ filter: v.optional(v.string()) }))
              })
            )
          })
        )
      ),
      registrySource ?? '{}'
    )
    const frames = Object.values(registry)[0]?.tracks[0]?.keyframes ?? []
    expect(frames[0]?.filter).toContain('blur(0px) drop-shadow(2px 3px 7px')
    expect(runtime).toContain('"--op-motion-vector-trim-visible":"1"')
  })

  test('keeps no-centerline imported vectors visible and rejects width/trim stroke channels', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const vector = graph.createNode('VECTOR', pageId, {
      width: 24,
      height: 24,
      fillGeometry: [{ windingRule: 'NONZERO', commandsBlob: rectangleCommandsBlob(2, 2, 20, 20) }],
      strokeGeometry: [
        { windingRule: 'NONZERO', commandsBlob: rectangleCommandsBlob(2, 2, 20, 20) }
      ],
      strokes: [
        {
          color: { r: 1, g: 0, b: 0, a: 1 },
          opacity: 0.5,
          visible: true,
          weight: 2,
          align: 'CENTER'
        }
      ],
      motion: {
        version: 2,
        tracks: [
          {
            id: 'outline-stroke',
            trigger: 'mount',
            keyframes: [
              {
                offset: 0,
                strokeColor: { r: 1, g: 0, b: 0, a: 1 },
                strokeWidth: 2,
                trimStart: 0,
                trimEnd: 0.5
              },
              {
                offset: 1,
                strokeColor: { r: 0, g: 0, b: 1, a: 1 },
                strokeWidth: 8,
                trimStart: 0.5,
                trimEnd: 1
              }
            ],
            timing: { durationMs: 100 }
          }
        ]
      }
    })

    const tree = collectTree(graph, pageId)
    const element = tree.children[0] as IRElement
    expect(element.motion?.target?.vectorStrokeTarget).toBe('outline')
    expect(tree.warnings.some((warning) => warning.code === 'motion-vector-outline-static')).toBe(
      true
    )
    expect(
      element.motion?.tracks[0]?.keyframes.every((frame) => frame.strokeWidth === undefined)
    ).toBe(true)
    expect(
      element.motion?.tracks[0]?.keyframes.every((frame) => frame.trimStart === undefined)
    ).toBe(true)
    const instrumented = instrumentVectorMotionHTML(
      element.rawHtml ?? '',
      requireMotion(element),
      vector.id
    )
    expect(instrumented).toContain('data-op-paint="stroke-outline"')
    expect(instrumented).toContain('fill="var(--op-motion-vector-stroke,')
    expect(instrumented).not.toContain('fill-opacity="0.5"')
    expect(instrumented).toContain('stroke="none"')
    expect(instrumented).not.toContain('display="none"')

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ packageName: 'motion-outline-only', devMode: false })
    })
    expect(out.warnings.some((warning) => warning.code === 'motion-vector-outline-static')).toBe(
      true
    )
    expect(out.files.get('src/App.tsx') as string).not.toContain('display=\\"none\\"')
  })

  test('fails closed per paint channel for empty, fill-only, and stroke-only VECTOR geometry', () => {
    const fixtures = [
      { name: 'empty', fillGeometry: false, strokeGeometry: false },
      { name: 'fill-only', fillGeometry: true, strokeGeometry: false },
      { name: 'stroke-only', fillGeometry: false, strokeGeometry: true }
    ] as const

    for (const fixture of fixtures) {
      const graph = makeSceneGraph()
      const pageId = firstPageId(graph)
      const vector = graph.createNode('VECTOR', pageId, {
        width: 20,
        height: 20,
        fillGeometry: fixture.fillGeometry
          ? [{ windingRule: 'NONZERO', commandsBlob: rectangleCommandsBlob(2, 2, 16, 16) }]
          : [],
        strokeGeometry: fixture.strokeGeometry
          ? [{ windingRule: 'NONZERO', commandsBlob: rectangleCommandsBlob(2, 2, 16, 16) }]
          : [],
        fills: [
          {
            type: 'SOLID',
            color: { r: 1, g: 0, b: 0, a: 1 },
            opacity: 1,
            visible: true
          }
        ],
        strokes: [
          {
            color: { r: 0, g: 0, b: 0, a: 1 },
            opacity: 1,
            visible: true,
            weight: 2,
            align: 'CENTER'
          }
        ],
        motion: {
          version: 2,
          tracks: [
            {
              id: `${fixture.name}-vector-paint`,
              trigger: 'mount',
              keyframes: [
                {
                  offset: 0,
                  fillColor: { r: 1, g: 0, b: 0, a: 1 },
                  strokeColor: { r: 0, g: 0, b: 0, a: 1 },
                  strokeWidth: 2,
                  trimStart: 0,
                  trimEnd: 0.5
                },
                {
                  offset: 1,
                  fillColor: { r: 0, g: 0, b: 1, a: 1 },
                  strokeColor: { r: 0, g: 1, b: 0, a: 1 },
                  strokeWidth: 8,
                  trimStart: 0.5,
                  trimEnd: 1
                }
              ],
              timing: { durationMs: 100 }
            }
          ]
        }
      })

      const tree = collectTree(graph, pageId)
      const element = tree.children[0] as IRElement
      const keyframes = element.motion?.tracks[0]?.keyframes ?? []
      expect(tree.warnings.some((warning) => warning.code === 'motion-vector-paint-static')).toBe(
        true
      )
      expect(tree.warnings.some((warning) => warning.code === 'motion-vector-outline-static')).toBe(
        true
      )
      expect(
        keyframes.every((frame) => (frame.fillColor !== undefined) === fixture.fillGeometry)
      ).toBe(true)
      expect(
        keyframes.every((frame) => (frame.strokeColor !== undefined) === fixture.strokeGeometry)
      ).toBe(true)
      expect(keyframes.every((frame) => frame.strokeWidth === undefined)).toBe(true)
      expect(keyframes.every((frame) => frame.trimStart === undefined)).toBe(true)
      expect(keyframes.every((frame) => frame.trimEnd === undefined)).toBe(true)

      const instrumented = instrumentVectorMotionHTML(
        element.rawHtml ?? '',
        requireMotion(element),
        vector.id
      )
      expect(instrumented.includes('--op-motion-vector-fill')).toBe(fixture.fillGeometry)
      expect(instrumented.includes('--op-motion-vector-stroke')).toBe(fixture.strokeGeometry)
      if (fixture.name === 'empty') {
        expect(element.rawHtml).not.toContain('<rect')
        expect(element.rawHtml).not.toContain('<path')
      }

      const out = compile({
        graph,
        pageIds: [pageId],
        options: withDefaults({ packageName: `motion-${fixture.name}-vector`, devMode: false })
      })
      expect(out.warnings.some((warning) => warning.code === 'motion-vector-paint-static')).toBe(
        true
      )
    }
  })
})
