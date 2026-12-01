import { IS_BROWSER } from '@open-pencil/core/constants'
import { errorMessage } from '@open-pencil/std/errors'

import {
  describeDiagnosticError,
  recordStorageFailure,
  storageOperationForJob
} from '@/app/diagnostics'
import {
  ensureS3StorageAuthority,
  openStorageAdapter,
  S3_COMPATIBLE_STORAGE_PROVIDER_ID,
  type StorageAdapter,
  storageDocumentAuthorityMatches,
  type StorageDocumentBinding,
  storageLocationOf,
  type StorageRemoteRevision,
  StorageDocumentInTrashError,
  StorageRevisionConflictError,
  StorageUnavailableError
} from '@/app/integrations/storage'
import { assertS3LegacyMigrationComplete } from '@/app/integrations/storage/s3/legacy-migration-state'
import { evictLocalFigCache } from '@/app/storage/cache-eviction'
import {
  getLocalCanvasStore,
  localCanvasBinding,
  localCanvasKey,
  type LocalCanvasLocator,
  type LocalCanvasMeta,
  type LocalCanvasStore,
  resolveLocalCanvasLocator
} from '@/app/storage/local-store'
import {
  storageSyncErrorPolicy,
  storageSyncFailureIsPermanent
} from '@/app/storage/sync/error-policy'
import {
  currentStorageSyncJobMeta,
  readStorageSyncPutSnapshot,
  storageSyncAuthorityOptions,
  storageSyncMetaHasExactAuthority,
  updateStorageSyncMetaForJob
} from '@/app/storage/sync/job-guard'
import { getOutbox } from '@/app/storage/sync/outbox'
import { setUploadProgress } from '@/app/storage/sync/progress'
import { setPendingSyncCount, setSyncUI, syncUIState } from '@/app/storage/sync/status'
import { isParkedJob, type OutboxJob, type OutboxJobType, PARKED_ATTEMPT_AT } from '@/app/storage/sync/types'
import { emitStorageWorkspaceEvent } from '@/app/storage/workspace/events'

import { recordStorageConflictCopy } from './conflict/copy'
import { nextSyncWakeDelay, backoffMs } from './retry-timing'
export { nextSyncWakeDelay } from './retry-timing'

export { conflictCopyIndexName, recordStorageConflictCopy } from './conflict/copy'

const MAX_ATTEMPTS = 8

class StorageSyncBlockedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StorageSyncBlockedError'
  }
}

class StorageSyncConflictError extends Error {
  constructor(readonly remoteRevision: StorageRemoteRevision | null) {
    super('The remote document changed. Resolve the storage conflict before retrying.')
    this.name = 'StorageSyncConflictError'
  }
}

let pumping = false

let wakeTimer: ReturnType<typeof setTimeout> | null = null

let onlineBound = false

const providerRetryNotBefore = new Map<string, number>()

function isOnline(): boolean {
  // Runtimes without a network indicator, such as workers and tests, count as online.
  if (typeof navigator === 'undefined') return true
  const online: unknown = Reflect.get(navigator, 'onLine')
  return online !== false
}

function providerRetryAt(providerId: string, now: number): number {
  const retryAt = providerRetryNotBefore.get(providerId) ?? 0
  if (retryAt <= now) {
    providerRetryNotBefore.delete(providerId)
    return 0
  }
  return retryAt
}

function retryAwareJobTime(job: OutboxJob, now: number): number {
  return Math.max(job.nextAttemptAt, providerRetryAt(job.binding.providerId, now))
}

function retryAwareWakeDelay(jobs: OutboxJob[], now: number): number | null {
  return nextSyncWakeDelay(
    jobs.map((job) => ({ ...job, nextAttemptAt: retryAwareJobTime(job, now) })),
    now
  )
}

function rememberProviderRetry(providerId: string, retryAt: number): void {
  providerRetryNotBefore.set(
    providerId,
    Math.max(providerRetryNotBefore.get(providerId) ?? 0, retryAt)
  )
}

function retryAwareEnqueueTime(providerId: string, now = Date.now()): number {
  return Math.max(now, providerRetryAt(providerId, now))
}

