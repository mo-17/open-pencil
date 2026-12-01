import { createEventHook } from '@vueuse/core'

import type { Editor, EditorState } from '@open-pencil/core'
import {
  exportFigFile,
  exportFigFileStream,
  madeDuplicateResourcesLocal
} from '@open-pencil/core/io/formats/fig'
import { createDeferred } from '@open-pencil/std/async'

import { createAutosave } from '@/app/document/autosave'
import { createDocumentChanges } from '@/app/document/io/changes'
import {
  documentFileName,
  documentNameFromFigPath,
  downloadNameFromPath,
  figDownloadName,
  isFigArchiveName
} from '@/app/document/io/names'
import { createSaveActions } from '@/app/document/io/save/actions'
import { createDocumentSourceState } from '@/app/document/io/source/state'
import type { DocumentKeeper, DocumentSourceAccess } from '@/app/document/io/types'
import type { DocumentWriteOptions } from '@/app/document/io/write'
import { createDocumentRecovery } from '@/app/document/recovery'
import { createRecoveryCover } from '@/app/document/recovery/cover'
import { recoveryEnabled } from '@/app/document/recovery/preferences'
import { storageLocationOf } from '@/app/integrations/storage/location'
import { readActiveStorageProfileID } from '@/app/integrations/storage/preferences'
import { readStoredStorageAuthority } from '@/app/integrations/storage/runtime'
import {
  resolveStorageDocumentBinding,
  type StorageDocumentBindingInput,
  type StorageLocation
} from '@/app/integrations/storage/types'
import { cacheRecentFileCover, drawHomeCardCover } from '@/app/recent-files'
import { createCanvasId } from '@/app/storage/id'
import { isTauri } from '@/app/tauri/env'

type DocumentSourceState = EditorState & {
  documentName: string
  autosaveEnabled: boolean
  roomKeepsEdits: boolean
}

export { createDocumentSourceState }

type DocumentSourceOptions = DocumentSourceAccess & {
  editor: Editor
  state: DocumentSourceState
  stopWatchingFile: () => void
  startWatchingFile: () => Promise<void>
  getRenderer: () => Editor['renderer']
}

