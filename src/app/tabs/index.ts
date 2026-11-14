import { createEventHook, promiseTimeout } from '@vueuse/core'
import { computed, shallowRef, triggerRef } from 'vue'

import { createDocumentGraph } from '@open-pencil/core'
import { BUILTIN_IO_FORMATS, IORegistry } from '@open-pencil/core/io'
import {
  figThumbnailPageId,
  populateFigPage,
  readFigSource
} from '@open-pencil/core/io/formats/fig'
import { computeAllLayouts } from '@open-pencil/core/layout'
import { prepareGraphFonts } from '@open-pencil/core/text'
import { type DocumentKind, type SceneGraph } from '@open-pencil/scene-graph'
import { nextShownFrame } from '@open-pencil/vue/shared/frame'

import { setOpenPencilStore } from '@/app/browser-bridge'
import { describeDiagnosticError, recordStorageFailure } from '@/app/diagnostics'
import { confirmAllDocuments } from '@/app/document/close/all'
import { confirmDocumentClose, holdsUnkeptEdits } from '@/app/document/close/controller'
import { requestDocumentClose } from '@/app/document/close/prompt'
import { documentAssetReader } from '@/app/document/io/assets'
import { readFigDocument, showFigPageManifest } from '@/app/document/io/fig'
import { applyImportedDocument } from '@/app/document/io/imported-document'
import { isFigArchiveName } from '@/app/document/io/names'
import type { DocumentSourceIdentity } from '@/app/document/io/types'
import { getRecoveryStore, type RecoverySnapshotMeta } from '@/app/document/recovery'
import { recoverySessionId } from '@/app/document/recovery/session'
import { setActiveEditorStore } from '@/app/editor/active-store'
import { loadFont } from '@/app/editor/fonts'
import { appIcons } from '@/app/editor/icons/provider'
import {
  type EditorPreparationHandle as DocumentLoadSession,
  type EditorPreparationKind
} from '@/app/editor/preparation/types'
import { createEditorStore, type EditorStore } from '@/app/editor/session'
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
import {
  cacheRecentFileCover,
  loadCachedRecentFileThumbnail,
  rememberDocumentView,
  rememberedDocumentView,
  rememberRecentStorageDocument
} from '@/app/recent-files'
import { createDeferred } from '@/app/runtime/deferred'
import { resolvedAppTheme } from '@/app/shell/theme'
import { toast } from '@/app/shell/ui'
import { assertCloudStorageDurability } from '@/app/storage/durability'
import { getLocalCanvasStore } from '@/app/storage/local-store'
import { withStorageProfileMutationLease } from '@/app/storage/mutation-drain'
import { seedStorageCanvasFromRemote } from '@/app/storage/sync/persist'
import { createFileOpenCoordinator } from '@/app/tabs/open/coordinator'
import {
  exactArrayBuffer,
  isDeferredOpenFile,
  type OpenFileSource
} from '@/app/tabs/open/file-source'
import { findTabByFileIdentity } from '@/app/tabs/open/identity'
import { readCachedStorageDocument } from '@/app/tabs/open/storage'

/**
 * Home, pinned first; a New file tab, which offers what to create and the recent files, as
 * Figma's ⌘T and + do, and becomes the document picked there; or a document.
 */
export type TabKind = 'home' | 'new-file' | 'document'

export interface Tab {
  id: string
  store: EditorStore
  kind: TabKind
}

const io = new IORegistry(BUILTIN_IO_FORMATS)
const fileOpenCoordinator = createFileOpenCoordinator()
const coverThumbnailListeners = new WeakMap<EditorStore, () => void>()
const openingPreviousTabIds = new WeakMap<EditorStore, string>()
const openingStorageBindings = new WeakMap<
  EditorStore,
  Readonly<{ binding: Readonly<StorageDocumentBinding>; load: DocumentLoadSession }>
>()
const closingStores = new WeakSet<EditorStore>()

let nextTabId = 1

function generateTabId(): string {
  return `tab-${nextTabId++}`
}

const tabsRef = shallowRef<Tab[]>([])
const activeTabId = shallowRef('')

export const activeTab = computed(() => tabsRef.value.find((t) => t.id === activeTabId.value))

/** Whether the tab in front holds a document: Home and a New file tab have none to save. */
export function showsDocument(): boolean {
  return activeTab.value?.kind === 'document'
}

