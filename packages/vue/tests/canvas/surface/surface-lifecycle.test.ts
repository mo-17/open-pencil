import { afterEach, expect, mock, test } from 'bun:test'

import type { CanvasKit, Surface, GrDirectContext } from '@open-pencil/canvaskit'
import type { Editor } from '@open-pencil/core'
import type { CanvasPerformanceMode, SkiaRenderer } from '@open-pencil/core/canvas'
import { asDouble } from '@open-pencil/test-support/doubles'

import { createCanvasSurfaceManager, surfaceRecoveryDelayMs } from '#vue/canvas/surface/lifecycle'

const originalWindow = globalThis.window
const originalRequestAnimationFrame = globalThis.requestAnimationFrame
const originalCancelAnimationFrame = globalThis.cancelAnimationFrame
const originalComputedStyle = Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle')
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')

afterEach(() => {
  globalThis.requestAnimationFrame = originalRequestAnimationFrame
  globalThis.cancelAnimationFrame = originalCancelAnimationFrame
  if (originalWindow === undefined) Reflect.deleteProperty(globalThis, 'window')
  else Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow })
  if (originalComputedStyle)
    Object.defineProperty(globalThis, 'getComputedStyle', originalComputedStyle)
  else Reflect.deleteProperty(globalThis, 'getComputedStyle')
  if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
  else Reflect.deleteProperty(globalThis, 'document')
})

test('surface recovery uses bounded exponential backoff delays', () => {
  expect([0, 1, 2, 3, 4, 8].map(surfaceRecoveryDelayMs)).toEqual([50, 100, 200, 400, 400, 400])
})

type FakeRenderer = SkiaRenderer & {
  hasLastGoodFrame: boolean
}

function installWindow() {
  globalThis.requestAnimationFrame = mock(() => 1)
  globalThis.cancelAnimationFrame = mock()
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { devicePixelRatio: 1 }
  })
  Object.defineProperty(globalThis, 'getComputedStyle', {
    configurable: true,
    value: () => ({ width: '640px', height: '480px', boxSizing: 'content-box' })
  })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: Object.assign(new EventTarget(), { visibilityState: 'visible' })
  })
}

function createCanvas() {
  const canvas: Partial<HTMLCanvasElement> = {
    width: 0,
    height: 0,
    clientWidth: 640,
    clientHeight: 480,
    dataset: {} as DOMStringMap,
    style: asDouble<CSSStyleDeclaration>({ width: '', height: '', marginLeft: '', marginTop: '' }),
    getBoundingClientRect: () =>
      asDouble<DOMRect>({ left: 0, top: 0, right: 640, bottom: 480, width: 640, height: 480 }),
    getContext: mock(() => null)
  }
  return canvas as HTMLCanvasElement
}

function createEditor(events: string[]) {
  const editor = {
    graph: { documentColorSpace: 'srgb' },
    state: {},
    textEditor: null,
    onEditorEvent: mock(() => () => undefined),
    isInteractiveEditing: mock(() => false),
    hasShaderRasterizer: mock(() => true),
    setCanvasKit: mock(() => events.push('register')),
    removeCanvasRenderer: mock(() => events.push('remove')),
    setViewportSize: mock(),
    reportPresented: mock()
  }
  return asDouble<Editor>(editor)
}

function createRenderer(name: string, events: string[]): FakeRenderer {
  const renderer: Partial<FakeRenderer> & { hasLastGoodFrame: boolean } = {
    hasLastGoodFrame: false,
    images: asDouble<SkiaRenderer['images']>({ previews: { setDecoder: mock() } }),
    performanceMode: 'balanced',
    tiledScene: asDouble<SkiaRenderer['tiledScene']>({
      setMemory: mock(),
      visibleTilesRendered: 0
    }),
    tiledScenePending: false,
    tiledSceneCovered: true,
    tiledSceneBackgroundPending: false,
    setPerformanceMode: mock((mode: CanvasPerformanceMode) => {
      if (renderer.performanceMode === mode) return false
      renderer.performanceMode = mode
      return true
    }),
    transferLastGoodFrameTo: mock((target: FakeRenderer) => {
      events.push(`transfer:${name}`)
      if (!renderer.hasLastGoodFrame) return false
      renderer.hasLastGoodFrame = false
      target.hasLastGoodFrame = true
      return true
    }),
    recoverLastGoodFrame: mock(() => {
      events.push(`recover:${name}`)
      return renderer.hasLastGoodFrame
    }),
    destroy: mock(() => events.push(`destroy:${name}`)),
    loadFonts: mock(async () => undefined),
    renderFromEditorState: mock()
  }
  return renderer as FakeRenderer
}

