import type { EditorPreparationHandle } from '@/app/editor/preparation/types'
import {
  createStorageAdapter,
  storageLocationOf,
  type StorageDocument,
  type StorageDocumentBinding
} from '@/app/integrations/storage'
import {
  getLocalCanvasStore,
  type LocalCanvasMeta,
  type LocalCanvasStore
} from '@/app/storage/local-store'
import { seedStorageCanvasFromRemote } from '@/app/storage/sync/persist'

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

/** A stored document's bytes: this device's copy when current, otherwise downloaded and kept. */
export async function readStorageDocument(
  binding: StorageDocumentBinding,
  document: StorageDocument,
  load: EditorPreparationHandle
): Promise<Uint8Array> {
  load.update({ phase: 'reading', detail: document.name })
  const local = getLocalCanvasStore()
  const localBytes = await readCachedStorageDocument(local, binding, document, load.signal)
  if (localBytes) return localBytes

  const content = await createStorageAdapter(binding).getDocument(document.id, {
    signal: load.signal,
    expectedAuthority: binding.authority,
    onProgress: (progress) =>
      load.update({
        phase: 'reading',
        detail: document.name,
        completed: progress.transferredBytes,
        total: progress.totalBytes,
        unit: 'bytes'
      })
  })
  await seedStorageCanvasFromRemote({
    ...storageLocationOf(binding),
    canvasId: document.id,
    name: document.name,
    updatedAt: document.updatedAt,
    figBytes: content.bytes,
    remoteRevision: content.remoteRevision
  })
  load.signal.throwIfAborted()
  return content.bytes
}
