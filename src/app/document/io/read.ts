import { filename } from 'pathe/utils'

import { type Editor, type EditorState, resolveEditorProfile } from '@open-pencil/core'
import { populateFigPage, stopFigReaderWorker } from '@open-pencil/core/io/formats/fig'
import type { computeAllLayoutsAsync } from '@open-pencil/core/layout'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { nextShownFrame } from '@open-pencil/vue/shared/frame'

import { describeDiagnosticError, recordDocumentFailure } from '@/app/diagnostics'
import { viewDiagnosticsAction } from '@/app/diagnostics/view'
import { readFigDocument } from '@/app/document/io/fig'
import { applyImportedDocument } from '@/app/document/io/imported-document'
import { readReloadSource } from '@/app/document/io/reload-source'
import {
  captureReloadState,
  resolveReloadPageId,
  restoreReloadState
} from '@/app/document/io/reload-state'
import type { EditorPreparationController } from '@/app/editor/preparation/controller'
import type { EditorPreparationHandle } from '@/app/editor/preparation/types'
import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'

type OpenDocumentState = EditorState & {
  documentName: string
  /** Whether the side panels show, which a document opens with as its kind starts it. */
  showUI: boolean
}

type ReloadDocumentState = EditorState & { documentName: string }

type OpenFigFileOptions = {
  editor: Editor
  state: OpenDocumentState
  setDocumentSource: (
    fileName: string,
    sourceFormat: string,
    handle?: FileSystemFileHandle,
    path?: string
  ) => void
  fitCurrentPageToViewport: () => Promise<void>
  preparationController: EditorPreparationController
}

type ReloadActionsOptions = {
  editor: Editor
  state: ReloadDocumentState
  getFilePath: () => string | null
  getFileHandle: () => FileSystemFileHandle | null
  setSavedVersion: (version: number) => void
  hasUnsavedChanges?: () => boolean
  preparationController?: EditorPreparationController
}

type ReloadActionsDependencies = {
  readSource?: typeof readReloadSource
  computeLayouts?: typeof computeAllLayoutsAsync
}

export function createOpenActions({
  editor,
  state,
  setDocumentSource,
  fitCurrentPageToViewport,
  preparationController
}: OpenFigFileOptions) {
  async function openFigFile(file: File, handle?: FileSystemFileHandle, path?: string) {
    const load = preparationController.begin({ kind: 'document-open', subject: file.name })
    let succeeded = false
    try {
      load.update({ phase: 'reading', detail: file.name })
      await nextShownFrame({ signal: load.signal })
      load.update({ phase: 'decoding', detail: file.name })
      const imported = await readFigDocument(file, load.signal)
      await nextShownFrame({ signal: load.signal })
      load.update({ phase: 'materializing', detail: file.name })
      await applyImportedDocument(editor, imported, load)
      // Into a reused tab too, the document opens with the panels its kind starts with.
      state.showUI = resolveEditorProfile(editor.state).panelsOpen
      state.documentName = filename(file.name) ?? file.name
      setDocumentSource(file.name, 'fig', handle, path)
      await fitCurrentPageToViewport()
      load.update({ phase: 'preparing-render', detail: state.documentName })
      editor.requestRender()
      // The document is open by now: a canvas that cannot show it fails the render, not the read.
      await preparationController
        .waitForPresentation(load.id, editor.state)
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error)
          load.fail({ code: 'render-failed', message, retryable: true })
          toast.error(notificationMessages.get().operationFailed({ error: message }))
        })
      succeeded = true
    } catch (e) {
      if (load.signal.aborted) return
      const diagnostic = describeDiagnosticError(e)
      load.fail({
        code: 'decode-failed',
        message: e instanceof Error ? e.message : String(e),
        retryable: diagnostic.retryable ?? true
      })
      recordDocumentFailure({
        operation: 'open',
        format: 'fig',
        ...diagnostic,
        retryable: diagnostic.retryable
      })
      console.error('Failed to open .fig file:', e)
      toast.error(
        notificationMessages.get().openFileFailed({
          name: file.name,
          error: e instanceof Error ? e.message : String(e)
        }),
        viewDiagnosticsAction()
      )
    } finally {
      if (succeeded) load.complete()
    }
  }

  return { openFigFile }
}

