import type { SkPicture } from '@open-pencil/canvaskit'
import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'

import { createImageFilterCache, createMaskFilterCache } from '#core/canvas/effects'
import { clearFillShader, clearStrokeShader } from '#core/canvas/fills/paint'
import { createRendererImages } from '#core/canvas/images/state'
import { NodePathCaches } from '#core/canvas/paths/cache'
import { clearPatternTiles, invalidatePatternTargets } from '#core/canvas/patterns/tiles'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { createTextCaches } from '#core/canvas/text/caches'
import { changesShaping } from '#core/canvas/text/paragraph/inputs'
import { TextPreparationCache } from '#core/canvas/text/preparation/cache'

import { createTextFontState } from './fonts'
import type { RenderLayer } from './pipeline'

export interface NodeFlash {
  nodeId: string
  startTime: number
}

/** Layers flashing for attention, and those the AI is working on or has just finished. */
export interface FeedbackMarks {
  readonly flashes: NodeFlash[]
  readonly aiActive: Set<string>
  readonly aiDone: NodeFlash[]
}

export function createFeedbackMarks(): FeedbackMarks {
  return { flashes: [], aiActive: new Set(), aiDone: [] }
}

/** A node's picture of itself with its effects, good while the font generation holds. */
export interface NodePictureEntry {
  picture: SkPicture
  fontGeneration: number
  dependencies?: readonly string[]
}

/** The whole page in one picture, with what it was recorded for; stale when any of those moved. */
export interface WholeScenePicture {
  picture: SkPicture | null
  version: number
  fontGeneration: number
  positionPreviewVersion: number
  pageId: string | null
}

export function createWholeScenePicture(): WholeScenePicture {
  return {
    picture: null,
    version: -1,
    fontGeneration: -1,
    positionPreviewVersion: -1,
    pageId: null
  }
}

export function invalidateScenePicture(r: SkiaRenderer): void {
  r.wholeScene.picture?.delete()
  r.wholeScene.picture = null
  r.wholeScene.version = -1
  r.wholeScene.fontGeneration = -1
}

export function clearNodePictures(r: Pick<SkiaRenderer, 'nodePictures'>): void {
  for (const { picture } of r.nodePictures.values()) picture.delete()
  r.nodePictures.clear()
}

export function invalidateAllPictures(r: SkiaRenderer): void {
  r.textPreparationCache.clear()
  r.textFonts.readiness.clear()
  invalidateScenePicture(r)
  r.tiledScene.invalidateStructure()
  clearNodePictures(r)
  r.renderedBounds.clear()
  clearPatternTiles(r)
}

export function invalidateNodePicture(
  r: SkiaRenderer,
  nodeId: string,
  changedKeys?: readonly (keyof SceneNode)[]
): void {
  const affected = new Set([nodeId])
  for (const changed of affected) {
    for (const [id, entry] of r.nodePictures) {
      if (!affected.has(id) && entry.dependencies?.includes(changed)) affected.add(id)
    }
  }
  for (const id of affected) {
    r.textPreparationCache.deleteNode(id, {
      keepShaping: id === nodeId && changedKeys !== undefined && !changesShaping(changedKeys)
    })
    r.textFonts.readiness.delete(id)
    invalidatePatternTargets(r, id)
    r.renderedBounds.forget(id)
    const cached = r.nodePictures.get(id)
    if (cached) {
      cached.picture.delete()
      r.nodePictures.delete(id)
    }
  }
}

export function flashNode(r: SkiaRenderer, nodeId: string): void {
  r.feedback.flashes.push({ nodeId, startTime: performance.now() })
}

export function aiMarkActive(r: SkiaRenderer, nodeIds: string[]): void {
  for (const id of nodeIds) r.feedback.aiActive.add(id)
}

export function aiMarkDone(r: SkiaRenderer, nodeIds: string[]): void {
  const now = performance.now()
  for (const id of nodeIds) {
    if (r.feedback.aiActive.delete(id)) {
      r.feedback.aiDone.push({ nodeId: id, startTime: now })
    }
  }
}

export function aiFlashDone(r: SkiaRenderer, nodeIds: string[]): void {
  const now = performance.now()
  for (const id of nodeIds) {
    r.feedback.aiDone.push({ nodeId: id, startTime: now })
  }
}

export function aiClearActive(r: SkiaRenderer): void {
  r.feedback.aiActive.clear()
}

export function aiClearAll(r: SkiaRenderer): void {
  r.feedback.aiActive.clear()
  r.feedback.aiDone.length = 0
}

export function hasActiveFlashes(r: SkiaRenderer): boolean {
  return (
    r.feedback.flashes.length > 0 || r.feedback.aiActive.size > 0 || r.feedback.aiDone.length > 0
  )
}

