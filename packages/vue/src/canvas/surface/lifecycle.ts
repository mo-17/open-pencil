import { useDocumentVisibility } from '@vueuse/core'
import { onMounted, onScopeDispose, watch } from 'vue'
import type { Ref } from 'vue'

import type { CanvasKit, Surface } from '@open-pencil/canvaskit'
import type { Editor } from '@open-pencil/core'
import {
  type CanvasPerformanceMode,
  DEFAULT_CANVAS_PERFORMANCE_MODE,
  normalizeCanvasPerformanceMode,
  SkiaRenderer
} from '@open-pencil/core/canvas'

import {
  type PresentationColorSpace,
  supportsWideGamutPresentation
} from '#vue/canvas/surface/color-space'
import {
  type CanvasGLContext,
  type CanvasGLHandle,
  makeGLSurface,
  releaseWebGLContext,
  sizeCanvas
} from '#vue/canvas/surface/gl-surface'
import { createImagePreviewDecoder } from '#vue/canvas/surface/image-preview'
import { useCanvasKitLoader } from '#vue/canvas/surface/kit-loader'
import { createCanvasRenderLoop } from '#vue/canvas/surface/render-loop'
import { useCanvasResizeObserver } from '#vue/canvas/surface/resize-observer'
import { createShaderRasterizer } from '#vue/canvas/surface/shader/rasterizer'
import type { UseCanvasOptions } from '#vue/canvas/surface/types'
import { editorMessages } from '#vue/i18n/messages/editor'

/**
 * The device's memory in bytes where the browser reports it. Browsers round it and stop at 8 GB,
 * which means at least that much, so a device at the cap is treated as unknown.
 */
function reportedDeviceMemory(): number | undefined {
  // Chromium's Device Memory API; WebKit and Firefox leave it out.
  const gigabytes: unknown = Reflect.get(navigator, 'deviceMemory')
  if (typeof gigabytes !== 'number' || gigabytes >= 8) return undefined
  return gigabytes * 1024 ** 3
}

type SurfaceManagerState = {
  renderer: SkiaRenderer | null
  glContext: CanvasGLContext | null
  glHandle: CanvasGLHandle | null
  /** The canvas the WebGL context belongs to, kept until the context is released. */
  glCanvas: HTMLCanvasElement | null
  presentation: PresentationColorSpace | null
  contextLost: boolean
}

const MAX_SURFACE_RECOVERY_ATTEMPTS = 4
const SURFACE_RECOVERY_BASE_DELAY_MS = 50

export function surfaceRecoveryDelayMs(attempt: number): number {
  return SURFACE_RECOVERY_BASE_DELAY_MS * 2 ** Math.min(Math.max(0, attempt), 3)
}

