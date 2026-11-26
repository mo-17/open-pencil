import type { NodeMutationOrigin, SceneGraph } from '@open-pencil/scene-graph'
import { randomHex } from '@open-pencil/std/random'

import { figArchive, releaseFigArchive } from '#core/kiwi/fig/session/archive/access'
import { archiveChanges, trackArchiveChanges } from '#core/kiwi/fig/session/archive/changes'
import { updateReaderRecovery, releaseReaderRecovery } from '#core/kiwi/fig/session/document-state'
import type {
  FigSessionLoadRequest,
  FigSessionRequest,
  FigSessionResponse
} from '#core/kiwi/fig/session/protocol'

import { beginFigPopulation, type FigPopulation, type FigPopulationRebase } from './delta'
import { trackFigGraphEdits } from './edits'
import { persistentGraphLevelSignature } from './state-signature'

/** The responses this client acts on, taken from the session protocol itself. */
type WorkerResult = Extract<
  FigSessionResponse,
  { type: 'population-result' | 'population-chunk' | 'population-error' | 'population-progress' }
>

const MAX_FIG_POPULATION_WORKER_NODES = 200_000
const FIG_POPULATION_WORKER_STALL_MS = 30_000
const LAYOUT_DERIVED_NODE_UPDATE_FIELDS = new Set([
  'counterAxisSizing',
  'derivedLayout',
  'height',
  'primaryAxisSizing',
  'width',
  'x',
  'y'
])
interface FigPopulationWorkerRegistration {
  client: FigPopulationWorker
  populationCapable: boolean
  legacySharedArchive?: boolean
}
const populationWorkers = new WeakMap<SceneGraph, FigPopulationWorkerRegistration>()
interface OriginalArchiveRequest {
  imageRefs: Map<string, Uint8Array>
  request: () => Promise<Uint8Array>
  schemaRef: Uint8Array | null
  signature: string
  valid: boolean
  release: () => void
  unbind: () => void
}
const originalArchiveRequests = new WeakMap<SceneGraph, OriginalArchiveRequest>()

function invalidateOriginalArchiveRequest(graph: SceneGraph): void {
  const entry = originalArchiveRequests.get(graph)
  if (!entry) return
  entry.valid = false
  entry.unbind()
  originalArchiveRequests.delete(graph)
  entry.release()
  // A legacy single-port session has no separate patch archive to retain. The
  // production reader leaves its separately owned archive available for edits.
  if (!figArchive(graph)) stopFigReaderWorker(graph)
}

function originalImageRefsMatch(
  images: ReadonlyMap<string, Uint8Array>,
  expected: ReadonlyMap<string, Uint8Array>
): boolean {
  if (images.size !== expected.size) return false
  for (const [key, bytes] of images) {
    const original = expected.get(key)
    if (original !== bytes || original.byteLength !== bytes.byteLength) return false
  }
  return true
}

function immutableBytesRefMatches(bytes: Uint8Array | null, expected: Uint8Array | null): boolean {
  return bytes === expected && (bytes === null || bytes.byteLength === expected?.byteLength)
}

function isTrustedHydration(origin: NodeMutationOrigin | undefined): boolean {
  return origin === 'source-hydration'
}

function isTrustedDerivedComponentSync(origin: NodeMutationOrigin | undefined): boolean {
  return origin === 'derived-component-sync'
}

function onArchiveEdits(
  graph: SceneGraph,
  invalidate: (origin?: NodeMutationOrigin) => void
): () => void {
  return graph.onNodeEvents({
    created: (_node, origin) => invalidate(origin),
    updated: (_id, changes, origin) => {
      const layoutDerived =
        origin === 'derived-layout' &&
        Object.keys(changes).every((key) => LAYOUT_DERIVED_NODE_UPDATE_FIELDS.has(key))
      if (!layoutDerived) invalidate(origin)
    },
    deleted: (_id, _parentId, origin) => invalidate(origin),
    reparented: (_id, _oldParentId, _newParentId, origin) => invalidate(origin),
    reordered: (_id, _parentId, _index, _previousParentId, origin) => invalidate(origin)
  })
}

