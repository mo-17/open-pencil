import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import { readFigSource } from '@open-pencil/core/io/formats/fig'
import { computeAllLayouts } from '@open-pencil/core/layout'
import { type SceneGraph } from '@open-pencil/scene-graph'
import { createDeferred } from '@open-pencil/std/async'
import { errorMessage } from '@open-pencil/std/errors'
import { nextShownFrame } from '@open-pencil/vue/shared/frame'

import { describeDiagnosticError, recordStorageFailure } from '@/app/diagnostics'
import { documentAssetReader } from '@/app/document/io/assets'
import { showFigPageManifest } from '@/app/document/io/fig'
import { isFigArchiveName } from '@/app/document/io/names'
import type { DocumentSourceIdentity } from '@/app/document/io/types'
import { appIcons } from '@/app/editor/icons/provider'
import {
  type EditorPreparationHandle as DocumentLoadSession,
  type EditorPreparationKind
} from '@/app/editor/preparation/types'
import { type EditorStore } from '@/app/editor/session'
import { notificationMessages } from '@/app/i18n/notifications'
import {
  activeStorageProviderID,
  createActiveStorageAdapter,
  openStorageAdapter,
  readActiveStorageProfileID,
  resolveStorageDocumentBinding,
  type StorageDocument,
  storageDocumentAuthorityMatches,
  type StorageDocumentBinding,
  type StorageDocumentBindingInput,
  storageDocumentKey,
  type StorageLocation,
  storageProfileId,
  type StorageTransferOptions
} from '@/app/integrations/storage'
import { rememberRecentStorageDocument } from '@/app/recent-files'
import { toast } from '@/app/shell/ui'
import { assertCloudStorageDurability } from '@/app/storage/durability'
import { getLocalCanvasStore } from '@/app/storage/local-store'
import { withStorageProfileMutationLease } from '@/app/storage/mutation-drain'
import { seedStorageCanvasFromRemote } from '@/app/storage/sync/persist'
import { createFileOpenCoordinator } from '@/app/tabs/open/coordinator'
import { refreshOpenedFigCover, watchOpenedFigCover } from '@/app/tabs/open/cover'
import {
  exactArrayBuffer,
  isDeferredOpenFile,
  type OpenFileSource,
  type OpenInTabOptions
} from '@/app/tabs/open/file/source'
import { findTabByFileIdentity } from '@/app/tabs/open/identity'
import { readCachedStorageDocument } from '@/app/tabs/open/storage'

import { prepareOwnedFigGraphForTab, showImportedGraph, readFigForTab } from './fig-document'
import {
  type OpeningTab,
  reusableTabStore,
  failPreparation,
  releaseOpeningTab
} from './preparation'
import {
  listRecoverySnapshots,
  restoreRecoverySnapshot,
  discardRecoverySnapshot
} from './restoration'
import {
  type Tab,
  tabsRef,
  activeTab,
  getTabForStore,
  switchTab,
  createTab,
  openingPreviousTabIds,
  openingStorageBindings,
  emptyDocumentGraph,
  getTabById,
  allTabs,
  activeTabId,
  createHomeTab,
  closeTab,
  getActiveTabId,
  getTabsSnapshot,
  prepareForReload,
  getActiveStore,
  tabCount
} from './state'
export {
  type TabKind,
  type Tab,
  activeTab,
  showsDocument,
  allTabs,
  createDocumentTabWith,
  emptyDocumentGraph,
  getActiveStore,
  getActiveTabId,
  getTabById,
  getTabForStore,
  getTabsSnapshot,
  createTab,
  createDocumentTab,
  openNewFileTab,
  createHomeTab,
  showNewTab,
  withHomePinned,
  ensureHomeTab,
  switchTab,
  switchAdjacentTab,
  closeTab,
  prepareForClose,
  prepareForReload,
  tabCount
} from './state'
export {
  openCheckpointInNewTab,
  listRecoverySnapshots,
  openRecoveryIds,
  discardRecoverySnapshot,
  restoreRecoverySnapshot
} from './restoration'
export { onTabDocumentReplaced, readFigBytes, reloadStorageDocumentInTab } from './fig-document'

const io = new IORegistry(BUILTIN_IO_FORMATS)

const fileOpenCoordinator = createFileOpenCoordinator()

function isDOMImportFile(file: OpenFileSource): boolean {
  return /\.(html?|xhtml)$/i.test(file.name)
}

async function readDeferredFile(source: OpenFileSource, signal?: AbortSignal): Promise<Uint8Array> {
  signal?.throwIfAborted()
  const bytes = isDeferredOpenFile(source)
    ? await source.read()
    : new Uint8Array(await source.arrayBuffer())
  signal?.throwIfAborted()
  return bytes
}