async function createAuthorizedStorageAdapter(
  binding: StorageDocumentBinding
): Promise<StorageAdapter> {
  const providerID = binding.providerId
  if (providerID === S3_COMPATIBLE_STORAGE_PROVIDER_ID) {
    try {
      assertS3LegacyMigrationComplete(
        binding.profileId,
        ensureS3StorageAuthority(binding.profileId)
      )
    } catch (error) {
      throw new StorageSyncBlockedError(
        error instanceof Error ? error.message : 'Legacy S3 storage migration is required'
      )
    }
  }
  const adapter = await openStorageAdapter(storageLocationOf(binding))
  if (!adapter.getAuthority) {
    if (!binding.authority) return adapter
    throw new StorageSyncBlockedError('Storage provider cannot verify document authorization')
  }
  const currentAuthority = await adapter.getAuthority()
  if (!binding.authority) {
    if (!currentAuthority) return adapter
    throw new StorageSyncBlockedError(
      'Legacy storage work is not bound to the current profile authorization.'
    )
  }
  if (!storageDocumentAuthorityMatches(binding.authority, currentAuthority)) {
    throw new StorageSyncBlockedError(
      'Storage authorization changed. Reconnect the original account before syncing.'
    )
  }
  return adapter
}

async function runDeleteJob(store: LocalCanvasStore, job: OutboxJob): Promise<void> {
  const binding = job.binding
  const before = await store.getMeta(binding)
  if (before && (!before.tombstoned || !storageSyncMetaHasExactAuthority(before, binding))) return
  const adapter = await createAuthorizedStorageAdapter(binding)
  const current = await store.getMeta(binding)
  if (
    before &&
    (!current ||
      !current.tombstoned ||
      current.revision !== before.revision ||
      !storageSyncMetaHasExactAuthority(current, binding))
  ) {
    return
  }
  if (!before && current) return
  await adapter.deleteDocument(binding.documentId, storageSyncAuthorityOptions(binding))
  // Keep the tombstoned row until reconcile confirms the remote object is gone.
  if (!before) return
  await store.updateMeta(
    binding,
    { syncStatus: 'synced', lastSyncError: null },
    {
      expectedRevision: before.revision,
      expectedAuthority: binding.authority ?? null
    }
  )
}

async function runPutCanvasJob(store: LocalCanvasStore, job: OutboxJob): Promise<void> {
  const binding = job.binding
  const snapshot = await readStorageSyncPutSnapshot(store, job)
  if (!snapshot) return
  const adapter = await createAuthorizedStorageAdapter(binding)
  const current = await currentStorageSyncJobMeta(store, job)
  if (!current || current.tombstoned || !current.hasFig) return
  const progressKey = localCanvasKey(binding)
  setUploadProgress(progressKey, 0)
  try {
    const result = await adapter.putDocument(
      binding.documentId,
      snapshot.fig,
      {
        name: snapshot.meta.name,
        updatedAt: snapshot.meta.updatedAt
      },
      {
        cover: snapshot.cover ?? undefined,
        expectedRemoteRevision: job.expectedRemoteRevision,
        ...storageSyncAuthorityOptions(binding),
        onProgress: ({ transferredBytes, totalBytes }) => {
          if (totalBytes) setUploadProgress(progressKey, transferredBytes / totalBytes)
        }
      }
    )
    if (result.outcome === 'conflict') {
      throw new StorageSyncConflictError(result.remoteRevision)
    }
    if (result.outcome === 'conflict-copy') {
      await recordStorageConflictCopy(
        store,
        binding,
        snapshot.meta,
        result,
        new Date(),
        job.revision
      )
      return
    }

    const updated = await store.updateMeta(
      binding,
      {
        syncStatus: 'synced',
        conflictRevision: null,
        lastSyncedAt: new Date().toISOString(),
        lastSyncError: null,
        remoteRevision: result.remoteRevision
      },
      {
        expectedRevision: job.revision,
        expectedAuthority: binding.authority ?? null
      }
    )
    if (updated && !updated.tombstoned) {
      await evictLocalFigCache(new Set([progressKey]))
      emitStorageWorkspaceEvent({
        ...storageLocationOf(binding),
        documentId: binding.documentId,
        kind: 'synced'
      })
    }
  } finally {
    setUploadProgress(progressKey, null)
  }
}