function createSurface() {
  const surface: Partial<Surface> = { delete: mock() }
  return surface as Surface
}

test('renderer recreation presents the transferred last-good frame before destroying its owner', () => {
  installWindow()
  const events: string[] = []
  const canvas = createCanvas()
  const editor = createEditor(events)
  const renderers = [createRenderer('old', events), createRenderer('next', events)]
  const glContext = asDouble<GrDirectContext>({ delete: mock() })
  const manager = createCanvasSurfaceManager({
    editor,
    canvasRef: { value: canvas },
    options: { layer: 'scene' },
    getCanvasKit: () => ({}) as CanvasKit,
    isDestroyed: () => false,
    shouldShowRulers: () => false,
    dependencies: {
      makeSurface: mock(() => {
        events.push('make-surface')
        return {
          surface: createSurface(),
          glContext,
          glHandle: null,
          presentation: 'srgb' as const
        }
      }),
      makeRenderer: mock(() => renderers.shift() as FakeRenderer)
    }
  })

  expect(manager.createSurface(canvas)).toBe(true)
  const oldRenderer = manager.getRenderer() as FakeRenderer
  oldRenderer.hasLastGoodFrame = true
  events.length = 0

  expect(manager.createSurface(canvas)).toBe(true)
  expect(events).toEqual([
    'make-surface',
    'register',
    'transfer:old',
    'recover:next',
    'remove',
    'destroy:old'
  ])
  expect((manager.getRenderer() as FakeRenderer).hasLastGoodFrame).toBe(true)
  expect(oldRenderer.destroy).toHaveBeenCalledTimes(1)

  manager.destroy()
})

test('failed surface recreation keeps the old renderer and re-presents its frame', () => {
  installWindow()
  const events: string[] = []
  const canvas = createCanvas()
  const editor = createEditor(events)
  const oldRenderer = createRenderer('old', events)
  const glContext = asDouble<GrDirectContext>({ delete: mock() })
  let failRecreation = false
  const manager = createCanvasSurfaceManager({
    editor,
    canvasRef: { value: canvas },
    options: { layer: 'scene' },
    getCanvasKit: () => ({}) as CanvasKit,
    isDestroyed: () => false,
    shouldShowRulers: () => false,
    dependencies: {
      makeSurface: mock(() => ({
        surface: failRecreation ? null : createSurface(),
        glContext,
        glHandle: null,
        presentation: null
      })),
      makeRenderer: mock(() => oldRenderer)
    }
  })

  expect(manager.createSurface(canvas)).toBe(true)
  oldRenderer.hasLastGoodFrame = true
  failRecreation = true

  expect(manager.createSurface(canvas)).toBe(false)
  expect(manager.getRenderer()).toBe(oldRenderer)
  expect(oldRenderer.recoverLastGoodFrame).toHaveBeenCalledTimes(1)
  expect(oldRenderer.destroy).not.toHaveBeenCalled()

  manager.destroy()
})

