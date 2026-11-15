import { createEventHook } from '@vueuse/core'

import { readFigSource } from '@open-pencil/core/io/formats/fig'
import { computeAllLayouts } from '@open-pencil/core/layout'
import { prepareGraphFonts } from '@open-pencil/core/text'
import { type SceneGraph } from '@open-pencil/scene-graph'
import { nextShownFrame } from '@open-pencil/vue/shared/frame'

import { readFigDocument, showFigPageManifest } from '@/app/document/io/fig'
import { applyImportedDocument } from '@/app/document/io/imported-document'
import { loadFont } from '@/app/editor/fonts'
import { type EditorPreparationHandle as DocumentLoadSession } from '@/app/editor/preparation/types'
import { type EditorStore } from '@/app/editor/session'
import { rememberedDocumentView } from '@/app/recent-files'
import { getLocalCanvasStore } from '@/app/storage/local-store'
import { isDeferredOpenFile, type OpenFileSource } from '@/app/tabs/open/file/source'

import { failPreparation } from './preparation'

async function prepareFigGraphForTab(
  imported: SceneGraph,
  signal?: AbortSignal
): Promise<SceneGraph> {
  const firstPage = imported.getPages().at(0)
  if (firstPage) {
    await prepareGraphFonts(imported, [firstPage.id], { loadFont, signal })
    if (firstPage.source.format !== 'fig') {
      imported.applyDerivedLayoutDuring(() => computeAllLayouts(imported, firstPage.id))
    }
  }
  return imported
}

export async function prepareOwnedFigGraphForTab(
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

export async function readFigForTab(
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

export async function showImportedGraph(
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