export function createDocumentSourceActions({
  editor,
  state,
  stopWatchingFile,
  startWatchingFile,
  getFileHandle,
  setFileHandle,
  getFilePath,
  setFilePath,
  getDownloadName,
  setDownloadName,
  getStorageBinding,
  setStorageBinding,
  getDocumentKeeper,
  setDocumentKeeper,
  hasWritableSource,
  setSourceIdentity,
  getSourceRevision,
  markSourceChanged,
  getSavedVersion,
  setSavedVersion,
  setLastWriteTime,
  getRenderer
}: DocumentSourceOptions) {
  const changes = createDocumentChanges(editor)

  /** Runs a save, marking the revision it started from saved if it succeeds, releasing it if not. */
  async function saveAndTrack(save: () => Promise<boolean>) {
    const revision = changes.capture()
    let saved = false
    try {
      saved = await save()
    } finally {
      if (saved) changes.markSaved(revision)
      else changes.release(revision)
    }
    return saved
  }

  async function buildFigStream(documentName = state.documentName, withoutComments = false) {
    const graph = editor.graph
    await editor.settleShaderFrames({ nodeIds: graph.getPages().map((page) => page.id) })
    if (graph !== editor.graph) throw new Error('Document changed while preparing Shader frames')
    const sceneVersion = changes.capture()
    return {
      stream: await exportFigFileStream(graph, {
        renderer: getRenderer() ?? undefined,
        pageId: state.currentPageId,
        profile: 'roundtrip',
        documentName,
        withoutComments
      }),
      sceneVersion
    }
  }

  /**
   * A write changes the file's time, which keys its Home preview, so the sharp cover is drawn
   * again for it; without it Home falls back to the small cover inside the file. An edit made
   * while `version` was being written is not in the file, so the cover is left to the next save.
   */
  function recacheRecentCover(version: number) {
    const path = getFilePath()
    const renderer = getRenderer()
    if (!path || !renderer || !isFigArchiveName(path)) return
    if (changes.capture() !== version) return
    void cacheRecentFileCover(path, editor.graph, renderer).catch((error: unknown) => {
      console.warn('[Recent files] Could not cache the preview after saving', error)
    })
  }

  async function buildFigFileSnapshot() {
    const built = await buildFigStream()
    return {
      data: new Uint8Array(await new Response(built.stream).arrayBuffer()),
      sceneVersion: built.sceneVersion
    }
  }

  function buildRecoveryFigFile() {
    return exportFigFile(editor.graph, {
      pageId: state.currentPageId,
      documentName: state.documentName
    })
  }

  const recovery = createDocumentRecovery({
    state,
    version: changes.capture,
    isEnabled: () => recoveryEnabled.value,
    buildFigFile: buildRecoveryFigFile,
    buildCover: createRecoveryCover(editor, () => {
      const renderer = getRenderer()
      return renderer ? drawHomeCardCover(editor.graph, renderer) : null
    }),
    autosaves: () => hasWritableSource() && state.autosaveEnabled
  })

  const { saveFigFile, saveFigFileAs, getSaveStatus, disposeSaveActions } = createSaveActions({
    state,
    buildFigStream,
    getFilePath,
    setFilePath,
    getFileHandle,
    setFileHandle,
    getDownloadName,
    setDownloadName,
    getStorageBinding,
    setStorageBinding,
    getDocumentKeeper,
    setDocumentKeeper,
    hasWritableSource,
    setSourceIdentity,
    getSourceRevision,
    markSourceChanged,
    setSavedVersion,
    setLastWriteTime,
    buildCover: (draw) => {
      const renderer = getRenderer()
      return renderer ? draw(editor.graph, renderer, state.currentPageId) : null
    },
    startWatchingFile: () => {
      void startWatchingFile()
    },
    onWriteSuccess: (version) => {
      recacheRecentCover(version)
      return recovery.markProtectedVersion(version)
    },
    onDownloadSuccess: (version) => recovery.markProtectedVersion(version)
  })

  const autosaveFailed = createEventHook<unknown>()
  const autosave = createAutosave({
    state,
    version: changes.capture,
    getSavedVersion,
    hasWritableSource,
    saveCurrentDocument: async () => {
      await saveAndTrack(saveFigFile)
    },
    onFailed: (error) => void autosaveFailed.trigger(error)
  })

  function markDocumentSaved() {
    changes.markSaved()
    setSavedVersion(changes.capture())
  }

  /**
   * Marks a document just opened as saved, unless opening repaired it, as a file OpenPencil 0.17
   * saved with a library resource pasted twice: that repair is a change the file does not have
   * yet, which an autosave or the next save writes. Remove the repair check in 0.19.
   */
  function markDocumentOpened() {
    markDocumentSaved()
    if (madeDuplicateResourcesLocal(editor.graph)) changes.markChanged()
  }

  // Only names the person gives; a save's provisional name and the room's own are no rename.
  const renamed = createEventHook<string>()

  function renameDocument(name: string) {
    const trimmed = name.trim()
    if (state.hostRestrictions.readOnly || !trimmed || trimmed === state.documentName) return
    state.documentName = trimmed
    // Storage keeps the name with the document; a file's name is its path, which saving leaves as is.
    if (getStorageBinding()) changes.markChanged()
    void renamed.trigger(trimmed)
  }

  function setDocumentSource(
    fileName: string,
    sourceFormat: string,
    handle?: FileSystemFileHandle,
    path?: string
  ) {
    stopWatchingFile()
    setStorageBinding(null)
    setDocumentKeeper(null)
    const isFig = sourceFormat === 'fig'
    setFileHandle(isFig ? (handle ?? null) : null)
    setFilePath(isFig ? (path ?? null) : null)
    setDownloadName(figDownloadName(fileName, sourceFormat))
    setSourceIdentity({ handle: handle ?? null, path: path ?? null })
    markSourceChanged()
    setLastWriteTime(0)
    markDocumentOpened()
    void recovery.markProtectedVersion(changes.capture(), true)
    if (isFig && (handle || path)) void startWatchingFile()
  }

  function setStorageDocumentSource(binding: StorageDocumentBindingInput, documentName: string) {
    stopWatchingFile()
    setFileHandle(null)
    setFilePath(null)
    setDownloadName(documentFileName(documentName, state.documentKind))
    setSourceIdentity({ handle: null, path: null })
    setDocumentKeeper(null)
    setStorageBinding(resolveStorageDocumentBinding(binding))
    state.documentName = documentName
    state.autosaveEnabled = true
    markSourceChanged()
    setLastWriteTime(0)
    markDocumentOpened()
    void recovery.markProtectedVersion(changes.capture(), true)
  }

  /**
   * Saves the open document through `keeper`, such as the page the app is framed in, from now on.
   * It stays named as it was opened, and counts as saved.
   */
  function setKeptDocumentSource(keeper: DocumentKeeper) {
    stopWatchingFile()
    setFileHandle(null)
    setFilePath(null)
    setStorageBinding(null)
    setSourceIdentity({ handle: null, path: null })
    setDocumentKeeper(keeper)
    markSourceChanged()
    setLastWriteTime(0)
    markDocumentSaved()
    void recovery.markProtectedVersion(changes.capture(), true)
  }

  function setPlannedFilePath(path: string) {
    stopWatchingFile()
    setStorageBinding(null)
    setDocumentKeeper(null)
    setFileHandle(null)
    setFilePath(path)
    const downloadName = downloadNameFromPath(path)
    setDownloadName(downloadName)
    state.documentName = documentNameFromFigPath(downloadName)
    markSourceChanged()
    setLastWriteTime(0)
  }

  let retargeting: Promise<number | null> | null = null

  /** Where the document saves now, compared by identity to see whether anything moved it. */
  function currentTarget() {
    return {
      filePath: getFilePath(),
      fileHandle: getFileHandle(),
      storageBinding: getStorageBinding(),
      keeper: getDocumentKeeper(),
      downloadName: getDownloadName()
    }
  }

  /**
   * Save to a new target; when the write fails, the document keeps the source it had. A second
   * retarget while one is in flight is refused, and a failure restores nothing once the document
   * has moved on from the planned target, such as to a file Save As chose meanwhile, so a failure
   * never restores over another save's target.
   */
  async function saveToNewTarget(planTarget: () => void): Promise<boolean> {
    if (retargeting) return false
    const previous = { ...currentTarget(), documentName: state.documentName }
    planTarget()
    markSourceChanged()
    const plannedRevision = getSourceRevision()
    const planned = currentTarget()
    const plannedName = state.documentName
    const settled = createDeferred<number | null>()
    retargeting = settled.promise
    const restore = (): number | null => {
      const now = currentTarget()
      const moved =
        now.filePath !== planned.filePath ||
        now.fileHandle !== planned.fileHandle ||
        now.storageBinding !== planned.storageBinding ||
        now.keeper !== planned.keeper ||
        now.downloadName !== planned.downloadName
      if (moved || getSourceRevision() !== plannedRevision) return null
      setStorageBinding(previous.storageBinding)
      setDocumentKeeper(previous.keeper)
      setFileHandle(previous.fileHandle)
      setFilePath(previous.filePath)
      setDownloadName(previous.downloadName)
      // A rename made while the save waited stays.
      if (state.documentName === plannedName) state.documentName = previous.documentName
      setSourceIdentity({ handle: previous.fileHandle, path: previous.filePath })
      markSourceChanged()
      if (previous.filePath || previous.fileHandle) void startWatchingFile()
      return getSourceRevision()
    }
    let settledRevision: number | null = null
    try {
      const saved = await saveAndTrack(saveFigFile)
      settledRevision = saved ? plannedRevision : restore()
      return saved
    } catch (error) {
      settledRevision = restore()
      throw error
    } finally {
      retargeting = null
      settled.resolve(settledRevision)
    }
  }

  async function saveAs(): Promise<boolean> {
    if (retargeting) {
      const revision = await retargeting
      if (revision === null || revision !== getSourceRevision()) return false
    }
    return saveAndTrack(saveFigFileAs)
  }

  async function saveFigFileToPath(path: string): Promise<boolean> {
    if (!isTauri()) return false
    const saved = await saveToNewTarget(() => setPlannedFilePath(path))
    if (saved) void startWatchingFile()
    return saved
  }

  /**
   * Hand the document to `write`, such as an MCP server saving it to a path a browser cannot
   * reach, and count it saved as a download is. Where the document saves next does not change.
   */
  async function saveFigFileCopy(write: (data: Uint8Array) => Promise<void>): Promise<boolean> {
    const { data, sceneVersion: version } = await buildFigFileSnapshot()
    await write(data)
    await recovery.markProtectedVersion(version)
    return true
  }

  /** Upload the document to storage as a new stored document and keep editing it there. */
  async function saveFigFileToStorage(location: StorageLocation): Promise<boolean> {
    const profileId = location.profileId ?? readActiveStorageProfileID(location.providerId)
    const authority =
      location.authority ?? (await readStoredStorageAuthority(location.providerId, profileId))
    const saved = await saveToNewTarget(() => {
      stopWatchingFile()
      setFileHandle(null)
      setFilePath(null)
      setDocumentKeeper(null)
      setDownloadName(documentFileName(state.documentName, state.documentKind))
      setStorageBinding({
        ...storageLocationOf(location),
        profileId,
        documentId: createCanvasId(),
        ...(authority ? { authority } : {})
      })
    })
    if (saved) {
      setSourceIdentity({ handle: null, path: null })
      state.autosaveEnabled = true
    }
    return saved
  }

  function startWatchingCurrentFile() {
    void startWatchingFile()
  }

  function disposeDocumentIO() {
    disposeSaveActions()
    changes.dispose()
    stopWatchingFile()
    autosave.disposeAutosave()
    recovery.disposeRecovery()
  }

  return {
    buildFigFileSnapshot,
    renameDocument,
    onDocumentRenamed: renamed.on,
    onAutosaveFailed: autosaveFailed.on,
    setDocumentSource,
    setStorageDocumentSource,
    setPlannedFilePath,
    saveFigFileToPath,
    saveFigFileCopy: (write: (data: Uint8Array) => Promise<void>) =>
      saveAndTrack(() => saveFigFileCopy(write)),
    saveFigFileToStorage,
    setKeptDocumentSource,
    startWatchingCurrentFile,
    disposeDocumentIO,
    saveFigFile: (options?: DocumentWriteOptions) => saveAndTrack(() => saveFigFile(options)),
    saveFigFileAs: saveAs,
    hasUnsavedChanges: changes.hasUnsavedChanges,
    markDocumentSaved,
    markDocumentChanged: changes.markChanged,
    adoptChanges: changes.adopt,
    getStorageBinding,
    getSaveStatus,
    getRecoveryStatus: () => recovery.getRecoveryStatus(),
    getRecoveryId: () => recovery.getRecoveryId(),
    adoptRecoverySnapshot: (id: string, _version?: number, updatedAt?: string) => {
      changes.markChanged()
      return recovery.adoptRecoverySnapshot(id, changes.capture(), updatedAt)
    },
    persistRecoveryNow: () => recovery.persistNow(),
    discardRecovery: () => recovery.discardRecovery()
  }
}