export const allTabs = computed(() =>
  tabsRef.value.map((t) => ({
    id: t.id,
    name: t.store.state.documentName,
    isHome: t.kind === 'home',
    isNewFile: t.kind === 'new-file',
    isDirty: t.kind === 'document' && holdsUnkeptEdits(t.store),
    // What kind of file the tab holds, for its icon, as Home marks its files.
    fileKind: t.kind === 'document' ? t.store.state.documentKind : undefined,
    isPreparing: t.store.state.preparation !== null,
    preparationProgress: t.store.state.preparation?.progress ?? null,
    isActive: t.id === activeTabId.value
  }))
)

export function getActiveStore(): EditorStore {
  const tab = tabsRef.value.find((t) => t.id === activeTabId.value)
  if (!tab) throw new Error('No active tab')
  return tab.store
}

export function getActiveTabId(): string {
  return activeTabId.value
}

export function getTabById(tabId: string): Tab | undefined {
  return tabsRef.value.find((tab) => tab.id === tabId)
}

export function getTabForStore(store: EditorStore): Tab | undefined {
  return tabsRef.value.find((tab) => tab.store === store)
}

export function getTabsSnapshot(): Tab[] {
  return [...tabsRef.value]
}

export function createTab(store?: EditorStore, initialGraph?: SceneGraph): Tab {
  const s = store ?? createEditorStore(initialGraph)
  const tab: Tab = { id: generateTabId(), store: s, kind: 'document' }
  tabsRef.value = [...tabsRef.value, tab]
  activateTab(tab)
  return tab
}

/**
 * Opens an empty document of this kind: a design or a board. Picked in a New file tab, it takes
 * that tab's place; otherwise it gets a tab of its own.
 */
export function createDocumentTab(kind: DocumentKind): Tab {
  const picker = activeTab.value?.kind === 'new-file' ? activeTab.value : undefined
  const tab = createTab(undefined, createDocumentGraph(kind, resolvedAppTheme.value))
  if (picker) {
    const rest = tabsRef.value.filter((entry) => entry !== tab)
    tabsRef.value = rest.map((entry) => (entry === picker ? tab : entry))
    disposeTabStore(picker.store)
  }
  return tab
}

/** Opens a New file tab, as Figma's + and ⌘T do. */
export function openNewFileTab(): Tab {
  const tab: Tab = { id: generateTabId(), store: createEditorStore(), kind: 'new-file' }
  tabsRef.value = [...tabsRef.value, tab]
  activateTab(tab)
  return tab
}

/**
 * Shows Home, the one tab pinned first that never closes and never turns into a design, as in
 * Figma's desktop app; it is made the first time it is asked for.
 */
export function createHomeTab(): Tab {
  const existing = tabsRef.value.find((tab) => tab.kind === 'home')
  if (existing) {
    activateTab(existing)
    return existing
  }
  const tab: Tab = { id: generateTabId(), store: createEditorStore(), kind: 'home' }
  tabsRef.value = [tab, ...tabsRef.value]
  activateTab(tab)
  return tab
}

export function showNewTab(): void {
  createHomeTab()
}

/** `tabs` with Home first: as they are when it is, with their Home moved there, or `home()` added. */
export function withHomePinned(tabs: readonly Tab[], home: () => Tab): readonly Tab[] {
  if (tabs[0]?.kind === 'home') return tabs
  const existing = tabs.find((tab) => tab.kind === 'home')
  return existing ? [existing, ...tabs.filter((tab) => tab !== existing)] : [home(), ...tabs]
}

/** Pins Home first when it is missing, leaving the tab in front where it is. */
export function ensureHomeTab(): void {
  const pinned = withHomePinned(tabsRef.value, () => ({
    id: generateTabId(),
    store: createEditorStore(),
    kind: 'home'
  }))
  if (pinned !== tabsRef.value) tabsRef.value = [...pinned]
}

function activateTab(tab: Tab) {
  const previous = tabsRef.value.find((candidate) => candidate.id === activeTabId.value)
  previous?.store.setSnapGuides([])
  previous?.store.setLayoutInsertIndicator(null)
  previous?.store.setDropTarget(null)
  activeTabId.value = tab.id
  setActiveEditorStore(tab.store)
  triggerRef(tabsRef)
  setOpenPencilStore(tab.store)
}