async function openDOMSource(
  store: EditorStore,
  source: OpenFileSource,
  options: OpenInTabOptions,
  load: DocumentLoadSession
): Promise<void> {
  load.signal.throwIfAborted()
  const file = isDeferredOpenFile(source)
    ? new File([exactArrayBuffer(await source.read())], source.name, { type: source.type })
    : source
  load.signal.throwIfAborted()
  await store.openDOMFile(file, { ...options, preparation: load })
}

function storageOpenPath(binding: StorageDocumentBindingInput): string {
  const resolved = resolveStorageDocumentBinding(binding)
  return `storage://${[
    resolved.providerId,
    resolved.profileId,
    resolved.containerId ?? '',
    resolved.authority?.accountId ?? '',
    resolved.authority?.authorizationVersion ?? '',
    resolved.documentId
  ]
    .map((segment) => encodeURIComponent(segment))
    .join('/')}`
}

function findStorageTab(binding: StorageDocumentBindingInput): Tab | undefined {
  const path = storageOpenPath(binding)
  return tabsRef.value.find((tab) => {
    const current = tab.store.getStorageBinding()
    return current ? storageOpenPath(current) === path : false
  })
}

function storageOpenIdentity(binding: StorageDocumentBindingInput): DocumentSourceIdentity {
  return {
    handle: null,
    path: storageOpenPath(binding)
  }
}

type ExistingTabLookup = () => Tab | null | undefined | Promise<Tab | null | undefined>

async function decideDocumentOpen(
  identity: DocumentSourceIdentity,
  documentName: string,
  findExisting: ExistingTabLookup,
  preparationKind: EditorPreparationKind,
  reuseCurrentTab = true
) {
  return fileOpenCoordinator.decide(async () => {
    const pending = await fileOpenCoordinator.findPending(identity)
    if (pending) {
      const previousTabId = activeTab.value?.id
      const tab = getTabForStore(pending.store)
      if (tab) switchTab(tab.id)
      return {
        kind: 'pending' as const,
        completion: pending.completion,
        store: pending.store,
        previousTabId,
        targetTabId: tab?.id
      }
    }

    const existing = await findExisting()
    if (existing) {
      const previousTabId = activeTab.value?.id
      switchTab(existing.id)
      if (identity.path && isFigArchiveName(identity.path)) {
        watchOpenedFigCover(identity.path, existing.store)
        refreshOpenedFigCover(identity.path, existing.store)
      }
      return {
        kind: 'existing' as const,
        previousTabId,
        targetTabId: existing.id,
        store: existing.store
      }
    }

    const previousTabId = activeTab.value?.id
    const opening: OpeningTab = reuseCurrentTab
      ? reusableTabStore()
      : { store: createTab().store, created: true, from: activeTab.value }
    const { store, created } = opening
    if (created && previousTabId) openingPreviousTabIds.set(store, previousTabId)
    store.state.documentName = documentName
    const load = store.preparationController.begin({
      kind: preparationKind,
      subject: documentName
    })

    const completion = createDeferred<undefined>()
    void completion.promise.catch(() => undefined)
    const pendingOpen = { completion: completion.promise, identity, store }
    fileOpenCoordinator.add(pendingOpen)
    return { kind: 'owner' as const, completion, pendingOpen, store, opening, load }
  })
}

type DocumentOpenDecision = Awaited<ReturnType<typeof decideDocumentOpen>>

function clearOpeningStorageBinding(decision: DocumentOpenDecision): void {
  if (
    decision.kind === 'owner' &&
    openingStorageBindings.get(decision.store)?.load === decision.load
  ) {
    openingStorageBindings.delete(decision.store)
  }
}

async function completeDocumentOpen(
  decision: DocumentOpenDecision,
  open: (store: EditorStore, load: DocumentLoadSession) => Promise<void>,
  failureCode: 'read-failed' | 'decode-failed' = 'decode-failed'
): Promise<EditorStore> {
  if (decision.kind === 'existing') return decision.store
  if (decision.kind === 'pending') {
    await decision.completion
    return decision.store
  }

  const { completion, pendingOpen, store, opening, load } = decision
  let succeeded = false
  try {
    await open(store, load)
    completion.resolve(undefined)
    succeeded = true
    return store
  } catch (error) {
    failPreparation(load, failureCode, error)
    completion.reject(error)
    await releaseOpeningTab(opening)
    throw error
  } finally {
    openingPreviousTabIds.delete(store)
    if (succeeded) load.complete()
    fileOpenCoordinator.remove(pendingOpen)
  }
}

