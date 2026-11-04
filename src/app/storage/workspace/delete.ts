import {
  storageDocumentAuthoritiesEqual,
  type StorageDocumentBinding,
  sameStorageDocument,
  storageLocationOf,
  resolveStorageDocumentBinding,
  type StorageDocument,
  type StorageLocation
} from '@/app/integrations/storage'
import { forgetRecentStorageDocument } from '@/app/recent-files'
import { assertCloudStorageDurability } from '@/app/storage/durability'
import {
  getLocalCanvasStore,
  type LocalCanvasMeta,
  type LocalCanvasStore
} from '@/app/storage/local-store'
import { withStorageProfileMutationLease } from '@/app/storage/mutation-drain'
import { enqueueDeleteCanvas } from '@/app/storage/sync'
import { emitStorageWorkspaceEvent } from '@/app/storage/workspace/events'
import { closeTab, getTabsSnapshot } from '@/app/tabs'

export type StorageDocumentDeletionResult = Readonly<{
  metadata: LocalCanvasMeta
  queueState: 'queued' | 'recovery-pending'
}>

export class StorageDocumentDeletionError extends Error {
  constructor(readonly code: 'missing' | 'changed') {
    super(
      code === 'missing'
        ? 'The local storage document index is missing'
        : 'The storage document changed before deletion could be recorded'
    )
    this.name = 'StorageDocumentDeletionError'
  }
}

export type StorageDocumentDeletionDependencies = Readonly<{
  store: LocalCanvasStore
  enqueue(binding: StorageDocumentBinding): Promise<void>
  now(): Date
  warn(reason: unknown): void
}>

function defaultDependencies(): StorageDocumentDeletionDependencies {
  return {
    store: getLocalCanvasStore(),
    enqueue: enqueueDeleteCanvas,
    now: () => new Date(),
    warn(reason) {
      console.warn('[Storage] Delete was persisted locally but its outbox enqueue failed:', reason)
    }
  }
}

/**
 * Persist the delete intent before touching the provider. The tombstone remains
 * recoverable if the outbox write fails or the app closes in the small gap.
 */
export async function queueStorageDocumentDeletion(
  binding: StorageDocumentBinding,
  dependencies?: StorageDocumentDeletionDependencies
): Promise<StorageDocumentDeletionResult> {
  // Supplying dependencies is an explicit test seam; production tombstones must survive restart.
  if (dependencies === undefined) await assertCloudStorageDurability()
  const runtime = dependencies ?? defaultDependencies()
  return withStorageProfileMutationLease(binding, async () => {
    const existing = await runtime.store.getMeta(binding)
    if (!existing) throw new StorageDocumentDeletionError('missing')
    if (!storageDocumentAuthoritiesEqual(existing.authority, binding.authority)) {
      throw new StorageDocumentDeletionError('changed')
    }

    const metadata = existing.tombstoned
      ? existing
      : await runtime.store.updateMeta(
          binding,
          {
            tombstoned: true,
            syncStatus: 'pending',
            lastSyncError: null,
            updatedAt: runtime.now().toISOString()
          },
          {
            expectedRevision: existing.revision,
            expectedAuthority: binding.authority ?? null
          }
        )
    if (!metadata) throw new StorageDocumentDeletionError('changed')

    try {
      await runtime.enqueue(binding)
      return { metadata, queueState: 'queued' }
    } catch (reason) {
      runtime.warn(reason)
      return { metadata, queueState: 'recovery-pending' }
    }
  })
}

/**
 * Deletes a stored document for everyone, once the person has confirmed it. Home stops listing it at
 * once and the provider deletes it when the sync engine reaches the job, so a deletion made offline
 * or refused for now is kept until it goes through. The document's tabs in this window close last,
 * without asking, so a deletion that could not be recorded leaves their edits as they were.
 */
export async function deleteStoredDocument(
  document: StorageDocument,
  location: StorageLocation
): Promise<void> {
  const binding = resolveStorageDocumentBinding({
    ...storageLocationOf(location),
    documentId: document.id,
    ...(location.authority ? { authority: location.authority } : {})
  })
  const store = getLocalCanvasStore()
  if (!(await store.getMeta(binding))) {
    await store.upsertIndexMeta({
      id: document.id,
      ...binding,
      name: document.name,
      updatedAt: document.updatedAt,
      syncStatus: 'synced',
      lastSyncedAt: document.updatedAt,
      lastSyncError: null,
      remoteRevision: document.remoteRevision ?? null
    })
  }
  await queueStorageDocumentDeletion(binding)
  forgetRecentStorageDocument(binding)
  emitStorageWorkspaceEvent({
    ...storageLocationOf(location),
    documentId: document.id,
    kind: 'changed'
  })
  // The deletion is recorded by now, so a tab that fails to close does not undo it.
  for (const tab of getTabsSnapshot()) {
    const open = tab.store.getStorageBinding()
    if (!open || !sameStorageDocument(open, binding)) continue
    await closeTab(tab.id, 'discard').catch((error: unknown) => {
      console.error('[Storage] Closing a deleted document’s tab failed:', error)
    })
  }
}
