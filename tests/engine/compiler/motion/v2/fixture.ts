import { compile, withDefaults } from '@open-pencil/compiler'
import type { IRElement } from '@open-pencil/compiler/ir/types'
import type { MotionEasing, MotionSpec } from '@open-pencil/scene-graph/motion'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

export function requireMotion(element: IRElement): NonNullable<IRElement['motion']> {
  if (!element.motion) throw new Error('Expected compiled Motion metadata')
  return element.motion
}

export function motion(trigger: 'mount' | 'hover' = 'mount'): MotionSpec {
  const advanced = (offset: number) => ({
    offset,
    originX: offset,
    originY: offset,
    x: offset * 12,
    y: offset * -6,
    scaleX: 1 + offset * 0.25,
    scaleY: 1 - offset * 0.2,
    rotate: offset * 30,
    width: 100 + offset * 100,
    height: 40 + offset * 40,
    cornerRadius: 4 + offset * 16,
    fillColor: { r: 1 - offset, g: 0, b: offset, a: 1 },
    strokeColor: { r: offset, g: offset, b: offset, a: 1 },
    strokeWidth: 1 + offset * 3,
    blur: offset * 8,
    shadowX: offset * 8,
    shadowY: 2 + offset * 8,
    shadowBlur: 4 + offset * 12,
    shadowSpread: offset * 2,
    shadowColor: { r: 0, g: 0, b: 0, a: 0.2 + offset * 0.3 },
    pathProgress: offset,
    trimStart: offset * 0.25,
    trimEnd: 0.25 + offset * 0.75,
    trimOffset: offset * 0.5,
    gap: 4 + offset * 8,
    rowGap: 6 + offset * 8,
    columnGap: 8 + offset * 8,
    paddingTop: 2 + offset * 8,
    paddingRight: 4 + offset * 8,
    paddingBottom: 6 + offset * 8,
    paddingLeft: 8 + offset * 8,
    ...(offset === 0
      ? {
          easing: {
            type: 'spring' as const,
            mass: 1,
            stiffness: 170,
            damping: 26,
            velocity: 0
          }
        }
      : {})
  })
  return {
    version: 2,
    reducedMotion: 'allow',
    tracks: [
      {
        id: 'advanced',
        trigger,
        path: {
          points: [
            { x: 0, y: 0 },
            { x: 60, y: 0 },
            { x: 60, y: 80 }
          ],
          autoRotate: true
        },
        keyframes: [advanced(0), advanced(1)],
        timing: {
          durationMs: 700,
          easing: { type: 'inertia', velocity: 10, deceleration: 0.2 }
        }
      }
    ]
  }
}

export function richEasingMotion(
  easing: MotionEasing,
  trigger: 'mount' | 'hover' = 'mount'
): MotionSpec {
  return {
    version: 2,
    reducedMotion: 'allow',
    tracks: [
      {
        id: 'rich-easing',
        trigger,
        keyframes: [
          { offset: 0, opacity: 0, y: 24 },
          { offset: 1, opacity: 1, y: 0 }
        ],
        timing: { durationMs: 500, easing }
      }
    ]
  }
}

export function compileMotion(spec: MotionSpec) {
  const graph = makeSceneGraph()
  const pageId = firstPageId(graph)
  graph.createNode('RECTANGLE', pageId, {
    fills: [
      {
        type: 'SOLID',
        color: { r: 0.2, g: 0.3, b: 0.4, a: 1 },
        opacity: 1,
        visible: true
      }
    ],
    strokes: [
      {
        color: { r: 0, g: 0, b: 0, a: 1 },
        opacity: 1,
        visible: true,
        weight: 1,
        align: 'CENTER'
      }
    ],
    motion: spec
  })
  return compile({
    graph,
    pageIds: [pageId],
    options: withDefaults({ packageName: 'motion-v2-test', devMode: false })
  })
}

export function rectangleCommandsBlob(
  x: number,
  y: number,
  width: number,
  height: number
): Uint8Array {
  const blob = new Uint8Array(1 + 4 * 9 + 1)
  const view = new DataView(blob.buffer)
  const points = [
    { command: 1, x, y },
    { command: 2, x: x + width, y },
    { command: 2, x: x + width, y: y + height },
    { command: 2, x, y: y + height }
  ]
  let offset = 0
  for (const point of points) {
    blob[offset] = point.command
    view.setFloat32(offset + 1, point.x, true)
    view.setFloat32(offset + 5, point.y, true)
    offset += 9
  }
  blob[offset] = 0
  return blob
}
