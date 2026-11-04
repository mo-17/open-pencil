import { abortError, isAbortError, throwIfAborted } from '#core/async-work'
import type { FigmaAPI } from '#core/figma-api'
import { storeImage } from '#core/figma-api/images'
import type { FigmaNodeProxy } from '#core/figma-api/proxy'

import type { StockPhotoProvider, StockPhotoResult } from './providers'

const STOCK_PHOTO_ABORT_MESSAGE = 'Stock photo request cancelled'
const STOCK_PHOTO_TARGET_TYPES: ReadonlySet<FigmaNodeProxy['type']> = new Set([
  'FRAME',
  'SLOT',
  'RECTANGLE',
  'ROUNDED_RECTANGLE',
  'ELLIPSE',
  'STAR',
  'POLYGON',
  'VECTOR',
  'BOOLEAN_OPERATION',
  'COMPONENT',
  'INSTANCE'
])

export interface PhotoRequest {
  id: string
  query: string
  index?: number
  orientation?: 'landscape' | 'portrait' | 'square'
}

export interface PhotoResult {
  id: string
  photo?: {
    sourceId: string
    photographer: string
    width: number
    height: number
    provider: string
  }
  error?: string
}

function photoTargetError(node: FigmaNodeProxy): string | null {
  if (!STOCK_PHOTO_TARGET_TYPES.has(node.type)) {
    return `"${node.name}" (${node.type}) is not a suitable stock photo target`
  }

  if (node.type === 'VECTOR' && (node.vectorNetwork.regions?.length ?? 0) === 0) {
    return `"${node.name}" has no closed vector regions — use closed area geometry`
  }

  if (node.type !== 'BOOLEAN_OPERATION' && node.children.length > 0) {
    return `"${node.name}" has children — use a leaf image placeholder`
  }

  return null
}

export async function applyPhoto(
  figma: FigmaAPI,
  provider: StockPhotoProvider,
  req: PhotoRequest,
  signal?: AbortSignal
): Promise<PhotoResult> {
  throwIfAborted(signal, STOCK_PHOTO_ABORT_MESSAGE)
  const node = figma.getNodeById(req.id)
  if (!node) return { id: req.id, error: 'Not found' }

  const targetError = photoTargetError(node)
  if (targetError) return { id: req.id, error: targetError }

  const perPage = Math.min((req.index ?? 0) + 3, 15)
  const orientation = req.orientation ?? 'landscape'
  const targetDim = Math.max(node.width, node.height)

  let results: StockPhotoResult[]
  try {
    results = await provider.search(req.query, {
      perPage,
      orientation,
      targetDim,
      signal
    })
  } catch (err) {
    if (isAbortError(err, signal)) throw abortError(STOCK_PHOTO_ABORT_MESSAGE)
    return {
      id: req.id,
      error: err instanceof Error ? err.message : String(err)
    }
  }
  throwIfAborted(signal, STOCK_PHOTO_ABORT_MESSAGE)

  if (results.length === 0) return { id: req.id, error: `No photos for "${req.query}"` }
  const photo = results[Math.min(req.index ?? 0, results.length - 1)]

  let imageBytes: Uint8Array
  try {
    const response = await fetch(photo.url, { signal })
    if (!response.ok) return { id: req.id, error: `Download ${response.status}` }
    imageBytes = new Uint8Array(await response.arrayBuffer())
  } catch (err) {
    if (isAbortError(err, signal)) throw abortError(STOCK_PHOTO_ABORT_MESSAGE)
    return {
      id: req.id,
      error: `Download: ${err instanceof Error ? err.message : String(err)}`
    }
  }
  throwIfAborted(signal, STOCK_PHOTO_ABORT_MESSAGE)

  const imageHash = storeImage(figma.graph, imageBytes)
  node.fills = [{ type: 'IMAGE', imageHash, scaleMode: 'FILL' }]
  // A missed report does not undo the photo the document already shows.
  await provider.reportUse?.(photo).catch(() => undefined)

  return {
    id: node.id,
    photo: {
      sourceId: photo.sourceId,
      photographer: photo.photographer,
      width: photo.width,
      height: photo.height,
      provider: provider.name
    }
  }
}
