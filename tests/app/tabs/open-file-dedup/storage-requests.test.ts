import { afterEach, beforeEach, describe, expect, test, vi } from 'bun:test'

import * as figModule from '@open-pencil/core/io/formats/fig'
import * as layoutModule from '@open-pencil/core/layout'
import { SceneGraph } from '@open-pencil/scene-graph'

import * as storageModule from '@/app/integrations/storage'
import {
  createMemoryLocalCanvasStore,
  resetLocalCanvasStoreForTests
} from '@/app/storage/local-store'
import { withStorageProfileMutationDrain } from '@/app/storage/mutation-drain'
import { createMemoryOutbox, resetOutboxForTests } from '@/app/storage/sync/outbox'
import {
  closeTab,
  createTab,
  getActiveStore,
  getOpeningStorageBinding,
  isStorageDocumentOpen,
  openStorageDocumentInNewTab,
  tabCount
} from '@/app/tabs'

import { storageAdapter, settleFileOpen, setupGlobals } from '#tests/helpers/tabs/open-file-dedup/fixture'

describe('storage document request ownership', () => {
  beforeEach(() => {
    setupGlobals()
    vi.spyOn(layoutModule, 'computeAllLayouts').mockReturnValue(undefined)
    vi.spyOn(figModule, 'readFigFile').mockResolvedValue(new SceneGraph())
    vi.spyOn(figModule, 'readFigSource').mockImplementation(async (source) => {
      await source.read()
      return new SceneGraph()
    })
    resetLocalCanvasStoreForTests(createMemoryLocalCanvasStore())
    resetOutboxForTests(createMemoryOutbox())
    createTab()
  })

  afterEach(() => {
    resetLocalCanvasStoreForTests()
    resetOutboxForTests()
    vi.restoreAllMocks()
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
    Reflect.deleteProperty(globalThis, 'cancelAnimationFrame')
  })

  test('shares one download and parse between concurrent storage opens', async () => {
    const started = Promise.withResolvers<undefined>()
    const download = Promise.withResolvers<storageModule.StorageGetDocumentResult>()
    const getDocument = vi.fn(() => {
      started.resolve(undefined)
      return download.promise
    })
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getDocument
      })
    )
    const document = {
      id: 'storage-concurrent',
      name: 'Storage concurrent',
      updatedAt: '2026-07-31T00:00:00.000Z',
      metadataAuthoritative: true
    }
    const initialCount = tabCount()

    const first = openStorageDocumentInNewTab(document)
    await started.promise
    const second = openStorageDocumentInNewTab(document)
    await Promise.resolve()

    expect(getDocument).toHaveBeenCalledTimes(1)
    download.resolve({
      bytes: new Uint8Array([1, 2, 3]),
      metadata: { name: document.name, updatedAt: document.updatedAt },
      remoteRevision: null
    })
    await Promise.all([settleFileOpen(first), settleFileOpen(second)])
    expect(tabCount()).toBe(initialCount)
    expect(getActiveStore().getStorageBinding()).toEqual({
      providerId: storageModule.activeStorageProviderID.value,
      profileId: storageModule.DEFAULT_STORAGE_PROFILE_ID,
      documentId: document.id
    })
  })

  test('does not reuse a storage tab after the same account receives a new grant', async () => {
    const grantOne = { accountId: 'account-1', authorizationVersion: 'grant-1' }
    const grantTwo = { accountId: 'account-1', authorizationVersion: 'grant-2' }
    const getDocument = vi.fn(async (): Promise<storageModule.StorageGetDocumentResult> => ({
      bytes: new Uint8Array([1, 2, 3]),
      metadata: { name: 'Reauthorized', updatedAt: '2026-08-09T00:00:00.000Z' },
      remoteRevision: null
    }))
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getAuthority: vi.fn(async () => grantOne),
        getDocument
      })
    )
    const document = {
      id: 'storage-reauthorized-existing',
      name: 'Reauthorized',
      updatedAt: '2026-08-09T00:00:00.000Z',
      metadataAuthoritative: true
    }
    const binding = {
      providerId: 'google-drive',
      profileId: 'default',
      documentId: document.id
    }
    const initialCount = tabCount()

    await settleFileOpen(openStorageDocumentInNewTab(document, { ...binding, authority: grantOne }))
    const grantOneStore = getActiveStore()
    await settleFileOpen(openStorageDocumentInNewTab(document, { ...binding, authority: grantTwo }))
    const grantTwoStore = getActiveStore()

    expect(tabCount()).toBe(initialCount + 1)
    expect(grantTwoStore).not.toBe(grantOneStore)
    expect(grantOneStore.getStorageBinding()?.authority).toEqual(grantOne)
    expect(grantTwoStore.getStorageBinding()?.authority).toEqual(grantTwo)
    expect(figModule.readFigSource).toHaveBeenCalledTimes(2)
    expect(getDocument).toHaveBeenCalledTimes(1)
  })

  test('does not join a pending storage open owned by an older grant', async () => {
    const grantOne = { accountId: 'account-2', authorizationVersion: 'grant-1' }
    const grantTwo = { accountId: 'account-2', authorizationVersion: 'grant-2' }
    const downloads = [
      Promise.withResolvers<storageModule.StorageGetDocumentResult>(),
      Promise.withResolvers<storageModule.StorageGetDocumentResult>()
    ]
    const bothStarted = Promise.withResolvers<undefined>()
    const getAuthority = vi.fn().mockResolvedValueOnce(grantOne).mockResolvedValueOnce(grantTwo)
    const getDocument = vi.fn(() => {
      const index = getDocument.mock.calls.length - 1
      if (getDocument.mock.calls.length === 2) bothStarted.resolve(undefined)
      return downloads[index]?.promise ?? Promise.reject(new Error('Unexpected storage download'))
    })
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getAuthority,
        getDocument
      })
    )
    const document = {
      id: 'storage-reauthorized-pending',
      name: 'Reauthorized pending',
      updatedAt: '2026-08-09T00:00:00.000Z',
      metadataAuthoritative: true
    }
    const binding = {
      providerId: 'google-drive',
      profileId: 'default',
      documentId: document.id
    }
    const initialCount = tabCount()

    const first = openStorageDocumentInNewTab(document, { ...binding, authority: grantOne })
    await Promise.resolve()
    const grantOneStore = getActiveStore()
    const second = openStorageDocumentInNewTab(document, { ...binding, authority: grantTwo })
    await bothStarted.promise
    const grantTwoStore = getActiveStore()

    expect(getDocument).toHaveBeenCalledTimes(2)
    expect(tabCount()).toBe(initialCount + 1)
    expect(grantTwoStore).not.toBe(grantOneStore)
    expect(getOpeningStorageBinding(grantOneStore)).toEqual({ ...binding, authority: grantOne })
    expect(getOpeningStorageBinding(grantTwoStore)).toEqual({ ...binding, authority: grantTwo })
    const downloaded = (name: string): storageModule.StorageGetDocumentResult => ({
      bytes: new Uint8Array([1, 2, 3]),
      metadata: { name, updatedAt: document.updatedAt },
      remoteRevision: null
    })
    downloads[0].resolve(downloaded('Grant one'))
    downloads[1].resolve(downloaded('Grant two'))
    await Promise.all([settleFileOpen(first), settleFileOpen(second)])
    expect(grantOneStore.getStorageBinding()?.authority).toEqual(grantOne)
    expect(grantTwoStore.getStorageBinding()?.authority).toEqual(grantTwo)
    expect(getOpeningStorageBinding(grantOneStore)).toBeNull()
    expect(getOpeningStorageBinding(grantTwoStore)).toBeNull()
  })

  for (const providerId of ['google-drive', 's3-compatible'] as const) {
    test(`binds ${providerId} downloads to the exact authority checked by the tab`, async () => {
      const authority = {
        accountId: `${providerId}-account`,
        authorizationVersion: `${providerId}-grant`
      }
      const controller = new AbortController()
      const getAuthority = vi.fn(async () => authority)
      const getDocument = vi.fn(async () => {
        throw new Error('The adapter rejected a replaced authorization')
      })
      vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
        storageAdapter({
          getAuthority,
          getDocument
        })
      )
      const document = {
        id: `${providerId}-authority-race`,
        name: 'Authority race',
        updatedAt: '2026-08-10T00:00:00.000Z',
        metadataAuthoritative: true
      }

      await expect(
        openStorageDocumentInNewTab(
          document,
          {
            providerId,
            profileId: 'default',
            documentId: document.id,
            authority
          },
          { signal: controller.signal }
        )
      ).rejects.toThrow('replaced authorization')

      expect(getAuthority).toHaveBeenCalledWith({ signal: controller.signal })
      expect(getDocument).toHaveBeenCalledWith(document.id, {
        signal: controller.signal,
        onProgress: expect.any(Function),
        expectedAuthority: authority
      })
    })
  }

  test('downloads a newer S3 object when its metadata sidecar is unavailable', async () => {
    const authority = {
      accountId: 's3-profile-incarnation',
      authorizationVersion: 's3-config-generation'
    }
    const binding = {
      providerId: 's3-compatible' as const,
      profileId: 'default',
      documentId: 's3-newer-without-sidecar',
      authority
    }
    const local = createMemoryLocalCanvasStore()
    resetLocalCanvasStoreForTests(local)
    await local.writeCanvas({
      ...binding,
      id: binding.documentId,
      name: 'Cached.fig',
      updatedAt: '2026-08-09T00:00:00.000Z',
      figBytes: new Uint8Array([1]),
      syncStatus: 'synced'
    })
    const getDocument = vi.fn(async (): Promise<storageModule.StorageGetDocumentResult> => ({
      bytes: new Uint8Array([2]),
      metadata: { name: 'Remote.fig', updatedAt: '2026-08-10T00:00:00.000Z' },
      remoteRevision: null
    }))
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getAuthority: vi.fn(async () => authority),
        getDocument
      })
    )

    await settleFileOpen(
      openStorageDocumentInNewTab(
        {
          id: binding.documentId,
          name: 'Remote.fig',
          updatedAt: '2026-08-10T00:00:00.000Z',
          metadataAuthoritative: false,
          contentTimestampAuthoritative: true
        },
        binding
      )
    )

    expect(getDocument).toHaveBeenCalledTimes(1)
    expect(getDocument).toHaveBeenCalledWith(binding.documentId, {
      signal: expect.anything(),
      onProgress: expect.any(Function),
      expectedAuthority: authority
    })
  })

  test('downloads S3 content when neither a sidecar nor object timestamp is authoritative', async () => {
    const authority = {
      accountId: 's3-profile-incarnation',
      authorizationVersion: 's3-config-generation'
    }
    const binding = {
      providerId: 's3-compatible' as const,
      profileId: 'default',
      documentId: 's3-unknown-remote-time',
      authority
    }
    const local = createMemoryLocalCanvasStore()
    resetLocalCanvasStoreForTests(local)
    await local.writeCanvas({
      ...binding,
      id: binding.documentId,
      name: 'Cached.fig',
      updatedAt: '2026-08-09T00:00:00.000Z',
      figBytes: new Uint8Array([1]),
      syncStatus: 'synced'
    })
    const getDocument = vi.fn(async (): Promise<storageModule.StorageGetDocumentResult> => ({
      bytes: new Uint8Array([2]),
      metadata: { name: 'Remote.fig', updatedAt: new Date(0).toISOString() },
      remoteRevision: null
    }))
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getAuthority: vi.fn(async () => authority),
        getDocument
      })
    )

    await settleFileOpen(
      openStorageDocumentInNewTab(
        {
          id: binding.documentId,
          name: binding.documentId,
          updatedAt: new Date(0).toISOString(),
          metadataAuthoritative: false,
          contentTimestampAuthoritative: false
        },
        binding
      )
    )

    expect(getDocument).toHaveBeenCalledTimes(1)
  })

  test('holds the profile mutation lease until a cached storage open is fully bound', async () => {
    const authority = { accountId: 'cached-account', authorizationVersion: 'cached-grant' }
    const binding = {
      providerId: 'google-drive' as const,
      profileId: 'default',
      documentId: 'cached-drain-open',
      authority
    }
    const local = createMemoryLocalCanvasStore()
    resetLocalCanvasStoreForTests(local)
    await local.writeCanvas({
      ...binding,
      id: binding.documentId,
      name: 'Cached drain.fig',
      updatedAt: '2026-08-10T00:00:00.000Z',
      figBytes: new Uint8Array([1]),
      syncStatus: 'synced'
    })
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getAuthority: vi.fn(async () => authority)
      })
    )
    const parsing = Promise.withResolvers<SceneGraph>()
    const parsingStarted = Promise.withResolvers<undefined>()
    ;(figModule.readFigSource as ReturnType<typeof vi.fn>).mockImplementationOnce(
      async (source) => {
        await source.read()
        parsingStarted.resolve(undefined)
        return parsing.promise
      }
    )

    const opening = settleFileOpen(
      openStorageDocumentInNewTab(
        {
          id: binding.documentId,
          name: 'Cached drain.fig',
          updatedAt: '2026-08-10T00:00:00.000Z',
          metadataAuthoritative: true
        },
        binding
      )
    )
    await parsingStarted.promise
    let drained = false
    const draining = withStorageProfileMutationDrain(binding, async () => {
      drained = true
    })
    await Promise.resolve()
    expect(drained).toBe(false)

    parsing.resolve(new SceneGraph())
    await opening
    await draining
    expect(drained).toBe(true)
    expect(getActiveStore().getStorageBinding()).toEqual(binding)
  })

  test('removes a failed storage open and retries from the local cache', async () => {
    const getDocument = vi.fn(async (): Promise<storageModule.StorageGetDocumentResult> => ({
      bytes: new Uint8Array([1, 2, 3]),
      metadata: { name: 'Storage retry', updatedAt: '2026-07-31T00:00:00.000Z' },
      remoteRevision: null
    }))
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getDocument
      })
    )
    ;(figModule.readFigSource as ReturnType<typeof vi.fn>)
      .mockImplementationOnce(async (source) => {
        await source.read()
        throw new Error('parse failed')
      })
      .mockImplementationOnce(async (source) => {
        await source.read()
        return new SceneGraph()
      })
    const document = {
      id: 'storage-retry',
      name: 'Storage retry',
      updatedAt: '2026-07-31T00:00:00.000Z',
      metadataAuthoritative: true
    }

    await expect(settleFileOpen(openStorageDocumentInNewTab(document))).rejects.toThrow(
      'parse failed'
    )
    await expect(settleFileOpen(openStorageDocumentInNewTab(document))).resolves.toBeUndefined()

    expect(figModule.readFigSource).toHaveBeenCalledTimes(2)
    expect(getDocument).toHaveBeenCalledTimes(1)
    expect(getActiveStore().getStorageBinding()?.documentId).toBe(document.id)
  })

  test('does not create an adapter for an already-cancelled storage open', async () => {
    const createAdapter = vi.spyOn(storageModule, 'createActiveStorageAdapter')
    const controller = new AbortController()
    controller.abort()

    await expect(
      openStorageDocumentInNewTab(
        {
          id: 'cancelled-storage-open',
          name: 'Cancelled storage open',
          updatedAt: '2026-08-09T00:00:00.000Z'
        },
        undefined,
        { signal: controller.signal }
      )
    ).rejects.toHaveProperty('name', 'AbortError')
    expect(createAdapter).not.toHaveBeenCalled()
  })

  test('cloud deletion guards distinguish profiles, accounts, and S3 configuration generations', () => {
    const s3: storageModule.StorageDocumentBinding = {
      providerId: 's3-compatible',
      profileId: 'work',
      documentId: 'same-document',
      authority: { accountId: 'profile-incarnation', authorizationVersion: 'bucket-one' }
    }
    createTab().store.setStorageDocumentSource(s3, 'Untitled')
    expect(isStorageDocumentOpen(s3)).toBe(true)
    expect(isStorageDocumentOpen({ ...s3, profileId: 'personal' })).toBe(false)
    expect(isStorageDocumentOpen({ ...s3, documentId: 'another-document' })).toBe(false)
    expect(
      isStorageDocumentOpen({
        ...s3,
        authority: { accountId: 'another-incarnation', authorizationVersion: 'bucket-one' }
      })
    ).toBe(false)
    expect(
      isStorageDocumentOpen({
        ...s3,
        authority: { accountId: 'profile-incarnation', authorizationVersion: 'bucket-two' }
      })
    ).toBe(false)
    const drive = { ...s3, providerId: 'google-drive' }
    expect(isStorageDocumentOpen(drive)).toBe(false)
    createTab().store.setStorageDocumentSource(drive, 'Untitled')
    expect(
      isStorageDocumentOpen({
        ...drive,
        authority: { accountId: 'profile-incarnation', authorizationVersion: 'renewed-grant' }
      })
    ).toBe(true)
    expect(
      isStorageDocumentOpen({
        ...drive,
        authority: { accountId: 'another-account', authorizationVersion: 'renewed-grant' }
      })
    ).toBe(false)
  })

  for (const existingState of ['bound', 'closing'] as const) {
    test(`does not reuse a ${existingState} Untitled cloud tab`, async () => {
      const previous = createTab()
      const binding = {
        providerId: 's3-compatible',
        profileId: 'default',
        documentId: 'prior-cloud-document'
      }
      const persistence = Promise.withResolvers<undefined>()
      let closing: Promise<void> | undefined
      if (existingState === 'bound') {
        previous.store.setStorageDocumentSource(binding, 'Untitled')
      } else {
        vi.spyOn(previous.store, 'persistRecoveryNow').mockReturnValue(persistence.promise)
        closing = closeTab(previous.id)
      }
      vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
        storageAdapter({
          getDocument: vi.fn(async () => ({
            bytes: new Uint8Array([1, 2, 3]),
            metadata: { name: 'Next cloud', updatedAt: '2026-08-10T00:00:00.000Z' },
            remoteRevision: null
          }))
        })
      )
      try {
        await settleFileOpen(
          openStorageDocumentInNewTab({
            id: 'next-cloud',
            name: 'Next cloud',
            updatedAt: '2026-08-10T00:00:00.000Z'
          })
        )
        expect(getActiveStore()).not.toBe(previous.store)
        expect(getActiveStore().getStorageBinding()?.documentId).toBe('next-cloud')
        if (existingState === 'bound') {
          expect(previous.store.getStorageBinding()).toEqual(binding)
          expect(isStorageDocumentOpen(binding)).toBe(true)
        }
      } finally {
        persistence.resolve(undefined)
        await closing
      }
    })
  }
})
