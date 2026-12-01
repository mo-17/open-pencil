import { extractFigThumbnailFromReader } from '@open-pencil/fig'

import { storageLocationOf } from '@/app/integrations/storage/location'
import { readStoredStorageAuthority } from '@/app/integrations/storage/runtime'
import {
  resolveStorageDocumentBinding,
  type StorageDocumentAuthority,
  storageDocumentAuthorityMatches,
  type StorageDocumentBinding,
  type StorageLocation,
  type StorageRemoteRevision
} from '@/app/integrations/storage/types'
import { evictLocalFigCache } from '@/app/storage/cache-eviction'
import { assertCloudStorageDurability } from '@/app/storage/durability'
import {
  getLocalCanvasStore,
  localCanvasKey,
  type LocalCanvasLocator,
  type LocalCanvasStore
} from '@/app/storage/local-store'
import {
  type StorageProfileMutationLease,
  withStorageProfileMutationLease
} from '@/app/storage/mutation-drain'
import { enqueuePutCanvas } from '@/app/storage/sync/engine'
import { emitStorageWorkspaceEvent } from '@/app/storage/workspace/events'

export type StoragePersistenceDependencies = {
  store: LocalCanvasStore
  readCurrentAuthority?(binding: StorageDocumentBinding): Promise<StorageDocumentAuthority | null>
  enqueueCanvas(
    locator: LocalCanvasLocator,
    revision: number,
    expectedRemoteRevision: StorageRemoteRevision | null
  ): Promise<void>
}

async function readCurrentAuthority(
  binding: StorageDocumentBinding
): Promise<StorageDocumentAuthority | null> {
  return readStoredStorageAuthority(binding.providerId, binding.profileId)
}

export type PersistStorageCanvasOptions = StorageLocation & {
  canvasId: string
  name: string
  /** The FIG archive, kept as a Blob when the save streams it into storage. */
  figBytes: Uint8Array | Blob
  /** Initial provider revision, when document identity was reserved remotely. */
  remoteRevision?: StorageRemoteRevision | null
  mutationLease?: StorageProfileMutationLease
  /** The cover the save drew, for a provider that shows one; syncing sends it with the file. */
  coverBytes?: Uint8Array | null
}

/** The preview a `.fig` carries, read in place. */
function figThumbnail(fig: Uint8Array | Blob): Promise<Uint8Array | null> {
  return extractFigThumbnailFromReader(
    fig instanceof Blob
      ? {
          size: fig.size,
          read: async (start, endExclusive) =>
            new Uint8Array(await fig.slice(start, endExclusive).arrayBuffer())
        }
      : {
          size: fig.byteLength,
          read: async (start, endExclusive) => fig.subarray(start, endExclusive)
        }
  )
}

/** Write locally before scheduling remote synchronization. */
export async function persistStorageCanvasLocally(
  options: PersistStorageCanvasOptions,
  dependencies?: StoragePersistenceDependencies
): Promise<{ revision: number }> {
  // Supplying dependencies is an explicit test seam; production persistence must survive restart.
  if (!dependencies) await assertCloudStorageDurability()
  const runtime = dependencies ?? {
    store: getLocalCanvasStore(),
    enqueueCanvas: enqueuePutCanvas
  }
  const binding = resolveStorageDocumentBinding({
    providerId: options.providerId,
    profileId: options.profileId,
    containerId: options.containerId,
    documentId: options.canvasId,
    ...(options.authority ? { authority: options.authority } : {})
  })
  return withStorageProfileMutationLease(
    binding,
    async () => {
      if (binding.authority) {
        const currentAuthority = runtime.readCurrentAuthority
          ? await runtime.readCurrentAuthority(binding)
          : await readCurrentAuthority(binding)
        if (!storageDocumentAuthorityMatches(binding.authority, currentAuthority)) {
          throw new Error(
            'Storage authorization changed. Reopen the document before saving to this account.'
          )
        }
      }
      const { figBytes } = options
      const thumbnailBytes = await extractFigThumbnailFromReader({
        size: figBytes instanceof Uint8Array ? figBytes.byteLength : figBytes.size,
        async read(start: number, endExclusive: number) {
          return figBytes instanceof Uint8Array
            ? figBytes.subarray(start, endExclusive)
            : new Uint8Array(await figBytes.slice(start, endExclusive).arrayBuffer())
        }
      })
      const metadata = await runtime.store.writeCanvas({
        id: binding.documentId,
        providerId: binding.providerId,
        profileId: binding.profileId,
        containerId: binding.containerId,
        authority: binding.authority,
        name: options.name,
        figBytes: options.figBytes,
        thumbBytes: thumbnailBytes,
        coverBytes: options.coverBytes,
        syncStatus: 'pending',
        remoteRevision: options.remoteRevision
      })
      await runtime.enqueueCanvas(binding, metadata.revision, metadata.remoteRevision)
      emitStorageWorkspaceEvent({
        ...storageLocationOf(binding),
        documentId: binding.documentId,
        kind: 'changed'
      })
      return { revision: metadata.revision }
    },
    options.mutationLease
  )
}

export type SeedStorageCanvasOptions = StorageLocation & {
  canvasId: string
  name: string
  updatedAt: string
  figBytes: Uint8Array
  thumbnailBytes?: Uint8Array | null
  markSynced?: boolean
  remoteRevision?: StorageRemoteRevision | null
}

export async function seedStorageCanvasFromRemote(
  options: SeedStorageCanvasOptions
): Promise<void> {
  await assertCloudStorageDurability()
  const binding = resolveStorageDocumentBinding({
    providerId: options.providerId,
    profileId: options.profileId,
    containerId: options.containerId,
    documentId: options.canvasId,
    ...(options.authority ? { authority: options.authority } : {})
  })
  await getLocalCanvasStore().writeCanvas({
    id: binding.documentId,
    providerId: binding.providerId,
    profileId: binding.profileId,
    containerId: binding.containerId,
    authority: binding.authority,
    name: options.name,
    updatedAt: options.updatedAt,
    remoteRevision: options.remoteRevision ?? null,
    figBytes: options.figBytes,
    // Home shows the preview from the local copy, so a downloaded document brings its own.
    thumbBytes: options.thumbnailBytes ?? (await figThumbnail(options.figBytes)),
    syncStatus: options.markSynced === false ? 'pending' : 'synced'
  })
  if (options.markSynced === false) return
  await getLocalCanvasStore().updateMeta(binding, {
    lastSyncedAt: options.updatedAt || new Date().toISOString(),
    syncStatus: 'synced',
    lastSyncError: null
  })
  await evictLocalFigCache(new Set([localCanvasKey(binding)]))
}
