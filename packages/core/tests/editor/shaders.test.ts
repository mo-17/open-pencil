import { describe, expect, test } from 'bun:test'

import { createEditor } from '@open-pencil/core'
import { SceneGraph } from '@open-pencil/scene-graph'
import { stillContentKey } from '@open-pencil/scene-graph/paints'
import {
  createShaderPaint,
  shaderOfPaint,
  withShaderPaints,
  type ShaderPreset
} from '@open-pencil/scene-graph/shaders'

const AURORA: ShaderPreset = { components: [{ type: 'Aurora' }] }
const SWIRL: ShaderPreset = { components: [{ type: 'Swirl' }] }

function setup() {
  const graph = new SceneGraph()
  const node = graph.createNode('RECTANGLE', graph.getPages()[0].id, {
    width: 40,
    height: 20,
    fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }]
  })
  const editor = createEditor({ graph })
  const drawn: { preset: ShaderPreset; width: number; height: number }[] = []
  editor.setShaderRasterizer({
    render: (preset, size) => {
      drawn.push({ preset, ...size })
      return Promise.resolve(new Uint8Array([drawn.length]))
    }
  })
  const read = () => {
    const current = editor.graph.getNode(node.id)
    if (!current) throw new Error('missing node')
    return current
  }
  return { editor, id: node.id, drawn, read }
}