export function createReloadActions(
  {
    editor,
    state,
    getFilePath,
    getFileHandle,
    setSavedVersion,
    hasUnsavedChanges,
    preparationController
  }: ReloadActionsOptions,
  dependencies: ReloadActionsDependencies = {}
) {
  const readSource = dependencies.readSource ?? readReloadSource
  const computeLayouts = dependencies.computeLayouts
  let requestedReloadVersion = 0
  let handledReloadVersion = 0
  let runningReloadVersion = 0
  let reloadPromise: Promise<void> | null = null
  let activeReloadController: AbortController | null = null
  let activePreparation: EditorPreparationHandle | null = null

  function wasSuperseded(version: number, controller: AbortController) {
    return controller.signal.aborted || version !== requestedReloadVersion
  }

  function reportReloadFailure(load: EditorPreparationHandle, error: unknown) {
    const diagnostic = describeDiagnosticError(error)
    load.fail({
      code: 'decode-failed',
      message: error instanceof Error ? error.message : String(error),
      retryable: diagnostic.retryable ?? true
    })
    recordDocumentFailure({
      operation: 'open',
      format: 'fig',
      ...diagnostic,
      retryable: diagnostic.retryable
    })
    toast.error(
      notificationMessages.get().openFileFailed({
        name: state.documentName,
        error: error instanceof Error ? error.message : String(error)
      }),
      viewDiagnosticsAction()
    )
  }

  function reloadCancelled(
    version: number,
    controller: AbortController,
    load?: EditorPreparationHandle
  ) {
    if (wasSuperseded(version, controller)) return true
    if (!load?.signal.aborted) return false
    handledReloadVersion = version
    return true
  }

  function installReloadGraph(imported: SceneGraph, pageId: string, transferred: () => void): void {
    const previousGraph = editor.graph
    try {
      editor.replaceGraph(imported, { currentPageId: pageId })
    } finally {
      if (editor.graph === imported) {
        transferred()
        if (previousGraph !== imported) editor.releaseGraphResources(previousGraph)
      }
    }
    editor.undo.clear()
  }

  async function reloadOnce(reloadVersion: number): Promise<void> {
    runningReloadVersion = reloadVersion
    const controller = new AbortController()
    activeReloadController = controller
    const load = preparationController?.begin({
      kind: 'document-reload',
      subject: state.documentName
    })
    activePreparation = load ?? null
    const snapshot = captureReloadState(editor, state)
    const signal = load?.signal ?? controller.signal
    let imported: SceneGraph | null | undefined
    let ownsImported = false
    try {
      stopFigReaderWorker(editor.graph)
      load?.update({ phase: 'reading', detail: state.documentName })
      imported = await readSource({
        filePath: getFilePath(),
        fileHandle: getFileHandle(),
        signal
      })
      ownsImported = imported !== null
      if (reloadCancelled(reloadVersion, controller, load)) return
      if (!imported) {
        handledReloadVersion = reloadVersion
        load?.complete()
        return
      }
      const pageId = resolveReloadPageId(imported, snapshot)
      if (computeLayouts) {
        // Explicit host/test preparation seam; production uses the isolated staging editor.
        load?.update({ phase: 'materializing', detail: state.documentName })
        populateFigPage(imported, pageId)
        await computeLayouts(imported, pageId, signal)
        signal.throwIfAborted()
        installReloadGraph(imported, pageId, () => {
          ownsImported = false
        })
      } else {
        // applyImportedDocument consumes ownership even when installation fails.
        ownsImported = false
        await applyImportedDocument(editor, imported, load, pageId)
      }
      if (reloadCancelled(reloadVersion, controller, load)) return
      restoreReloadState(editor, state, snapshot)
      load?.update({ phase: 'preparing-render', detail: state.documentName })
      editor.requestRender()
      setSavedVersion(state.sceneVersion)
      handledReloadVersion = reloadVersion
      load?.complete()
    } catch (error) {
      if (reloadCancelled(reloadVersion, controller, load)) return
      handledReloadVersion = reloadVersion
      if (load) reportReloadFailure(load, error)
      else throw error
    } finally {
      if (ownsImported && imported) editor.releaseGraphResources(imported)
    }
  }

  async function runReloadLoop() {
    runningReloadVersion = requestedReloadVersion
    const finishLoading = preparationController ? null : editor.beginLoading()
    try {
      while (handledReloadVersion < requestedReloadVersion) {
        await reloadOnce(requestedReloadVersion)
      }
    } finally {
      activeReloadController = null
      activePreparation = null
      finishLoading?.()
    }
  }

  function ensureReloadLoop(): Promise<void> {
    if (!reloadPromise) {
      const pending = runReloadLoop()
      const tracked = pending
        .catch((error) => {
          // Cover unexpected setup/apply/cleanup failures as well as the explicitly guarded read
          // and layout steps. A newer settlement-gap request still has a larger version and will
          // start a fresh runner instead of inheriting this failure.
          handledReloadVersion = Math.max(handledReloadVersion, runningReloadVersion)
          throw error
        })
        .finally(() => {
          if (reloadPromise === tracked) reloadPromise = null
        })
      reloadPromise = tracked
    }
    return reloadPromise
  }

  async function waitForReloadVersion(reloadVersion: number): Promise<void> {
    if (handledReloadVersion >= reloadVersion) return
    try {
      await ensureReloadLoop()
    } catch (error) {
      if (handledReloadVersion >= reloadVersion) throw error
    }
    return waitForReloadVersion(reloadVersion)
  }

  function reloadFromDisk(): Promise<void> {
    if (hasUnsavedChanges?.()) {
      const messages = notificationMessages.get()
      const path = getFilePath()
      const handle = getFileHandle()
      toast.warning(messages.fileChangedOnDisk({ name: state.documentName }), {
        label: messages.reloadDiscardingChanges,
        run(toastId) {
          toast.remove(toastId)
          if (path === getFilePath() && handle === getFileHandle()) void reload()
        }
      }, { sticky: true })
      return Promise.resolve()
    }
    return reload()
  }

  function reload(): Promise<void> {
    const reloadVersion = ++requestedReloadVersion
    activeReloadController?.abort()
    activePreparation?.cancel('superseded')
    return waitForReloadVersion(reloadVersion)
  }

  return { reloadFromDisk }
}
