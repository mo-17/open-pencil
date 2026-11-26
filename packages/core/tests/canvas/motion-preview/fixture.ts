import { mock } from 'bun:test'

import { canvasMock } from '#core-tests/canvas/effects/helpers'
import { asRenderer } from '#core-tests/canvas/helpers'

import type { MotionVisualState } from '@open-pencil/motion'
import { SceneGraph } from '@open-pencil/scene-graph'
import type { MotionSpec } from '@open-pencil/scene-graph/motion'

import { createRendererImages } from '#core/canvas/images/state'
import { NodePathCaches } from '#core/canvas/paths/cache'
import { createTextFontState } from '#core/canvas/renderer/fonts'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { RenderedBoundsCache } from '#core/canvas/renderer/visual-bounds'
import { renderNode } from '#core/canvas/scene'
import { createTextCaches } from '#core/canvas/text/caches'
import { TextPreparationCache } from '#core/canvas/text/preparation/cache'

export function pageId(graph: SceneGraph) {
  return graph.getPages()[0].id
}

export function authoredMotion(): MotionSpec {
  return {
    version: 1,
    tracks: [
      {
        id: 'enter',
        trigger: 'mount',
        keyframes: [
          { offset: 0, opacity: 0 },
          { offset: 1, opacity: 1 }
        ],
        timing: { durationMs: 100 }
      }
    ]
  }
}

export function createCanvas() {
  return {
    concat: canvasMock('concat'),
    save: canvasMock('save'),
    restore: canvasMock('restore'),
    translate: canvasMock('translate'),
    rotate: canvasMock('rotate'),
    scale: canvasMock('scale'),
    saveLayer: mock(() => undefined)
  }
}

export function createRenderer() {
  return asRenderer({
    drawCounts: { nodes: 0, culled: 0 },
    renderedBounds: new RenderedBoundsCache(),
    nodePaths: new NodePathCaches(),
    getFillGeometry: () => null,
    getVectorPaths: () => null,
    worldViewport: { x: -1_000, y: -1_000, w: 2_000, h: 2_000 },
    ck: {
      BlendMode: { SrcOver: 'SrcOver' },
      LTRBRect: mock((left: number, top: number, right: number, bottom: number) => [
        left,
        top,
        right,
        bottom
      ])
    },
    opacityPaint: {
      setAlphaf: mock(() => undefined),
      setBlendMode: mock(() => undefined)
    },
    effectLayerPaint: {
      setImageFilter: mock(() => undefined),
      setColorFilter: mock(() => undefined),
      setBlendMode: mock(() => undefined)
    },
    getCachedBlur: mock(() => null),
    getCachedLayerBlur: mock(() => null),
    renderEffects: mock(() => undefined),
    renderShape: mock(() => undefined),
    renderSection: mock(() => undefined),
    renderComponentSet: mock(() => undefined),
    renderNode(...args: Parameters<SkiaRenderer['renderNode']>) {
      renderNode(asRenderer(this), ...args)
    }
  })
}

function rendererFixture(value: object): SkiaRenderer {
  return asRenderer({
    nodePaths: new NodePathCaches(),
    drawCounts: { nodes: 0, culled: 0 },
    renderEffects: mock(() => undefined),
    ...value
  })
}

export function isolatedRendererFixture(value: object): SkiaRenderer {
  return rendererFixture({
    useDocumentColorSpace: mock(() => undefined),
    images: createRendererImages(),
    textFonts: createTextFontState(),
    textCaches: createTextCaches(),
    textPreparationCache: new TextPreparationCache(),
    nodePaths: new NodePathCaches(),
    nodePictures: new Map(),
    imageFilterCache: new Map(),
    maskFilterCache: new Map(),
    renderCacheGraph: new SceneGraph(),
    renderCachePageId: 'previous-page',
    effectLayerPaint: { setImageFilter: mock(() => undefined) },
    auxFill: {
      setImageFilter: mock(() => undefined),
      setMaskFilter: mock(() => undefined)
    },
    ...value
  })
}

export function calls(fn: ReturnType<typeof mock>): unknown[][] {
  return (fn as { mock: { calls: unknown[][] } }).mock.calls
}

export function visual(overrides: Partial<MotionVisualState>): MotionVisualState {
  return { x: 0, y: 0, scaleX: 1, scaleY: 1, rotate: 0, opacity: 1, ...overrides }
}
