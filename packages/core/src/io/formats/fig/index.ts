export {
  MAX_FIG_PARSE_WORKER_CONCURRENCY,
  ORDINARY_FIG_ARCHIVE_LIMITS,
  figParseWorkerConcurrencyForDeviceMemory,
  figParseWorkerQueueState,
  readFigFile,
  readFigSource,
  parseFigFile,
  setFigParseWorkerConcurrency,
  type FigSourceData,
  type ParseFigFileOptions,
  type ReloadableFigSource
} from './read'
export { madeDuplicateResourcesLocal } from './duplicate-resources'
export {
  exportFigFile,
  exportFigFileStream,
  exportFigFileWithOptions,
  type ExportFigFileOptions,
  setFigCanvasCompressor,
  type FigCanvasCompressor,
  type FigCanvasParts,
  type FigFileExtrasOptions
} from './write'
export {
  documentThumbnailSubject,
  figThumbnailPageId,
  type ThumbnailSubject
} from './thumbnail-page'
export {
  isReaderPagePending as isFigPagePending,
  pendingReaderPageOfNode as pendingFigPageOfNode,
  populateFigPage,
  populateAllFigPages,
  readerDiagnostics
} from '#core/kiwi/fig/session/document-state'
export { buildFontDigestMap } from '#core/kiwi/fig/node-change/font/digests'
export { stopFigReaderWorker } from '#core/kiwi/fig/population/client'

export type { PortableSceneGraphData } from '#core/kiwi/fig/parse/portable-data'
export { encodeNativeFigBuildPayload, type NativeFigBuildPayload } from './native-payload'
