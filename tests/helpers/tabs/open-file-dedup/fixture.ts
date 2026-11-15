import { vi } from 'bun:test'

import type * as storageModule from '@/app/integrations/storage'
import { getTabsSnapshot } from '@/app/tabs'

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

function acknowledgePendingPresentation(): void {
  for (const tab of getTabsSnapshot()) {
    if (tab.store.state.preparation?.phase !== 'preparing-render') continue
    tab.store.preparationController.acknowledgePresentation(tab.store.state)
  }
}

type FileOpenOutcome = { status: 'fulfilled' } | { status: 'rejected'; reason: unknown }

export async function settleFileOpen(opening: Promise<unknown>): Promise<void> {
  const outcome: Promise<FileOpenOutcome> = opening.then(
    () => ({ status: 'fulfilled' }),
    (reason: unknown) => ({ status: 'rejected', reason })
  )

  const awaitOutcome = async (): Promise<FileOpenOutcome> => {
    acknowledgePendingPresentation()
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
