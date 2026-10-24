import type { Editor, EditorState } from '@open-pencil/core'
import { IS_TAURI } from '@open-pencil/core/constants'
import { exportFigFile, exportFigFileWithOptions } from '@open-pencil/core/io/formats/fig'

import { createAutosave } from '@/app/document/autosave'
import { createDocumentChanges } from '@/app/document/io/changes'
import {
  documentNameFromFigPath,
  downloadNameFromPath,
  figDownloadName
} from '@/app/document/io/names'
import { createSaveActions } from '@/app/document/io/save/actions'
import { createDocumentSourceState } from '@/app/document/io/source/state'
import type { DocumentSourceAccess } from '@/app/document/io/types'
import type { DocumentWriteOptions } from '@/app/document/io/write'
import { createDocumentRecovery } from '@/app/document/recovery'
import { recoveryEnabled } from '@/app/document/recovery/preferences'
import { storageLocationOf } from '@/app/integrations/storage/location'
import { readActiveStorageProfileID } from '@/app/integrations/storage/preferences'
import { readStoredStorageAuthority } from '@/app/integrations/storage/runtime'
import {
  resolveStorageDocumentBinding,
  type StorageDocumentBindingInput,
  type StorageLocation
} from '@/app/integrations/storage/types'
import { createCanvasId } from '@/app/storage/id'

type DocumentSourceState = EditorState & {
  documentName: string
  autosaveEnabled: boolean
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

  async function saveAndTrack(save: () => Promise<boolean>) {
    const revision = changes.capture()
    const saved = await save()
    if (saved) changes.markSaved(revision)
    return saved
  }

  async function buildFigFile() {
    const graph = editor.graph
    await editor.settleShaderFrames({ nodeIds: graph.getPages().map((page) => page.id) })
    if (graph !== editor.graph) throw new Error('Document changed while preparing Shader frames')
    const sceneVersion = changes.capture()
    const data = await exportFigFileWithOptions(editor.graph, {
      renderer: getRenderer() ?? undefined,
      thumbnailPageId: state.currentPageId,
      profile: 'figma-compatible',
      documentName: state.documentName
    })
    return { data, sceneVersion }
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
    hasWritableSource
  })

  const { saveFigFile, saveFigFileAs, getSaveStatus, disposeSaveActions } = createSaveActions({
    state,
    buildFigFile,
    getFilePath,
    setFilePath,
    getFileHandle,
    setFileHandle,
    getDownloadName,
    setDownloadName,
    getStorageBinding,
    setStorageBinding,
    hasWritableSource,
    setSourceIdentity,
    getSourceRevision,
    markSourceChanged,
    setSavedVersion,
    setLastWriteTime,
    startWatchingFile: () => {
      void startWatchingFile()
    },
    onWriteSuccess: (version) => recovery.markProtectedVersion(version),
    onDownloadSuccess: (version) => recovery.markProtectedVersion(version)
  })

  const autosave = createAutosave({
    state,
    version: changes.capture,
    getSavedVersion,
    hasWritableSource,
    saveCurrentDocument: async () => {
      await saveAndTrack(saveFigFile)
    }
  })

  function setDocumentSource(
    fileName: string,
    sourceFormat: string,
    handle?: FileSystemFileHandle,
    path?: string
  ) {
    stopWatchingFile()
    setStorageBinding(null)
    const isFig = sourceFormat === 'fig'
    setFileHandle(isFig ? (handle ?? null) : null)
    setFilePath(isFig ? (path ?? null) : null)
    setDownloadName(figDownloadName(fileName, sourceFormat))
    setSourceIdentity({ handle: handle ?? null, path: path ?? null })
    markSourceChanged()
    setLastWriteTime(0)
    setSavedVersion(changes.capture())
    changes.markSaved()
    void recovery.markProtectedVersion(changes.capture(), true)
    if (isFig && (handle || path)) void startWatchingFile()
  }

  function setStorageDocumentSource(binding: StorageDocumentBindingInput, documentName: string) {
    stopWatchingFile()
    setFileHandle(null)
    setFilePath(null)
    setDownloadName(`${documentName}.fig`)
    setSourceIdentity({ handle: null, path: null })
    setStorageBinding(resolveStorageDocumentBinding(binding))
    state.documentName = documentName
    state.autosaveEnabled = true
    markSourceChanged()
    setLastWriteTime(0)
    setSavedVersion(changes.capture())
    changes.markSaved()
    void recovery.markProtectedVersion(changes.capture(), true)
  }

  function setPlannedFilePath(path: string) {
    stopWatchingFile()
    setStorageBinding(null)
    setFileHandle(null)
    setFilePath(path)
    const downloadName = downloadNameFromPath(path)
    setDownloadName(downloadName)
    state.documentName = documentNameFromFigPath(downloadName)
    markSourceChanged()
    setLastWriteTime(0)
  }

  let retargeting = false

  /**
   * Save to a new target; when the write fails, the document keeps the source it had. A second
   * retarget while one is in flight is refused, so a failure never restores another save's target.
   */
  async function saveToNewTarget(planTarget: () => void): Promise<boolean> {
    if (retargeting) return false
    retargeting = true
    const previous = {
      filePath: getFilePath(),
      fileHandle: getFileHandle(),
      storageBinding: getStorageBinding(),
      downloadName: getDownloadName(),
      documentName: state.documentName
    }
    const restore = () => {
      setStorageBinding(previous.storageBinding)
      setFileHandle(previous.fileHandle)
      setFilePath(previous.filePath)
      setDownloadName(previous.downloadName)
      state.documentName = previous.documentName
      setSourceIdentity({ handle: previous.fileHandle, path: previous.filePath })
      markSourceChanged()
      if (previous.filePath || previous.fileHandle) void startWatchingFile()
    }
    planTarget()
    markSourceChanged()
    try {
      const saved = await saveAndTrack(saveFigFile)
      if (!saved) restore()
      return saved
    } catch (error) {
      restore()
      throw error
    } finally {
      retargeting = false
    }
  }

  async function saveFigFileToPath(path: string): Promise<boolean> {
    if (!IS_TAURI) return false
    const saved = await saveToNewTarget(() => setPlannedFilePath(path))
    if (saved) void startWatchingFile()
    return saved
  }

  /**
   * Hand the document to `write`, such as an MCP server saving it to a path a browser cannot
   * reach, and count it saved as a download is. Where the document saves next does not change.
   */
  async function saveFigFileCopy(write: (data: Uint8Array) => Promise<void>): Promise<boolean> {
    const version = changes.capture()
    const built = await buildFigFile()
    await write(built.data)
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
      setDownloadName(`${state.documentName}.fig`)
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
    buildFigFileSnapshot: buildFigFile,
    setDocumentSource,
    setStorageDocumentSource,
    setPlannedFilePath,
    saveFigFileToPath,
    saveFigFileCopy: (write: (data: Uint8Array) => Promise<void>) =>
      saveAndTrack(() => saveFigFileCopy(write)),
    saveFigFileToStorage,
    startWatchingCurrentFile,
    disposeDocumentIO,
    saveFigFile: (options?: DocumentWriteOptions) => saveAndTrack(() => saveFigFile(options)),
    saveFigFileAs: () => saveAndTrack(saveFigFileAs),
    hasUnsavedChanges: changes.hasUnsavedChanges,
    markDocumentSaved() {
      setSavedVersion(changes.capture())
      changes.markSaved()
    },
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