function originalArchiveMatches(graph: SceneGraph, entry: OriginalArchiveRequest): boolean {
  if (
    !entry.valid ||
    !originalImageRefsMatch(graph.images, entry.imageRefs) ||
    !immutableBytesRefMatches(graph.figSchemaDeflated, entry.schemaRef)
  )
    return false
  const signature = persistentGraphLevelSignature(graph)
  return signature !== null && signature === entry.signature
}

export interface FigPopulationWorkerTelemetry {
  event: 'registered' | 'populate' | 'fallback' | 'stale' | 'terminated'
  reason?: 'oversized' | 'graph-mutation' | 'worker-error'
  durationMs?: number
  applyMs?: number
  created?: number
  updated?: number
  deleted?: number
}

function emitTelemetry(detail: FigPopulationWorkerTelemetry): void {
  if (typeof globalThis.dispatchEvent !== 'function') return
  try {
    globalThis.dispatchEvent(new CustomEvent('openpencil:fig-population-worker', { detail }))
  } catch {
    console.warn('[fig] Could not publish worker diagnostic event.')
  }
}

export function registerFigPopulationWorker(
  graph: SceneGraph,
  worker: Worker,
  port?: MessagePort,
  stopWorker?: () => void
): void {
  if (graph.nodes.size > MAX_FIG_POPULATION_WORKER_NODES) {
    emitTelemetry({ event: 'fallback', reason: 'oversized' })
    if (!port) {
      worker.terminate()
      return
    }
    populationWorkers.set(graph, {
      client: createRetiredWorker(worker, port, stopWorker),
      populationCapable: false,
      legacySharedArchive: !stopWorker
    })
    return
  }
  const client = createPopulationWorkerClient(graph, worker, port, stopWorker)
  populationWorkers.set(graph, {
    client,
    populationCapable: true,
    legacySharedArchive: !!port && !stopWorker
  })
  emitTelemetry({ event: 'registered' })
}

export function canUseFigPopulationWorker(graph: SceneGraph): boolean {
  return populationWorkers.get(graph)?.populationCapable === true
}

export function registerOriginalArchiveRequest(
  graph: SceneGraph,
  request: () => Promise<Uint8Array>,
  release: () => void = () => undefined
): void {
  const previous = originalArchiveRequests.get(graph)
  previous?.unbind()
  previous?.release()
  const signature = persistentGraphLevelSignature(graph)
  const entry: OriginalArchiveRequest = {
    imageRefs: new Map(graph.images),
    request,
    schemaRef: graph.figSchemaDeflated,
    signature: signature ?? '',
    valid: signature !== null,
    release,
    unbind: () => undefined
  }
  const invalidate = (origin?: NodeMutationOrigin) => {
    if (isTrustedHydration(origin) || isTrustedDerivedComponentSync(origin)) return
    const population = populationWorkers.get(graph)
    if (population?.legacySharedArchive && !figArchive(graph))
      invalidateOriginalArchiveRequest(graph)
    else entry.valid = false
  }
  entry.unbind = onArchiveEdits(graph, invalidate)
  originalArchiveRequests.set(graph, entry)
  if (!archiveChanges(graph)) trackArchiveChanges(graph)
}

export async function requestOriginalArchive(graph: SceneGraph): Promise<Uint8Array | null> {
  const entry = originalArchiveRequests.get(graph)
  if (!entry) return null
  const rejectEntry = () => {
    if (originalArchiveRequests.get(graph) === entry) {
      invalidateOriginalArchiveRequest(graph)
    }
    return null
  }
  if (!originalArchiveMatches(graph, entry)) return rejectEntry()
  let archive: Uint8Array
  try {
    archive = await entry.request()
  } catch {
    return rejectEntry()
  }
  if (originalArchiveRequests.get(graph) !== entry) return null
  if (!originalArchiveMatches(graph, entry)) return rejectEntry()
  return archive
}