/** Activates the tab. False when no tab carries that id, so callers can tell a no-op apart. */
export function switchTab(tabId: string): boolean {
  const tab = tabsRef.value.find((t) => t.id === tabId)
  if (!tab) return false
  activateTab(tab)
  return true
}

/**
 * Activates the tab `step` places from the one in front, wrapping around the ends, as Figma's
 * ⌃Tab and ⌃⇧Tab do; Home counts, so the tab after the last is Home.
 */
export function switchAdjacentTab(step: 1 | -1): void {
  const tabs = tabsRef.value
  if (tabs.length < 2) return
  const index = tabs.findIndex((tab) => tab.id === activeTabId.value)
  activateTab(tabs[(index + step + tabs.length) % tabs.length])
}

function disposeTabStore(store: EditorStore): void {
  coverThumbnailListeners.get(store)?.()
  coverThumbnailListeners.delete(store)
  store.preparationController.dispose()
  store.dispose()
}

/**
 * Close a tab, asking whether to save unsaved changes. Pass `unsaved` to decide without
 * asking, as automation must: nobody may be there to answer.
 */
export async function closeTab(tabId: string, unsaved?: 'save' | 'discard'): Promise<void> {
  const idx = tabsRef.value.findIndex((t) => t.id === tabId)
  if (idx === -1) return

  const closingTab = tabsRef.value[idx]
  if (closingTab.kind === 'new-file') {
    removeTab(closingTab)
    return
  }
  if (closingTab.kind === 'home') return
  if (closingStores.has(closingTab.store)) return
  closingStores.add(closingTab.store)
  // A clean loading tab needs no save decision. Invalidate its download before
  // awaiting recovery so late data cannot populate an editor being closed.
  const opening = openingStorageBindings.get(closingTab.store)
  if (opening && !closingTab.store.hasUnsavedChanges()) {
    opening.load.cancel('tab-closed')
    openingStorageBindings.delete(closingTab.store)
  }
  try {
    const choice = unsaved
      ? await confirmDocumentClose(closingTab.store, async () => unsaved)
      : await requestDocumentClose(closingTab.store, closingTab.store.state.documentName)
    if (choice === 'cancel') return
    if (choice === 'discard') await closingTab.store.discardRecovery()
    else await closingTab.store.persistRecoveryNow()
    if (!tabsRef.value.includes(closingTab)) return
    if (choice !== 'discard' && closingTab.store.hasUnsavedChanges()) return
    rememberDocumentView(closingTab.store)
    const previousTabId = openingPreviousTabIds.get(closingTab.store)
    openingPreviousTabIds.delete(closingTab.store)
    openingStorageBindings.delete(closingTab.store)
    coverThumbnailListeners.get(closingTab.store)?.()
    coverThumbnailListeners.delete(closingTab.store)
    closingTab.store.preparationController.dispose()
    closingTab.store.dispose()
    tabsRef.value = tabsRef.value.filter((t) => t.id !== tabId)

    if (tabsRef.value.length === 0) {
      createHomeTab()
      return
    }

    if (activeTabId.value === tabId) {
      const previous = previousTabId ? getTabById(previousTabId) : undefined
      const newIdx = Math.min(idx, tabsRef.value.length - 1)
      activateTab(previous ?? tabsRef.value[newIdx])
    }
  } finally {
    closingStores.delete(closingTab.store)
  }
}

function isDOMImportFile(file: OpenFileSource): boolean {
  return /\.(html?|xhtml)$/i.test(file.name)
}

/** Removes one tab without a save decision; its caller owns recovery cleanup. */
function removeTab(tab: Tab): void {
  const index = tabsRef.value.indexOf(tab)
  if (index === -1) return
  const wasActive = activeTabId.value === tab.id
  const previousId = openingPreviousTabIds.get(tab.store)
  openingPreviousTabIds.delete(tab.store)
  openingStorageBindings.get(tab.store)?.load.cancel('tab-closed')
  openingStorageBindings.delete(tab.store)
  disposeTabStore(tab.store)
  tabsRef.value = tabsRef.value.filter((entry) => entry !== tab)
  if (tabsRef.value.length === 0) {
    createHomeTab()
    return
  }
  if (wasActive)
    activateTab(
      (previousId && getTabById(previousId)) ||
        tabsRef.value[Math.min(index, tabsRef.value.length - 1)]
    )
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
  handle?: FileSystemFileHandle,
  path?: string,
  load?: DocumentLoadSession
): Promise<void> {
  load?.signal.throwIfAborted()
  const file = isDeferredOpenFile(source)
    ? new File([exactArrayBuffer(await source.read())], source.name, { type: source.type })
    : source
  load?.signal.throwIfAborted()
  await store.openDOMFile(file, { handle, path, preparation: load })
}

