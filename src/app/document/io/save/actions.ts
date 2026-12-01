import { shallowRef } from 'vue'

import { messageStores } from '@open-pencil/vue/i18n'

import { downloadBlob } from '@/app/document/io/browser'
import { isFileWriteRefused, supportsFileSystemAccess } from '@/app/document/io/capability'
import { documentFileName, documentNameFromFigPath } from '@/app/document/io/names'
import { startSaveProgress } from '@/app/document/io/save/feedback'
import { chooseBrowserFigSaveHandle, chooseTauriFigSavePath } from '@/app/document/io/save/targets'
import type { NamedDocumentState } from '@/app/document/io/state'
import type { DocumentSourceAccess } from '@/app/document/io/types'
import {
  createDocumentWriter,
  type DocumentWriteOptions,
  type DocumentWriteTarget
} from '@/app/document/io/write'
import { storageCoverDrawer, storageKeepsComments } from '@/app/integrations/storage/providers'
import type { StorageCoverDrawer } from '@/app/integrations/storage/types'
import { rememberRecentFile } from '@/app/recent-files'
import { isTauri } from '@/app/tauri/env'

export type DocumentSaveStatus = Readonly<{
  phase: 'idle' | 'saving' | 'saved' | 'failed'
  destination: 'file' | 'local-cache' | 'download'
  updatedAt: string | null
}>

const INITIAL_SAVE_STATUS: DocumentSaveStatus = {
  phase: 'idle',
  destination: 'file',
  updatedAt: null
}

export type BuiltFigFile = Readonly<{
  data: Uint8Array
  sceneVersion: number
}>

type StreamedFigFile = Readonly<{
  stream: ReadableStream<Uint8Array>
  sceneVersion: number
}>

type SaveActionsOptions = Omit<DocumentSourceAccess, 'getSavedVersion' | 'hasWritableSource' | 'getDocumentKeeper' | 'setDocumentKeeper'> &
  Partial<Pick<DocumentSourceAccess, 'hasWritableSource' | 'getDocumentKeeper' | 'setDocumentKeeper'>> & {
    state: NamedDocumentState
    buildFigFile?: () => BuiltFigFile | Promise<BuiltFigFile>
    buildFigStream?: (
      documentName?: string,
      withoutComments?: boolean
    ) => StreamedFigFile | Promise<StreamedFigFile>
    startWatchingFile: () => void
    buildCover?: (draw: StorageCoverDrawer) => Uint8Array | null
    onWriteSuccess?: (version: number) => void | Promise<void>
    onDownloadSuccess?: (version: number) => void | Promise<void>
  }