describe('shader paints', () => {
  test('live feedback is ephemeral, scoped to the current frame and cleared on document replacement', async () => {
    const { editor, id, read } = setup()
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    await editor.settleShaderFrames()
    const image = read().fills[0].imageHash ?? ''
    const preset = stillContentKey(AURORA)
    const version = editor.state.sceneVersion
    const metadata = structuredClone(read().pluginData)
    for (const phase of ['starting', 'playing', 'limited', 'offscreen'] as const) {
      editor.reportShaderPlaybackState(image, preset, phase)
      expect(editor.getShaderFrameStatus(id, image)).toMatchObject({
        phase: 'ready',
        playback: phase,
        hasSavedFrame: true
      })
    }
    expect(editor.state.sceneVersion).toBe(version)
    expect(read().pluginData).toEqual(metadata)
    editor.reportShaderPlaybackState(image, stillContentKey(SWIRL), null)
    expect(editor.getShaderFrameStatus(id, image)?.playback).toBe('offscreen')
    editor.reportShaderPlaybackState(image, preset, null)
    expect(editor.getShaderFrameStatus(id, image)?.playback).toBeUndefined()
    editor.reportShaderPlaybackState(image, preset, 'playing')
    editor.graph.updateNode(id, { width: 60 })
    expect(editor.getShaderFrameStatus(id, image)?.playback).toBeUndefined()
    const graph = editor.graph
    editor.replaceGraph(new SceneGraph())
    editor.replaceGraph(graph)
    expect(editor.getShaderFrameStatus(id, image)?.playback).toBeUndefined()
    editor.dispose()
  })

  test('playback failure clears live feedback and keeps the saved frame', async () => {
    const { editor, id, read } = setup()
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    await editor.settleShaderFrames()
    const image = read().fills[0].imageHash ?? ''
    const saved = editor.graph.images.get(image)
    const preset = stillContentKey(AURORA)
    editor.reportShaderPlaybackState(image, preset, 'playing')
    editor.reportShaderPlaybackFailure(image, preset)
    expect(editor.getShaderFrameStatus(id, image)).toMatchObject({
      phase: 'saved',
      reason: 'failed'
    })
    expect(editor.getShaderFrameStatus(id, image)?.playback).toBeUndefined()
    expect(editor.graph.images.get(image)).toEqual(saved)
    editor.dispose()
  })

  test('playback failure reports a saved fallback without dirtying the document, and retry clears it', async () => {
    const { editor, id, read } = setup()
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    await editor.settleShaderFrames()
    const image = read().fills[0].imageHash ?? ''
    const version = editor.state.sceneVersion
    editor.reportShaderPlaybackFailure(image, stillContentKey(AURORA))
    expect(editor.getShaderFrameStatus(id, image)).toMatchObject({
      phase: 'saved',
      reason: 'failed',
      canRetry: true
    })
    expect(editor.state.sceneVersion).toBe(version)
    editor.setShaderRasterizer({ render: async () => null })
    expect(editor.getShaderFrameStatus(id, image)?.reason).toBe('failed')
    editor.reportShaderPlaybackReady(image, stillContentKey(SWIRL))
    expect(editor.getShaderFrameStatus(id, image)?.reason).toBe('failed')
    editor.reportShaderPlaybackReady(image, stillContentKey(AURORA))
    expect(editor.getShaderFrameStatus(id, image)?.phase).toBe('ready')
    expect(editor.state.sceneVersion).toBe(version)
    editor.reportShaderPlaybackFailure(image, stillContentKey(AURORA))
    editor.retryShaderFrames([id])
    await editor.settleShaderFrames()
    expect(editor.getShaderFrameStatus(id, image)?.phase).toBe('ready')
    editor.reportShaderPlaybackFailure(image, stillContentKey(SWIRL))
    expect(editor.getShaderFrameStatus(id, image)?.phase).toBe('ready')
    editor.dispose()
  })

  test('reports queued, active and current frames without persisting host status', async () => {
    const { editor, id, read } = setup()
    let finish: (bytes: Uint8Array) => void = () => {
      throw new Error('Not started')
    }
    let begin: () => void = () => {
      throw new Error('Not started')
    }
    const started = new Promise<void>((resolve) => {
      begin = resolve
    })
    const bytes = new Promise<Uint8Array>((resolve) => {
      finish = resolve
    })
    editor.setShaderRasterizer({
      render: () => {
        begin()
        return bytes
      }
    })
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    const image = read().fills[0].imageHash ?? ''
    const metadata = structuredClone(read().pluginData)
    expect(editor.getShaderFrameStatus(id, image)?.phase).toBe('queued')
    const drawing = editor.settleShaderFrames()
    await started
    expect(editor.getShaderFrameStatus(id, image)).toMatchObject({
      phase: 'rendering',
      hasSavedFrame: false,
      canRetry: false
    })
    expect(read().pluginData).toEqual(metadata)
    finish(new Uint8Array([7]))
    await drawing
    expect(editor.getShaderFrameStatus(id, image)).toMatchObject({
      phase: 'ready',
      hasSavedFrame: true
    })
    editor.setShaderRasterizer(null)
    expect(editor.getShaderFrameStatus(id, image)).toEqual({
      phase: 'saved',
      reason: 'unavailable',
      hasSavedFrame: true,
      canRetry: false
    })
    editor.graph.deleteNode(id)
    expect(editor.getShaderFrameStatus(id, image)).toBeNull()
    editor.dispose()
  })

  test('exposes failure and explicit retry while exports retain saved bytes without retrying', async () => {
    const { editor, id, read } = setup()
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    await editor.settleShaderFrames()
    const image = read().fills[0].imageHash ?? ''
    let calls = 0
    editor.setShaderRasterizer({
      render: async () => {
        calls++
        return calls > 1 ? new Uint8Array([9]) : null
      }
    })
    editor.setShaderPaint([id], 'fills', 0, SWIRL)
    await editor.settleShaderFrames({ nodeIds: [id], requireFrames: true })
    expect(editor.getShaderFrameStatus(id, image)).toEqual({
      phase: 'saved',
      reason: 'failed',
      hasSavedFrame: true,
      canRetry: true
    })
    await editor.settleShaderFrames({ nodeIds: [id], requireFrames: true })
    expect(calls).toBe(1)
    editor.retryShaderFrames([id])
    await editor.settleShaderFrames()
    expect(calls).toBe(2)
    expect(editor.getShaderFrameStatus(id, image)?.phase).toBe('ready')
    editor.replaceGraph(new SceneGraph())
    expect(editor.getShaderFrameStatus(id, image)).toBeNull()
    editor.dispose()
  })

  test('distinguishes a missing frame without a renderer from successful generation', () => {
    const { editor, id, read } = setup()
    editor.setShaderRasterizer(null)
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    expect(editor.getShaderFrameStatus(id, read().fills[0].imageHash ?? '')).toEqual({
      phase: 'missing',
      reason: 'unavailable',
      hasSavedFrame: false,
      canRetry: false
    })
    editor.dispose()
  })

  test('a fill becomes a shader as one undo step', () => {
    const { editor, id, read } = setup()
    const before = read().fills

    editor.setShaderPaint([id], 'fills', 0, AURORA)
    const [paint] = read().fills
    expect(paint.type).toBe('IMAGE')
    expect(shaderOfPaint(read(), paint)?.preset).toEqual(AURORA)

    editor.undoAction()
    expect(read().fills).toEqual(before)
    expect(shaderOfPaint(read(), paint)).toBeNull()
  })

  test('changing the preset keeps the paint’s image', () => {
    const { editor, id, read } = setup()
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    const image = read().fills[0].imageHash

    editor.setShaderPaint([id], 'fills', 0, SWIRL)

    expect(read().fills[0].imageHash).toBe(image)
    expect(shaderOfPaint(read(), read().fills[0])?.preset).toEqual(SWIRL)
  })

  test('draws the frame at twice the layer’s size under the paint’s image', async () => {
    const { editor, id, drawn, read } = setup()
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    await editor.settleShaderFrames()

    const [paint] = read().fills
    expect(drawn).toEqual([{ preset: AURORA, width: 80, height: 40 }])
    expect(editor.graph.images.get(paint.imageHash ?? '')).toEqual(new Uint8Array([1]))
    expect(shaderOfPaint(read(), paint)?.frame).toEqual({
      width: 40,
      height: 20,
      preset: stillContentKey(AURORA)
    })

    await editor.settleShaderFrames()
    expect(drawn).toHaveLength(1)
  })

  test('draws again after a resize and after undoing a preset change', async () => {
    const { editor, id, drawn } = setup()
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    await editor.settleShaderFrames()

    editor.updateNodeWithUndo(id, { width: 60 })
    await editor.settleShaderFrames()
    editor.setShaderPaint([id], 'fills', 0, SWIRL)
    await editor.settleShaderFrames()
    editor.undoAction()
    await editor.settleShaderFrames()

    expect(drawn.map(({ preset, width }) => [preset, width])).toEqual([
      [AURORA, 80],
      [AURORA, 120],
      [SWIRL, 120],
      [AURORA, 120]
    ])
  })

  test('sets a shader on several layers as one undo step, each with its own image', () => {
    const { editor, id, read } = setup()
    const other = editor.graph.createNode('RECTANGLE', editor.graph.getPages()[0].id, {
      fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 }, opacity: 1, visible: true }]
    })

    editor.setShaderPaint([id, other.id], 'fills', 0, AURORA)
    const images = [read().fills[0].imageHash, editor.graph.getNode(other.id)?.fills[0].imageHash]
    expect(new Set(images).size).toBe(2)

    editor.undoAction()
    expect(read().fills[0].type).toBe('SOLID')
    expect(editor.graph.getNode(other.id)?.fills[0].type).toBe('SOLID')
  })

  test('a stroke keeps its weight when it becomes a shader', () => {
    const { editor, id, read } = setup()
    editor.updateNodeWithUndo(id, {
      strokes: [
        {
          type: 'SOLID',
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          weight: 3,
          align: 'CENTER'
        }
      ]
    })

    editor.setShaderPaint([id], 'strokes', 0, AURORA)

    expect(read().strokes[0]).toMatchObject({ type: 'IMAGE', weight: 3, align: 'CENTER' })
  })

  test('a shader keeps the colour or gradient it replaced, for switching back', () => {
    const { editor, id, read } = setup()
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    expect(read().fills[0].color).toEqual({ r: 1, g: 0, b: 0, a: 1 })

    const stops = [
      { position: 0, color: { r: 0, g: 0, b: 1, a: 1 } },
      { position: 1, color: { r: 0, g: 1, b: 0, a: 1 } }
    ]
    const gradientTransform = { m00: 0, m01: 1, m02: 0, m10: -1, m11: 0, m12: 1 }
    editor.updateNodeWithUndo(id, {
      fills: [
        {
          type: 'GRADIENT_LINEAR',
          color: { r: 0, g: 0, b: 1, a: 1 },
          opacity: 1,
          visible: true,
          gradientStops: stops,
          gradientTransform
        }
      ]
    })
    editor.setShaderPaint([id], 'fills', 0, SWIRL)
    expect(read().fills[0]).toMatchObject({
      type: 'IMAGE',
      gradientStops: stops,
      gradientTransform
    })
  })
})