type OpeningTab = { store: EditorStore; created: boolean; from?: Tab }

function reusableTabStore(): OpeningTab {
  const current = activeTab.value
  if (
    current &&
    (closingStores.has(current.store) ||
      openingStorageBindings.has(current.store) ||
      current.store.state.preparation !== null ||
      current.store.getStorageBinding() !== null)
  ) {
    return { store: createTab().store, created: true, from: current }
  }

  const source = current?.store.getSourceIdentity()
  const isUntouched =
    current?.kind === 'document' &&
    current.store.state.documentName === 'Untitled' &&
    !current.store.undo.canUndo &&
    current.store.getStorageBinding() === null &&
    source?.path === null &&
    source.handle === null
  if (current && isUntouched) return { store: current.store, created: false, from: current }
  return { store: createTab().store, created: true, from: current }
}

/**
 * After a document failed to open, a tab opened for it closes and the tab in front before it, such
 * as Home, comes back; an empty design it reused stays. `keepRecovery` leaves the recovery copy,
 * as a failed restore must: that copy is the work being restored.
 */
async function releaseOpeningTab(
  opening: OpeningTab,
  { keepRecovery = false }: { keepRecovery?: boolean } = {}
): Promise<void> {
  if (!opening.created) return
  const tab = getTabForStore(opening.store)
  if (!tab) return
  // The tab goes even when the recovery copy stays behind, which the next start offers again;
  // the open's own error is the one to report.
  if (!keepRecovery) await discardFailedRecovery(tab.store)
  const wasActive = activeTabId.value === tab.id
  removeTab(tab)
  if (wasActive && opening.from && tabsRef.value.includes(opening.from)) activateTab(opening.from)
}

async function discardFailedRecovery(store: EditorStore): Promise<void> {
  await store.discardRecovery().catch((error: unknown) => {
    console.warn(
      '[Tabs] Failed to discard the recovery copy of a document that failed to open',
      error
    )
  })
}

async function prepareFigGraphForTab(
  imported: SceneGraph,
  signal?: AbortSignal
): Promise<SceneGraph> {
  const firstPageId = imported.getPages()[0]?.id
  // Each page is laid out once its text's fonts are prepared, never in a face it would lose.
  const layOut = async (pageId: string) => {
    await prepareGraphFonts(imported, [pageId], { loadFont, signal })
    imported.applyDerivedLayoutDuring(() => computeAllLayouts(imported, pageId))
  }
  if (firstPageId) await layOut(firstPageId)
  const thumbnailPageId = figThumbnailPageId(imported.getPages())
  if (thumbnailPageId && thumbnailPageId !== firstPageId) {
    populateFigPage(imported, thumbnailPageId)
    await layOut(thumbnailPageId)
  }
  return imported
}

async function prepareOwnedFigGraphForTab(
  store: EditorStore,
  imported: SceneGraph,
  signal?: AbortSignal
): Promise<SceneGraph> {
  try {
    signal?.throwIfAborted()
    return await prepareFigGraphForTab(imported, signal)
  } catch (error) {
    store.releaseGraphResources(imported)
    throw error
  }
}

async function readFigForTab(
  source: OpenFileSource,
  store: EditorStore,
  load?: DocumentLoadSession
): Promise<SceneGraph> {
  const imported = isDeferredOpenFile(source)
    ? await readFigSource(source, {
        populate: 'first-page',
        signal: load?.signal,
        onPages: (pages) => showFigPageManifest(store, pages)
      })
    : await readFigDocument(source, load?.signal)
  return prepareOwnedFigGraphForTab(store, imported, load?.signal)
}

const documentReplaced = createEventHook<EditorStore>()
export const onTabDocumentReplaced = documentReplaced.on

