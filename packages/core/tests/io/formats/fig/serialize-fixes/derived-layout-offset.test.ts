import { describe, expect, test } from 'bun:test'

import { nodeChangeToProps } from '@open-pencil/fig/node-change'
import { SceneGraph } from '@open-pencil/scene-graph'

import { expectDefined } from '@open-pencil/test-support/assert'

import { pageId, toKiwi } from './helpers'

/** Keep explicit zero and nonzero Figma offsets on HUG frames. */
function hugAutoLayoutNc(graph: SceneGraph) {
  const frame = graph.createNode('FRAME', pageId(graph), {
    name: 'HugAL',
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    layoutMode: 'VERTICAL',
    primaryAxisSizing: 'HUG',
    counterAxisSizing: 'FIXED',
    fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 1, visible: true }]
  })
  return toKiwi(frame, graph)[0]
}

describe('derivedLayout offset (old .fig read back-compat)', () => {
  test('preserves an explicit zero child transform', () => {
    const nc = hugAutoLayoutNc(new SceneGraph())
    nc.transform = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }

    const props = nodeChangeToProps(nc, [])
    const derived = expectDefined(props.derivedLayout, 'derivedLayout')
    expect(derived.x).toBe(0)
    expect(derived.y).toBe(0)
    // HUG size is still derived.
    expect(derived.height).toBeGreaterThan(0)
  })

  test('non-zero child transform → derived x/y preserved (Figma fidelity)', () => {
    const nc = hugAutoLayoutNc(new SceneGraph())
    nc.transform = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 120 }

    const props = nodeChangeToProps(nc, [])
    const derived = expectDefined(props.derivedLayout, 'derivedLayout')
    expect(derived.y).toBe(120)
  })
})
