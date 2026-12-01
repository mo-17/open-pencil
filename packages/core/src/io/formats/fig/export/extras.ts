import { figArchiveMetaJSON } from '@open-pencil/fig'
import { figImageEntries } from '@open-pencil/fig/node-change'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { getPageColor } from '#core/figma-api/page-backgrounds'
import { documentThumbnailSubject, figThumbnailPageId } from '#core/io/formats/fig/thumbnail-page'
import type { FigExportProfile } from '#core/io/types'

import { renderFigThumbnail, type FigThumbnailOptions } from './thumbnail'

const UNTITLED_FILE_NAME = 'Untitled'

export interface FigFileExtras {
  thumbnailPNG: Uint8Array
  metaJSON: string
  images: Array<{ name: string; data: Uint8Array }>
}

export interface FigFileExtrasOptions extends FigThumbnailOptions {
  profile?: FigExportProfile
  /** The page the thumbnail shows; the cover page when absent. */
  pageId?: string
  /** The name `meta.json` records for the file. */
  documentName?: string
  /** Leaves out comments kept by the requesting host. */
  withoutComments?: boolean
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
  const subject = documentThumbnailSubject(
    graph,
    options.pageId ?? figThumbnailPageId(graph.getPages())
  )
  const thumbnail = await renderFigThumbnail(graph, subject, options)
  const metaJSON = figArchiveMetaJSON({
    fileName: options.documentName || UNTITLED_FILE_NAME,
    backgroundColor: getPageColor(subject ? graph.getNode(subject.pageId) : undefined),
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
