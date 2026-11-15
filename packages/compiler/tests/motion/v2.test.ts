import { describe, expect, test } from 'bun:test'

import * as v from 'valibot'

import { compile, withDefaults } from '@open-pencil/compiler'
import { collectTree } from '@open-pencil/compiler/ir/collect/tree'
import type { IRElement } from '@open-pencil/compiler/ir/types'
import type { MotionEasing, MotionSpec } from '@open-pencil/scene-graph/motion'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

import { compileMotion, motion, richEasingMotion } from './v2/fixture'

describe('compiler — MotionSpec v2 artifacts', () => {
  test('pre-samples path and physical easing into bounded CSS keyframes', () => {
    const out = compileMotion(motion())
    const css = out.files.get('src/__motion.css') as string
    expect(css).toContain('animation-timing-function: linear;')
    expect(css).toContain('transform-origin: 0% 0%')
    expect(css).toContain('width: 100px')
    expect(css).toContain('height: 40px')
    expect(css).toContain('border-radius: 4px')
    expect(css).toContain('background-color: rgb(255, 0, 0)')
    expect(css).toContain('border-color: rgb(0, 0, 0)')
    expect(css).toContain('filter: blur(0px)')
    expect(css).toContain('box-shadow: 0px 2px 4px 0px rgba(0, 0, 0, 0.2)')
    expect(css).toContain('translate: 0px 0px')
    expect(css).not.toContain('offset-path:')
    expect(css).not.toContain('offset-distance:')
    const offsets = [...css.matchAll(/^  ([\d.]+)% \{/gm)].map((match) => Number(match[1]) / 100)
    expect(offsets.length).toBeGreaterThanOrEqual(65)
    expect(offsets.length).toBeLessThanOrEqual(257)
    expect(offsets[0]).toBe(0)
    expect(offsets.at(-1)).toBe(1)
    expect(offsets.every((offset, index) => index === 0 || offset >= offsets[index - 1])).toBe(true)
    expect(css).toContain('gap: 4px')
    expect(css).toContain('padding-left: 8px')
    expect(css).not.toContain('undefined')
  })

  test('emits the same advanced channel values for controlled WAAPI tracks', () => {
    const out = compileMotion(motion('hover'))
    const runtime = out.files.get('src/__motion-runtime.ts') as string
    expect(runtime).toContain('transformOrigin')
    expect(runtime).toContain('backgroundColor')
    expect(runtime).toContain('boxShadow')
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
                keyframes: v.array(v.record(v.string(), v.unknown())),
                timing: v.looseObject({ easing: v.string() })
              })
            )
          })
        )
      ),
      registrySource ?? '{}'
    )
    const frames = Object.values(registry)[0]?.tracks[0]?.keyframes ?? []
    expect(frames.length).toBeGreaterThanOrEqual(65)
    expect(frames.length).toBeLessThanOrEqual(257)
    expect(frames[0]?.offset).toBe(0)
    expect(frames.at(-1)?.offset).toBe(1)
    expect(frames.some((frame) => frame.translate !== undefined)).toBe(true)
    expect(frames.some((frame) => frame.scale !== undefined)).toBe(true)
    expect(frames.some((frame) => frame.rotate !== undefined)).toBe(true)
    expect(frames.some((frame) => frame.offsetPath !== undefined)).toBe(false)
    expect(runtime).toContain('paddingLeft')
    expect(Object.values(registry)[0]?.tracks[0]?.timing.easing).toBe('linear')
    expect(runtime).not.toContain('"undefined"')
  })

  test('keeps tokens sensitive to path, physical easing, and advanced channels', () => {
    const first = compileMotion(motion())
    const changed = motion()
    const path = changed.tracks[0]?.path
    expect(path).toBeDefined()
    if (!path || !('points' in path)) throw new Error('expected polyline motion path')
    path.points[1].x = 121
    const second = compileMotion(changed)
    const token = (out: typeof first) =>
      /data-op-motion="([^"]+)"/.exec(out.files.get('src/App.tsx') as string)?.[1]
    expect(token(first)).toBeDefined()
    expect(token(second)).not.toBe(token(first))
  })

  test('samples rich easing to bounded adaptive CSS points while keeping physical curves at 17', () => {
    const sampleCount = (spec: MotionSpec) => {
      const css = compileMotion(spec).files.get('src/__motion.css') as string
      const linear = /animation-timing-function: linear\(([^;]+)\);/.exec(css)?.[1]
      expect(linear).toBeDefined()
      return linear?.split(',').length
    }

    expect(
      sampleCount(richEasingMotion({ type: 'elastic', mode: 'inOut', amplitude: 1.5, period: 0.5 }))
    ).toBe(80)
    expect(
      sampleCount(richEasingMotion({ type: 'elastic', mode: 'inOut', amplitude: 10, period: 0.1 }))
    ).toBe(513)
    expect(
      sampleCount(
        richEasingMotion({
          type: 'spring',
          mass: 1,
          stiffness: 170,
          damping: 26,
          velocity: 0
        })
      )
    ).toBe(17)
  })

  test('embeds rich easing in controlled runtime output and its shared kernel', () => {
    const out = compileMotion(richEasingMotion({ type: 'bounce', mode: 'out' }, 'hover'))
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
            tracks: v.array(v.looseObject({ timing: v.looseObject({ easing: v.string() }) }))
          })
        )
      ),
      registrySource ?? '{}'
    )
    const easing = Object.values(registry)[0]?.tracks[0]?.timing.easing
    expect(easing?.startsWith('linear(')).toBe(true)
    expect(easing?.slice('linear('.length, -1).split(',')).toHaveLength(65)
    expect(runtime).toContain("type MotionEaseMode = 'in' | 'out' | 'inOut'")
    expect(runtime).toContain('const sampleRichEasing:')
    expect(runtime).toContain('const sharedSampleMotionRuntimeEasing')
  })

  test('keeps canonical tokens sensitive to every rich easing parameter', () => {
    const variants: MotionEasing[] = [
      { type: 'power', mode: 'out', power: 2 },
      { type: 'power', mode: 'in', power: 2 },
      { type: 'power', mode: 'out', power: 3 },
      { type: 'back', mode: 'out', overshoot: 1.7 },
      { type: 'back', mode: 'out', overshoot: 2.4 },
      { type: 'elastic', mode: 'out', amplitude: 1.5, period: 0.5 },
      { type: 'elastic', mode: 'in', amplitude: 1.5, period: 0.5 },
      { type: 'elastic', mode: 'out', amplitude: 2, period: 0.5 },
      { type: 'elastic', mode: 'out', amplitude: 1.5, period: 0.8 }
    ]
    const tokens = variants.map((easing) => {
      const app = compileMotion(richEasingMotion(easing)).files.get('src/App.tsx') as string
      return /data-op-motion="([^"]+)"/.exec(app)?.[1]
    })
    expect(tokens.every(Boolean)).toBe(true)
    expect(new Set(tokens)).toHaveLength(tokens.length)
  })

  test('separates target-sensitive tokens while deduplicating identical targets', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const spec = motion()
    const fill = (opacity: number) => [
      {
        type: 'SOLID' as const,
        color: { r: 0.2, g: 0.3, b: 0.4, a: 1 },
        opacity,
        visible: true
      }
    ]
    for (let index = 0; index < 2; index++) {
      graph.createNode('RECTANGLE', pageId, {
        width: 100,
        height: 40,
        fills: fill(1),
        motion: structuredClone(spec)
      })
    }
    graph.createNode('RECTANGLE', pageId, {
      width: 100,
      height: 40,
      fills: fill(0.5),
      motion: structuredClone(spec)
    })
    graph.createNode('TEXT', pageId, {
      text: 'target kind',
      width: 100,
      height: 40,
      fills: fill(1),
      motion: structuredClone(spec)
    })

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ packageName: 'motion-target-tokens', devMode: false })
    })
    const app = out.files.get('src/App.tsx') as string
    const tokens = [...app.matchAll(/data-op-motion="([^"]+)"/g)].map((match) => match[1])
    expect(tokens).toHaveLength(4)
    expect(tokens[0]).toBe(tokens[1])
    expect(tokens[2]).not.toBe(tokens[0])
    expect(tokens[3]).not.toBe(tokens[0])
    expect(new Set(tokens)).toHaveLength(3)
    const css = out.files.get('src/__motion.css') as string
    expect((css.match(/@keyframes /g) ?? []).length).toBe(3)
  })

  test('keeps 128-point and degenerate paths finite, bounded, and deduplicated', () => {
    const points = Array.from({ length: 128 }, (_, index) => ({
      x: index * 2,
      y: index % 2 === 0 ? 0 : 20
    }))
    const spec = motion()
    const path = spec.tracks[0]?.path
    if (!path || !('points' in path)) throw new Error('expected polyline motion path')
    path.points = points
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    const startedAt = performance.now()
    for (let index = 0; index < 100; index++) {
      graph.createNode('RECTANGLE', pageId, { motion: structuredClone(spec) })
    }
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ packageName: 'motion-v2-bounded', devMode: false })
    })
    const elapsedMs = performance.now() - startedAt
    const css = out.files.get('src/__motion.css') as string
    const offsets = [...css.matchAll(/^  ([\d.]+)% \{/gm)]
    expect(offsets.length).toBeLessThanOrEqual(257)
    expect((css.match(/@keyframes /g) ?? []).length).toBe(1)
    expect(css).not.toContain('NaN')
    expect(elapsedMs).toBeLessThan(2_000)

    const degenerate = motion()
    const degeneratePath = degenerate.tracks[0]?.path
    if (!degeneratePath || !('points' in degeneratePath))
      throw new Error('expected polyline motion path')
    degeneratePath.points = Array.from({ length: 128 }, () => ({ x: 4, y: 7 }))
    const degenerateCSS = compileMotion(degenerate).files.get('src/__motion.css') as string
    expect(degenerateCSS).not.toContain('NaN')
    expect(degenerateCSS).not.toContain('offset-path:')
  })

  test('preserves every bounded auto-rotate corner and discontinuous path step', () => {
    const lower = (spec: MotionSpec) => {
      const graph = makeSceneGraph()
      const pageId = firstPageId(graph)
      graph.createNode('RECTANGLE', pageId, { motion: spec })
      const element = collectTree(graph, pageId).children[0] as IRElement
      return element.motion?.tracks[0]?.keyframes ?? []
    }
    const points = Array.from({ length: 128 }, (_, index) => ({
      x: index * 10,
      y: index % 2 === 0 ? 0 : 10
    }))
    const corners = lower({
      version: 2,
      reducedMotion: 'allow',
      tracks: [
        {
          id: 'all-corners',
          trigger: 'mount',
          path: { points, autoRotate: true },
          keyframes: [
            { offset: 0, pathProgress: 0 },
            { offset: 1, pathProgress: 1 }
          ],
          timing: { durationMs: 1_000, easing: 'linear' }
        }
      ]
    })
    const angleDelta = (from = 0, to = 0) =>
      Math.abs(((((to - from + 180) % 360) + 360) % 360) - 180)
    const sharpCorners = corners.slice(1).filter((frame, index) => {
      const previous = corners[index]
      return (
        frame.offset - previous.offset <= 0.00002 && angleDelta(previous.rotate, frame.rotate) > 60
      )
    })
    expect(corners).toHaveLength(257)
    expect(sharpCorners.length).toBeGreaterThanOrEqual(points.length - 2)

    const holdFrames = lower({
      version: 2,
      reducedMotion: 'allow',
      tracks: [
        {
          id: 'hold-at-vertex',
          trigger: 'mount',
          path: {
            points: [
              { x: 0, y: 0 },
              { x: 100, y: 0 },
              { x: 100, y: 100 }
            ],
            autoRotate: true
          },
          keyframes: [
            { offset: 0, pathProgress: 0 },
            { offset: 0.4, pathProgress: 0.5, easing: { type: 'hold' } },
            { offset: 0.657, pathProgress: 0.5, easing: 'linear' },
            { offset: 1, pathProgress: 1 }
          ],
          timing: { durationMs: 1_000, easing: 'linear' }
        }
      ]
    })
    expect(holdFrames.length).toBeLessThan(80)
    expect(
      holdFrames.slice(1).some((frame, index) => {
        const previous = holdFrames[index]
        return (
          previous.offset >= 0.6569 &&
          frame.offset <= 0.6571 &&
          frame.offset - previous.offset <= 0.00002 &&
          angleDelta(previous.rotate, frame.rotate) > 80
        )
      })
    ).toBe(true)

    const stepFrames = lower({
      version: 2,
      reducedMotion: 'allow',
      tracks: [
        {
          id: 'steps-path',
          trigger: 'mount',
          path: {
            points: [
              { x: 0, y: 0 },
              { x: 100, y: 0 },
              { x: 100, y: 100 }
            ],
            autoRotate: true
          },
          keyframes: [
            { offset: 0, pathProgress: 0, easing: { type: 'steps', steps: 2, position: 'end' } },
            { offset: 0.913, pathProgress: 1 },
            { offset: 1, pathProgress: 1 }
          ],
          timing: { durationMs: 1_000, easing: 'linear' }
        }
      ]
    })
    const jumps = stepFrames.slice(1).filter((frame, index) => {
      const previous = stepFrames[index]
      return (
        frame.offset - previous.offset <= 0.000001 &&
        Math.abs((frame.x ?? 0) - (previous.x ?? 0)) > 10
      )
    })
    expect(jumps.length).toBeGreaterThanOrEqual(1)
    expect(
      stepFrames.slice(1).some((frame, index) => {
        const previous = stepFrames[index]
        return (
          previous.offset >= 0.9129 &&
          frame.offset <= 0.9131 &&
          frame.offset - previous.offset <= 0.00002 &&
          angleDelta(previous.rotate, frame.rotate) > 80
        )
      })
    ).toBe(true)
  })
})