async function runPutThumbJob(store: LocalCanvasStore, job: OutboxJob): Promise<void> {
  const binding = job.binding
  const before = await currentStorageSyncJobMeta(store, job)
  if (!before || before.tombstoned || !before.hasThumb) return
  const thumb = await store.readThumb(binding)
  const after = await currentStorageSyncJobMeta(store, job)
  if (!thumb || !after || after.tombstoned || !after.hasThumb) return
  const adapter = await createAuthorizedStorageAdapter(binding)
  const current = await currentStorageSyncJobMeta(store, job)
  if (!current || current.tombstoned || !current.hasThumb || !adapter.putThumbnail) return
  await adapter.putThumbnail(binding.documentId, thumb, storageSyncAuthorityOptions(binding))
}

async function runJob(job: OutboxJob): Promise<void> {
  const store = getLocalCanvasStore()
  if (job.type === 'deleteCanvas') return runDeleteJob(store, job)
  if (job.type === 'putCanvas') return runPutCanvasJob(store, job)
  return runPutThumbJob(store, job)
}

async function handleJobFailure(job: OutboxJob, error: unknown): Promise<void> {
  const outbox = getOutbox()
  const { errorName, errorCode, retryable } = describeDiagnosticError(error)
  recordStorageFailure({
    operation: storageOperationForJob(job.type),
    errorName,
    errorCode,
    retryable
  })
  const message = errorMessage(error)
  // A newer enqueue may have superseded this in-flight job. Never resurrect
  // its durable record or let its late result mutate the replacement row.
  if (!(await outbox.list()).some((queued) => queued.id === job.id)) {
    const remaining = await outbox.list()
    setPendingSyncCount(remaining.length)
    if (remaining.length > 0) scheduleWake(50)
    else setSyncUI('idle')
    return
  }
  if (error instanceof StorageSyncConflictError) {
    await updateStorageSyncMetaForJob(getLocalCanvasStore(), job, {
      syncStatus: 'conflict',
      remoteRevision: error.remoteRevision,
      lastSyncError: message
    })
    await outbox.update({ ...job, nextAttemptAt: Number.MAX_SAFE_INTEGER })
    setSyncUI('error', message)
    return
  }
  if (error instanceof StorageRevisionConflictError) {
    await updateStorageSyncMetaForJob(getLocalCanvasStore(), job, {
      syncStatus: 'conflict',
      conflictRevision: error.currentRevision,
      lastSyncError: null
    })
    await outbox.update({ ...job, nextAttemptAt: PARKED_ATTEMPT_AT })
    emitStorageWorkspaceEvent({
      ...storageLocationOf(job.binding),
      documentId: job.binding.documentId,
      kind: 'changed'
    })
    scheduleWake(50)
    return
  }
  if (error instanceof StorageDocumentInTrashError) {
    const trashed = await updateStorageSyncMetaForJob(getLocalCanvasStore(), job, {
      syncStatus: 'trashed',
      lastSyncError: message
    })
    await outbox.update({ ...job, nextAttemptAt: PARKED_ATTEMPT_AT })
    if (trashed) {
      emitStorageWorkspaceEvent({
        ...storageLocationOf(trashed),
        documentId: job.binding.documentId,
        kind: 'changed'
      })
    }
    setSyncUI('error', message)
    scheduleWake(50)
    return
  }
  if (error instanceof StorageUnavailableError) {
    await outbox.update({ ...job, nextAttemptAt: PARKED_ATTEMPT_AT })
    setSyncUI('error', message)
    return
  }
  if (error instanceof StorageSyncBlockedError) {
    await outbox.update({
      ...job,
      nextAttemptAt: Number.MAX_SAFE_INTEGER
    })
    setSyncUI('error', message)
    return
  }

  const policy = storageSyncErrorPolicy(error)
  const attempts = Math.min(job.attempts + 1, MAX_ATTEMPTS)
  const permanent = storageSyncFailureIsPermanent(policy, attempts, MAX_ATTEMPTS)
  console.warn('[Storage sync] job failed:', job.type, job.binding.documentId, message)

  if (permanent) {
    // A failed thumbnail upload must not poison the document's sync status —
    // only canvas/delete jobs reflect into the meta row.
    if (job.type !== 'putThumb') {
      await updateStorageSyncMetaForJob(getLocalCanvasStore(), job, {
        syncStatus: 'error',
        lastSyncError: message
      })
      setSyncUI('error', message.slice(0, 120))
    } else {
      // Keep a record without touching syncStatus so the stale remote
      // thumbnail is at least diagnosable.
      await updateStorageSyncMetaForJob(getLocalCanvasStore(), job, { lastSyncError: message })
    }
    if (job.type === 'putThumb') {
      await outbox.remove(job.id)
      const remaining = await outbox.list()
      setPendingSyncCount(remaining.length)
      if (remaining.length > 0) scheduleWake(1000)
      else setSyncUI('idle')
    } else {
      // Never discard a document mutation. Keep it durable until the user
      // repairs credentials/permissions and explicitly wakes synchronization.
      await outbox.update({
        ...job,
        attempts,
        nextAttemptAt: Number.MAX_SAFE_INTEGER
      })
    }
    return
  }

  const retryAt = Date.now() + Math.max(backoffMs(attempts), policy.retryAfterMs ?? 0)
  if (policy.retryScope === 'provider') {
    rememberProviderRetry(job.binding.providerId, retryAt)
  }
  await outbox.update({
    ...job,
    attempts,
    nextAttemptAt: retryAt
  })
  if (policy.retryScope === 'provider') {
    await outbox.deferProvider(job.binding.providerId, retryAt)
  }
  if (job.type !== 'putThumb') {
    await updateStorageSyncMetaForJob(getLocalCanvasStore(), job, {
      syncStatus: 'pending',
      lastSyncError: message
    })
  }
  // Wake for the next ready job across the whole queue — not this job's
  // full backoff, which starved other jobs that were ready sooner.
  const all = await outbox.list()
  const delay = retryAwareWakeDelay(all, Date.now())
  if (delay !== null) scheduleWake(delay)
}