export interface StorageDocumentOpenOptions extends Pick<StorageTransferOptions, 'signal'> {
  /** Let route-based workspaces mount the active editor before presentation is awaited. */
  onTabActivated?: () => void | Promise<void>
  reuseCurrentTab?: boolean
}

/** Identify a cloud tab while loading, before its document source can be committed. */
export function getOpeningStorageBinding(
  store: EditorStore
): Readonly<StorageDocumentBinding> | null {
  return openingStorageBindings.get(store)?.binding ?? null
}

/** Protect both committed and loading cloud documents using the provider's remote identity. */
export function isStorageDocumentOpen(binding: StorageDocumentBinding): boolean {
  const key = storageDocumentKey(binding)
  return tabsRef.value.some(({ store }) =>
    [store.getStorageBinding(), getOpeningStorageBinding(store)].some(
      (current) => current !== null && storageDocumentKey(current) === key
    )
  )
}

async function storageDocumentAdapter(
  documentId: string,
  location: StorageLocation,
  signal?: AbortSignal
) {
  const adapter =
    location.containerId === undefined
      ? createActiveStorageAdapter(location.providerId, storageProfileId(location))
      : await openStorageAdapter(location)
  const authority =
    location.authority ?? (await adapter.getAuthority?.({ signal: signal })) ?? undefined
  const binding = resolveStorageDocumentBinding({
    providerId: location.providerId,
    profileId: location.profileId,
    containerId: location.containerId,
    documentId: documentId,
    ...(authority ? { authority } : {})
  })
  return { adapter, binding }
}

export async function openStorageDocumentInNewTab(
  document: StorageDocument,
  bindingInput?: StorageLocation | StorageDocumentBindingInput,
  options: StorageDocumentOpenOptions = {}
): Promise<EditorStore> {
  options.signal?.throwIfAborted()
  await assertCloudStorageDurability()
  options.signal?.throwIfAborted()
  const providerId = bindingInput?.providerId ?? activeStorageProviderID.value
  const profileId = bindingInput?.profileId ?? readActiveStorageProfileID(providerId)
  return withStorageProfileMutationLease({ providerId, profileId }, async () => {
    const { adapter, binding } = await storageDocumentAdapter(
      document.id,
      { ...bindingInput, providerId, profileId },
      options.signal
    )
    const identity = storageOpenIdentity(binding)
    const decision = await decideDocumentOpen(
      identity,
      document.name,
      () => findStorageTab(binding),
      'storage-open',
      options.reuseCurrentTab
    )
    if (decision.kind === 'owner') {
      openingStorageBindings.set(decision.store, { binding, load: decision.load })
    }

    try {
      if (decision.kind !== 'owner') {
        options.signal?.throwIfAborted()
        await options.onTabActivated?.()
        options.signal?.throwIfAborted()
      }
      await completeDocumentOpen(
        decision,
        async (store, load) => {
          const cancelFromExternal = () => load.cancel('user')
          if (options.signal?.aborted) cancelFromExternal()
          else options.signal?.addEventListener('abort', cancelFromExternal, { once: true })
          try {
            load.signal.throwIfAborted()
            await options.onTabActivated?.()
            load.signal.throwIfAborted()
            load.update({ phase: 'reading', detail: document.name })
            const local = getLocalCanvasStore()
            let bytes = await readCachedStorageDocument(local, binding, document, load.signal)

            if (!bytes && document.revision === null && !(await local.getMeta(binding))?.hasFig) {
              await showImportedGraph(
                store,
                emptyDocumentGraph(document.kind ?? 'design'),
                () => store.setStorageDocumentSource(binding, document.name),
                load
              )
              return
            }
            if (!bytes) {
              const currentAuthority =
                (await adapter.getAuthority?.({ signal: load.signal })) ?? null
              if (!storageDocumentAuthorityMatches(binding.authority, currentAuthority)) {
                throw new Error('Storage authorization changed while opening the document')
              }
              const downloaded = await adapter.getDocument(document.id, {
                signal: load.signal,
                onProgress: (progress) =>
                  load.update({
                    phase: 'reading',
                    detail: document.name,
                    completed: progress.transferredBytes,
                    total: progress.totalBytes,
                    unit: 'bytes'
                  }),
                ...(binding.authority ? { expectedAuthority: binding.authority } : {})
              })
              load.signal.throwIfAborted()
              bytes = downloaded.bytes
              await seedStorageCanvasFromRemote({
                providerId: binding.providerId,
                profileId: binding.profileId,
                containerId: binding.containerId,
                ...(binding.authority ? { authority: binding.authority } : {}),
                canvasId: document.id,
                name: downloaded.metadata.name,
                updatedAt: downloaded.metadata.updatedAt,
                figBytes: bytes,
                remoteRevision: downloaded.remoteRevision
              })
            }

            load.signal.throwIfAborted()
            load.update({ phase: 'decoding', detail: document.name })
            let initialBytes: Uint8Array | null = bytes
            const imported = await readFigSource(
              {
                size: bytes.byteLength,
                async read() {
                  if (initialBytes) {
                    const current = initialBytes
                    initialBytes = null
                    return current
                  }
                  const cached = await local.readFig(binding)
                  if (!cached) {
                    throw new Error('Cached .fig data is unavailable for parser recovery')
                  }
                  return cached
                }
              },
              {
                populate: 'first-page',
                signal: load.signal,
                onPages: (pages) => showFigPageManifest(store, pages)
              }
            )
            const prepared = await prepareOwnedFigGraphForTab(store, imported, load.signal)
            await showImportedGraph(
              store,
              prepared,
              () => store.setStorageDocumentSource(binding, document.name),
              load
            )
          } finally {
            options.signal?.removeEventListener('abort', cancelFromExternal)
          }
        },
        'read-failed'
      )
    } catch (error) {
      if (
        decision.kind !== 'owner' &&
        activeTab.value?.id === decision.targetTabId &&
        decision.previousTabId &&
        getTabById(decision.previousTabId)
      ) {
        switchTab(decision.previousTabId)
      }
      if (decision.kind === 'owner' && !decision.load.signal.aborted) {
        const diagnostic = describeDiagnosticError(error)
        recordStorageFailure({ operation: 'download', ...diagnostic })
        toast.error(
          notificationMessages.get().openFileFailed({
            name: document.name,
            error: errorMessage(error)
          })
        )
      }
      throw error
    } finally {
      clearOpeningStorageBinding(decision)
    }
    rememberRecentStorageDocument(binding, document.name)
    return decision.store
  })
}