export function createCanvasSurfaceManager({
  editor,
  canvasRef,
  options,
  getCanvasKit,
  isDestroyed,
  shouldShowRulers,
  performanceMode: initialPerformanceMode = DEFAULT_CANVAS_PERFORMANCE_MODE,
  dependencies
}: {
  editor: Editor
  canvasRef: { value: HTMLCanvasElement | null }
  options: UseCanvasOptions | undefined
  getCanvasKit: () => CanvasKit | null
  isDestroyed: () => boolean
  shouldShowRulers: () => boolean
  performanceMode?: CanvasPerformanceMode
  dependencies?: {
    makeSurface?: typeof makeGLSurface
    makeRenderer?: (
      ck: CanvasKit,
      surface: Surface,
      gl: WebGL2RenderingContext | null
    ) => SkiaRenderer
  }
}) {
  const state: SurfaceManagerState = {
    renderer: null,
    glContext: null,
    glHandle: null,
    glCanvas: null,
    contextLost: false,
    presentation: null
  }
  const createGLSurface = dependencies?.makeSurface ?? makeGLSurface
  const createRenderer =
    dependencies?.makeRenderer ??
    ((ck, surface, gl) => {
      return new SkiaRenderer(ck, surface, gl)
    })
  let surfaceRecoveryTimer: ReturnType<typeof setTimeout> | null = null
  let surfaceRecoveryAttempts = 0
  let performanceMode = normalizeCanvasPerformanceMode(initialPerformanceMode)

  // The scene of an editing canvas shows an empty sticky note's placeholder, and every layer an
  // empty connector label's while it is typed into, as the overlays draw the text being edited,
  // in the interface language, and draws them again when the language changes.
  const showsStickyPlaceholder = options?.layer !== 'overlays'
  let stickyPlaceholder: string = editorMessages.get().stickyPlaceholder
  let connectorLabelPlaceholder: string = editorMessages.get().connectorLabelPlaceholder
  const stopPlaceholders = editorMessages.subscribe((messages) => {
    if (
      messages.stickyPlaceholder === stickyPlaceholder &&
      messages.connectorLabelPlaceholder === connectorLabelPlaceholder
    ) {
      return
    }
    ;({ stickyPlaceholder, connectorLabelPlaceholder } = messages)
    if (!state.renderer) return
    showPlaceholders(state.renderer)
    editor.requestRender()
  })

  function showPlaceholders(renderer: SkiaRenderer) {
    renderer.connectorLabelPlaceholder = connectorLabelPlaceholder
    if (showsStickyPlaceholder) renderer.stickyPlaceholder = stickyPlaceholder
  }

  function clearSurfaceRecoveryTimer() {
    if (surfaceRecoveryTimer === null) return
    clearTimeout(surfaceRecoveryTimer)
    surfaceRecoveryTimer = null
  }

  function reportSurfaceFailure(
    canvas: HTMLCanvasElement,
    previousRenderer: SkiaRenderer | null,
    message: string,
    error?: unknown
  ): null {
    if (error === undefined) console.warn(message)
    else console.warn(message, error)
    canvas.dataset.surfaceError = 'webgl'
    previousRenderer?.recoverLastGoodFrame(options?.layer ?? 'full')
    return null
  }

  function makeReplacementSurface(
    ck: CanvasKit,
    canvas: HTMLCanvasElement,
    previousRenderer: SkiaRenderer | null
  ): Surface | null {
    try {
      // Reuse the live GrContext so the completed backing image remains valid until the
      // replacement presents its first frame. Context-loss recovery performs an explicit hard
      // reset below because GPU resources are invalid in that path anyway.
      const result = createGLSurface(
        ck,
        canvas,
        options,
        state.glContext,
        editor.graph.documentColorSpace
      )
      state.glContext = result.glContext
      if (result.glHandle !== null) {
        state.glHandle = result.glHandle
        state.glCanvas = canvas
      }
      state.presentation = result.presentation
      options?.onPresentation?.(result.presentation)
      return (
        result.surface ??
        reportSurfaceFailure(canvas, previousRenderer, 'CanvasKit surface recreation failed')
      )
    } catch (error) {
      return reportSurfaceFailure(
        canvas,
        previousRenderer,
        'CanvasKit surface recreation failed',
        error
      )
    }
  }

  function makeReplacementRenderer(
    ck: CanvasKit,
    surface: Surface,
    canvas: HTMLCanvasElement,
    previousRenderer: SkiaRenderer | null
  ): SkiaRenderer | null {
    try {
      const renderer = createRenderer(ck, surface, canvas.getContext('webgl2') ?? null)
      renderer.images.onPreviewReady = () => renderLoop.markDirty()
      renderer.images.previews.setDecoder(createImagePreviewDecoder())
      renderer.presentationColorSpace = state.presentation ?? 'srgb'
      renderer.setPerformanceMode(performanceMode)
      renderer.tracksSceneSettlement = options?.layer !== 'overlays'
      return renderer
    } catch (error) {
      surface.delete()
      return reportSurfaceFailure(
        canvas,
        previousRenderer,
        'CanvasKit renderer recreation failed',
        error
      )
    }
  }

  function registerReplacementRenderer(
    ck: CanvasKit,
    renderer: SkiaRenderer,
    canvas: HTMLCanvasElement,
    previousRenderer: SkiaRenderer | null
  ): boolean {
    try {
      editor.setCanvasKit(ck, renderer)
      if (options?.layer !== 'overlays' && !editor.hasShaderRasterizer())
        editor.setShaderRasterizer(createShaderRasterizer())
      return true
    } catch (error) {
      editor.removeCanvasRenderer(renderer)
      try {
        renderer.destroy()
      } catch (cleanupError) {
        console.warn('Failed CanvasKit renderer cleanup failed', cleanupError)
      }
      reportSurfaceFailure(
        canvas,
        previousRenderer,
        'CanvasKit renderer registration failed',
        error
      )
      return false
    }
  }

  function retirePreviousRenderer(previousRenderer: SkiaRenderer | null): void {
    if (!previousRenderer) return
    editor.removeCanvasRenderer(previousRenderer)
    try {
      previousRenderer.destroy()
    } catch (error) {
      console.warn('Previous CanvasKit renderer cleanup failed', error)
    }
  }

  function reloadRendererFonts(renderer: SkiaRenderer): void {
    if (isDestroyed()) return
    void renderer.loadFonts(renderNow).then(() => {
      if (!isDestroyed() && state.renderer === renderer) renderNow()
      return undefined
    })
  }

  /**
   * Tells the renderer's tiles what memory they share: a share of the device's where the browser
   * reports it, and only what the canvas showed last while the page is hidden.
   */
  function applyTileMemory() {
    state.renderer?.tiledScene.setMemory({
      deviceBytes: reportedDeviceMemory(),
      hidden: document.visibilityState === 'hidden'
    })
  }

  /** Releases the Skia context and the WebGL context CanvasKit registered for this canvas. */
  function releaseGLContext() {
    state.glContext?.delete()
    state.glContext = null
    const ck = getCanvasKit()
    if (ck && state.glHandle !== null) releaseWebGLContext(ck, state.glHandle, state.glCanvas)
    state.glHandle = null
    state.glCanvas = null
  }

  function createSurface(
    canvas: HTMLCanvasElement,
    { reloadFonts = false }: { reloadFonts?: boolean } = {}
  ): boolean {
    const ck = getCanvasKit()
    if (!ck) return false

    const previousRenderer = state.renderer

    sizeCanvas(canvas, editor, options?.onViewportResize)
    const surface = makeReplacementSurface(ck, canvas, previousRenderer)
    if (!surface) return false
    const renderer = makeReplacementRenderer(ck, surface, canvas, previousRenderer)
    if (!renderer || !registerReplacementRenderer(ck, renderer, canvas, previousRenderer)) {
      return false
    }

    showPlaceholders(renderer)
    // Ownership is moved only after the replacement renderer is fully constructed and registered.
    // Present the handoff before destroying the old renderer, so even repeated first-frame
    // failures retain a visible scene rather than clearing the canvas.
    const transferredFrame = previousRenderer?.transferLastGoodFrameTo(renderer) ?? false
    if (transferredFrame) renderer.recoverLastGoodFrame(options?.layer ?? 'full')

    state.renderer = renderer
    applyTileMemory()
    retirePreviousRenderer(previousRenderer)
    canvas.dataset.ready = '1'
    delete canvas.dataset.surfaceError

    // When the surface is recreated after a resize fallback, destroyRenderer
    // has cleared the module-level fontProvider — the new renderer must reload.
    // On initial mount, kit-loader.init() handles loadFonts, so skip here.
    if (reloadFonts) reloadRendererFonts(renderer)
    return true
  }

  function scheduleSurfaceRecovery() {
    const canvas = canvasRef.value
    if (
      !canvas ||
      state.contextLost ||
      isDestroyed() ||
      surfaceRecoveryAttempts >= MAX_SURFACE_RECOVERY_ATTEMPTS ||
      surfaceRecoveryTimer !== null
    ) {
      return
    }
    const delay = surfaceRecoveryDelayMs(surfaceRecoveryAttempts)
    surfaceRecoveryTimer = setTimeout(() => {
      surfaceRecoveryTimer = null
      if (state.contextLost || isDestroyed()) return
      surfaceRecoveryAttempts++
      if (createSurface(canvas, { reloadFonts: true })) {
        renderLoop.markDirty()
      } else {
        scheduleSurfaceRecovery()
      }
    }, delay)
  }

  /** Visible tiles the renderer had drawn by the last frame; a new renderer counts from zero. */
  let lastTilesRendered = 0
  let progressRenderer: SkiaRenderer | null = null

  /**
   * Reports the frame as shown once the whole visible scene is on it. A scene frame with tiles
   * still to draw is not: a loader waiting on it would give way to a canvas that then fills in.
   * Only a canvas drawing the editor's own state reports, since the versions are the editor's:
   * a split pane showing another view, perhaps another page, says nothing about this one.
   */
  function reportPresented(renderer: SkiaRenderer) {
    const layer = options?.layer ?? 'full'
    if (layer === 'overlays') return
    const renderedState = options?.getRenderState?.() ?? editor.state
    const canvas = canvasRef.value
    if (canvas) {
      canvas.dataset.renderPending = '0'
      canvas.dataset.renderVersion = String(renderedState.renderVersion)
      canvas.dataset.sceneVersion = String(renderedState.sceneVersion)
    }
    options?.onPresented?.({
      renderVersion: renderedState.renderVersion,
      sceneVersion: renderedState.sceneVersion
    })
    if (renderedState !== editor.state) return
    const versions = {
      renderVersion: renderedState.renderVersion,
      sceneVersion: renderedState.sceneVersion
    }
    // A scene still filling in reports the tiles it drew, so a wait for it can tell a large page
    // drawing slowly, as on a slow machine, from a canvas that stopped drawing.
    if (renderer !== progressRenderer) {
      progressRenderer = renderer
      lastTilesRendered = 0
    }
    const tilesRendered = renderer.tiledScene.visibleTilesRendered
    const drewTiles = tilesRendered > lastTilesRendered
    lastTilesRendered = tilesRendered
    if (layer === 'scene' && !renderer.tiledSceneCovered) {
      if (drewTiles) editor.reportProgress(versions)
      return
    }
    editor.reportPresented(versions)
  }

  /** UI floating over the canvas this frame, which edge-pinned overlays avoid. */
  function overlayObstacles() {
    return options?.getOverlayObstacles?.() ?? []
  }

  /** Tiles still to render, visible or in the background: the next frame continues them. */
  function tileWorkPending(renderer: SkiaRenderer): boolean {
    return renderer.tiledScenePending || renderer.tiledSceneBackgroundPending
  }

  function renderNow(): boolean {
    const renderState = options?.getRenderState?.() ?? editor.state
    if (renderState.loading) {
      // kit-loader and font reloads can call renderNow directly, outside the guarded RAF loop.
      // Keep the frame dirty; the loading lease's repaint event will schedule it once usable.
      renderLoop.markDirty()
      return false
    }
    const renderer = state.renderer
    const canvas = canvasRef.value
    if (!canvas || isDestroyed() || state.contextLost) return false
    if (!renderer) {
      scheduleSurfaceRecovery()
      return false
    }
    try {
      renderer.overlayObstacles = overlayObstacles()
      renderer.renderFromEditorState(
        renderState,
        editor.graph,
        editor.textEditor,
        canvas.clientWidth,
        canvas.clientHeight,
        shouldShowRulers(),
        options?.layer ?? 'full',
        editor.isInteractiveEditing()
      )
      renderLoop.markRendered()
      options?.onFrame?.({ panX: renderState.panX, panY: renderState.panY, zoom: renderState.zoom })
      reportPresented(renderer)
      clearSurfaceRecoveryTimer()
      surfaceRecoveryAttempts = 0
      delete canvas.dataset.surfaceError
      if (options?.layer === 'scene' && tileWorkPending(renderer)) renderLoop.markDirty()
      return true
    } catch (error) {
      console.error('CanvasKit render failed; restoring the last completed frame', error)
      canvas.dataset.surfaceError = 'render'
      renderer.recoverLastGoodFrame(options?.layer ?? 'full')
      // A retained frame keeps the UI visible, but it does not prove the
      // current CanvasKit surface is healthy.
      scheduleSurfaceRecovery()
      return false
    }
  }

  const renderLoop = createCanvasRenderLoop(editor, renderNow, {
    layer: options?.layer,
    getRenderState: options?.getRenderState,
    performanceMode,
    onActiveFrameSample: options?.onActiveFrameSample,
    shouldSuspendRender: options?.shouldSuspendRender
  })

  function setPerformanceMode(mode: CanvasPerformanceMode) {
    const normalized = normalizeCanvasPerformanceMode(mode)
    if (normalized === performanceMode) return
    performanceMode = normalized
    state.renderer?.setPerformanceMode(normalized)
    renderLoop.setPerformanceMode(normalized)
  }
  function resizeCanvas(canvas: HTMLCanvasElement) {
    const ck = getCanvasKit()
    if (!ck || !state.renderer) {
      if (!createSurface(canvas)) scheduleSurfaceRecovery()
      return
    }

    sizeCanvas(canvas, editor, options?.onViewportResize)

    const previousContext = state.glContext
    const previousHandle = state.glHandle
    const surface = makeReplacementSurface(ck, canvas, state.renderer)
    if (!surface) {
      console.warn('Falling back to full surface recreation after resize')
      if (!createSurface(canvas, { reloadFonts: true })) scheduleSurfaceRecovery()
      return
    }
    const presentation = state.presentation ?? 'srgb'
    const sameContext =
      previousContext === state.glContext &&
      previousHandle === state.glHandle &&
      state.renderer.presentationColorSpace === presentation
    state.renderer.presentationColorSpace = presentation
    state.renderer.replaceSurface(surface, { sameContext })
    renderNow()
  }

  function handleContextLost(event: Event) {
    event.preventDefault()
    state.contextLost = true
    clearSurfaceRecoveryTimer()
    renderLoop.suspend()
    const canvas = canvasRef.value
    if (canvas) canvas.dataset.surfaceError = 'context-lost'
  }

  function handleContextRestored() {
    const canvas = canvasRef.value
    if (!canvas || isDestroyed()) return
    // A restored WebGL context cannot safely reuse GPU images or surfaces from the lost context.
    // This is the sole hard-reset path; ordinary renderer/surface recovery keeps the last-good
    // frame alive through a same-context two-phase handoff.
    if (state.renderer) editor.removeCanvasRenderer(state.renderer)
    state.renderer?.destroy()
    state.renderer = null
    state.glContext?.delete()
    state.glContext = null
    state.contextLost = false
    surfaceRecoveryAttempts = 0
    if (!createSurface(canvas, { reloadFonts: true })) scheduleSurfaceRecovery()
    renderLoop.resume()
  }
  const wantsWideGamut = () =>
    editor.graph.documentColorSpace === 'display-p3' && supportsWideGamutPresentation()

  /** A P3 document needs the P3 surface, and vice versa; documents arrive after mount. */
  function refreshPresentation() {
    if (isDestroyed()) return
    const canvas = canvasRef.value
    if (!canvas) return
    if (wantsWideGamut() === (state.presentation === 'display-p3')) return
    createSurface(canvas, { reloadFonts: true })
  }

  const stopPresentationRefresh = editor.onEditorEvent('graph:replaced', refreshPresentation)
  const stopColorSpaceRefresh = editor.onEditorEvent(
    'document:color-space-changed',
    refreshPresentation
  )

  function destroy() {
    stopPlaceholders()
    stopPresentationRefresh()
    stopColorSpaceRefresh()
    clearSurfaceRecoveryTimer()
    renderLoop.pause()
    if (state.renderer) editor.removeCanvasRenderer(state.renderer)
    state.renderer?.destroy()
    releaseGLContext()
  }

  return {
    createSurface,
    resizeCanvas,
    renderNow,
    handleContextLost,
    handleContextRestored,
    destroy,
    setPerformanceMode,
    markDirty: renderLoop.markDirty,
    applyTileMemory,
    getRenderer: () => state.renderer,
    getPresentation: () => state.presentation
  }
}