async function showImportedGraph(
  store: EditorStore,
  graph: SceneGraph,
  prepare?: () => void | Promise<void>,
  load?: DocumentLoadSession
): Promise<void> {
  let ownershipHandedOff = false
  try {
    load?.update({ phase: 'materializing', detail: store.state.documentName })
    ownershipHandedOff = true
    await applyImportedDocument(store, graph, load, undefined, false)
    void documentReplaced.trigger(store)
  } finally {
    if (!ownershipHandedOff) store.releaseGraphResources(graph)
  }
  load?.signal.throwIfAborted()
  await prepare?.()
  load?.signal.throwIfAborted()
  // A document opens where it was left; a new one on its first page, fitted.
  const remembered = rememberedDocumentView(store)
  const firstPageId = store.graph.getPages()[0]?.id ?? store.graph.rootId
  const pageId = remembered?.pageId ?? firstPageId
  load?.update({ phase: 'populating-page', detail: store.graph.getNode(pageId)?.name ?? null })
  // The view is placed before the first frame counts as shown, so the loader gives way to the
  // page drawn where it opens rather than one that then moves and fills in.
  await store.switchPage(pageId, {
    preparation: load,
    beforePresentation: async () => {
      if (remembered) {
        await nextShownFrame({ signal: load?.signal })
        store.centerOn(remembered.center.x, remembered.center.y, remembered.zoom)
      } else {
        await store.fitCurrentPageToViewport(load?.signal)
      }
    }
  })
  load?.signal.throwIfAborted()
}

async function cacheOpenedFigCover(path: string, store: EditorStore): Promise<void> {
  if (await loadCachedRecentFileThumbnail(path)) return
  // A document without a page has no cover, so it never waits for a renderer.
  if (!figThumbnailPageId(store.graph.getPages())) return
  for (let attempt = 0; attempt < 240 && !store.renderer; attempt++) {
    await promiseTimeout(250)
  }
  const renderer = store.renderer
  if (!renderer) {
    console.warn('[Recent files] Thumbnail skipped because the renderer was unavailable')
    return
  }
  if (!(await cacheRecentFileCover(path, store.graph, renderer))) {
    console.warn('[Recent files] Thumbnail skipped because its page was empty')
  }
}

