import { describe, expect, test } from 'bun:test'

import type { SceneGraph } from '@open-pencil/scene-graph'
import { generatedEffect } from '@open-pencil/test-support/motion/generated-effect'

import { createCanvasRenderLoop } from '#vue/canvas/surface/render-loop'

import { createFrameScheduler, createEditor, createReducedMotionQuery } from './fixture'

describe('canvas render loop animation cadence', () => {
  test('renders every active motion frame and clears finite playback after its final frame', () => {
    const scheduler = createFrameScheduler()
    try {
      const harness = createEditor()
      let renders = 0
      createCanvasRenderLoop(harness.editor, () => renders++)
      harness.startMotion([true, false])

      harness.emit('repaint:requested')
      scheduler.flush(1_000)
      expect(renders).toBe(1)
      expect(scheduler.pendingCount).toBe(1)

      scheduler.flush(1_016)
      expect(renders).toBe(2)
      expect(harness.motionStops).toBe(1)
      expect(harness.motionTimestamps).toEqual([1_000, 1_016])

      // stopMotionPreview requests one authored-state repaint after the final sampled frame.
      expect(scheduler.pendingCount).toBe(1)
      scheduler.flush(1_032)
      expect(renders).toBe(3)
      expect(scheduler.pendingCount).toBe(0)
    } finally {
      scheduler.restore()
    }
  })

  test('keeps overlay-only surfaces from advancing shared motion state', () => {
    const scheduler = createFrameScheduler()
    try {
      const harness = createEditor()
      let renders = 0
      createCanvasRenderLoop(harness.editor, () => renders++, { layer: 'overlays' })
      harness.startMotion([true])

      harness.emit('repaint:requested')
      scheduler.flush(500)

      expect(renders).toBe(1)
      expect(harness.motionTimestamps).toEqual([])
      expect(scheduler.pendingCount).toBe(0)
    } finally {
      scheduler.restore()
    }
  })

  test('renders shared Motion in inactive panes without advancing the active pane clock twice', () => {
    const scheduler = createFrameScheduler()
    try {
      const harness = createEditor()
      const inactiveView = { ...harness.editor.state, selectedIds: new Set<string>() }
      let activeRenders = 0
      let inactiveRenders = 0
      createCanvasRenderLoop(harness.editor, () => activeRenders++, { layer: 'scene' })
      createCanvasRenderLoop(harness.editor, () => inactiveRenders++, {
        layer: 'scene',
        getRenderState: () => inactiveView
      })
      harness.startMotion([true, false])

      harness.emit('repaint:requested')
      scheduler.flush(500)
      expect([activeRenders, inactiveRenders]).toEqual([1, 1])
      expect(harness.motionTimestamps).toEqual([500])
      expect(scheduler.pendingCount).toBe(1)

      scheduler.flush(516)
      expect([activeRenders, inactiveRenders]).toEqual([2, 2])
      expect(harness.motionTimestamps).toEqual([500, 516])
      expect(harness.motionStops).toBe(1)

      // The inactive pane consumes the stop repaint later in the same shared RAF. The active pane
      // alone needs the follow-up frame because it rendered the final sample before requesting it.
      expect(scheduler.pendingCount).toBe(1)
      scheduler.flush(532)
      expect([activeRenders, inactiveRenders]).toEqual([3, 2])
      expect(scheduler.pendingCount).toBe(0)
    } finally {
      scheduler.restore()
    }
  })

  test('only visible generated effects on the current page keep scheduling frames', () => {
    const scheduler = createFrameScheduler()
    const media = createReducedMotionQuery()
    try {
      const harness = createEditor()
      const otherPage = harness.graph.addPage('Hidden page')
      harness.graph.createNode('RECTANGLE', otherPage.id, {
        width: 100,
        height: 100,
        generatedEffect: generatedEffect()
      })
      const hiddenParent = harness.graph.createNode('FRAME', harness.editor.state.currentPageId, {
        visible: false,
        width: 100,
        height: 100
      })
      harness.graph.createNode('RECTANGLE', hiddenParent.id, {
        width: 100,
        height: 100,
        generatedEffect: generatedEffect()
      })
      let renders = 0
      const loop = createCanvasRenderLoop(harness.editor, () => renders++)

      harness.emit('repaint:requested')
      scheduler.flush()
      expect(renders).toBe(1)
      expect(scheduler.pendingCount).toBe(0)

      const visible = harness.graph.createNode('RECTANGLE', harness.editor.state.currentPageId, {
        width: 100,
        height: 100,
        generatedEffect: generatedEffect()
      })
      harness.emit('render:requested')
      scheduler.flush()
      expect(renders).toBe(2)
      expect(scheduler.pendingCount).toBe(0)
      expect(scheduler.timerCount).toBe(1)

      harness.graph.updateNode(visible.id, { width: 0 })
      harness.emit('render:requested')
      scheduler.flush()
      expect(renders).toBe(3)
      expect(scheduler.pendingCount).toBe(0)
      expect(scheduler.timerCount).toBe(0)

      loop.pause()
    } finally {
      media.restore()
      scheduler.restore()
    }
  })

  test('renders smooth generated effects near 30fps independently of phase frequency', () => {
    const scheduler = createFrameScheduler()
    const media = createReducedMotionQuery()
    try {
      const harness = createEditor()
      harness.graph.createNode('RECTANGLE', harness.editor.state.currentPageId, {
        width: 100,
        height: 100,
        generatedEffect: generatedEffect('shimmer')
      })
      const getNode = harness.graph.getNode.bind(harness.graph)
      let graphReads = 0
      harness.graph.getNode = ((id: string) => {
        graphReads++
        return getNode(id)
      }) as SceneGraph['getNode']
      let renders = 0
      const loop = createCanvasRenderLoop(harness.editor, () => renders++)

      harness.emit('render:requested')
      scheduler.flush(0)
      expect(renders).toBe(1)
      expect(scheduler.pendingCount).toBe(0)
      expect(scheduler.timerCount).toBe(1)
      expect(scheduler.nextTimerDelay).toBeCloseTo(1000 / 30)
      const firstFrameGraphReads = graphReads

      scheduler.flushTimers()
      expect(scheduler.pendingCount).toBe(1)
      scheduler.flush(34)
      expect(renders).toBe(2)
      expect(scheduler.timerCount).toBe(1)
      expect(graphReads).toBe(firstFrameGraphReads)

      harness.emit('render:requested')
      scheduler.flush(68)
      expect(graphReads).toBeGreaterThan(firstFrameGraphReads)

      loop.pause()
    } finally {
      media.restore()
      scheduler.restore()
    }
  })

  test('resource-saving mode limits smooth generated effects to 15fps', () => {
    const scheduler = createFrameScheduler()
    const media = createReducedMotionQuery()
    try {
      const harness = createEditor()
      harness.graph.createNode('RECTANGLE', harness.editor.state.currentPageId, {
        width: 100,
        height: 100,
        generatedEffect: generatedEffect('shimmer')
      })
      const samples: Array<{ frameIntervalMs?: number }> = []
      const loop = createCanvasRenderLoop(harness.editor, () => true, {
        performanceMode: 'resource-saving',
        onActiveFrameSample: (sample) => samples.push(sample)
      })

      harness.emit('render:requested')
      scheduler.flush(0)
      expect(scheduler.pendingCount).toBe(0)
      expect(scheduler.timerCount).toBe(1)
      expect(scheduler.nextTimerDelay).toBeCloseTo(1000 / 15)

      scheduler.flushTimers()
      scheduler.flush(1000 / 15)
      expect(samples).toHaveLength(2)
      expect(samples.every((sample) => sample.frameIntervalMs === undefined)).toBe(true)

      loop.pause()
    } finally {
      media.restore()
      scheduler.restore()
    }
  })

  test('hot mode changes clear the previous effect timer and apply the new cadence immediately', () => {
    const scheduler = createFrameScheduler()
    const media = createReducedMotionQuery()
    try {
      const harness = createEditor()
      harness.graph.createNode('RECTANGLE', harness.editor.state.currentPageId, {
        width: 100,
        height: 100,
        generatedEffect: generatedEffect('shimmer')
      })
      let renders = 0
      const loop = createCanvasRenderLoop(harness.editor, () => renders++)

      harness.emit('render:requested')
      scheduler.flush(0)
      expect(renders).toBe(1)
      expect(scheduler.nextTimerDelay).toBeCloseTo(1000 / 30)

      loop.setPerformanceMode('resource-saving')
      expect(scheduler.timerCount).toBe(0)
      expect(scheduler.pendingCount).toBe(1)
      scheduler.flush(16)
      expect(renders).toBe(2)
      expect(scheduler.nextTimerDelay).toBeCloseTo(1000 / 15)

      loop.setPerformanceMode('smooth')
      expect(scheduler.timerCount).toBe(0)
      scheduler.flush(32)
      expect(renders).toBe(3)
      expect(scheduler.timerCount).toBe(0)
      expect(scheduler.pendingCount).toBe(1)
      scheduler.flush(48)
      expect(renders).toBe(4)
      expect(scheduler.pendingCount).toBe(1)

      loop.setPerformanceMode('balanced')
      scheduler.flush(64)
      expect(renders).toBe(5)
      expect(scheduler.pendingCount).toBe(0)
      expect(scheduler.nextTimerDelay).toBeCloseTo(1000 / 30)

      loop.pause()
    } finally {
      media.restore()
      scheduler.restore()
    }
  })

  test('smooth mode keeps noise discrete and caps its independent redraw timer at 60fps', () => {
    const scheduler = createFrameScheduler()
    const media = createReducedMotionQuery()
    try {
      const harness = createEditor()
      const effect = generatedEffect('noise')
      effect.uniforms.time.frequencyHz = 12
      effect.uniforms.time.scale = 8
      harness.graph.createNode('RECTANGLE', harness.editor.state.currentPageId, {
        width: 100,
        height: 100,
        generatedEffect: effect
      })
      const loop = createCanvasRenderLoop(harness.editor, () => true, {
        performanceMode: 'smooth'
      })

      harness.emit('render:requested')
      scheduler.flush(0)
      expect(scheduler.pendingCount).toBe(0)
      expect(scheduler.timerCount).toBe(1)
      expect(scheduler.nextTimerDelay).toBeCloseTo(1000 / 60)

      loop.pause()
    } finally {
      media.restore()
      scheduler.restore()
    }
  })

  test('uses authored temporal frequency only as the cadence for discrete noise', () => {
    const scheduler = createFrameScheduler()
    const media = createReducedMotionQuery()
    try {
      const harness = createEditor()
      harness.graph.createNode('RECTANGLE', harness.editor.state.currentPageId, {
        width: 100,
        height: 100,
        generatedEffect: generatedEffect('noise')
      })
      const loop = createCanvasRenderLoop(harness.editor, () => true)

      harness.emit('render:requested')
      scheduler.flush(0)
      expect(scheduler.nextTimerDelay).toBeCloseTo(1000 / 6)

      loop.pause()
    } finally {
      media.restore()
      scheduler.restore()
    }
  })

  test('reduced-motion changes repaint a static frame, resume animation, and clean up', () => {
    const scheduler = createFrameScheduler()
    const media = createReducedMotionQuery()
    try {
      const harness = createEditor()
      harness.graph.createNode('RECTANGLE', harness.editor.state.currentPageId, {
        width: 100,
        height: 100,
        generatedEffect: generatedEffect()
      })
      let renders = 0
      const loop = createCanvasRenderLoop(harness.editor, () => renders++)
      expect(media.listenerCount).toBe(1)

      harness.emit('repaint:requested')
      scheduler.flush()
      expect(renders).toBe(1)
      expect(scheduler.timerCount).toBe(1)

      media.set(true)
      scheduler.flush()
      expect(renders).toBe(2)
      expect(scheduler.pendingCount).toBe(0)
      expect(scheduler.timerCount).toBe(0)

      media.set(false)
      expect(scheduler.pendingCount).toBe(1)
      scheduler.flush()
      expect(renders).toBe(3)
      expect(scheduler.timerCount).toBe(1)

      loop.pause()
      expect(scheduler.pendingCount).toBe(0)
      expect(scheduler.timerCount).toBe(0)
      expect(media.listenerCount).toBe(0)
      media.set(true)
      expect(scheduler.pendingCount).toBe(0)
    } finally {
      media.restore()
      scheduler.restore()
    }
  })
})