export async function openFileInNewTab(
  file: OpenFileSource,
  options: OpenInTabOptions = {}
): Promise<EditorStore> {
  const { handle, path, webPage, signal } = options
  signal?.throwIfAborted()
  const isDOM = webPage !== undefined || isDOMImportFile(file)
  const identity: DocumentSourceIdentity = {
    handle: handle ?? null,
    path: path ?? null
  }
  const decision = await decideDocumentOpen(
    identity,
    webPage?.title ?? file.name.replace(/\.[^.]+$/i, ''),
    () => findTabByFileIdentity(tabsRef.value, identity),
    isDOM ? 'dom-import' : 'document-open'
  )

  return completeDocumentOpen(decision, async (store, load) => {
    const cancel = () => load.cancel('user')
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      if (signal?.aborted) cancel()
      load.signal.throwIfAborted()
      if (isDOM) {
        await openDOMSource(store, file, options, load)
        return
      }

      await nextShownFrame({ signal: load.signal })
      load.signal.throwIfAborted()
      load.update({ phase: 'reading', detail: file.name })
      const isFig = isFigArchiveName(file.name)
      let imported: SceneGraph
      let sourceFormat: string
      if (isFig) {
        load.update({ phase: 'decoding', detail: file.name })
        imported = await readFigForTab(file, store, load)
        sourceFormat = 'fig'
      } else {
        const result = await io.readDocument(
          {
            name: file.name,
            mimeType: file.type || undefined,
            data: await readDeferredFile(file, load.signal),
            readAsset: documentAssetReader(path)
          },
          { icons: appIcons }
        )
        imported = result.graph
        sourceFormat = result.sourceFormat
        const firstPageId = imported.getPages()[0]?.id
        if (firstPageId) computeAllLayouts(imported, firstPageId)
      }

      await showImportedGraph(
        store,
        imported,
        () => {
          store.setDocumentSource(file.name, sourceFormat, handle, path)
          if (isFig && path) watchOpenedFigCover(path, store)
        },
        load
      )
      if (isFig && path) refreshOpenedFigCover(path, store)
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  })
}

export function useTabsStore() {
  return {
    tabs: allTabs,
    activeTabId,
    createHomeTab,
    createTab,
    switchTab,
    closeTab,
    getActiveTabId,
    getTabById,
    getTabForStore,
    getTabsSnapshot,
    openFileInNewTab,
    openStorageDocumentInNewTab,
    listRecoverySnapshots,
    restoreRecoverySnapshot,
    discardRecoverySnapshot,
    prepareForReload,
    getActiveStore,
    tabCount
  }
}