function watchOpenedFigCover(path: string, store: EditorStore): void {
  coverThumbnailListeners.get(store)?.()
  const thumbnailPageId = figThumbnailPageId(store.graph.getPages())
  if (!thumbnailPageId) return
  coverThumbnailListeners.set(
    store,
    store.onEditorEvent('page:changed', (pageId) => {
      if (pageId !== thumbnailPageId) return
      void cacheOpenedFigCover(path, store).catch((error) => {
        console.warn('[Recent files] Failed to cache the thumbnail', error)
      })
    })
  )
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

function failPreparation(
  load: DocumentLoadSession,
  code: 'read-failed' | 'decode-failed',
  error: unknown
): void {
  if (load.signal.aborted) return
  load.fail({
    code,
    message: error instanceof Error ? error.message : String(error),
    retryable: true
  })
}

/** Reads the same guarded .fig import used by tabs for a detached version preview. */
export function readFigBytes(
  bytes: Uint8Array,
  name: string,
  signal?: AbortSignal
): Promise<SceneGraph> {
  return readFigDocument(
    new File([new Uint8Array(bytes).buffer], `${name}.fig`, { type: 'application/octet-stream' }),
    signal
  ).then(prepareFigGraphForTab)
}

export async function reloadStorageDocumentInTab(
  store: EditorStore,
  bytes?: Uint8Array
): Promise<void> {
  const binding = store.getStorageBinding()
  if (!binding) return
  const name = store.state.documentName
  const load = store.preparationController.begin({ kind: 'storage-open', subject: name })
  try {
    const content = bytes ?? (await getLocalCanvasStore().readFig(binding))
    if (!content) throw new Error('Local document missing')
    const graph = await readFigBytes(content, name, load.signal)
    await showImportedGraph(store, graph, () => store.setStorageDocumentSource(binding, name), load)
    load.complete()
  } catch (error) {
    failPreparation(load, 'read-failed', error)
    throw error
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
        void cacheOpenedFigCover(identity.path, existing.store).catch((error) => {
          console.warn('[Recent files] Failed to cache the Cover thumbnail', error)
        })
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
            error: error instanceof Error ? error.message : String(error)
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
  handle?: FileSystemFileHandle,
  path?: string
): Promise<EditorStore> {
  const identity: DocumentSourceIdentity = {
    handle: handle ?? null,
    path: path ?? null
  }
  const decision = await decideDocumentOpen(
    identity,
    file.name.replace(/\.[^.]+$/i, ''),
    () => findTabByFileIdentity(tabsRef.value, identity),
    isDOMImportFile(file) ? 'dom-import' : 'document-open'
  )

  return completeDocumentOpen(decision, async (store, load) => {
    if (isDOMImportFile(file)) {
      await openDOMSource(store, file, handle, path, load)
      return
    }

    await nextShownFrame({ signal: load?.signal })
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
    if (isFig && path) {
      void cacheOpenedFigCover(path, store).catch((error) => {
        console.warn('[Recent files] Failed to cache the thumbnail', error)
      })
    }
  })
}

/** Checkpoints are copies: never retarget or replace the user's current source document. */
export async function openCheckpointInNewTab(
  bytes: Uint8Array,
  documentName: string
): Promise<void> {
  const { store, id } = createTab()
  store.state.documentName = `${documentName} (checkpoint)`
  const load = store.preparationController.begin({
    kind: 'recovery-restore',
    subject: store.state.documentName
  })
  let succeeded = false
  try {
    const ownedBytes = bytes.slice()
    const file = new File([ownedBytes.buffer], `${documentName}.fig`, {
      type: 'application/octet-stream'
    })
    const graph = await readFigForTab(file, store, load)
    await showImportedGraph(store, graph, undefined, load)
    await store.persistRecoveryNow()
    succeeded = true
  } catch (error) {
    failPreparation(load, 'decode-failed', error)
    await closeTab(id, 'discard')
    throw error
  } finally {
    if (succeeded) load.complete()
  }
}

export async function listRecoverySnapshots(): Promise<RecoverySnapshotMeta[]> {
  return getRecoveryStore().list()
}

/** The recovery copies of the documents open in tabs, which belong to those tabs while open. */
export function openRecoveryIds(): Set<string> {
  return new Set(
    tabsRef.value.filter((tab) => tab.kind === 'document').map((tab) => tab.store.getRecoveryId())
  )
}

export async function discardRecoverySnapshot(id: string): Promise<void> {
  await getRecoveryStore().remove(id)
}

export async function restoreRecoverySnapshot(id: string): Promise<void> {
  const snapshot = await getRecoveryStore().read(id)
  if (!snapshot) throw new Error('Recovery snapshot is no longer available')

  const opening = reusableTabStore()
  const { store } = opening
  const load = store.preparationController.begin({
    kind: 'recovery-restore',
    subject: snapshot.documentName
  })
  let succeeded = false
  try {
    load.update({ phase: 'reading', detail: snapshot.documentName })
    const fileBytes = new Uint8Array(snapshot.figBytes)
    const file = new File([fileBytes.buffer], `${snapshot.documentName}.fig`, {
      type: 'application/octet-stream'
    })
    load.update({ phase: 'decoding', detail: snapshot.documentName })
    const imported = await readFigForTab(file, store, load)

    await showImportedGraph(
      store,
      imported,
      async () => {
        store.state.documentName = snapshot.documentName
        await store.adoptRecoverySnapshot(id, undefined, snapshot.updatedAt)
        await getRecoveryStore().claim(id, recoverySessionId)
      },
      load
    )
    succeeded = true
  } catch (error) {
    failPreparation(load, 'decode-failed', error)
    await releaseOpeningTab(opening, { keepRecovery: true })
    throw error
  } finally {
    if (succeeded) load.complete()
  }
}

function documentStores(): EditorStore[] {
  return tabsRef.value.filter((tab) => tab.kind === 'document').map((tab) => tab.store)
}

export async function prepareForClose(): Promise<boolean> {
  const closing = await confirmAllDocuments(documentStores)
  if (closing) documentStores().forEach(rememberDocumentView)
  return closing
}

export async function prepareForReload(): Promise<void> {
  documentStores().forEach(rememberDocumentView)
  await Promise.all(tabsRef.value.map((tab) => tab.store.persistRecoveryNow()))
}

export function tabCount(): number {
  return tabsRef.value.length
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
