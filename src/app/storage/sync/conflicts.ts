import { createStorageAdapter, storageLocationOf } from '@/app/integrations/storage'
import { createCanvasId } from '@/app/storage/id'
import {
  getLocalCanvasStore,
  localCanvasKey,
  resolveLocalCanvasLocator,
  type LocalCanvasLocator
} from '@/app/storage/local-store'
import { kickSyncEngine } from '@/app/storage/sync/engine'
import { getOutbox } from '@/app/storage/sync/outbox'
import {
  persistStorageCanvasLocally,
  seedStorageCanvasFromRemote
} from '@/app/storage/sync/persist'
import { emitStorageWorkspaceEvent } from '@/app/storage/workspace/events'

/**
 * Ways out of a conflict, where this device holds edits made from a revision the provider has
 * since replaced. Until one runs, both versions are kept: the local bytes here and the newer
 * revision on the provider.
 */

async function conflictedCanvas(locator: LocalCanvasLocator) {
  const store = getLocalCanvasStore()
  const binding = resolveLocalCanvasLocator(locator)
  const meta = await store.getMeta(binding)
  if (meta?.syncStatus !== 'conflict') {
    throw new Error('This document has no conflict to resolve')
  }
  return { store, meta, binding }
}

/** Drops a document's queued uploads, for edits that are kept elsewhere. */
export async function dropCanvasUploads(locator: LocalCanvasLocator): Promise<void> {
  const binding = resolveLocalCanvasLocator(locator)
  const outbox = getOutbox()
  const jobs = await outbox.list()
  await Promise.all(
    jobs
      .filter(
        (job) =>
          localCanvasKey(job.binding) === localCanvasKey(binding) && job.type !== 'deleteCanvas'
      )
      .map((job) => outbox.remove(job.id))
  )
}

/** Discards this device's edits and takes the provider's newer revision. */
export async function takeStoredVersion(locator: LocalCanvasLocator): Promise<void> {
  await conflictedCanvas(locator)
  await adoptStoredVersion(locator)
}

/**
 * Makes the provider's current revision this device's copy, dropping queued uploads, as after
 * the document was restored to a version elsewhere. Returns the bytes, which another tab of the
 * document may overwrite in the local copy at any moment.
 */
export async function adoptStoredVersion(locator: LocalCanvasLocator): Promise<Uint8Array> {
  const binding = resolveLocalCanvasLocator(locator)
  const meta = await getLocalCanvasStore().getMeta(binding)
  if (!meta) throw new Error('This device has no copy of the document')
  const location = storageLocationOf(meta)
  const content = await createStorageAdapter(location).getDocument(
    binding.documentId,
    binding.authority ? { expectedAuthority: binding.authority } : undefined
  )
  await dropCanvasUploads(binding)
  await seedStorageCanvasFromRemote({
    ...location,
    canvasId: binding.documentId,
    name: meta.name,
    updatedAt: new Date().toISOString(),
    figBytes: content.bytes,
    remoteRevision: content.remoteRevision
  })
  emitStorageWorkspaceEvent({ ...location, documentId: binding.documentId, kind: 'changed' })
  return content.bytes
}

/**
 * Saves this device's edits as a new document beside the original, then takes the provider's
 * revision for the original. Returns the copy's ID.
 */
export async function keepBothVersions(
  locator: LocalCanvasLocator,
  copyName: string
): Promise<string> {
  const { store, meta, binding } = await conflictedCanvas(locator)
  const local = await store.readFig(binding)
  if (!local?.byteLength) throw new Error('This device no longer has its version of the document')
  const copyId = createCanvasId()
  await persistStorageCanvasLocally({
    ...storageLocationOf(meta),
    canvasId: copyId,
    name: copyName,
    figBytes: local
  })
  await takeStoredVersion(binding)
  return copyId
}

/** Uploads this device's edits over the provider's newer revision. */
export async function replaceStoredVersion(locator: LocalCanvasLocator): Promise<void> {
  const { store, meta, binding } = await conflictedCanvas(locator)
  // Replacing builds on the provider's newest revision; a conflict that couldn't name it is
  // looked up first, or the upload would build on the old base and conflict again.
  const newest =
    meta.conflictRevision ??
    (await createStorageAdapter(storageLocationOf(meta)).listDocuments()).find(
      (document) => document.id === binding.documentId
    )?.revision
  const remoteRevision = newest ? { revisionId: newest } : meta.remoteRevision
  await store.updateMeta(binding, {
    syncStatus: 'pending',
    remoteRevision,
    conflictRevision: null,
    lastSyncError: null
  })
  const outbox = getOutbox()
  const jobs = (await outbox.list()).filter(
    (job) => localCanvasKey(job.binding) === localCanvasKey(binding) && job.type === 'putCanvas'
  )
  if (jobs.length === 0) {
    await outbox.enqueue({
      binding,
      type: 'putCanvas',
      revision: meta.revision,
      expectedRemoteRevision: remoteRevision
    })
  } else {
    const now = Date.now()
    await Promise.all(
      jobs.map((job) =>
        outbox.update({ ...job, expectedRemoteRevision: remoteRevision, nextAttemptAt: now })
      )
    )
  }
  emitStorageWorkspaceEvent({
    ...storageLocationOf(meta),
    documentId: binding.documentId,
    kind: 'changed'
  })
  void kickSyncEngine()
}
