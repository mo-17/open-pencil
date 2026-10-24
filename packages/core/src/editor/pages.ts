import { limitAsync } from 'es-toolkit/promise'

import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import { instanceMainComponent } from '@open-pencil/scene-graph/instances'
import type { Color } from '@open-pencil/scene-graph/primitives'

import {
  getPageColor,
  setDefaultPageBackground,
  setPageBackgrounds
} from '#core/figma-api/page-backgrounds'
import {
  canUseFigPopulationWorker,
  createFigPopulationWorker
} from '#core/kiwi/fig/population/client'
import { isReaderPagePending, recoverReaderPage } from '#core/kiwi/fig/session/document-state'
import { computeAllLayouts, computeAllLayoutsAsync } from '#core/layout'
import { fontManager } from '#core/text/fonts'
import { collectGraphFontRequirements } from '#core/text/requirements'
import { missingGraphFontScripts } from '#core/text/resolved-requirements'

import { createPageViewportStore } from './page-viewports'
import { createPageLayouts } from './pages/layouts'
import type { EditorContext, FontLoadProgress } from './types'

const PAGE_FONT_BACKGROUND_DELAY_MS = 32

async function waitUnlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new DOMException('Page switch was superseded', 'AbortError')
  let abort: () => void = () => undefined
  const aborted = new Promise<never>((_, reject) => {
    abort = () => reject(new DOMException('Page switch was superseded', 'AbortError'))
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([promise, aborted])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

type GraphFontRequirements = ReturnType<typeof collectGraphFontRequirements>
type PageFontLoadResult = {
  attemptedFaces: Array<ArrayBuffer | null>
  requiredFallbacks: ReturnType<typeof missingGraphFontScripts>
  fallbacks?: Awaited<ReturnType<typeof fontManager.ensureFallbackPack>>
  generation: number
  cjkFallbackFamilies: string[]
  arabicFallbackFamilies: string[]
}

interface PageFontProgressReporter {
  start(total: number): void
  settle(failed: boolean): void
}

interface ActiveFontLoadProgress {
  controller: AbortController
  operationId: number
  pageId: string
  completed: number
  total: number
  failed: number
  status: FontLoadProgress['status']
}

async function loadPageFontsInBackground(
  ctx: EditorContext,
  fontKeys: ReturnType<typeof fontManager.collectFontKeys>,
  requirements: GraphFontRequirements,
  signal: AbortSignal,
  progress: PageFontProgressReporter
): Promise<PageFontLoadResult> {
  const requiredCharacters = Array.from(requirements.characters)
  const attemptedFontKeys = fontKeys.filter(
    ([family, style]) =>
      !fontManager.isStyleLoaded(family, style) ||
      fontManager.remoteStyleNeedsCoverage(family, style, requiredCharacters)
  )
  const before = {
    generation: fontManager.generation(),
    cjkFallbackFamilies: [...fontManager.getCJKFallbackFamilies()],
    arabicFallbackFamilies: [...fontManager.getArabicFallbackFamilies()]
  }
  const evaluatesFallbacks = requirements.scripts.length > 0
  progress.start(attemptedFontKeys.length + (evaluatesFallbacks ? 1 : 0))

  const attemptedFaces = await Promise.all(
    attemptedFontKeys.map(async ([family, style]) => {
      let face: ArrayBuffer | null
      try {
        face = await ctx.loadFont(family, style, requirements.characters, {
          signal
        })
      } catch {
        face = null
      }
      progress.settle(face === null)
      return face
    })
  )
  if (signal.aborted) throw new DOMException('Page switch was superseded', 'AbortError')

  // Coverage for an unregistered authored face is intentionally treated as unknown. Re-evaluate
  // only after those faces settle so a face such as Bebas Neue can reveal its missing CJK glyphs
  // before the progress operation is allowed to complete.
  const requiredFallbacks = missingGraphFontScripts(requirements)
  let fallbacks: PageFontLoadResult['fallbacks']
  if (evaluatesFallbacks) {
    if (requiredFallbacks.length === 0) {
      progress.settle(false)
    } else {
      try {
        fallbacks = await fontManager.ensureFallbackPack(
          requiredFallbacks,
          requirements.characters,
          { signal }
        )
        progress.settle(
          requiredFallbacks.some((script) => (fallbacks?.[script]?.length ?? 0) === 0)
        )
      } catch {
        progress.settle(true)
      }
    }
  }

  return {
    ...before,
    attemptedFaces,
    requiredFallbacks,
    fallbacks
  }
}

function arraysEqual(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((value, index) => value === second[index])
}

function pageFontStateChanged(before: PageFontLoadResult): boolean {
  return (
    before.attemptedFaces.some((face) => face !== null) ||
    fontManager.generation() !== before.generation ||
    !arraysEqual(before.cjkFallbackFamilies, fontManager.getCJKFallbackFamilies()) ||
    !arraysEqual(before.arabicFallbackFamilies, fontManager.getArabicFallbackFamilies())
  )
}

function pageFontRequirementsResolved(result: PageFontLoadResult): boolean {
  return (
    result.attemptedFaces.every((face) => face !== null) &&
    result.requiredFallbacks.every((script) => (result.fallbacks?.[script]?.length ?? 0) > 0)
  )
}

function clearTextPictures(requirements: GraphFontRequirements): void {
  for (const node of requirements.nodes) if (node.type === 'TEXT') node.textPicture = null
}

export interface PageSwitchProgress {
  phase:
    | 'populating-page'
    | 'resolving-fonts'
    | 'resolving-fallbacks'
    | 'layout'
    | 'drawing-shaders'
  detail?: string
  completed?: number
  total?: number
}

export interface PreparePageOptions {
  onProgress?: (progress: PageSwitchProgress) => void
  signal?: AbortSignal
}

export interface PreparedPage {
  pageId: string
  generation: number
}

export type SwitchPageOptions = PreparePageOptions

function throwIfAborted(signal?: AbortSignal): void {
  signal?.throwIfAborted()
}

const MAX_CONCURRENT_FONT_LOADS = 4
/** What preparing a page needs drawn once it is laid out, such as its shaders' frames. */
interface PageDrawing {
  drawPageShaderFrames(
    pageId: string,
    options: {
      signal?: AbortSignal
      onProgress?: (progress: PageSwitchProgress) => void
    }
  ): Promise<void>
}

/**
 * The other pages that hold the component sets instances on `pageId` show a variant of,
 * nested instances included. A set on Figma's internal canvas is a copy of a library's, kept
 * with only what the file uses, so its page is left out.
 */
export function componentSetPages(graph: SceneGraph, pageId: string): string[] {
  const pages = new Set<string>()
  const visit = (id: string): void => {
    for (const node of graph.getChildren(id)) {
      if (node.type === 'INSTANCE') {
        const component = instanceMainComponent(graph, node)
        const set = component?.parentId ? graph.getNode(component.parentId) : undefined
        const setPageId = set?.type === 'COMPONENT_SET' ? graph.pageOf(set.id) : null
        const setPage = setPageId ? graph.getNode(setPageId) : undefined
        if (setPage && setPage.id !== pageId && !setPage.internalOnly) pages.add(setPage.id)
      }
      visit(node.id)
    }
  }
  visit(pageId)
  return [...pages]
}

export function createPageActions(ctx: EditorContext, drawing?: PageDrawing) {
  const pageViewportStore = createPageViewportStore(ctx)
  let activeSwitch: AbortController | null = null
  let activeFontProgress: ActiveFontLoadProgress | null = null
  let nextFontOperationId = 0
  const pageLayouts = createPageLayouts(ctx)
  function syncPageColor() {
    ctx.state.pageColor = getPageColor(ctx.graph.getNode(ctx.state.currentPageId))
  }
  syncPageColor()
  ctx.onEditorEvent('graph:replaced', syncPageColor)
  ctx.onEditorEvent('node:updated', (id, changes) => {
    if (id === ctx.state.currentPageId && changes.source) syncPageColor()
  })
  let populationWorkerInstance: ReturnType<typeof createFigPopulationWorker> | undefined
  let populationWorkerGeneration = 0
  let pageSwitchGeneration = 0
  // Off-screen preparations per document, shared by concurrent callers and kept once they
  // succeed. Later edits lay out their own scope, as they do on the page on screen.
  const offscreenPreparations = new WeakMap<SceneGraph, Map<string, Promise<boolean>>>()

  function emitFontProgress(progress: ActiveFontLoadProgress): void {
    const { operationId, pageId, completed, total, failed, status } = progress
    ctx.emitEditorEvent('font:load-progress', {
      operationId,
      pageId,
      completed,
      total,
      failed,
      status
    })
  }

  function cancelFontProgress(controller: AbortController): void {
    const progress = activeFontProgress
    if (progress?.controller !== controller || progress.status !== 'loading') return
    progress.status = 'cancelled'
    activeFontProgress = null
    emitFontProgress(progress)
  }

  function createFontProgressReporter(
    controller: AbortController,
    pageId: string,
    isCurrentSwitch: () => boolean
  ): PageFontProgressReporter {
    let operation: ActiveFontLoadProgress | null = null

    return {
      start(total) {
        if (total <= 0 || !isCurrentSwitch()) return
        operation = {
          controller,
          operationId: ++nextFontOperationId,
          pageId,
          completed: 0,
          total,
          failed: 0,
          status: 'loading'
        }
        activeFontProgress = operation
        emitFontProgress(operation)
      },
      settle(failed) {
        const current = operation
        if (current?.status !== 'loading' || activeFontProgress !== current || !isCurrentSwitch())
          return
        current.completed++
        if (failed) current.failed++
        if (current.completed === current.total) {
          current.status = 'completed'
          activeFontProgress = null
        }
        emitFontProgress(current)
      }
    }
  }

  function cancelPendingSwitch() {
    const controller = activeSwitch
    if (!controller) return
    cancelFontProgress(controller)
    controller.abort()
    activeSwitch = null
  }

  function populationWorker() {
    if (!canUseFigPopulationWorker(ctx.graph)) return null
    populationWorkerInstance ??= createFigPopulationWorker(ctx.graph)
    return populationWorkerInstance
  }

  async function switchPageLegacy(pageId: string) {
    const page = ctx.graph.getNode(pageId)
    if (page?.type !== 'CANVAS') return
    const switchGeneration = ++pageSwitchGeneration

    cancelPendingSwitch()
    const switchController = new AbortController()
    activeSwitch = switchController
    const { signal } = switchController
    const switchGraph = ctx.graph
    const finishLoading = ctx.beginLoading({ releaseDocumentCaches: false })
    const isCurrentSwitch = () =>
      activeSwitch === switchController &&
      !signal.aborted &&
      ctx.graph === switchGraph &&
      ctx.graph.getNode(pageId) === page &&
      ctx.state.currentPageId === pageId
    let backgroundOwnsSwitch = false

    try {
      pageViewportStore.saveCurrentPageViewport()

      const previousPageId = ctx.state.currentPageId
      ctx.state.currentPageId = pageId
      ctx.state.enteredContainerId = null
      ctx.setSelectedIds(new Set())
      if (previousPageId !== pageId) ctx.emitEditorEvent('page:changed', pageId, previousPageId)

      pageViewportStore.restorePageViewport(pageId)
      const worker = populationWorker()
      const workerGeneration = populationWorkerGeneration
      const workerResult = worker ? await worker.populate(pageId) : null
      if (
        workerGeneration !== populationWorkerGeneration ||
        switchGeneration !== pageSwitchGeneration ||
        !isCurrentSwitch()
      ) {
        return
      }
      if (workerResult === null) {
        worker?.terminate()
        populationWorkerInstance = undefined
        if (isReaderPagePending(switchGraph, pageId)) recoverReaderPage(switchGraph, pageId)
      }

      const childIds = switchGraph.getChildren(pageId).map((node) => node.id)
      const toLoad = fontManager.collectFontKeys(switchGraph, childIds)
      const requirements = collectGraphFontRequirements(switchGraph, childIds)

      if (!isCurrentSwitch()) return
      for (const renderer of ctx.getRenderers()) renderer.invalidateAllPictures()
      // A .fig archive already carries Figma's resolved geometry. Re-running Yoga here is both
      // redundant and harmful: fallback font metrics can move imported nodes before their exact
      // faces are ready, while hundreds of reactive graph writes stall the editor shell.
      if (page.source.format !== 'fig') await computeAllLayoutsAsync(switchGraph, pageId, signal)
      if (!isCurrentSwitch()) return
      ctx.requestRender('page-navigation')

      backgroundOwnsSwitch = true
      void (async () => {
        try {
          // Cooperative layout yields to microtasks. Starting font work before it completes lets a
          // large CanvasKit registration run inside the opening/loading window even when it is not
          // awaited. Give the usable fallback frame two 60 Hz frame intervals to present first.
          await waitUnlessAborted(
            new Promise<void>((resolve) => {
              setTimeout(resolve, PAGE_FONT_BACKGROUND_DELAY_MS)
            }),
            signal
          )
          const result = await waitUnlessAborted(
            loadPageFontsInBackground(
              ctx,
              toLoad,
              requirements,
              signal,
              createFontProgressReporter(switchController, pageId, isCurrentSwitch)
            ),
            signal
          )
          if (!pageFontStateChanged(result) || !isCurrentSwitch()) return

          if (pageFontRequirementsResolved(result)) clearTextPictures(requirements)
          if (page.source.format !== 'fig')
            await computeAllLayoutsAsync(switchGraph, pageId, signal)
          if (!isCurrentSwitch()) return

          for (const renderer of ctx.getRenderers()) renderer.invalidateAllPictures()
          ctx.requestRender()
        } finally {
          if (activeSwitch === switchController) activeSwitch = null
        }
      })().catch(() => undefined)
    } catch (error) {
      if (!signal.aborted) throw error
    } finally {
      if (!backgroundOwnsSwitch && activeSwitch === switchController) activeSwitch = null
      finishLoading()
    }
  }

  async function populatePage(
    pageId: string,
    switchGeneration: number | null,
    signal?: AbortSignal
  ): Promise<boolean | null> {
    throwIfAborted(signal)
    const worker = populationWorker()
    const workerGeneration = populationWorkerGeneration
    const workerResult = worker ? await worker.populate(pageId, signal) : null
    throwIfAborted(signal)
    if (
      workerGeneration !== populationWorkerGeneration ||
      (switchGeneration !== null && switchGeneration !== pageSwitchGeneration)
    ) {
      return null
    }
    if (workerResult !== null) return workerResult
    worker?.terminate()
    populationWorkerInstance = undefined
    if (isReaderPagePending(ctx.graph, pageId)) {
      return recoverReaderPage(ctx.graph, pageId)
    }
    return false
  }

  async function resolvePageFonts(
    pageId: string,
    pageName: string,
    options: PreparePageOptions
  ): Promise<void> {
    const childIds = ctx.graph.getChildren(pageId).map((node) => node.id)
    const toLoad = fontManager.collectFontKeys(ctx.graph, childIds)
    const requirements = collectGraphFontRequirements(ctx.graph, childIds)
    options.onProgress?.({
      phase: 'resolving-fonts',
      detail: pageName,
      completed: 0,
      total: toLoad.length
    })
    fontManager.blockNodesUntilFontsResolve(childIds)
    try {
      let completedFaces = 0
      const loadFace = limitAsync(async ([family, style]: [string, string]) => {
        throwIfAborted(options.signal)
        const result = await ctx.loadFont(family, style, requirements.characters, {
          signal: options.signal
        })
        throwIfAborted(options.signal)
        completedFaces++
        options.onProgress?.({
          phase: 'resolving-fonts',
          detail: `${family} ${style}`,
          completed: completedFaces,
          total: toLoad.length
        })
        return result
      }, MAX_CONCURRENT_FONT_LOADS)
      const results = await Promise.all(toLoad.map(loadFace))
      throwIfAborted(options.signal)
      const requiredFallbacks = missingGraphFontScripts(requirements)
      options.onProgress?.({
        phase: 'resolving-fallbacks',
        detail: pageName,
        completed: 0,
        total: requiredFallbacks.length
      })
      const fallbacks = await fontManager.ensureFallbackPack(
        requiredFallbacks,
        requirements.characters,
        { signal: options.signal }
      )
      throwIfAborted(options.signal)
      options.onProgress?.({
        phase: 'resolving-fallbacks',
        detail: pageName,
        completed: requiredFallbacks.length,
        total: requiredFallbacks.length
      })
      const facesReady = results.every((result) => result !== null)
      const fallbacksReady = requiredFallbacks.every(
        (script) => (fallbacks[script]?.length ?? 0) > 0
      )
      if (facesReady && fallbacksReady) {
        for (const node of requirements.nodes) if (node.type === 'TEXT') node.textPicture = null
      }
    } finally {
      fontManager.unblockNodes(childIds)
      for (const renderer of ctx.getRenderers()) renderer.invalidateAllPictures()
    }
  }

  async function prepareComponentSetPages(
    switchGraph: SceneGraph,
    pageId: string,
    signal: AbortSignal,
    isCurrent: () => boolean
  ): Promise<boolean> {
    const seen = new Set([pageId])
    const pending = componentSetPages(switchGraph, pageId)
    for (let setPageId = pending.shift(); setPageId !== undefined; setPageId = pending.shift()) {
      if (seen.has(setPageId)) continue
      seen.add(setPageId)
      const ready = await preparePageNodes(setPageId)
      throwIfAborted(signal)
      if (!ready || !isCurrent()) return false
      pending.push(...componentSetPages(switchGraph, setPageId))
    }

    return true
  }

  async function layoutPreparedPage(
    graph: SceneGraph,
    page: SceneNode,
    populated: boolean,
    options: PreparePageOptions
  ): Promise<void> {
    if (
      page.source.format === 'fig' ||
      (!ctx.getRenderer() && !populated) ||
      pageLayouts.isCurrent(page.id)
    )
      return
    options.onProgress?.({ phase: 'layout', detail: page.name })
    await computeAllLayoutsAsync(graph, page.id, options.signal)
    pageLayouts.record(page.id)
  }

  async function preparePage(
    pageId: string,
    options: PreparePageOptions = {}
  ): Promise<PreparedPage | null> {
    const page = ctx.graph.getNode(pageId)
    if (page?.type !== 'CANVAS') return null
    throwIfAborted(options.signal)
    cancelPendingSwitch()
    const switchController = new AbortController()
    const forwardAbort = () => switchController.abort(options.signal?.reason)
    options.signal?.addEventListener('abort', forwardAbort, { once: true })
    if (options.signal?.aborted) forwardAbort()
    activeSwitch = switchController
    const signal = switchController.signal
    const generation = ++pageSwitchGeneration
    const switchGraph = ctx.graph
    const prepareOptions = { ...options, signal }
    const isCurrent = () => generation === pageSwitchGeneration && ctx.graph === switchGraph

    try {
      prepareOptions.onProgress?.({
        phase: 'populating-page',
        detail: page.name
      })
      const populated = await populatePage(pageId, generation, signal)
      if (populated === null || !isCurrent() || signal.aborted) {
        return null
      }

      // A file brings in only the variants a page uses; switching a variant, in the panel or in
      // preview, needs the rest of its set, laid out with its fonts, so the pages holding those
      // sets are prepared with this one, and the pages of sets their variants use in turn.
      if (!(await prepareComponentSetPages(switchGraph, pageId, signal, isCurrent))) return null

      await resolvePageFonts(pageId, page.name, prepareOptions)
      throwIfAborted(signal)
      if (!isCurrent()) return null
      await layoutPreparedPage(switchGraph, page, populated, prepareOptions)
      throwIfAborted(signal)
      await drawing?.drawPageShaderFrames(pageId, prepareOptions)
      throwIfAborted(signal)
      return isCurrent() ? { pageId, generation } : null
    } finally {
      options.signal?.removeEventListener('abort', forwardAbort)
      if (activeSwitch === switchController) activeSwitch = null
    }
  }

  function commitPageSwitch(prepared: PreparedPage): boolean {
    if (prepared.generation !== pageSwitchGeneration) return false
    const page = ctx.graph.getNode(prepared.pageId)
    if (page?.type !== 'CANVAS') return false

    pageViewportStore.saveCurrentPageViewport()
    const previousPageId = ctx.state.currentPageId
    ctx.state.currentPageId = prepared.pageId
    ctx.state.enteredContainerId = null
    ctx.setSelectedIds(new Set())
    pageViewportStore.restorePageViewport(prepared.pageId)
    if (previousPageId !== prepared.pageId) {
      ctx.emitEditorEvent('page:changed', prepared.pageId, previousPageId)
    }
    ctx.requestRender('page-navigation')
    return true
  }

  /**
   * Loads a page's layers so they can be searched, without fonts, layout, or switching to
   * it — and without superseding a page switch the user has in progress.
   */
  async function loadPageNodes(pageId: string): Promise<void> {
    if (ctx.graph.getNode(pageId)?.type === 'CANVAS') await populatePage(pageId, null)
  }

  async function prepareOffscreenPage(graph: SceneGraph, page: SceneNode): Promise<boolean> {
    const populated = await populatePage(page.id, null)
    if (populated === null || graph !== ctx.graph) return false
    await resolvePageFonts(page.id, page.name, {})
    if (graph !== ctx.graph) return false
    graph.applyDerivedLayoutDuring(() => computeAllLayouts(graph, page.id))
    return true
  }

  /**
   * Loads a page's layers with their fonts and layout, ready to render, without switching to
   * it or superseding a page switch in progress. False when the document was closed or
   * replaced first. The page on screen already was prepared, when it was shown.
   */
  function preparePageNodes(pageId: string): Promise<boolean> {
    const graph = ctx.graph
    const page = graph.getNode(pageId)
    if (page?.type !== 'CANVAS') return Promise.resolve(false)
    if (pageId === ctx.state.currentPageId) return Promise.resolve(true)
    let preparations = offscreenPreparations.get(graph)
    if (!preparations) {
      preparations = new Map()
      offscreenPreparations.set(graph, preparations)
    }
    const pending = preparations.get(pageId)
    if (pending) return pending
    // A failed or superseded preparation is retried by the next caller.
    const forget = () => preparations.delete(pageId)
    const preparation = prepareOffscreenPage(graph, page).then(
      (ready) => {
        if (!ready) forget()
        return ready
      },
      (error: unknown) => {
        forget()
        throw error
      }
    )
    preparations.set(pageId, preparation)
    return preparation
  }

  async function switchPage(pageId: string, options: SwitchPageOptions = {}): Promise<void> {
    if (!options.signal && !options.onProgress) return switchPageLegacy(pageId)
    const prepared = await preparePage(pageId, options)
    if (prepared) commitPageSwitch(prepared)
  }

  /** Opens the page before or after the current one in the pages panel, stopping at the ends. */
  async function switchToAdjacentPage(step: 1 | -1): Promise<void> {
    const pages = ctx.graph.getPages()
    const index = pages.findIndex((page) => page.id === ctx.state.currentPageId)
    const next = index + step
    if (index === -1 || next < 0 || next >= pages.length) return
    await switchPage(pages[next].id)
  }

  function clearPageViewports() {
    populationWorkerGeneration++
    pageSwitchGeneration++
    cancelPendingSwitch()
    populationWorkerInstance?.terminate()
    populationWorkerInstance = undefined
    pageViewportStore.clearPageViewports()
  }

  function addPage(name?: string) {
    const pages = ctx.graph.getPages()
    const pageName = name ?? `Page ${pages.length + 1}`
    const page = ctx.graph.addPage(pageName)
    setDefaultPageBackground(ctx.graph, page, ctx.state.theme)
    void switchPage(page.id)
    return page.id
  }

  function deletePage(pageId: string) {
    const pages = ctx.graph.getPages()
    if (pages.length <= 1) return
    const idx = pages.findIndex((p) => p.id === pageId)
    ctx.graph.deleteNode(pageId)
    pageViewportStore.deletePageViewport(pageId)
    if (ctx.state.currentPageId === pageId) {
      const newIdx = Math.min(idx, pages.length - 2)
      const remaining = ctx.graph.getPages()
      void switchPage(remaining[newIdx].id)
    }
  }

  function movePage(pageId: string, index: number) {
    const pages = ctx.graph.getPages()
    const currentIndex = pages.findIndex((page) => page.id === pageId)
    if (currentIndex === -1) return

    const nextIndex = Math.max(0, Math.min(index, pages.length - 1))
    if (nextIndex === currentIndex) return

    ctx.graph.insertChildAt(pageId, ctx.graph.rootId, nextIndex)
  }

  function renamePage(pageId: string, name: string) {
    ctx.graph.updateNode(pageId, { name })
  }

  function setPageColor(color: Color) {
    const page = ctx.graph.getNode(ctx.state.currentPageId)
    if (!page) return
    setPageBackgrounds(ctx.graph, page, [
      {
        type: 'SOLID',
        color: { ...color },
        opacity: 1,
        visible: true,
        blendMode: 'NORMAL'
      }
    ])
    syncPageColor()
    ctx.requestRender()
  }

  /** Advances whenever a page switch starts, so a caller can tell it was overtaken. */
  function pageSwitchCount(): number {
    return pageSwitchGeneration
  }

  return {
    loadPageNodes,
    preparePageNodes,
    pageSwitchCount,
    preparePage,
    commitPageSwitch,
    switchPage,
    switchToNextPage: () => switchToAdjacentPage(1),
    switchToPreviousPage: () => switchToAdjacentPage(-1),
    addPage,
    deletePage,
    movePage,
    renamePage,
    setPageColor,
    cancelPendingSwitch,
    clearPageViewports
  }
}