export function useCanvasSurfaceLifecycle({
  canvasRef,
  surface,
  setCanvasKit,
  getCanvasKitValue,
  lifecycle,
  onReady,
  onFailed
}: {
  canvasRef: Ref<HTMLCanvasElement | null>
  surface: ReturnType<typeof createCanvasSurfaceManager>
  setCanvasKit: (ck: CanvasKit | null) => void
  getCanvasKitValue: () => CanvasKit | null
  lifecycle: { destroyed: boolean }
  onReady?: () => void
  onFailed?: (error: unknown) => void
}) {
  useCanvasKitLoader({
    canvasRef,
    lifecycle,
    setCanvasKit,
    createSurface: surface.createSurface,
    loadFonts: () => surface.getRenderer()?.loadFonts(surface.renderNow),
    renderNow: surface.renderNow,
    onReady,
    onFailed
  })

  const { cancelResize } = useCanvasResizeObserver({
    canvasRef,
    getCanvasKitValue,
    resizeCanvas: surface.resizeCanvas
  })

  onMounted(() => {
    const canvas = canvasRef.value
    canvas?.addEventListener('webglcontextlost', surface.handleContextLost)
    canvas?.addEventListener('webglcontextrestored', surface.handleContextRestored)
  })

  // A hidden page draws nothing, so its tiles shrink to what it showed last until it is back.
  watch(useDocumentVisibility(), () => surface.applyTileMemory())

  onScopeDispose(() => {
    lifecycle.destroyed = true
    cancelResize()
    const canvas = canvasRef.value
    canvas?.removeEventListener('webglcontextlost', surface.handleContextLost)
    canvas?.removeEventListener('webglcontextrestored', surface.handleContextRestored)
    surface.destroy()
  })
}
