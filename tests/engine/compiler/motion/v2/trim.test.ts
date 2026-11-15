import { describe, expect, test } from 'bun:test'

import { instrumentVectorMotionHTML } from '#compiler/adapters/react/motion/target'

import { compile, withDefaults } from '@open-pencil/compiler'
import { collectTree } from '@open-pencil/compiler/ir/collect/tree'
import type { IRElement } from '@open-pencil/compiler/ir/types'
import type { MotionSpec } from '@open-pencil/scene-graph/motion'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

import { rectangleCommandsBlob, requireMotion } from './fixture'

describe('compiler — MotionSpec boolean and generated geometry', () => {
  test('animates a resolved BOOLEAN_OPERATION path without emitting its source operands', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const boolean = graph.createNode('BOOLEAN_OPERATION', pageId, {
      width: 20,
      height: 20,
      fillGeometry: [{ windingRule: 'NONZERO', commandsBlob: rectangleCommandsBlob(2, 2, 16, 16) }],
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
            id: 'resolved-boolean',
            trigger: 'mount',
            keyframes: [
              {
                offset: 0,
                width: 20,
                height: 20,
                fillColor: { r: 1, g: 0, b: 0, a: 1 },
                strokeColor: { r: 0, g: 0, b: 0, a: 1 },
                strokeWidth: 2,
                trimStart: 0,
                trimEnd: 0.5
              },
              {
                offset: 1,
                width: 40,
                height: 30,
                fillColor: { r: 0, g: 0, b: 1, a: 1 },
                strokeColor: { r: 0, g: 1, b: 0, a: 1 },
                strokeWidth: 6,
                trimStart: 0,
                trimEnd: 1
              }
            ],
            timing: { durationMs: 100 }
          }
        ]
      }
    })
    const operand = graph.createNode('RECTANGLE', boolean.id, {
      width: 8,
      height: 8,
      fills: [
        {
          type: 'SOLID',
          color: { r: 0, g: 1, b: 0, a: 1 },
          opacity: 1,
          visible: true
        }
      ]
    })

    const tree = collectTree(graph, pageId)
    const element = tree.children[0] as IRElement
    expect(element.motion?.target?.kind).toBe('vector')
    expect(element.rawHtml).toContain('<path')
    expect((element.rawHtml?.match(/<path/g) ?? []).length).toBe(1)
    expect(element.rawHtml).not.toContain(operand.id)
    expect(
      tree.warnings.some((warning) => warning.code === 'motion-boolean-result-unavailable')
    ).toBe(false)
    const keyframes = element.motion?.tracks[0]?.keyframes ?? []
    expect(keyframes.every((frame) => frame.width !== undefined)).toBe(true)
    expect(keyframes.every((frame) => frame.height !== undefined)).toBe(true)
    expect(keyframes.every((frame) => frame.fillColor !== undefined)).toBe(true)
    expect(keyframes.every((frame) => frame.strokeColor !== undefined)).toBe(true)
    expect(keyframes.every((frame) => frame.strokeWidth !== undefined)).toBe(true)
    expect(keyframes.every((frame) => frame.trimEnd !== undefined)).toBe(true)
    const instrumented = instrumentVectorMotionHTML(
      element.rawHtml ?? '',
      requireMotion(element),
      boolean.id
    )
    expect(instrumented).toContain('--op-motion-vector-fill')
    expect(instrumented).toContain('--op-motion-vector-stroke')
    expect(instrumented).toContain('pathLength="1"')
  })

  test('fails closed for BOOLEAN_OPERATION nodes without a resolved fillGeometry path', () => {
    const fixtures = ['empty', 'stroke-only', 'child-only'] as const
    for (const fixture of fixtures) {
      const graph = makeSceneGraph()
      const pageId = firstPageId(graph)
      const boolean = graph.createNode('BOOLEAN_OPERATION', pageId, {
        width: 20,
        height: 20,
        strokeGeometry:
          fixture === 'stroke-only'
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
        motion: {
          version: 2,
          tracks: [
            {
              id: `${fixture}-boolean`,
              trigger: 'mount',
              keyframes: [
                { offset: 0, opacity: 0, width: 10, fillColor: { r: 1, g: 0, b: 0, a: 1 } },
                { offset: 1, opacity: 1, width: 40, fillColor: { r: 0, g: 0, b: 1, a: 1 } }
              ],
              timing: { durationMs: 100 }
            }
          ]
        }
      })
      if (fixture === 'child-only') {
        graph.createNode('RECTANGLE', boolean.id, {
          width: 10,
          height: 10,
          fills: [
            {
              type: 'SOLID',
              color: { r: 0, g: 1, b: 0, a: 1 },
              opacity: 1,
              visible: true
            }
          ]
        })
      }

      const tree = collectTree(graph, pageId)
      const element = tree.children[0] as IRElement
      expect(element.motion).toBeUndefined()
      expect(element.rawHtml).not.toContain('<path')
      expect(element.rawHtml).not.toContain('<rect')
      expect(
        tree.warnings.some((warning) => warning.code === 'motion-boolean-result-unavailable')
      ).toBe(true)
    }
  })

  test('normalizes full trim for LINE, STAR, and POLYGON generated geometry', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const spec: MotionSpec = {
      version: 2,
      reducedMotion: 'allow',
      tracks: [
        {
          id: 'full-trim',
          trigger: 'mount',
          keyframes: [
            { offset: 0, trimStart: 0, trimEnd: 1 },
            { offset: 1, trimStart: 0, trimEnd: 1 }
          ],
          timing: { durationMs: 100, easing: 'linear' }
        }
      ]
    }
    const nodes = (['LINE', 'STAR', 'POLYGON'] as const).map((type, index) =>
      graph.createNode(type, pageId, {
        x: index * 100,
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
        ],
        motion: structuredClone(spec)
      })
    )

    const tree = collectTree(graph, pageId)
    for (const [index, node] of nodes.entries()) {
      const element = tree.children[index] as IRElement
      const instrumented = instrumentVectorMotionHTML(
        element.rawHtml ?? '',
        requireMotion(element),
        node.id
      )
      expect(instrumented).toContain('pathLength="1"')
      expect(instrumented).toContain(
        'stroke-dasharray="var(--op-motion-vector-trim-visible) var(--op-motion-vector-trim-hidden)"'
      )
      expect(instrumented).not.toContain('stroke-dasharray="2 3"')
    }
  })

  test('does not fold a vector descendant that owns Motion runtime identity', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const parent = graph.createNode('FRAME', pageId, { width: 120, height: 80 })
    const child = graph.createNode('VECTOR', parent.id, {
      width: 40,
      height: 20,
      vectorNetwork: {
        vertices: [
          { x: 0, y: 0 },
          { x: 40, y: 20 }
        ],
        segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }],
        regions: []
      },
      motion: {
        version: 2,
        tracks: [
          {
            id: 'child-move',
            trigger: 'mount',
            keyframes: [
              { offset: 0, x: 0 },
              { offset: 1, x: 20 }
            ],
            timing: { durationMs: 100 }
          }
        ]
      }
    })
    const root = collectTree(graph, pageId).children[0] as IRElement
    expect(root.sourceId).toBe(parent.id)
    expect(root.rawHtml).toBeUndefined()
    const childElement = root.children[0] as IRElement
    expect(childElement.sourceId).toBe(child.id)
    expect(childElement.rawHtml).toContain('<svg')
    expect(childElement.motion?.tracks[0]?.id).toBe('child-move')

    const app = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ packageName: 'motion-vector-child', devMode: false })
    }).files.get('src/App.tsx') as string
    expect(app).toContain(`data-node-id="${child.id}"`)
    expect(app).toContain('data-op-motion=')
  })

  test('keeps box semantics when an all-vector container animates corner radius', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const parent = graph.createNode('FRAME', pageId, {
      width: 80,
      height: 80,
      motion: {
        version: 2,
        tracks: [
          {
            id: 'round-container',
            trigger: 'mount',
            keyframes: [
              { offset: 0, cornerRadius: 0 },
              { offset: 1, cornerRadius: 24 }
            ],
            timing: { durationMs: 100 }
          }
        ]
      }
    })
    graph.createNode('VECTOR', parent.id, {
      width: 80,
      height: 80,
      vectorNetwork: {
        vertices: [
          { x: 0, y: 0 },
          { x: 80, y: 80 }
        ],
        segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }],
        regions: []
      }
    })

    const root = collectTree(graph, pageId).children[0] as IRElement
    expect(root.rawHtml).toBeUndefined()
    expect(root.motion?.target?.kind).toBe('box')
    expect((root.children[0] as IRElement).rawHtml).toContain('<svg')
  })
})
