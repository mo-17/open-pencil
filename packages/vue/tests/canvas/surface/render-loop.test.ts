import { describe, expect, test } from 'bun:test'

import { createCanvasRenderLoop } from '#vue/canvas/surface/render-loop'

import { createFrameScheduler, createEditor } from './render-loop/fixture'

describe('canvas render loop', () => {
  test('waits for editor events before scheduling renders', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      let renders = 0
      createCanvasRenderLoop(editor, () => {
        renders++
      })

      expect(scheduler.pendingCount).toBe(0)
      emit('repaint:requested')
      expect(scheduler.pendingCount).toBe(1)
      scheduler.flush()
      expect(renders).toBe(1)
      expect(scheduler.pendingCount).toBe(0)
    } finally {
      scheduler.restore()
    }
  })

  test('coalesces multiple editor events into one animation frame', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      let renders = 0
      createCanvasRenderLoop(editor, () => {
        renders++
      })

      emit('render:requested')
      emit('repaint:requested')
      emit('overlay:requested')
      emit('selection:changed')
      emit('viewport:changed')

      expect(scheduler.pendingCount).toBe(1)
      scheduler.flush()
      expect(renders).toBe(1)
    } finally {
      scheduler.restore()
    }
  })

  test('sleeps while loading and resumes on the completion render request', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      let renders = 0
      createCanvasRenderLoop(editor, () => {
        renders++
      })

      editor.state.loading = true
      emit('render:requested')
      expect(scheduler.pendingCount).toBe(0)
      scheduler.flush()
      expect(renders).toBe(0)
      expect(scheduler.pendingCount).toBe(0)

      editor.state.loading = false
      emit('render:requested')
      scheduler.flush()
      expect(renders).toBe(1)
      expect(scheduler.pendingCount).toBe(0)
    } finally {
      scheduler.restore()
    }
  })

  test('scene layers render on repaint but ignore selection and overlay-only events', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      let renders = 0
      createCanvasRenderLoop(
        editor,
        () => {
          renders++
        },
        { layer: 'scene' }
      )

      emit('selection:changed')
      emit('overlay:requested')
      expect(scheduler.pendingCount).toBe(0)

      emit('repaint:requested')
      expect(scheduler.pendingCount).toBe(1)
      scheduler.flush()
      expect(renders).toBe(1)
    } finally {
      scheduler.restore()
    }
  })

  test('overlay layers render on repaint, overlay-only, and selection events', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      let renders = 0
      createCanvasRenderLoop(
        editor,
        () => {
          renders++
        },
        { layer: 'overlays' }
      )

      emit('repaint:requested')
      emit('overlay:requested')
      emit('selection:changed')
      expect(scheduler.pendingCount).toBe(1)
      scheduler.flush()
      expect(renders).toBe(1)
    } finally {
      scheduler.restore()
    }
  })

  test('coalesces multiple canvas surfaces into one animation frame', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      let sceneRenders = 0
      let overlayRenders = 0
      createCanvasRenderLoop(
        editor,
        () => {
          sceneRenders++
        },
        { layer: 'scene' }
      )
      createCanvasRenderLoop(
        editor,
        () => {
          overlayRenders++
        },
        { layer: 'overlays' }
      )

      emit('viewport:changed')
      expect(scheduler.pendingCount).toBe(1)
      scheduler.flush()
      expect(sceneRenders).toBe(1)
      expect(overlayRenders).toBe(1)
    } finally {
      scheduler.restore()
    }
  })

  test('reports active scene timing without counting idle or overlay-only frames', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      const sceneSamples: Array<{ timestampMs: number; frameIntervalMs?: number }> = []
      const overlaySamples: Array<{ timestampMs: number }> = []
      const sceneLoop = createCanvasRenderLoop(editor, () => true, {
        layer: 'scene',
        onActiveFrameSample: (sample) => sceneSamples.push(sample)
      })
      createCanvasRenderLoop(editor, () => true, {
        layer: 'overlays',
        onActiveFrameSample: (sample) => overlaySamples.push(sample)
      })

      emit('viewport:changed')
      scheduler.flush(16)
      expect(sceneSamples).toHaveLength(1)
      expect(sceneSamples[0]?.timestampMs).toBe(16)
      expect(sceneSamples[0]?.frameIntervalMs).toBeUndefined()
      expect(overlaySamples).toEqual([])

      // A lifecycle-driven redraw remains observable but is not an interaction sample.
      sceneLoop.markDirty()
      scheduler.flush(1_000)
      expect(sceneSamples).toHaveLength(1)

      emit('render:requested')
      scheduler.flush(1_016)
      emit('render:requested')
      scheduler.flush(1_032)
      expect(sceneSamples.at(-2)?.frameIntervalMs).toBeUndefined()
      expect(sceneSamples.at(-1)?.frameIntervalMs).toBe(16)
    } finally {
      scheduler.restore()
    }
  })

  test('repaint events dirty every canvas view even when its local version is unchanged', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      const firstView = { ...editor.state, selectedIds: new Set<string>() }
      const secondView = { ...editor.state, selectedIds: new Set<string>() }
      let firstRenders = 0
      let secondRenders = 0
      const firstLoop = createCanvasRenderLoop(editor, () => firstRenders++, {
        layer: 'scene',
        getRenderState: () => firstView
      })
      const secondLoop = createCanvasRenderLoop(editor, () => secondRenders++, {
        layer: 'scene',
        getRenderState: () => secondView
      })

      emit('repaint:requested')
      scheduler.flush()
      firstLoop.markRendered()
      secondLoop.markRendered()
      expect([firstRenders, secondRenders]).toEqual([1, 1])

      emit('repaint:requested')
      scheduler.flush()
      expect([firstRenders, secondRenders]).toEqual([2, 2])
    } finally {
      scheduler.restore()
    }
  })

  test('reads versions and selection from the supplied canvas view state', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      const viewState = {
        ...editor.state,
        renderVersion: 4,
        sceneVersion: 2,
        selectedIds: new Set(['pane-node'])
      }
      let renders = 0
      const loop = createCanvasRenderLoop(
        editor,
        () => {
          renders++
        },
        { getRenderState: () => viewState }
      )

      emit('repaint:requested')
      scheduler.flush()
      loop.markRendered()
      expect(renders).toBe(1)

      emit('repaint:requested')
      scheduler.flush()
      expect(renders).toBe(2)

      viewState.renderVersion++
      emit('repaint:requested')
      scheduler.flush()
      expect(renders).toBe(3)
    } finally {
      scheduler.restore()
    }
  })

  test('resumes a supplied canvas view after loading completion requests a repaint', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      const viewState = { ...editor.state, loading: false }
      let renders = 0
      const loop = createCanvasRenderLoop(
        editor,
        () => {
          renders++
        },
        { getRenderState: () => viewState }
      )

      emit('repaint:requested')
      scheduler.flush()
      loop.markRendered()
      viewState.loading = true
      emit('repaint:requested')
      scheduler.flush()
      expect(renders).toBe(1)
      expect(scheduler.pendingCount).toBe(0)

      viewState.loading = false
      emit('repaint:requested')
      scheduler.flush()
      expect(renders).toBe(2)
    } finally {
      scheduler.restore()
    }
  })

  test('renders after an injected suspension finishes without a version change', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      const viewState = { ...editor.state }
      let suspended = false
      let renders = 0
      const loop = createCanvasRenderLoop(
        editor,
        () => {
          renders++
        },
        {
          getRenderState: () => viewState,
          shouldSuspendRender: () => suspended
        }
      )

      emit('repaint:requested')
      scheduler.flush()
      loop.markRendered()
      suspended = true
      emit('repaint:requested')
      scheduler.flush()
      expect(renders).toBe(1)
      expect(scheduler.pendingCount).toBe(1)

      suspended = false
      scheduler.flush()
      expect(renders).toBe(2)
    } finally {
      scheduler.restore()
    }
  })

  test('cancels pending renders when paused', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      let renders = 0
      const loop = createCanvasRenderLoop(editor, () => {
        renders++
      })

      emit('render:requested')
      expect(scheduler.pendingCount).toBe(1)
      loop.pause()
      expect(scheduler.pendingCount).toBe(0)

      emit('render:requested')
      scheduler.flush()
      expect(renders).toBe(0)
    } finally {
      scheduler.restore()
    }
  })

  test('retries transient render failures without leaving the loop permanently dirty', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      let attempts = 0
      createCanvasRenderLoop(editor, () => {
        attempts++
        return attempts >= 3
      })

      emit('render:requested')
      scheduler.flush(0)
      expect(attempts).toBe(1)
      expect(scheduler.pendingCount).toBe(1)

      scheduler.flush(16)
      expect(attempts).toBe(2)
      expect(scheduler.pendingCount).toBe(1)

      scheduler.flush(32)
      expect(attempts).toBe(3)
      expect(scheduler.pendingCount).toBe(0)
    } finally {
      scheduler.restore()
    }
  })

  test('does not reset the retry budget merely because another event arrives', () => {
    const scheduler = createFrameScheduler()
    try {
      const { editor, emit } = createEditor()
      let attempts = 0
      let succeed = false
      createCanvasRenderLoop(editor, () => {
        attempts++
        return succeed
      })

      emit('render:requested')
      scheduler.flush(0)
      scheduler.flush(16)
      scheduler.flush(32)
      expect(attempts).toBe(3)
      expect(scheduler.pendingCount).toBe(0)

      emit('repaint:requested')
      scheduler.flush(48)
      expect(attempts).toBe(4)
      expect(scheduler.pendingCount).toBe(0)

      succeed = true
      emit('repaint:requested')
      scheduler.flush(64)
      expect(attempts).toBe(5)

      succeed = false
      emit('repaint:requested')
      scheduler.flush(80)
      expect(scheduler.pendingCount).toBe(1)
    } finally {
      scheduler.restore()
    }
  })

  test('isolates shared RAF callbacks when one surface throws before rendering', () => {
    const scheduler = createFrameScheduler()
    const originalConsoleError = console.error
    console.error = () => undefined
    try {
      const harness = createEditor()
      let checks = 0
      harness.editor.isMotionPreviewActive = () => {
        checks++
        if (checks === 1) throw new Error('broken surface')
        return false
      }
      let healthyRenders = 0
      createCanvasRenderLoop(harness.editor, () => true, { layer: 'scene' })
      createCanvasRenderLoop(harness.editor, () => {
        healthyRenders++
      })

      harness.emit('render:requested')
      scheduler.flush(0)
      expect(healthyRenders).toBe(1)
    } finally {
      console.error = originalConsoleError
      scheduler.restore()
    }
  })
})