test('direct renders wait until the editor loading lease is released', () => {
  installWindow()
  const events: string[] = []
  const canvas = createCanvas()
  const editor = createEditor(events)
  editor.state.loading = true
  const renderer = createRenderer('loading', events)
  const manager = createCanvasSurfaceManager({
    editor,
    canvasRef: { value: canvas },
    options: { layer: 'scene' },
    getCanvasKit: () => ({}) as CanvasKit,
    isDestroyed: () => false,
    shouldShowRulers: () => false,
    dependencies: {
      makeSurface: mock(() => ({
        surface: createSurface(),
        glContext: null,
        glHandle: null,
        presentation: 'srgb' as const
      })),
      makeRenderer: mock(() => renderer)
    }
  })

  expect(manager.createSurface(canvas)).toBe(true)
  expect(manager.renderNow()).toBe(false)
  expect(renderer.renderFromEditorState).not.toHaveBeenCalled()

  editor.state.loading = false
  expect(manager.renderNow()).toBe(true)
  expect(renderer.renderFromEditorState).toHaveBeenCalledTimes(1)

  manager.destroy()
})

test('performance mode changes update the live renderer without recreating its surface', () => {
  installWindow()
  const events: string[] = []
  const canvas = createCanvas()
  const editor = createEditor(events)
  editor.state.loading = true
  const renderer = createRenderer('performance', events)
  const makeSurface = mock(() => ({
    surface: createSurface(),
    glContext: null,
    glHandle: null,
    presentation: 'srgb' as const
  }))
  const makeRenderer = mock(() => renderer)
  const manager = createCanvasSurfaceManager({
    editor,
    canvasRef: { value: canvas },
    options: { layer: 'scene' },
    performanceMode: 'balanced',
    getCanvasKit: () => ({}) as CanvasKit,
    isDestroyed: () => false,
    shouldShowRulers: () => false,
    dependencies: { makeSurface, makeRenderer }
  })

  expect(manager.createSurface(canvas)).toBe(true)
  expect(renderer.setPerformanceMode).toHaveBeenLastCalledWith('balanced')

  manager.setPerformanceMode('smooth')
  expect(renderer.setPerformanceMode).toHaveBeenLastCalledWith('smooth')
  expect(renderer.performanceMode).toBe('smooth')
  expect(makeSurface).toHaveBeenCalledTimes(1)
  expect(makeRenderer).toHaveBeenCalledTimes(1)

  manager.destroy()
})

test('editor presentation waits for retained content and accepts the live-render fallback', () => {
  installWindow()
  const events: string[] = []
  const canvas = createCanvas()
  const editor = createEditor(events)
  editor.state.renderVersion = 8
  editor.state.sceneVersion = 5
  const renderer = createRenderer('presentation', events)
  const onPresented = mock()
  const manager = createCanvasSurfaceManager({
    editor,
    canvasRef: { value: canvas },
    options: { layer: 'scene', onPresented },
    getCanvasKit: () => ({}) as CanvasKit,
    isDestroyed: () => false,
    shouldShowRulers: () => false,
    dependencies: {
      makeSurface: mock(() => ({
        surface: createSurface(),
        glContext: null,
        glHandle: null,
        presentation: 'srgb' as const
      })),
      makeRenderer: mock(() => renderer)
    }
  })
  expect(manager.createSurface(canvas)).toBe(true)
  renderer.tiledSceneCovered = false
  renderer.tiledScenePending = true
  expect(manager.renderNow()).toBe(true)
  expect(editor.reportPresented).not.toHaveBeenCalled()
  expect(onPresented).toHaveBeenCalledWith({ renderVersion: 8, sceneVersion: 5 })

  renderer.tiledSceneCovered = true
  renderer.tiledScenePending = false
  expect(manager.renderNow()).toBe(true)
  expect(editor.reportPresented).toHaveBeenCalledWith({ renderVersion: 8, sceneVersion: 5 })
  expect(onPresented).toHaveBeenLastCalledWith({ renderVersion: 8, sceneVersion: 5 })
  expect(canvas.dataset.renderPending).toBe('0')
  expect(canvas.dataset.renderVersion).toBe('8')
  expect(canvas.dataset.sceneVersion).toBe('5')

  onPresented.mockClear()
  renderer.tiledSceneCovered = true
  renderer.tiledScenePending = true
  expect(manager.renderNow()).toBe(true)
  expect(onPresented).toHaveBeenCalledTimes(1)
  manager.destroy()
})
