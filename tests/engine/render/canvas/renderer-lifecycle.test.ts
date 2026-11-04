import { expect, mock, test } from 'bun:test'

import type {
  Font,
  Image as CKImage,
  ImageFilter,
  MaskFilter,
  Paint,
  Surface
} from 'canvaskit-wasm'

import { SceneGraph } from '@open-pencil/scene-graph'

import { createImageFilterCache, createMaskFilterCache } from '#core/canvas/effects'
import { createRendererImages } from '#core/canvas/images/state'
import { IssueMarkerStage } from '#core/canvas/issues/stage'
import type { NodeEditPaints } from '#core/canvas/node-edit-overlay'
import { createDashEffectCache } from '#core/canvas/overlays/outline'
import { NodePathCaches } from '#core/canvas/paths/cache'
import type { SkiaRenderer } from '#core/canvas/renderer'
import { destroyRenderer } from '#core/canvas/renderer/lifecycle'
import { createCompiledShaders } from '#core/canvas/renderer/shaders'
import {
  createWholeScenePicture,
  transferLastGoodFrame,
  withIsolatedDocumentCaches
} from '#core/canvas/renderer/state'
import { createTextCaches } from '#core/canvas/text/caches'
import { TextPreparationCache } from '#core/canvas/text/preparation/cache'

import { asDouble, asRenderer } from './helpers'

function deletable<T>() {
  return { delete: mock() } as T & { delete: ReturnType<typeof mock> }
}

function filterPaint() {
  return Object.assign(deletable<Paint>(), {
    setImageFilter: mock(),
    setMaskFilter: mock()
  })
}

function createRenderer() {
  const renderer: Partial<SkiaRenderer> = {
    ck: {} as SkiaRenderer['ck'],
    destroyed: false,
    textPreparationCache: new TextPreparationCache(),
    transientPreviews: new Map(),
    images: createRendererImages(),
    nodePaths: new NodePathCaches(),
    textCaches: createTextCaches(),
    fillPaint: deletable<Paint>(),
    strokePaint: deletable<Paint>(),
    selectionPaint: deletable<Paint>(),
    snapPaint: deletable<Paint>(),
    auxFill: filterPaint(),
    auxStroke: deletable<Paint>(),
    opacityPaint: deletable<Paint>(),
    effectLayerPaint: filterPaint(),
    chromeFonts: {
      text: deletable<Font>(),
      label: deletable<Font>(),
      size: deletable<Font>(),
      value: null,
      sectionTitle: deletable<Font>(),
      componentLabel: deletable<Font>()
    },
    generatedEffectPaint: deletable<Paint>(),
    fontProvider: null,
    fontsLoaded: true,
    rulerBgPaint: deletable<Paint>(),
    rulerTickPaint: deletable<Paint>(),
    rulerTextPaint: deletable<Paint>(),
    rulerHlPaint: deletable<Paint>(),
    rulerBadgePaint: deletable<Paint>(),
    rulerLabelPaint: deletable<Paint>(),
    penPathPaint: deletable<Paint>(),
    penLiveStrokePaint: deletable<Paint>(),
    pencilStrokePaint: deletable<Paint>(),
    penHandlePaint: deletable<Paint>(),
    penVertexFill: deletable<Paint>(),
    penVertexStroke: deletable<Paint>(),
    imageFilterCache: createImageFilterCache(),
    dashEffects: createDashEffectCache(),
    shaders: createCompiledShaders(),
    maskFilterCache: createMaskFilterCache(),
    nodeEditPaints: {
      techStrokePaint: deletable<Paint>()
    } as Partial<NodeEditPaints> as NodeEditPaints,
    nodePictures: new Map(),
    issueMarkerStage: new IssueMarkerStage(),
    wholeScene: createWholeScenePicture(),
    tiledScene: asDouble<SkiaRenderer['tiledScene']>({ destroy: mock() }),
    labelParagraphCache: asDouble<SkiaRenderer['labelParagraphCache']>({ clear: mock() }),
    recoveryFrame: null,
    renderCacheGraph: null,
    renderCachePageId: null,
    profiler: { destroy: mock() } as Partial<SkiaRenderer['profiler']> as SkiaRenderer['profiler'],
    surface: deletable<Surface>()
  }
  return asRenderer(renderer)
}

