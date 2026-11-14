import type { StorageDocument, StorageDocumentBinding } from '@/app/integrations/storage'
import type { LocalCanvasMeta, LocalCanvasStore } from '@/app/storage/local-store'

/**
 * Whether this device's copy can open in place of downloading: it has unsent changes or a
 * conflict to resolve, or it is based on the revision the provider lists. Providers without
 * revisions fall back to comparing modification times.
 */
export function localCopyIsCurrent(local: LocalCanvasMeta, document: StorageDocument): boolean {
  if (local.syncStatus !== 'synced') return true
  if (document.contentTimestampAuthoritative === false) return false
  if (document.revision != null) return local.remoteRevision?.revisionId === document.revision
  return (
    (!document.metadataAuthoritative && document.contentTimestampAuthoritative !== true) ||
    local.updatedAt >= document.updatedAt
  )
}

export async function readCachedStorageDocument(
  local: LocalCanvasStore,
  binding: StorageDocumentBinding,
  document: StorageDocument,
  signal: AbortSignal
): Promise<Uint8Array | null> {
  const metadata = await local.getMeta(binding)
  signal.throwIfAborted()
  const bytes = metadata?.hasFig ? await local.readFig(binding) : null
  signal.throwIfAborted()
  return bytes && metadata && localCopyIsCurrent(metadata, document) ? bytes : null
}