/**
 * Stops the reader worker a document opened with, as an abandoned page load does: the document
 * then loads its pages and writes its archive on this thread, from the copy it keeps. A reload
 * calls this before reading the file again, since a large document does not fit in a page twice.
 */
export function stopFigReaderWorker(graph: SceneGraph): void {
  populationWorkers.get(graph)?.client.stop()
  populationWorkers.delete(graph)
}

export function releaseFigPopulationWorker(graph: SceneGraph): void {
  releaseReaderRecovery(graph)
  populationWorkers.get(graph)?.client.terminate()
  populationWorkers.delete(graph)
  const originalArchive = originalArchiveRequests.get(graph)
  originalArchive?.unbind()
  originalArchive?.release()
  originalArchiveRequests.delete(graph)
  releaseFigArchive(graph)
}

export interface FigPopulationWorker {
  populate: (pageId: string, signal?: AbortSignal) => Promise<boolean | null>
  /**
   * Builds components no page brought, such as variants of a set no instance uses, in the
   * worker: false when one needs a layer the user deleted, null when the worker cannot.
   */
  loadComponents: (componentIds: readonly string[], signal?: AbortSignal) => Promise<boolean | null>
  /**
   * Stop loading pages through the worker. The worker itself keeps serving the document's
   * archive until the document closes, which releases it with the archive.
   */
  terminate: () => void
  /** Stop the worker itself: the archive carries on from this thread's copy. */
  stop: () => void
}

function createRetiredWorker(
  worker: Worker,
  port: MessagePort,
  stopWorker?: () => void
): FigPopulationWorker {
  const sharedWorker = !!stopWorker
  if (sharedWorker) port.postMessage({ type: 'retire' })
  let disposed = false
  const terminate = () => {
    if (disposed || sharedWorker) return
    disposed = true
    emitTelemetry({ event: 'terminated' })
    port.postMessage({ type: 'dispose' })
    port.close()
    worker.terminate()
  }
  return {
    populate: () => Promise.resolve(null),
    loadComponents: () => Promise.resolve(null),
    // A worker that also serves the archive stops through the archive, which carries on without it.
    stop: () => (stopWorker ? stopWorker() : terminate()),
    terminate
  }
}

export function createFigPopulationWorker(graph: SceneGraph): FigPopulationWorker | null {
  const entry = populationWorkers.get(graph)
  return entry?.populationCapable ? entry.client : null
}

/**
 * The client owns the worker unless `stopWorker` is given: a document whose archive the worker
 * also holds passes the archive's, so that retiring page loading leaves the worker serving it
 * and stopping the worker lets the archive carry on without it.
 */