describe('shader frames on page preparation', () => {
  test('a page is prepared only once its shaders have frames, without drawing in the background', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const node = graph.createNode('RECTANGLE', page.id, { width: 40, height: 20 })
    const { paint, shader } = createShaderPaint(AURORA)
    graph.updateNode(node.id, {
      fills: [paint],
      pluginData: withShaderPaints(node, [paint], [shader])
    })
    const drawn: string[] = []
    const editor = createEditor({
      shaderRasterizer: {
        render: (preset) => {
          drawn.push(preset.components[0]?.type ?? '')
          return Promise.resolve(new Uint8Array([1]))
        }
      }
    })
    editor.replaceGraph(graph)
    await editor.settleShaderFrames()
    expect(drawn).toEqual([])

    const phases: string[] = []
    await editor.preparePage(page.id, { onProgress: (progress) => phases.push(progress.phase) })

    expect(drawn).toEqual(['Aurora'])
    expect(phases).toContain('drawing-shaders')
    expect(editor.graph.images.get(shader.image)).toEqual(new Uint8Array([1]))
  })
})

describe('shader frame settlement and fallback', () => {
  function deferred<T>() {
    let resolve: (value: T) => void = () => {
      throw new Error('Deferred not initialized')
    }
    const promise = new Promise<T>((done) => {
      resolve = done
    })
    return { promise, resolve }
  }

  test('waits for a frame already removed from the pending queue', async () => {
    const { editor, id, read } = setup()
    const started = deferred<undefined>()
    const frame = deferred<Uint8Array | null>()
    editor.setShaderRasterizer({
      render: () => {
        started.resolve(undefined)
        return frame.promise
      }
    })
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    await started.promise
    let settled = false
    const saving = editor.settleShaderFrames().then(() => {
      settled = true
      return undefined
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    frame.resolve(new Uint8Array([7]))
    await saving
    expect(editor.graph.images.get(read().fills[0].imageHash ?? '')).toEqual(new Uint8Array([7]))
    editor.dispose()
  })

  test('keeps saved bytes after failure, and does not retry on every export', async () => {
    const { editor, id, read } = setup()
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    await editor.settleShaderFrames()
    const image = read().fills[0].imageHash ?? ''
    let attempts = 0
    editor.setShaderRasterizer({
      render: () => {
        attempts++
        return Promise.resolve(null)
      }
    })
    editor.setShaderPaint([id], 'fills', 0, SWIRL)
    await editor.settleShaderFrames({ nodeIds: [id], requireFrames: true })
    await editor.settleShaderFrames({ nodeIds: [id], requireFrames: true })
    expect(attempts).toBe(1)
    expect(editor.graph.images.get(image)).toEqual(new Uint8Array([1]))
    editor.setShaderRasterizer(null)
    await editor.settleShaderFrames({ nodeIds: [id], requireFrames: true })
    expect(editor.graph.images.get(image)).toEqual(new Uint8Array([1]))
    editor.dispose()
  })

  test('rejects a static export when there is no usable frame', async () => {
    const { editor, id } = setup()
    editor.setShaderRasterizer(null)
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    await expect(editor.settleShaderFrames({ nodeIds: [id], requireFrames: true })).rejects.toThrow(
      'No usable saved Shader frame'
    )
    // Saving the editable document can preserve an unrendered preset for another GPU host.
    await editor.settleShaderFrames({ nodeIds: [id] })
    editor.dispose()
  })

  test('discards an obsolete size and waits for the concurrent edit', async () => {
    const { editor, id, read } = setup()
    const started = deferred<undefined>()
    const first = deferred<Uint8Array | null>()
    const sizes: number[] = []
    editor.setShaderRasterizer({
      render: (_preset, size) => {
        sizes.push(size.width)
        started.resolve(undefined)
        return sizes.length === 1 ? first.promise : Promise.resolve(new Uint8Array([2]))
      }
    })
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    const saving = editor.settleShaderFrames()
    await started.promise
    editor.updateNodeWithUndo(id, { width: 80 })
    await saving
    // Settlement must not depend on the obsolete renderer ever completing.
    first.resolve(new Uint8Array([1]))
    await Promise.resolve()
    expect(sizes).toEqual([80, 160])
    expect(editor.graph.images.get(read().fills[0].imageHash ?? '')).toEqual(new Uint8Array([2]))
    expect(shaderOfPaint(read(), read().fills[0])?.frame?.width).toBe(80)
    editor.dispose()
  })

  test('document replacement cancels a hung rasterizer and prevents late writes', async () => {
    const { editor, id } = setup()
    const started = deferred<undefined>()
    const first = deferred<Uint8Array | null>()
    let signal: AbortSignal | undefined
    editor.setShaderRasterizer({
      render: (_preset, _size, options) => {
        signal = options?.signal
        started.resolve(undefined)
        return first.promise
      }
    })
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    const saving = editor.settleShaderFrames()
    await started.promise
    editor.replaceGraph(new SceneGraph())
    await expect(saving).rejects.toThrow('superseded')
    expect(signal?.aborted).toBe(true)
    first.resolve(new Uint8Array([9]))
    await Promise.resolve()
    expect(editor.graph.images.size).toBe(0)
    editor.dispose()
  })

  test('deleting a layer prevents an in-flight frame from being saved', async () => {
    const { editor, id } = setup()
    const frame = deferred<Uint8Array | null>()
    const started = deferred<undefined>()
    editor.setShaderRasterizer({
      render: () => {
        started.resolve(undefined)
        return frame.promise
      }
    })
    editor.setShaderPaint([id], 'fills', 0, AURORA)
    const saving = editor.settleShaderFrames()
    await started.promise
    editor.graph.deleteNode(id)
    await saving
    frame.resolve(new Uint8Array([9]))
    await Promise.resolve()
    expect(editor.graph.images.size).toBe(0)
    editor.dispose()
  })
})