export function clearDocumentCaches(r: SkiaRenderer): void {
  invalidateAllPictures(r)
  r.nodePaths.clear()
  r.images.cache.clear()
  r.images.fillUsers.clear()
  r.images.decodedPreviewHashes.clear()
  r.images.previews.release()
  r.textFonts.pending.clear()
  r.textFonts.pictureGenerations.clear()
  r.effectLayerPaint.setImageFilter(null)
  r.auxFill.setImageFilter(null)
  r.auxFill.setMaskFilter(null)
  r.imageFilterCache.clear()
  r.maskFilterCache.clear()
  r.labelCache.invalidate()
  r.labelParagraphCache.clear()
  r.recoveryFrame?.image.delete()
  r.recoveryFrame = null
  r.renderCacheGraph = null
  r.renderCachePageId = null
}

/** Re-present only a frame whose drawing and surface flush both completed. */
export function recoverLastGoodFrame(r: SkiaRenderer, layer: RenderLayer = 'full'): boolean {
  try {
    const canvas = r.surface.getCanvas()
    const saved = canvas.getSaveCount()
    try {
      canvas.clear(
        layer === 'overlays'
          ? r.ck.TRANSPARENT
          : r.ck.Color4f(r.pageColor.r, r.pageColor.g, r.pageColor.b, 1)
      )
      if (layer === 'overlays') {
        r.surface.flush()
        return false
      }
      const frame = r.recoveryFrame
      if (frame && frame.pageId === r.pageId && frame.graph === r.renderCacheGraph) {
        canvas.drawImageRectOptions(
          frame.image,
          r.ck.LTRBRect(0, 0, frame.image.width(), frame.image.height()),
          r.ck.LTRBRect(0, 0, r.viewportWidth * r.dpr, r.viewportHeight * r.dpr),
          r.ck.FilterMode.Linear,
          r.ck.MipmapMode.None,
          null
        )
      } else if (r.wholeScene.picture && r.wholeScene.pageId === r.pageId) {
        canvas.scale(r.dpr, r.dpr)
        canvas.translate(r.panX, r.panY)
        canvas.scale(r.zoom, r.zoom)
        canvas.drawPicture(r.wholeScene.picture)
      } else return false
      r.surface.flush()
      return true
    } finally {
      canvas.restoreToCount(saved)
    }
  } catch {
    return false
  }
}

/** Moves only an already flushed viewport image; the original renderer relinquishes ownership. */
export function transferLastGoodFrame(source: SkiaRenderer, target: SkiaRenderer): boolean {
  if (!source.recoveryFrame || source.ck !== target.ck) return false
  target.recoveryFrame?.image.delete()
  target.renderCacheGraph = source.renderCacheGraph
  target.renderCachePageId = source.renderCachePageId
  target.recoveryFrame = source.recoveryFrame
  source.recoveryFrame = null
  target.panX = source.panX
  target.panY = source.panY
  target.zoom = source.zoom
  target.dpr = source.dpr
  target.viewportWidth = source.viewportWidth
  target.viewportHeight = source.viewportHeight
  target.pageId = source.pageId
  target.pageColor = source.pageColor
  return true
}

/** Offscreen exports own their temporary graph caches and leave the visible page warm. */
export function withIsolatedDocumentCaches<T>(
  r: SkiaRenderer,
  graph: SceneGraph,
  pageId: string,
  render: () => T
): T {
  r.nodePaths.releaseUncached()
  const previous = {
    images: r.images,
    nodePaths: r.nodePaths,
    nodePictures: r.nodePictures,
    textFonts: r.textFonts,
    textPreparationCache: r.textPreparationCache,
    textCaches: r.textCaches,
    imageFilterCache: r.imageFilterCache,
    maskFilterCache: r.maskFilterCache,
    wholeScene: r.wholeScene,
    renderCacheGraph: r.renderCacheGraph,
    renderCachePageId: r.renderCachePageId
  }
  r.images = createRendererImages()
  r.images.cache.resize(previous.images.cache.capacity)
  r.images.supersampledOutput = previous.images.supersampledOutput
  r.images.exporting = previous.images.exporting
  r.nodePaths = new NodePathCaches()
  r.nodePictures = new Map()
  r.textFonts = createTextFontState()
  r.textPreparationCache = new TextPreparationCache()
  r.textCaches = createTextCaches()
  r.imageFilterCache = createImageFilterCache()
  r.maskFilterCache = createMaskFilterCache()
  r.wholeScene = createWholeScenePicture()
  r.renderCacheGraph = graph
  r.renderCachePageId = pageId
  try {
    return render()
  } finally {
    try {
      clearFillShader(r)
      clearStrokeShader(r)
      r.effectLayerPaint.setImageFilter(null)
      r.auxFill.setImageFilter(null)
      r.auxFill.setMaskFilter(null)
      clearNodePictures(r)
      invalidateScenePicture(r)
      r.nodePaths.clear()
      r.images.previews.destroy()
      r.images.cache.clear()
      r.textCaches.glyphSilhouettes.clear()
      r.textCaches.derivedGlyphPaths.clear()
      r.textCaches.emojiImages.clear()
      r.textPreparationCache.clear()
      r.imageFilterCache.clear()
      r.maskFilterCache.clear()
    } finally {
      Object.assign(r, previous)
    }
  }
}
