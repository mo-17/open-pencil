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
export {
  exportFigFile,
  exportFigFileWithOptions,
  compressFigData,
  compressFigDataSync,
  type ExportFigFileOptions
} from './write'
export type { PortableSceneGraphData } from '#core/kiwi/fig/parse/portable-data'
export type { FigFileExtrasOptions } from './export'
export { findFigThumbnailPageId } from './thumbnail-page'
export {
  isReaderPagePending as isFigPagePending,
  populateFigPage,
  populateAllFigPages,
  readerDiagnostics
} from '#core/kiwi/fig/session/document-state'
export { buildFontDigestMap } from '#core/kiwi/fig/node-change/font/digests'
