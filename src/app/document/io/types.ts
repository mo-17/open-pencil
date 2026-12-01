import type {
  StorageDocumentBinding,
  StorageDocumentBindingInput
} from '@/app/integrations/storage/types'

export type DocumentSourceIdentity = Readonly<{
  handle: FileSystemFileHandle | null
  path: string | null
}>

/**
 * A place outside the app that keeps the document's file, such as the page the app is framed in:
 * a save hands it the file and counts once it answers.
 */
export type DocumentKeeper = {
  keep: (file: File) => Promise<void>
}

export type DocumentSourceAccess = {
  getFileHandle: () => FileSystemFileHandle | null
  setFileHandle: (handle: FileSystemFileHandle | null) => void
  getFilePath: () => string | null
  setFilePath: (path: string | null) => void
  getDownloadName: () => string | null
  setDownloadName: (name: string | null) => void
  getStorageBinding: () => StorageDocumentBinding | null
  setStorageBinding: (binding: StorageDocumentBindingInput | null) => void
  getDocumentKeeper: () => DocumentKeeper | null
  setDocumentKeeper: (keeper: DocumentKeeper | null) => void
  /** Whether saving writes to an existing authorized source. */
  hasWritableSource: () => boolean
  setSourceIdentity: (identity: DocumentSourceIdentity) => void
  getSourceRevision: () => number
  markSourceChanged: () => void
  getSavedVersion: () => number
  setSavedVersion: (version: number) => void
  setLastWriteTime: (time: number) => void
}
