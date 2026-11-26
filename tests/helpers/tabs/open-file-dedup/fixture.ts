import { vi } from 'bun:test'

import type * as storageModule from '@/app/integrations/storage'
import { getTabsSnapshot, type Tab } from '@/app/tabs'

export function storageAdapter(
  overrides: Partial<storageModule.StorageAdapter>
): storageModule.StorageAdapter {
  const unexpected = () => {
    throw new TypeError('Unexpected storage adapter operation in the open-document fixture.')
  }
  return {
    testConnection: async () => unexpected(),
    listDocuments: async () => unexpected(),
    getDocument: async () => unexpected(),
    putDocument: async () => unexpected(),
    deleteDocument: async () => unexpected(),
    getUsage: async () => unexpected(),
    ...overrides
  }
}

export function setupGlobals() {
  Reflect.defineProperty(globalThis, 'window', {
    value: {
      innerWidth: 1024,
      innerHeight: 768,
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        callback(0)
        return 0
      },
      cancelAnimationFrame: vi.fn(),
      openPencil: {},
      location: { href: 'http://localhost/' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    },
    configurable: true,
    writable: true
  })
  Reflect.defineProperty(globalThis, 'document', {
    value: { fonts: { add: vi.fn(), ready: Promise.resolve() } },
    configurable: true,
    writable: true
  })
  globalThis.requestAnimationFrame = window.requestAnimationFrame
  globalThis.cancelAnimationFrame = window.cancelAnimationFrame
}

function acknowledgePresentation(store: Tab['store']): void {
  store.preparationController.acknowledgePresentation(store.state)
}

function acknowledgePendingPresentation(present: (store: Tab['store']) => void): void {
  for (const tab of getTabsSnapshot()) {
    if (tab.store.state.preparation?.phase !== 'preparing-render') continue
    present(tab.store)
  }
}

type FileOpenOutcome = { status: 'fulfilled' } | { status: 'rejected'; reason: unknown }

export async function settleFileOpen(
  opening: Promise<unknown>,
  present: (store: Tab['store']) => void = acknowledgePresentation
): Promise<void> {
  const outcome: Promise<FileOpenOutcome> = opening.then(
    () => ({ status: 'fulfilled' }),
    (reason: unknown) => ({ status: 'rejected', reason })
  )

  const awaitOutcome = async (): Promise<FileOpenOutcome> => {
    acknowledgePendingPresentation(present)
    const result = await Promise.race([
      outcome,
      new Promise<null>((resolve) => {
        setTimeout(resolve, 0)
      })
    ])
    return result ?? awaitOutcome()
  }

  const result = await awaitOutcome()
  if (result.status === 'rejected') throw result.reason
}

export function makeHandle(
  name: string,
  isSameEntry: (other: FileSystemFileHandle) => Promise<boolean>
): FileSystemFileHandle {
  return { kind: 'file', name, isSameEntry } as FileSystemFileHandle
}
