import type { StorageDocument, StorageLocation } from '@/app/integrations/storage'
import {
  activeStorageProviderID,
  createStorageAdapter,
  isStorageConfigured,
  readActiveStorageProfileID,
  readStoredStorageAuthority,
  sameStorageLocation,
  sameStorageDocument,
  storageLocationOf,
  storageProfileId
} from '@/app/integrations/storage'
import {
  getLocalCanvasStore,
  type LocalCanvasMeta,
  type LocalCanvasStore
} from '@/app/storage/local-store'
import { localCanvasBinding } from '@/app/storage/local-store/identity'
import { reconcileStorageDocuments } from '@/app/storage/reconcile'
import { onStorageWorkspaceEvent } from '@/app/storage/workspace/events'

export type StorageWorkspaceSnapshot = {
  documents: StorageDocument[]
  configured: boolean
}

/**
 * Removes this device's copies that reconciliation found deleted, each only if it is as it was when
 * read: listing the provider takes a while, and an edit saved meanwhile makes it unsent work again.
 */
export async function purgeUnchangedCopies(
  store: LocalCanvasStore,
  read: LocalCanvasMeta[],
  ids: string[]
): Promise<void> {
  const before = new Map(read.map((metadata) => [metadata.id, metadata]))
  for (const id of ids) {
    const unchangedFrom = before.get(id)
    if (unchangedFrom) await store.remove(id, { unchangedFrom })
  }
}

/** The configured storage bucket, the location home lists when no other is chosen. */
export function activeStorageLocation(): StorageLocation {
  const providerId = activeStorageProviderID.value
  return { providerId, profileId: readActiveStorageProfileID(providerId) }
}

async function authorizedLocation(scope: StorageLocation): Promise<StorageLocation> {
  const profileId = storageProfileId(scope)
  const authority =
    scope.authority ?? (await readStoredStorageAuthority(scope.providerId, profileId))
  return { ...scope, profileId, ...(authority ? { authority } : {}) }
}

/**
 * Lists one storage location for home: the provider's documents merged with this device's
 * copies, so unsent work shows while the provider is unreachable or not configured.
 */
export function createStorageWorkspaceSource(
  onSnapshot: (snapshot: StorageWorkspaceSnapshot) => void,
  location: () => StorageLocation = activeStorageLocation
) {
  let generation = 0
  const isCurrent = async (requested: StorageLocation) =>
    sameStorageLocation(requested, await authorizedLocation(location()))
  const isHere = (
    metadata: Omit<StorageLocation, 'authority'> & {
      authority?: StorageLocation['authority'] | null
    },
    requested: StorageLocation
  ) => sameStorageLocation(storageLocationOf(metadata), requested)

  return {
    subscribe(listener: () => void): () => void {
      return onStorageWorkspaceEvent((event) => {
        const current = location()
        if (
          event.providerId === current.providerId &&
          storageProfileId(event) === storageProfileId(current) &&
          event.containerId === current.containerId
        )
          listener()
      })
    },

    async refresh(): Promise<StorageDocument[] | null> {
      const request = ++generation
      const requested = await authorizedLocation(location())
      const current = async () => (await isCurrent(requested)) && request === generation
      const configured = await isStorageConfigured(
        requested.providerId,
        storageProfileId(requested)
      )
      const localStore = getLocalCanvasStore()
      const local = (await localStore.listMetas(true)).filter((metadata) =>
        isHere(metadata, requested)
      )
      const localDocuments = local
        .filter((metadata) => !metadata.tombstoned)
        .map((metadata) => ({
          id: metadata.id,
          name: metadata.name,
          updatedAt: metadata.updatedAt,
          metadataAuthoritative: true,
          remoteRevision: metadata.remoteRevision,
          revision: metadata.remoteRevision?.revisionId ?? null
        }))
      if (!configured) {
        if (!(await current())) return null
        onSnapshot({ documents: localDocuments, configured })
        return localDocuments
      }

      let remote: StorageDocument[]
      try {
        remote = await createStorageAdapter(requested).listDocuments()
      } catch (error) {
        // Out of reach or signed out: this device's copies still show, beside the error.
        if (await current()) onSnapshot({ documents: localDocuments, configured })
        throw error
      }
      if (!(await current())) return null
      const reconciliation = reconcileStorageDocuments(local, remote)
      for (const binding of reconciliation.localBindingsToPurge) {
        if (!(await current())) return null
        const unchangedFrom = local.find((meta) =>
          sameStorageDocument(localCanvasBinding(meta), binding)
        )
        if (unchangedFrom) await localStore.remove(binding, { unchangedFrom })
      }
      for (const document of reconciliation.remoteDocumentsToSeed) {
        if (!(await current())) return null
        await localStore.upsertIndexMeta({
          id: document.id,
          ...storageLocationOf(requested),
          name: document.name,
          updatedAt: document.updatedAt,
          syncStatus: 'synced',
          lastSyncedAt: document.updatedAt,
          lastSyncError: null,
          remoteRevision:
            document.remoteRevision ??
            (document.revision ? { revisionId: document.revision } : null)
        })
      }
      if (!(await current())) return null
      onSnapshot({ documents: reconciliation.documents, configured })
      return reconciliation.documents
    },

    async loadPreview(id: string): Promise<Uint8Array | null> {
      const requested = await authorizedLocation(location())
      const localStore = getLocalCanvasStore()
      const local = await localStore.readThumb({ ...requested, documentId: id })
      if (local?.byteLength) return (await isCurrent(requested)) ? local : null
      const adapter = createStorageAdapter(requested)
      if (!adapter.getThumbnail) return null
      const remote = await adapter.getThumbnail(
        id,
        requested.authority ? { expectedAuthority: requested.authority } : undefined
      )
      if (!remote?.byteLength) return null
      if (!(await isCurrent(requested))) return null
      await localStore.writeThumb({ ...requested, documentId: id }, remote)
      return remote
    }
  }
}
