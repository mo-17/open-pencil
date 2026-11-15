import { toUint8Array } from 'js-base64'

import type { CanvasKit } from '@open-pencil/canvaskit'
import { figArchiveMetaJSON } from '@open-pencil/fig'
import { figImageEntries } from '@open-pencil/fig/node-change'
import type { SceneGraph } from '@open-pencil/scene-graph'
import type { Rect, Size } from '@open-pencil/scene-graph/primitives'

import type { SkiaRenderer } from '#core/canvas'
import { IS_BROWSER, IS_TAURI } from '#core/constants'
import { getPageColor } from '#core/figma-api/page-backgrounds'
import { figThumbnailPageId } from '#core/io/formats/fig/thumbnail-page'
import { renderThumbnail, thumbnailFrame } from '#core/io/formats/raster'
import type { FigExportProfile } from '#core/io/types'

const THUMBNAIL_1X1 = toUint8Array(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='
)

const THUMBNAIL_WIDTH = 512
const THUMBNAIL_HEIGHT = 512
/** The name Figma gives a file it was not told the name of. */
const UNTITLED_FILE_NAME = 'Untitled'

interface FigThumbnail {
  png: Uint8Array
  size: Size
  /** The page-space rectangle the thumbnail shows; empty for the 1×1 placeholder. */
  region: Rect
}

function placeholderThumbnail(): FigThumbnail {
  return {
    png: THUMBNAIL_1X1,
    size: { width: 1, height: 1 },
    region: { x: 0, y: 0, width: 0, height: 0 }
  }
}

async function renderFigThumbnailPNG(
  graph: SceneGraph,
  pageId: string,
  options: FigFileExtrasOptions
): Promise<Uint8Array | null> {
  const { ck, renderer } = options
  if (ck && renderer) {
    return renderThumbnail(ck, renderer, graph, pageId, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT)
  }
  if (!options.renderHeadlessThumbnail || IS_BROWSER || IS_TAURI) return null
  const { headlessRenderThumbnail } = await import('#core/io/formats/raster')
  return headlessRenderThumbnail(graph, pageId, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT)
}

async function renderFigThumbnail(
  graph: SceneGraph,
  pageId: string | undefined,
  options: FigFileExtrasOptions
): Promise<FigThumbnail> {
  const frame = pageId ? thumbnailFrame(graph, pageId, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT) : null
  if (!pageId || !frame) return placeholderThumbnail()
  const png = await renderFigThumbnailPNG(graph, pageId, options)
  if (!png) return placeholderThumbnail()
  const { minX, minY, maxX, maxY } = frame.bounds
  return {
    png,
    size: { width: frame.width, height: frame.height },
    region: { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
  }
}

export interface FigFileExtras {
  thumbnailPNG: Uint8Array
  metaJSON: string
  images: Array<{ name: string; data: Uint8Array }>
}

export interface FigFileExtrasOptions {
  profile?: FigExportProfile
  ck?: CanvasKit
  renderer?: SkiaRenderer
  /** The page the thumbnail shows; the cover page when absent. */
  pageId?: string
  renderHeadlessThumbnail?: boolean
  /** The name `meta.json` records for the file. */
  documentName?: string
}

/**
 * The thumbnail, metadata and images a written `.fig` carries besides its records, the images
 * under the names `nameImagesForFigma` gave them in those records.
 */
export async function figFileExtras(
  graph: SceneGraph,
  imageNames: ReadonlyMap<string, string>,
  options: FigFileExtrasOptions
): Promise<FigFileExtras> {
  // Internal pages hold library data, not anything a person drew, so the thumbnail skips them.
  const thumbnailPageId = options.pageId ?? figThumbnailPageId(graph.getPages())
  const thumbnail = await renderFigThumbnail(graph, thumbnailPageId, options)
  const metaJSON = figArchiveMetaJSON({
    fileName: options.documentName || UNTITLED_FILE_NAME,
    backgroundColor: getPageColor(thumbnailPageId ? graph.getNode(thumbnailPageId) : undefined),
    thumbnailSize: thumbnail.size,
    renderCoordinates: thumbnail.region,
    exportedAt: new Date()
  })
  return {
    thumbnailPNG: thumbnail.png,
    metaJSON,
    images: figImageEntries(graph.images, imageNames)
  }
}