export function createSaveActions({
  state,
  buildFigFile,
  buildFigStream,
  getFilePath,
  setFilePath,
  getFileHandle,
  setFileHandle,
  getDownloadName,
  setDownloadName,
  getStorageBinding,
  setStorageBinding,
  getDocumentKeeper = () => null,
  setDocumentKeeper = () => undefined,
  setSourceIdentity,
  getSourceRevision,
  markSourceChanged,
  setSavedVersion,
  setLastWriteTime,
  startWatchingFile,
  buildCover,
  onWriteSuccess,
  onDownloadSuccess
}: SaveActionsOptions) {
  const writeFile = createDocumentWriter()
  let saveQueue = Promise.resolve()
  let disposed = false
  let statusRevision = getSourceRevision()
  const status = shallowRef<DocumentSaveStatus>(INITIAL_SAVE_STATUS)

  async function buildArchive(
    documentName?: string,
    withoutComments = false
  ): Promise<StreamedFigFile> {
    if (buildFigStream) return buildFigStream(documentName, withoutComments)
    if (!buildFigFile) throw new Error('No FIG save exporter is available')
    const built = await buildFigFile()
    return {
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue(built.data)
          controller.close()
        }
      }),
      sceneVersion: built.sceneVersion
    }
  }

  async function discard(built: StreamedFigFile): Promise<false> {
    await built.stream.cancel().catch(() => undefined)
    return false
  }

  async function writeArchive(
    target: DocumentWriteTarget,
    stream: ReadableStream<Uint8Array>,
    options?: DocumentWriteOptions
  ): Promise<void> {
    const progress = startSaveProgress()
    try {
      const draw = target.kind === 'storage' ? storageCoverDrawer(target.binding.providerId) : undefined
      await writeFile(target, progress.track(stream), {
        ...options,
        coverBytes: draw ? (buildCover?.(draw) ?? null) : undefined
      })
    } finally {
      progress.end()
    }
  }

  async function downloadArchive(
    stream: ReadableStream<Uint8Array>,
    name: string,
    sourceRevision: number
  ): Promise<boolean> {
    const blob = await new Response(stream, {
      headers: { 'content-type': 'application/octet-stream' }
    }).blob()
    if (!sourceIsUnchanged(sourceRevision)) return false
    downloadBlob(blob, name, 'application/octet-stream')
    return true
  }

  function getSaveStatus(): DocumentSaveStatus {
    const current = status.value
    return statusRevision === getSourceRevision() ? current : INITIAL_SAVE_STATUS
  }

  function saved(destination: DocumentSaveStatus['destination']): void {
    statusRevision = getSourceRevision()
    status.value = { phase: 'saved', destination, updatedAt: new Date().toISOString() }
  }

  async function trackSave(revision: number, operation: () => Promise<boolean>): Promise<boolean> {
    if (!sourceIsUnchanged(revision)) return false
    const previous = getSaveStatus()
    statusRevision = revision
    status.value = { ...previous, phase: 'saving' }
    try {
      const result = await operation()
      if (!result && sourceIsUnchanged(revision)) status.value = previous
      return result && !disposed && statusRevision === getSourceRevision()
    } catch (error) {
      if (sourceIsUnchanged(revision)) status.value = { ...previous, phase: 'failed' }
      throw error
    }
  }

  function enqueueSave(operation: () => Promise<boolean>): Promise<boolean> {
    const result = saveQueue.then(operation, operation)
    saveQueue = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  function getCurrentWriteTarget(): DocumentWriteTarget | null {
    const binding = getStorageBinding()
    if (binding) {
      return {
        kind: 'storage',
        binding: { ...binding },
        documentName: state.documentName
      }
    }
    const keeper = getDocumentKeeper()
    if (keeper) {
      return { kind: 'keeper', keeper, fileName: getDownloadName() ?? documentFileName(state.documentName, state.documentKind) }
    }
    const path = getFilePath()
    if (path && isTauri()) return { kind: 'tauri-path', path }
    const handle = getFileHandle()
    return handle ? { kind: 'browser-handle', handle } : null
  }

  function isCurrentWriteTarget(target: DocumentWriteTarget): boolean {
    if (target.kind === 'storage') {
      const binding = getStorageBinding()
      return (
        binding?.providerId === target.binding.providerId &&
        binding.profileId === target.binding.profileId &&
        binding.containerId === target.binding.containerId &&
        binding.documentId === target.binding.documentId &&
        binding.authority?.accountId === target.binding.authority?.accountId &&
        binding.authority?.authorizationVersion === target.binding.authority?.authorizationVersion
      )
    }
    if (getStorageBinding()) return false
    const keeper = getDocumentKeeper()
    if (target.kind === 'keeper') return keeper === target.keeper
    if (keeper) return false
    return target.kind === 'tauri-path'
      ? getFilePath() === target.path
      : getFileHandle() === target.handle
  }

  function sourceIsUnchanged(revision: number, target?: DocumentWriteTarget): boolean {
    return (
      !disposed &&
      getSourceRevision() === revision &&
      (target === undefined || isCurrentWriteTarget(target))
    )
  }

  async function notifyWriteSuccess(version: number): Promise<void> {
    setSavedVersion(version)
    try {
      await onWriteSuccess?.(version)
    } catch (error) {
      console.warn('[Recovery] Cleanup after document write failed:', error)
    }
  }

  async function notifyDownloadSuccess(version: number): Promise<void> {
    try {
      await onDownloadSuccess?.(version)
    } catch (error) {
      console.warn('[Recovery] Cleanup after document download failed:', error)
    }
  }

  async function saveFigFileNow(sourceRevision: number, options?: DocumentWriteOptions) {
    if (!sourceIsUnchanged(sourceRevision)) return false
    const target = getCurrentWriteTarget()
    const downloadName = getDownloadName()
    if (target) {
      const built = await buildArchive(
        undefined,
        target.kind === 'storage' && storageKeepsComments(target.binding.providerId)
      )
      const { stream, sceneVersion } = built
      if (!sourceIsUnchanged(sourceRevision, target)) return discard(built)
      setLastWriteTime(Date.now())
      await writeArchive(target, stream, options)
      if (!sourceIsUnchanged(sourceRevision, target)) return false
      setLastWriteTime(Date.now())
      saved(target.kind === 'storage' ? 'local-cache' : 'file')
      await notifyWriteSuccess(sceneVersion)
      if (!sourceIsUnchanged(sourceRevision, target)) return false
      if (target.kind === 'tauri-path') {
        setSourceIdentity({ handle: null, path: target.path })
        startWatchingFile()
      } else if (target.kind === 'browser-handle') {
        setSourceIdentity({ handle: target.handle, path: null })
      }
    } else if (downloadName) {
      const built = await buildArchive()
      const { stream, sceneVersion } = built
      if (!sourceIsUnchanged(sourceRevision)) return discard(built)
      if (!(await downloadArchive(stream, downloadName, sourceRevision))) return false
      saved('download')
      await notifyDownloadSuccess(sceneVersion)
    } else {
      return saveFigFileAsNow(sourceRevision)
    }
    return true
  }

  async function saveFigFileAsNow(sourceRevision: number) {
    if (!sourceIsUnchanged(sourceRevision)) return false

    if (isTauri()) {
      const path = await chooseTauriFigSavePath(state.documentKind)
      if (!path || !sourceIsUnchanged(sourceRevision)) return false
      const built = await buildArchive(documentNameFromFigPath(path))
      if (!sourceIsUnchanged(sourceRevision)) return discard(built)
      await writeArchive({ kind: 'tauri-path', path }, built.stream)
      if (!sourceIsUnchanged(sourceRevision)) return false
      setStorageBinding(null)
      setDocumentKeeper(null)
      setFilePath(path)
      setFileHandle(null)
      state.documentName = documentNameFromFigPath(path)
      setSourceIdentity({ handle: null, path })
      rememberRecentFile(path, state.documentKind)
      markSourceChanged()
      setLastWriteTime(Date.now())
      saved('file')
      const savedSourceRevision = getSourceRevision()
      await notifyWriteSuccess(built.sceneVersion)
      if (!sourceIsUnchanged(savedSourceRevision)) return false
      startWatchingFile()
      return true
    }

    if (supportsFileSystemAccess()) return saveBrowserFigFileAs(sourceRevision)

    const filename = prompt(
      messageStores.files.get().saveAsPrompt,
      getDownloadName() ?? documentFileName(state.documentName || 'Untitled', state.documentKind)
    )
    if (!filename || !sourceIsUnchanged(sourceRevision)) return false
    const built = await buildArchive(documentNameFromFigPath(filename))
    if (!sourceIsUnchanged(sourceRevision)) return discard(built)
    return downloadAs(filename, built, sourceRevision)
  }

  async function saveBrowserFigFileAs(sourceRevision: number): Promise<boolean> {
    const handle = await chooseBrowserFigSaveHandle(state.documentKind)
    if (!handle || !sourceIsUnchanged(sourceRevision)) return false
    const documentName = documentNameFromFigPath(handle.name)
    const built = await buildArchive(documentName)
    if (!sourceIsUnchanged(sourceRevision)) return discard(built)
    try {
      await writeArchive({ kind: 'browser-handle', handle }, built.stream)
    } catch (error) {
      if (!isFileWriteRefused(error)) throw error
      if (!sourceIsUnchanged(sourceRevision)) return false
      return downloadAs(handle.name, await buildArchive(documentName), sourceRevision)
    }
    if (!sourceIsUnchanged(sourceRevision)) return false
    setStorageBinding(null)
    setDocumentKeeper(null)
    setFileHandle(handle)
    setFilePath(null)
    state.documentName = documentNameFromFigPath(handle.name)
    setSourceIdentity({ handle, path: null })
    markSourceChanged()
    setLastWriteTime(Date.now())
    saved('file')
    const savedSourceRevision = getSourceRevision()
    await notifyWriteSuccess(built.sceneVersion)
    if (!sourceIsUnchanged(savedSourceRevision)) return false
    startWatchingFile()
    return true
  }

  async function downloadAs(
    filename: string,
    built: StreamedFigFile,
    sourceRevision: number
  ): Promise<boolean> {
    if (!sourceIsUnchanged(sourceRevision)) return discard(built)
    if (!(await downloadArchive(built.stream, filename, sourceRevision))) return false
    return finishDownload(filename, built)
  }

  async function finishDownload(filename: string, built: StreamedFigFile): Promise<boolean> {
    setStorageBinding(null)
    setDocumentKeeper(null)
    setFileHandle(null)
    setFilePath(null)
    setDownloadName(filename)
    state.documentName = documentNameFromFigPath(filename)
    setSourceIdentity({ handle: null, path: null })
    markSourceChanged()
    setLastWriteTime(0)
    saved('download')
    await notifyDownloadSuccess(built.sceneVersion)
    return true
  }

  function saveFigFile(options?: DocumentWriteOptions): Promise<boolean> {
    const sourceRevision = getSourceRevision()
    return enqueueSave(() =>
      trackSave(sourceRevision, () => saveFigFileNow(sourceRevision, options))
    )
  }

  function saveFigFileAs(): Promise<boolean> {
    const sourceRevision = getSourceRevision()
    return enqueueSave(() => trackSave(sourceRevision, () => saveFigFileAsNow(sourceRevision)))
  }

  return {
    saveFigFile,
    saveFigFileAs,
    getSaveStatus,
    disposeSaveActions: () => {
      disposed = true
    }
  }
}