async function pumpOnce(): Promise<void> {
  const outbox = getOutbox()
  const jobs = await outbox.list()
  setPendingSyncCount(jobs.length)

  if (jobs.length === 0) {
    if (isOnline()) setSyncUI('idle')
    return
  }

  if (!isOnline()) {
    setSyncUI('offline')
    scheduleWake(5000)
    return
  }

  const now = Date.now()
  // Single-flight globally for simplicity (large figs)
  const job = jobs.find((candidate) => retryAwareJobTime(candidate, now) <= now)
  if (!job) {
    // Nothing is due, so the state stays as the last job left it, such as a save waiting in Trash;
    // once only work waiting for the person is left, the queue has settled on those failures.
    if (jobs.every(isParkedJob) && syncUIState.value === 'syncing') setSyncUI('error')
    const delay = retryAwareWakeDelay(jobs, now)
    if (delay != null) scheduleWake(delay)
    return
  }
  setSyncUI('syncing')

  try {
    await runJob(job)
    await outbox.remove(job.id)
    const remaining = await outbox.list()
    setPendingSyncCount(remaining.length)
    if (remaining.length === 0) setSyncUI('idle')
    else scheduleWake(50)
  } catch (error) {
    await handleJobFailure(job, error)
  }
}

function scheduleWake(ms: number) {
  if (wakeTimer != null) clearTimeout(wakeTimer)
  wakeTimer = setTimeout(() => {
    wakeTimer = null
    void kickSyncEngine()
  }, ms)
}

function ensureOnlineListeners() {
  if (onlineBound || !IS_BROWSER) return
  onlineBound = true
  window.addEventListener('online', () => {
    setSyncUI('syncing')
    void kickSyncEngine()
  })
  window.addEventListener('offline', () => {
    setSyncUI('offline')
  })
}

/** Repair non-atomic v1 local-write/outbox gaps without discarding document mutations. */
export async function recoverStorageSyncJobs(): Promise<number> {
  const store = getLocalCanvasStore()
  const outbox = getOutbox()
  const [metas, jobs] = await Promise.all([store.listMetas(true), outbox.list()])
  const queued = new Set(jobs.map((job) => recoveryJobKey(job.binding, job.type)))
  let recovered = 0

  for (const meta of metas) {
    const binding = localCanvasBinding(meta)
    const type = recoveryJobType(meta)
    const key = type ? recoveryJobKey(binding, type) : null
    if (!type || !key || queued.has(key)) continue
    await outbox.enqueue({
      binding,
      type,
      revision: type === 'putCanvas' ? meta.revision : 0,
      nextAttemptAt: retryAwareEnqueueTime(binding.providerId),
      expectedRemoteRevision: meta.remoteRevision
    })
    queued.add(key)
    recovered++
  }

  if (recovered > 0) setPendingSyncCount((await outbox.list()).length)
  return recovered
}

