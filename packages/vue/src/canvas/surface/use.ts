import { useDocumentVisibility, useElementSize } from '@vueuse/core'
import { onMounted, onScopeDispose, type Ref, watch } from 'vue'

import type { CanvasKit } from '@open-pencil/canvaskit'
import type { Editor } from '@open-pencil/core'
import {
  type CanvasPerformanceMode,
  normalizeCanvasPerformanceMode
} from '@open-pencil/core/canvas'

import { useCanvasKitLoader } from '#vue/canvas/surface/kit-loader'
import { createCanvasSurfaceManager } from '#vue/canvas/surface/lifecycle'
import { createCanvasHitTests, createRulerVisibility } from '#vue/canvas/surface/overlays'
import { useCanvasResizeObserver } from '#vue/canvas/surface/resize-observer'
import { useShaderPlayback } from '#vue/canvas/surface/shader/playback'
import type { UseCanvasOptions } from '#vue/canvas/surface/types'

export type { CanvasActiveFrameSample, UseCanvasOptions } from '#vue/canvas/surface/types'

function readPerformanceMode(options: UseCanvasOptions | undefined): CanvasPerformanceMode {
  const source = options?.performanceMode
  return normalizeCanvasPerformanceMode(typeof source === 'function' ? source() : source)
}

/**
 * Connects an OpenPencil editor to a real canvas element using CanvasKit.
 *
 * This composable owns renderer creation, surface recreation on resize,
 * render scheduling, and renderer-backed hit testing helpers used by higher-
 * level canvas interaction code.
 */
export function useCanvas(
  canvasRef: Ref<HTMLCanvasElement | null>,
  editor: Editor,
  options?: UseCanvasOptions
) {
  let ck: CanvasKit | null = null
  const lifecycle: { destroyed: boolean } = { destroyed: false }
  const isDestroyed = () => lifecycle.destroyed
  const shouldShowRulers = createRulerVisibility(options)
  const initialPerformanceMode = readPerformanceMode(options)

  const surface = createCanvasSurfaceManager({
    editor,
    canvasRef,
    options,
    getCanvasKit: () => ck,
    isDestroyed,
    shouldShowRulers,
    performanceMode: initialPerformanceMode
  })

  watch(
    () => readPerformanceMode(options),
    (mode) => surface.setPerformanceMode(mode),
    { flush: 'sync' }
  )

  useCanvasSurfaceLifecycle({
    canvasRef,
    surface,
    lifecycle,
    getCanvasKitValue: () => ck,
    setCanvasKit: (value) => {
      ck = value
    },
    onReady: options?.onReady,
    onFailed: options?.onFailed
  })

  // The scene surface plays shaders in preview; an overlay surface draws none.
  if (options?.layer !== 'overlays') {
    // The view's size in CSS pixels, which the editor's pan and zoom map the page onto.
    const viewport = useElementSize(canvasRef)
    useShaderPlayback({
      editor,
      getRenderer: surface.getRenderer,
      getView: () => options?.getRenderState?.() ?? editor.state,
      getViewport: () => ({ width: viewport.width.value, height: viewport.height.value }),
      markDirty: surface.markDirty
    })
  }

  const {
    hitTestSectionTitle,
    hitTestComponentLabel,
    hitTestFrameTitle,
    hitTestIssueMarker,
    hitTestStatusLabel
  } = createCanvasHitTests(editor, surface.getRenderer)

  return {
    render: surface.markDirty,
    renderNow: surface.renderNow,
    getRenderer: surface.getRenderer,
    hitTestSectionTitle,
    hitTestComponentLabel,
    hitTestFrameTitle,
    hitTestIssueMarker,
    hitTestStatusLabel
  }
}

function useCanvasSurfaceLifecycle({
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
