import { loadFigDataDecompressor } from '@open-pencil/kiwi/fig/container'

import { serializeSceneGraph } from '#core/kiwi/fig/parse/transfer'
import { createFigArchiveOperations } from '#core/kiwi/fig/session/archive/access'
import type {
  FigSessionOpenRequest,
  FigSessionRequest,
  FigSessionResponse
} from '#core/kiwi/fig/session/protocol'
import { openReaderSession } from '#core/kiwi/fig/session/reader'

let session: ReturnType<typeof openReaderSession> | undefined
let archive: ReturnType<typeof createFigArchiveOperations> | undefined
let port: MessagePort | undefined

/** How often a page load reports that it is still advancing. */
const PROGRESS_INTERVAL_MS = 1000

function respond(message: FigSessionResponse): void {
  port?.postMessage(message)
}

function populate(request: Extract<FigSessionRequest, { type: 'populate' }>): void {
  if (!session) throw new Error('FIG session has no retained reader')
  const { requestId } = request
  let reportedAt = performance.now()
  const result = session.populate(request.pageId, () => {
    const now = performance.now()
    if (now - reportedAt < PROGRESS_INTERVAL_MS) return
    reportedAt = now
    respond({ type: 'population-progress', requestId })
  })
  respond({
    type: 'population-result',
    requestId: request.requestId,
    baseRevision: request.baseRevision,
    ...result
  })
}

type ArchiveRequest = Extract<
  FigSessionRequest,
  {
    type: 'original-archive' | 'archive-info' | 'component-pages' | 'record-pages' | 'patch-archive'
  }
>

async function answerArchiveRequest(request: ArchiveRequest): Promise<void> {
  const { requestId } = request
  try {
    if (!archive) throw new Error('FIG session has no original archive')
    if (request.type === 'original-archive') {
      const bytes = archive.original()
      port?.postMessage({ type: 'original-archive-result', requestId, bytes }, [bytes.buffer])
    } else if (request.type === 'archive-info') {
      respond({ type: 'archive-info-result', requestId, info: archive.info() })
    } else if (request.type === 'component-pages') {
      const pageIds = archive.componentPages(request.componentIds)
      respond({ type: 'component-pages-result', requestId, pageIds })
    } else if (request.type === 'record-pages') {
      const pageIds = archive.recordPages(request.recordIds)
      respond({ type: 'record-pages-result', requestId, pageIds })
    } else {
      const bytes = await archive.patch(request.patch, request.input)
      port?.postMessage({ type: 'patch-archive-result', requestId, bytes }, [bytes.buffer])
    }
  } catch (error) {
    respond({
      type: 'archive-error',
      requestId,
      error: error instanceof Error ? error.message : String(error)
    })
  }
}

function handleRequest(request: FigSessionRequest): void {
  try {
    if (
      request.type === 'original-archive' ||
      request.type === 'archive-info' ||
      request.type === 'component-pages' ||
      request.type === 'record-pages' ||
      request.type === 'patch-archive'
    ) {
      void answerArchiveRequest(request)
      return
    }
    if (request.type === 'dispose') {
      session = undefined
      archive = undefined
      try {
        respond({ type: 'disposed' })
      } finally {
        port?.close()
        port = undefined
        self.close()
      }
      return
    }
    if (request.type === 'cancel') return
    if (request.type === 'retire') {
      session = undefined
      return
    }
    populate(request)
  } catch (error) {
    respond({
      type: 'population-error',
      requestId: 'requestId' in request ? request.requestId : undefined,
      error: error instanceof Error ? error.message : String(error)
    })
  }
}

self.onmessage = async (event: MessageEvent<FigSessionOpenRequest>) => {
  const request = event.data
  let phase: 'parse' | 'import' | 'transport' = 'transport'
  try {
    await loadFigDataDecompressor()
    port = request.port
    port.onmessage = (message: MessageEvent<FigSessionRequest>) => handleRequest(message.data)
    port.start()
    const bytes = request.originalBuffer ?? request.buffer
    if (!bytes) throw new Error('Missing FIG session source archive')
    phase = 'parse'
    const opened = openReaderSession(
      bytes,
      request.options?.populate,
      request.options?.archiveLimits,
      () => {
        phase = 'import'
      }
    )
    phase = 'transport'
    const archiveInfo = opened.session.archiveRecordInfo()
    // Recovery clients take the sole compressed buffer; patching then uses the host archive.
    if (!request.returnOriginalBuffer)
      archive = createFigArchiveOperations(bytes, () => archiveInfo)
    respond({ type: 'page-manifest', pages: opened.pages })
    session =
      request.options?.populate === 'first-page' || request.options?.populate === 'none'
        ? opened
        : undefined
    const result: FigSessionResponse = {
      type: 'graph',
      graph: serializeSceneGraph(opened.graph),
      checkpoint: opened.checkpoint(),
      archiveInfo,
      ...(request.returnOriginalBuffer ? { originalBuffer: bytes } : {})
    }
    // The reader retains decoded records, so transferring the compressed source back
    // leaves one archive owner on the host and avoids import-sized backup copies.
    if (request.returnOriginalBuffer) {
      port.postMessage(result, [bytes])
      archive = undefined
    } else {
      respond(result)
    }
  } catch (error) {
    session = undefined
    respond({
      type: 'graph',
      error: error instanceof Error ? error.message : String(error),
      phase
    })
  }
}