test('destroyRenderer releases tiled resources before deleting the main surface', () => {
  const renderer = createRenderer()
  const teardown: string[] = []
  renderer.textPreparationCache.clear = mock(() => {
    teardown.push('text')
  })
  renderer.tiledScene.destroy = mock(() => teardown.push('tiled'))
  renderer.surface.delete = mock(() => teardown.push('surface')) as typeof renderer.surface.delete

  destroyRenderer(renderer)

  expect(renderer.tiledScene.destroy).toHaveBeenCalledTimes(1)
  expect(renderer.surface.delete).toHaveBeenCalledTimes(1)
  expect(teardown).toEqual(['text', 'tiled', 'surface'])
})

test('destroyRenderer deletes all renderer-owned paints and label fonts', () => {
  const renderer = createRenderer()
  const { sectionTitle, componentLabel } = renderer.chromeFonts
  const cachedImage = Object.assign(deletable<CKImage>(), { width: () => 4, height: () => 4 })
  renderer.images.cache.set('cached', cachedImage)
  const generatedEffectPaint = renderer.generatedEffectPaint
  const pencilStrokePaint = renderer.pencilStrokePaint

  destroyRenderer(renderer)

  expect(pencilStrokePaint.delete).toHaveBeenCalled()
  expect(sectionTitle?.delete).toHaveBeenCalled()
  expect(componentLabel?.delete).toHaveBeenCalled()
  expect(generatedEffectPaint.delete).toHaveBeenCalled()
  expect(cachedImage.delete).toHaveBeenCalledTimes(1)
  expect(renderer.images.cache.size).toBe(0)
})

test('last-good frame ownership survives source renderer destruction', () => {
  const source = createRenderer()
  const target = createRenderer()
  target.ck = source.ck
  const graph = new SceneGraph()
  source.renderCacheGraph = graph
  source.renderCachePageId = 'page'
  const image = deletable<CKImage>()
  source.recoveryFrame = {
    image,
    pageId: 'page',
    graph
  }

  expect(transferLastGoodFrame(source, target)).toBe(true)
  expect(source.recoveryFrame).toBeNull()
  expect(target.recoveryFrame?.image).toBe(image)
  expect(target.renderCacheGraph).toBe(graph)
  expect(target.renderCachePageId).toBe('page')

  destroyRenderer(source)
  expect(image.delete).not.toHaveBeenCalled()

  destroyRenderer(target)
  expect(image.delete).toHaveBeenCalledTimes(1)
})

test('isolated document caches restore warm filters and release temporary filters on failure', () => {
  const renderer = createRenderer()
  const warmImageFilter = deletable<ImageFilter>()
  const warmMaskFilter = deletable<MaskFilter>()
  const temporaryImageFilter = deletable<ImageFilter>()
  const temporaryMaskFilter = deletable<MaskFilter>()
  renderer.imageFilterCache.set('warm', warmImageFilter)
  renderer.maskFilterCache.set(1, warmMaskFilter)

  expect(() =>
    withIsolatedDocumentCaches(renderer, new SceneGraph(), 'export-page', () => {
      renderer.imageFilterCache.set('temporary', temporaryImageFilter)
      renderer.maskFilterCache.set(2, temporaryMaskFilter)
      renderer.effectLayerPaint.setImageFilter(temporaryImageFilter)
      renderer.auxFill.setImageFilter(temporaryImageFilter)
      renderer.auxFill.setMaskFilter(temporaryMaskFilter)
      throw new Error('synthetic export failure')
    })
  ).toThrow('synthetic export failure')

  expect(renderer.imageFilterCache.get('warm')).toBe(warmImageFilter)
  expect(renderer.maskFilterCache.get(1)).toBe(warmMaskFilter)
  expect(warmImageFilter.delete).not.toHaveBeenCalled()
  expect(warmMaskFilter.delete).not.toHaveBeenCalled()
  expect(temporaryImageFilter.delete).toHaveBeenCalledTimes(1)
  expect(temporaryMaskFilter.delete).toHaveBeenCalledTimes(1)
  expect(renderer.effectLayerPaint.setImageFilter).toHaveBeenLastCalledWith(null)
  expect(renderer.auxFill.setImageFilter).toHaveBeenLastCalledWith(null)
  expect(renderer.auxFill.setMaskFilter).toHaveBeenLastCalledWith(null)

  destroyRenderer(renderer)
  expect(warmImageFilter.delete).toHaveBeenCalledTimes(1)
  expect(warmMaskFilter.delete).toHaveBeenCalledTimes(1)
})