function recoveryJobType(meta: LocalCanvasMeta): OutboxJobType | null {
  if (meta.tombstoned) return 'deleteCanvas'
  if (meta.syncStatus === 'pending' && meta.hasFig) return 'putCanvas'
  return null
}

function recoveryJobKey(binding: StorageDocumentBinding, type: OutboxJobType): string {
  return JSON.stringify([
    localCanvasKey(binding),
    binding.authority?.authorizationVersion ?? null,
    type
  ])
}

/** Start or continue draining the outbox. Safe to call often. */
export async function kickSyncEngine(): Promise<void> {
  ensureOnlineListeners()
  if (pumping) return
  pumping = true
  let pumpFailed = false
  try {
    // Re-scan on every kick: an enqueue failure can leave new pending/tombstone
    // work after a previous successful recovery pass in the same process.
    await recoverStorageSyncJobs()
    // Drain a few jobs per kick to avoid long tight loops blocking the tab.
    for (let i = 0; i < 3; i++) {
      const before = (await getOutbox().list()).length
      await pumpOnce()
      const after = (await getOutbox().list()).length
      if (after === 0 || after >= before) break
    }
  } catch (error) {
    // Never let an escaped rejection strand the queue — retry shortly.
    pumpFailed = true
    console.warn('[Storage sync] pump failed:', error)
    scheduleWake(5000)
  } finally {
    pumping = false
  }
  // A wake or an enqueue's kick can land mid-pump and be swallowed by the pumping guard, so wake
  // for the queue's next deadline: soon for work already due, later for work on backoff.
  // (Skip offline — pumpOnce owns those wakes — and errors, which keep their
  // 5s backoff; re-waking would clobber it into a tight retry loop.)
  if (pumpFailed || !isOnline()) return
  const delay = retryAwareWakeDelay(await getOutbox().list(), Date.now())
  if (delay != null) scheduleWake(delay)
}

export async function enqueuePutCanvas(
  locator: LocalCanvasLocator,
  revision: number,
  expectedRemoteRevision: StorageRemoteRevision | null = null
): Promise<void> {
  const binding = resolveLocalCanvasLocator(locator)
  await getOutbox().enqueue({
    binding,
    type: 'putCanvas',
    revision,
    nextAttemptAt: retryAwareEnqueueTime(binding.providerId),
    expectedRemoteRevision
  })
  void kickSyncEngine()
}

export async function enqueuePutThumb(
  locator: LocalCanvasLocator,
  revision: number
): Promise<void> {
  const binding = resolveLocalCanvasLocator(locator)
  await getOutbox().enqueue({
    binding,
    type: 'putThumb',
    revision,
    nextAttemptAt: retryAwareEnqueueTime(binding.providerId)
  })
  void kickSyncEngine()
}

export async function enqueueDeleteCanvas(locator: LocalCanvasLocator): Promise<void> {
  const binding = resolveLocalCanvasLocator(locator)
  await getOutbox().enqueue({
    binding,
    type: 'deleteCanvas',
    revision: 0,
    nextAttemptAt: retryAwareEnqueueTime(binding.providerId)
  })
  void kickSyncEngine()
}

/** Retry durable work immediately after storage settings or credentials change. */
export async function resumeStorageSync(): Promise<void> {
  await recoverStorageSyncJobs()
  const outbox = getOutbox()
  const jobs = await outbox.list()
  const now = Date.now()
  await Promise.all(
    jobs.map((job) =>
      outbox.update({ ...job, nextAttemptAt: retryAwareEnqueueTime(job.binding.providerId, now) })
    )
  )
  if (jobs.length > 0) setSyncUI('syncing')
  void kickSyncEngine()
}

/** After credentials cleared — drop local mirror + outbox (optional safety). */
export async function clearStorageLocalMirror(): Promise<void> {
  await getLocalCanvasStore().clearAll()
  await getOutbox().clear()
  setPendingSyncCount(0)
  setSyncUI('idle')
}