export function createPopulationWorkerClient(
  graph: SceneGraph,
  worker: Pick<Worker, 'postMessage' | 'terminate' | 'onerror' | 'onmessage' | 'onmessageerror'>,
  port?: Pick<MessagePort, 'postMessage' | 'start' | 'close' | 'onmessage' | 'onmessageerror'>,
  stopWorker?: () => void
): FigPopulationWorker {
  const sharedWorker = !!stopWorker
  const stopWorkerNow = stopWorker ?? (() => worker.terminate())
  const pending = new Map<
    string,
    {
      resolve: (value: boolean | null) => void
      abort?: () => void
      revision: number
      startedAt: number
      timeout: ReturnType<typeof setTimeout>
      /** The page's new layers applied so far, as their pieces arrived. */
      population: FigPopulation
    }
  >()
  let stale = false
  let disposed = false
  let failed = false
  /** Answer every load in flight with null, so its page loads on the main thread instead. */
  const settlePending = () => {
    for (const request of pending.values()) {
      clearTimeout(request.timeout)
      request.abort?.()
      // The page loads again on the main thread, from the start.
      applyLoaded(() => request.population.rollback())
      request.resolve(null)
    }
    pending.clear()
  }
  const post = (message: FigSessionRequest) => {
    if (port) port.postMessage(message)
    else worker.postMessage(message, [])
  }
  // Edits reach the worker's copy of the graph, so pages keep loading there once it is edited.
  const edits = trackFigGraphEdits(graph, (batch) => {
    post({ type: 'edits', edits: batch })
    forgetSettledEdits(batch.revision)
  })
  /** Batches up to the oldest load in flight, or all of them with none, are not needed. */
  const forgetSettledEdits = (newest: number) => {
    let oldest = newest
    for (const request of pending.values()) oldest = Math.min(oldest, request.revision)
    edits.forget(oldest)
  }
  /**
   * Applies what a page load brings, or takes back: it is the worker's own, so it is not sent
   * back, and it arrives from outside any edit open now, such as a script's awaiting tool call,
   * so no undo step takes it in.
   */
  const applyLoaded = <T>(apply: () => T): T =>
    graph.runOutsideEdits(() =>
      edits.ignoring(() =>
        graph.withNodeMutationOrigin('source-hydration', () =>
          graph.preserveSourceMetadataDuring(apply)
        )
      )
    )
  const releaseSubscription = () => edits.stop()
  /**
   * Stop loading pages here. A load the worker reports failing only retires its session, so the
   * worker keeps serving the archive; a stuck or crashed worker is stopped.
   */
  const fail = (emit = true, stop = true) => {
    if (failed) return
    failed = true
    stale = true
    if (emit) emitTelemetry({ event: 'fallback', reason: 'worker-error' })
    settlePending()
    releaseSubscription()
    // A session port owns both population and the raw archive. Legacy workers
    // use an independent main-thread archive and must not invalidate it here.
    if (port && !sharedWorker && !figArchive(graph)) {
      populationWorkers.delete(graph)
      invalidateOriginalArchiveRequest(graph)
    }
    if (port) {
      port.onmessage = null
      port.onmessageerror = null
    } else worker.onmessage = null
    worker.onerror = null
    worker.onmessageerror = null
    if (!sharedWorker) {
      port?.close()
      stopWorkerNow()
    } else if (stop) {
      stopWorkerNow()
    } else port?.postMessage({ type: 'retire' })
    const registered = populationWorkers.get(graph)
    if (!stop && registered) {
      // Retain only a tiny fallback handle. Legacy sessions have already released
      // their worker; shared archive sessions keep serving bytes through their owner.
      registered.client = {
        populate: (_pageId, signal) => {
          signal?.throwIfAborted()
          return Promise.resolve(null)
        },
        loadComponents: (_nodeIds, signal) => {
          signal?.throwIfAborted()
          return Promise.resolve(null)
        },
        terminate: () => undefined,
        stop: () => stopWorker?.()
      }
      registered.populationCapable = false
    } else populationWorkers.delete(graph)
  }
  const watchForStall = () => setTimeout(() => fail(), FIG_POPULATION_WORKER_STALL_MS)
  const receive = (result: WorkerResult) => {
    if (result.type === 'population-error') return fail(true, false)
    if (result.type === 'population-chunk') {
      const request = pending.get(result.requestId)
      if (!request) return
      clearTimeout(request.timeout)
      request.timeout = watchForStall()
      try {
        applyLoaded(() => request.population.add(result.created))
      } catch {
        fail()
      }
      return
    }
    if (result.type === 'population-progress') {
      const request = pending.get(result.requestId)
      if (!request) return
      clearTimeout(request.timeout)
      request.timeout = watchForStall()
      return
    }
    const request = pending.get(result.requestId)
    if (!request) return
    clearTimeout(request.timeout)
    request.abort?.()
    if (stale || result.baseRevision !== request.revision) {
      pending.delete(result.requestId)
      emitTelemetry({ event: 'stale', reason: 'graph-mutation' })
      applyLoaded(() => request.population.rollback())
      return request.resolve(null)
    }
    const applyStartedAt = performance.now()
    let rebase: FigPopulationRebase
    try {
      // Edits not sent yet are among those the worker did not see. The load stays pending until
      // they are read, so sending them keeps the batches it needs.
      edits.flush()
      const edited = edits.changedSince(request.revision)
      pending.delete(result.requestId)
      rebase = applyLoaded(() => {
        request.population.add(result.delta.created.map(([, node]) => node))
        return request.population.finish(result.delta, edited)
      })
      if (result.checkpoint) updateReaderRecovery(graph, result.checkpoint)
    } catch {
      pending.delete(result.requestId)
      applyLoaded(() => request.population.rollback())
      fail()
      return request.resolve(null)
    }
    forgetSettledEdits(edits.revision)
    // The worker built what it sent without the edits made meanwhile; it takes this thread's
    // state where they met, and the instances it built from components edited since.
    edits.send(rebase.diverged)
    graph.runOutsideEdits(() => {
      for (const id of rebase.staleInstances) graph.syncInstance(id)
    })
    request.resolve(result.populated)
    emitTelemetry({
      event: 'populate',
      durationMs: performance.now() - request.startedAt,
      applyMs: performance.now() - applyStartedAt,
      created: request.population.created,
      updated: result.delta.updated.length,
      deleted: result.delta.deleted.length
    })
  }
  if (port) {
    port.onmessage = (event: MessageEvent<WorkerResult>) => receive(event.data)
    port.start()
  } else {
    worker.onmessage = (event: MessageEvent<WorkerResult>) => receive(event.data)
  }
  if (port) port.onmessageerror = () => fail()
  worker.onerror = () => fail()
  worker.onmessageerror = () => fail()
  /** Sends a load whose layers come back as a page's do, and applies them as they arrive. */
  function load(
    request: (requestId: string, baseRevision: number) => FigSessionLoadRequest,
    signal?: AbortSignal
  ): Promise<boolean | null> {
    signal?.throwIfAborted()
    if (stale) return Promise.resolve(null)
    const requestId = randomHex()
    // Sent first, so the worker loads into a graph with every edit made so far.
    const baseRevision = edits.revision
    return new Promise((resolve, reject) => {
      const abort = () => {
        const request = pending.get(requestId)
        if (!request) return
        if (port && !sharedWorker && !figArchive(graph)) {
          reject(new DOMException('Aborted', 'AbortError'))
          fail()
          return
        }
        // The worker loads into its copy all the same. Its layers still apply here when they
        // arrive, so both graphs stay alike and later loads keep going there.
        request.resolve = () => undefined
        reject(new DOMException('Aborted', 'AbortError'))
      }
      signal?.addEventListener('abort', abort, { once: true })
      pending.set(requestId, {
        resolve,
        abort: () => signal?.removeEventListener('abort', abort),
        revision: baseRevision,
        startedAt: performance.now(),
        timeout: watchForStall(),
        population: beginFigPopulation(graph)
      })
      post(request(requestId, baseRevision))
    })
  }
  return {
    populate: (pageId, signal) =>
      load(
        (requestId, baseRevision) => ({ type: 'populate', requestId, baseRevision, pageId }),
        signal
      ),
    loadComponents: (componentIds, signal) =>
      load(
        (requestId, baseRevision) => ({
          type: 'load-components',
          requestId,
          baseRevision,
          componentIds: [...componentIds]
        }),
        signal
      ),
    stop() {
      if (disposed) return
      disposed = true
      emitTelemetry({ event: 'terminated' })
      fail(false, true)
    },
    terminate() {
      if (disposed) return
      disposed = true
      emitTelemetry({ event: 'terminated' })
      try {
        port?.postMessage({ type: 'dispose' })
      } catch {
        console.warn('[fig] Worker disposal message could not be delivered; closing resources.')
      }
      fail(false)
    }
  }
}
