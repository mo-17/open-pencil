import { afterEach, beforeEach, describe, expect, test, vi } from 'bun:test'

import * as figModule from '@open-pencil/core/io/formats/fig'
import * as layoutModule from '@open-pencil/core/layout'
import { SceneGraph } from '@open-pencil/scene-graph'

import * as storageModule from '@/app/integrations/storage'
import {
  createMemoryLocalCanvasStore,
  resetLocalCanvasStoreForTests
} from '@/app/storage/local-store'
import { createMemoryOutbox, resetOutboxForTests } from '@/app/storage/sync/outbox'
import {
  closeTab,
  createTab,
  getActiveStore,
  getOpeningStorageBinding,
  getTabsSnapshot,
  isStorageDocumentOpen,
  openStorageDocumentInNewTab,
  switchTab,
  tabCount
} from '@/app/tabs'

import { storageAdapter, settleFileOpen, setupGlobals } from '#tests/helpers/tabs/open-file-dedup/fixture'

describe('storage document focus and navigation', () => {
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

  test('does not reuse an Untitled tab while another cloud document is still loading', async () => {
    createTab().store.state.documentName = 'Existing document'
    const downloaded = Promise.withResolvers<storageModule.StorageGetDocumentResult>()
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getDocument: vi.fn(() => downloaded.promise)
      })
    )
    const firstActivated = Promise.withResolvers<undefined>()
    const secondActivated = Promise.withResolvers<undefined>()
    const first = openStorageDocumentInNewTab(
      { id: 'untitled-first', name: 'Untitled', updatedAt: '2026-08-10T00:00:00.000Z' },
      undefined,
      { onTabActivated: () => firstActivated.resolve(undefined) }
    )
    await firstActivated.promise
    const firstStore = getActiveStore()
    const second = openStorageDocumentInNewTab(
      { id: 'untitled-second', name: 'Untitled', updatedAt: '2026-08-10T00:00:00.000Z' },
      undefined,
      { onTabActivated: () => secondActivated.resolve(undefined) }
    )
    await secondActivated.promise
    const secondStore = getActiveStore()
    expect(secondStore).not.toBe(firstStore)
    expect(firstStore.state.preparation?.kind).toBe('storage-open')
    const firstBinding = getOpeningStorageBinding(firstStore)
    const secondBinding = getOpeningStorageBinding(secondStore)
    if (!firstBinding || !secondBinding)
      throw new Error('Expected both cloud loads to own bindings')
    expect(firstBinding.documentId).toBe('untitled-first')
    expect(secondBinding.documentId).toBe('untitled-second')
    expect(isStorageDocumentOpen(firstBinding)).toBe(true)
    expect(isStorageDocumentOpen(secondBinding)).toBe(true)
    downloaded.resolve({
      bytes: new Uint8Array([1, 2, 3]),
      metadata: { name: 'Untitled', updatedAt: '2026-08-10T00:00:00.000Z' },
      remoteRevision: null
    })
    await Promise.all([settleFileOpen(first), settleFileOpen(second)])
    expect(firstStore.getStorageBinding()?.documentId).toBe('untitled-first')
    expect(secondStore.getStorageBinding()?.documentId).toBe('untitled-second')
    expect(getOpeningStorageBinding(firstStore)).toBeNull()
    expect(getOpeningStorageBinding(secondStore)).toBeNull()
  })

  test('does not reuse a cancelled Untitled cloud tab before its download settles', async () => {
    createTab().store.state.documentName = 'Existing document'
    const firstRequested = Promise.withResolvers<undefined>()
    const firstDownload = Promise.withResolvers<storageModule.StorageGetDocumentResult>()
    const getDocument = vi.fn(async (): Promise<storageModule.StorageGetDocumentResult> => ({
      bytes: new Uint8Array([1, 2, 3]),
      metadata: { name: 'Untitled', updatedAt: '2026-08-10T00:00:00.000Z' },
      remoteRevision: null
    }))
    getDocument.mockImplementationOnce(() => {
      firstRequested.resolve(undefined)
      return firstDownload.promise
    })
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getDocument
      })
    )
    const controller = new AbortController()
    const first = openStorageDocumentInNewTab(
      { id: 'cancelled-untitled', name: 'Untitled', updatedAt: '2026-08-10T00:00:00.000Z' },
      undefined,
      { signal: controller.signal }
    )
    const rejected = first.catch((reason: unknown) => reason)
    await firstRequested.promise
    const firstStore = getActiveStore()
    controller.abort()
    try {
      expect(firstStore.state.preparation).toBeNull()
      expect(getOpeningStorageBinding(firstStore)?.documentId).toBe('cancelled-untitled')
      await settleFileOpen(
        openStorageDocumentInNewTab({
          id: 'surviving-untitled',
          name: 'Untitled',
          updatedAt: '2026-08-10T00:00:00.000Z'
        })
      )
      expect(getActiveStore()).not.toBe(firstStore)
      expect(getActiveStore().getStorageBinding()?.documentId).toBe('surviving-untitled')
    } finally {
      firstDownload.reject(new DOMException('Delayed download cancellation', 'AbortError'))
      expect(await rejected).toHaveProperty('name', 'AbortError')
    }
    expect(getOpeningStorageBinding(firstStore)).toBeNull()
    expect(getActiveStore().getStorageBinding()?.documentId).toBe('surviving-untitled')
  })

  test('activates the cloud editor before download and still waits for presentation', async () => {
    const getDocument = vi.fn(async (): Promise<storageModule.StorageGetDocumentResult> => ({
      bytes: new Uint8Array([1, 2, 3]),
      metadata: { name: 'Presented cloud', updatedAt: '2026-08-10T00:00:00.000Z' },
      remoteRevision: null
    }))
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getDocument
      })
    )
    const activated = Promise.withResolvers<undefined>()
    const mounted = Promise.withResolvers<undefined>()
    const ready = Promise.withResolvers<undefined>()
    let completed = false
    const opening = openStorageDocumentInNewTab(
      {
        id: 'presentation-handoff',
        name: 'Presented cloud',
        updatedAt: '2026-08-10T00:00:00.000Z'
      },
      undefined,
      {
        reuseCurrentTab: false,
        onTabActivated: () => {
          activated.resolve(undefined)
          return mounted.promise
        }
      }
    ).then(() => {
      completed = true
      return undefined
    })
    await activated.promise
    const store = getActiveStore()
    expect(store.state.preparation?.kind).toBe('storage-open')
    expect(getOpeningStorageBinding(store)?.documentId).toBe('presentation-handoff')
    expect(getDocument).not.toHaveBeenCalled()
    const unbind = store.onPreparationEvent('preparation:updated', (preparation) => {
      if (preparation.phase === 'preparing-render') ready.resolve(undefined)
    })
    try {
      mounted.resolve(undefined)
      await ready.promise
      expect(completed).toBe(false)
      expect(store.state.preparation?.phase).toBe('preparing-render')
      await settleFileOpen(opening)
      expect(store.state.preparation).toBeNull()
      expect(getOpeningStorageBinding(store)).toBeNull()
    } finally {
      unbind()
    }
  })

  test('cancelled editor navigation restores the prior tab without downloading or replacing its graph', async () => {
    const previous = createTab()
    previous.store.state.documentName = 'Previous document'
    const graph = previous.store.graph
    createTab().store.state.documentName = 'Another document'
    switchTab(previous.id)
    const count = tabCount()
    const getDocument = vi.fn()
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getDocument
      })
    )
    const controller = new AbortController()

    await expect(
      openStorageDocumentInNewTab(
        {
          id: 'navigation-cancelled',
          name: 'Cancelled cloud',
          updatedAt: '2026-08-10T00:00:00.000Z'
        },
        undefined,
        {
          signal: controller.signal,
          reuseCurrentTab: false,
          onTabActivated: () => {
            controller.abort()
            throw new DOMException('Navigation cancelled', 'AbortError')
          }
        }
      )
    ).rejects.toHaveProperty('name', 'AbortError')
    expect(getDocument).not.toHaveBeenCalled()
    expect(tabCount()).toBe(count)
    expect(getActiveStore()).toBe(previous.store)
    expect(previous.store.graph).toBe(graph)
    expect(previous.store.state.documentName).toBe('Previous document')
  })

  test('failed navigation to an existing cloud tab restores focus without closing the shared tab', async () => {
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getDocument: vi.fn(async () => ({
          bytes: new Uint8Array([1, 2, 3]),
          metadata: { name: 'Existing cloud', updatedAt: '2026-08-10T00:00:00.000Z' },
          remoteRevision: null
        }))
      })
    )
    const document = {
      id: 'existing-navigation-failed',
      name: 'Existing cloud',
      updatedAt: '2026-08-10T00:00:00.000Z'
    }
    await settleFileOpen(openStorageDocumentInNewTab(document))
    const shared = getActiveStore()
    const previous = createTab()
    const count = tabCount()
    await expect(
      openStorageDocumentInNewTab(document, undefined, {
        onTabActivated: () => {
          throw new Error('Navigation failed')
        }
      })
    ).rejects.toThrow('Navigation failed')
    expect(getActiveStore()).toBe(previous.store)
    expect(tabCount()).toBe(count)
    expect(getTabsSnapshot().some((tab) => tab.store === shared)).toBe(true)
  })

  test('failed navigation to a pending cloud tab does not cancel its original open', async () => {
    const requested = Promise.withResolvers<undefined>()
    const downloaded = Promise.withResolvers<storageModule.StorageGetDocumentResult>()
    const getDocument = vi.fn(() => {
      requested.resolve(undefined)
      return downloaded.promise
    })
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getDocument
      })
    )
    const document = {
      id: 'pending-navigation-failed',
      name: 'Pending cloud',
      updatedAt: '2026-08-10T00:00:00.000Z'
    }
    const original = openStorageDocumentInNewTab(document, undefined, { reuseCurrentTab: false })
    await requested.promise
    const shared = getActiveStore()
    const previous = createTab()
    await expect(
      openStorageDocumentInNewTab(document, undefined, {
        onTabActivated: () => {
          throw new Error('Navigation failed')
        }
      })
    ).rejects.toThrow('Navigation failed')
    expect(getActiveStore()).toBe(previous.store)
    expect(shared.state.preparation?.kind).toBe('storage-open')
    expect(getDocument).toHaveBeenCalledTimes(1)
    downloaded.resolve({
      bytes: new Uint8Array([1, 2, 3]),
      metadata: { name: document.name, updatedAt: document.updatedAt },
      remoteRevision: null
    })
    await settleFileOpen(original)
    expect(shared.getStorageBinding()?.documentId).toBe(document.id)
  })

  test('closing a cloud tab does not steal focus selected while recovery persistence is pending', async () => {
    const requested = Promise.withResolvers<undefined>()
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getDocument: vi.fn((_id: string, options?: storageModule.StorageTransferOptions) => {
          const signal = options?.signal
          if (!signal) throw new Error('Expected an abortable storage request')
          requested.resolve(undefined)
          return new Promise<storageModule.StorageGetDocumentResult>((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), {
              once: true
            })
          })
        })
      })
    )
    const previous = createTab()
    const selected = createTab()
    switchTab(previous.id)
    const opening = openStorageDocumentInNewTab(
      { id: 'cancel-focus', name: 'Cancel focus', updatedAt: '2026-08-10T00:00:00.000Z' },
      undefined,
      { reuseCurrentTab: false }
    )
    const rejected = opening.catch((reason: unknown) => reason)
    await requested.promise
    const cloud = getTabsSnapshot().find((tab) => tab.store === getActiveStore())
    if (!cloud) throw new Error('Expected cloud tab')
    expect(getOpeningStorageBinding(cloud.store)?.documentId).toBe('cancel-focus')
    const persistence = Promise.withResolvers<undefined>()
    vi.spyOn(cloud.store, 'persistRecoveryNow').mockReturnValue(persistence.promise)
    const closing = closeTab(cloud.id)
    expect(getOpeningStorageBinding(cloud.store)).toBeNull()
    switchTab(selected.id)
    persistence.resolve(undefined)
    await closing
    expect(await rejected).toHaveProperty('name', 'AbortError')
    expect(getOpeningStorageBinding(cloud.store)).toBeNull()
    expect(getActiveStore()).toBe(selected.store)
  })

  test('closing an inactive tab restores a surviving tab if selected during persistence', async () => {
    const closingTab = createTab()
    const survivor = createTab()
    const persistence = Promise.withResolvers<undefined>()
    vi.spyOn(closingTab.store, 'persistRecoveryNow').mockReturnValue(persistence.promise)
    const closing = closeTab(closingTab.id)
    switchTab(closingTab.id)
    persistence.resolve(undefined)
    await closing
    expect(getTabsSnapshot().some((tab) => tab.id === closingTab.id)).toBe(false)
    expect(getActiveStore()).toBe(survivor.store)
  })

  test('releases a parsed storage graph when cancellation wins before preparation', async () => {
    const imported = new SceneGraph()
    const store = getActiveStore()
    const previousGraph = store.graph
    const releaseGraphResources = vi.spyOn(store, 'releaseGraphResources')
    const parsing = Promise.withResolvers<SceneGraph>()
    const parsingStarted = Promise.withResolvers<undefined>()
    ;(figModule.readFigSource as ReturnType<typeof vi.fn>).mockImplementationOnce(
      async (source) => {
        await source.read()
        parsingStarted.resolve(undefined)
        return parsing.promise
      }
    )
    vi.spyOn(storageModule, 'createActiveStorageAdapter').mockReturnValue(
      storageAdapter({
        getDocument: vi.fn(async () => ({
          bytes: new Uint8Array([1, 2, 3]),
          metadata: { name: 'Cancelled.fig', updatedAt: '2026-08-10T00:00:00.000Z' },
          remoteRevision: null
        }))
      })
    )
    const controller = new AbortController()
    const opening = openStorageDocumentInNewTab(
      {
        id: 'cancelled-after-parse',
        name: 'Cancelled.fig',
        updatedAt: '2026-08-10T00:00:00.000Z',
        metadataAuthoritative: true
      },
      undefined,
      { signal: controller.signal }
    )

    try {
      await parsingStarted.promise
      controller.abort()
      parsing.resolve(imported)

      await expect(opening).rejects.toHaveProperty('name', 'AbortError')
      expect(store.graph).toBe(previousGraph)
      expect(releaseGraphResources).toHaveBeenCalledTimes(1)
      expect(releaseGraphResources.mock.calls[0]?.[0]).toBe(imported)
      expect(releaseGraphResources.mock.calls.some(([graph]) => graph === previousGraph)).toBe(
        false
      )
    } finally {
      controller.abort()
      parsing.resolve(imported)
      await Promise.allSettled([opening])
      releaseGraphResources.mockRestore()
    }
  })
})
