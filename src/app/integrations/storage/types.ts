import type { CloudTransferProgress } from '@open-pencil/cloud/client'
import type { SkiaRenderer } from '@open-pencil/core/canvas'
import type { DocumentKind, SceneGraph } from '@open-pencil/scene-graph'

import { type CredentialManager, type CredentialResolver } from '@/app/settings/credentials/types'

export type StorageRetryErrorOptions = ErrorOptions & { retryAfterMs?: number }

export type StorageProviderID = string
export type StorageFieldID = string

export const DEFAULT_STORAGE_PROFILE_ID = 'default'
const STORAGE_PROFILE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/
const RESERVED_STORAGE_PROFILE_IDS = new Set(['constructor', 'prototype'])

export function isStorageProfileID(value: string): boolean {
  return (
    value === value.trim() &&
    STORAGE_PROFILE_ID_PATTERN.test(value) &&
    !RESERVED_STORAGE_PROFILE_IDS.has(value)
  )
}

export function requireStorageProfileID(value: string): string {
  if (!isStorageProfileID(value)) {
    throw new Error(
      'Storage profile ID must be 1-64 lowercase letters, numbers, dots, underscores, or hyphens and start with a letter or number'
    )
  }
  return value
}

export type StorageDocumentAuthority = {
  /** Stable provider account identity (for OAuth providers, the verified OIDC subject). */
  accountId: string
  /** Random version for the exact authorization grant that owns durable work. */
  authorizationVersion: string
}

/**
 * Where documents live: a provider, the account or server profile used with it, and, for
 * providers that hold several collections such as Cloud workspaces, which one.
 */
export type StorageLocation = {
  providerId: StorageProviderID
  /** Defaults to `default`, the one profile of single-account providers. */
  profileId?: string
  containerId?: string
  authority?: StorageDocumentAuthority
}

export type StorageDocumentBinding = StorageLocation & {
  profileId: string
  documentId: string
  authority?: StorageDocumentAuthority
}

/** Compatibility input for call sites that predate provider credential profiles. */
export type StorageDocumentBindingInput = Omit<StorageDocumentBinding, 'profileId'> & {
  profileId?: string
}

export function resolveStorageDocumentBinding(
  binding: StorageDocumentBindingInput
): StorageDocumentBinding {
  const providerId = binding.providerId.trim()
  const profileId = requireStorageProfileID(binding.profileId ?? DEFAULT_STORAGE_PROFILE_ID)
  const documentId = binding.documentId.trim()
  const accountId = binding.authority?.accountId.trim()
  const authorizationVersion = binding.authority?.authorizationVersion.trim()
  if (!providerId || !documentId) throw new Error('Storage document binding is invalid')
  if (binding.authority && (!accountId || !authorizationVersion)) {
    throw new Error('Storage document authority is invalid')
  }
  return {
    providerId,
    profileId,
    documentId,
    ...(binding.containerId ? { containerId: binding.containerId } : {}),
    ...(accountId && authorizationVersion ? { authority: { accountId, authorizationVersion } } : {})
  }
}

/** Collision-free, provider/profile-scoped identity for local mirrors and durable jobs. */
export function storageDocumentKey(binding: StorageDocumentBindingInput): string {
  const resolved = resolveStorageDocumentBinding(binding)
  // S3 configuration generations can represent entirely different endpoints/buckets while
  // retaining the same profile incarnation. Keep their cache/outbox keys generation-scoped.
  // OAuth account providers intentionally keep an account-scoped key so an explicitly
  // confirmed grant adoption can update the row in place.
  if (resolved.providerId === 's3-compatible' && resolved.authority) {
    return JSON.stringify([
      resolved.providerId,
      resolved.profileId,
      resolved.authority.accountId,
      resolved.authority.authorizationVersion,
      resolved.documentId
    ])
  }
  return JSON.stringify([
    resolved.providerId,
    resolved.profileId,
    resolved.authority?.accountId ?? null,
    ...(resolved.containerId ? [resolved.containerId] : []),
    resolved.documentId
  ])
}

/**
 * Authority-less bindings are reserved for legacy or explicitly authority-free providers.
 * Authority-aware adapters must reject them, and durable work must remain owned by the exact
 * account/configuration grant that queued it.
 */
export function storageDocumentAuthorityMatches(
  expected: StorageDocumentAuthority | undefined,
  current: StorageDocumentAuthority | null
): boolean {
  if (!expected) return true
  return (
    current?.accountId === expected.accountId &&
    current.authorizationVersion === expected.authorizationVersion
  )
}

/** Exact equality for persisted rows where an absent authority is meaningful. */
export function storageDocumentAuthoritiesEqual(
  expected: StorageDocumentAuthority | null | undefined,
  current: StorageDocumentAuthority | null | undefined
): boolean {
  if (!expected || !current) return expected == null && current == null
  return (
    expected.accountId === current.accountId &&
    expected.authorizationVersion === current.authorizationVersion
  )
}

/** How much of a transfer is done, for every provider as for Cloud's object uploads. */
export type StorageTransferProgress = CloudTransferProgress

export type StorageDocumentMetadata = {
  name: string
  updatedAt: string
}

/** Provider-owned, structured-clone-safe version token. Missing provider fields stay omitted. */
export type StorageRemoteRevision = Readonly<Record<string, string>>

export type StorageDocument = StorageDocumentMetadata & {
  id: string
  remoteRevision?: StorageRemoteRevision | null
  /** A design or a board, when the provider lists it; providers that cannot say leave it out. */
  kind?: DocumentKind
  thumbnailURL?: string | null
  metadataAuthoritative?: boolean
  /** False when the provider cannot prove whether remote content is newer than a synced cache. */
  contentTimestampAuthoritative?: boolean
  /**
   * The provider's opaque version of the stored bytes, for providers that track revisions. A
   * local copy based on the same revision is current.
   */
  revision?: string | null
  /** The library the document was published as, when the provider keeps libraries. */
  library?: { name: string } | null
}

/** Stored bytes and the revision they are, when the provider tracks revisions. */
export type StorageDocumentContent = {
  bytes: Uint8Array
  revision: string | null
}

export type StoragePutOptions = {
  /**
   * The revision the local bytes were edited from. A provider that tracks revisions refuses
   * the write with `StorageRevisionConflictError` when the stored revision has moved on.
   */
  baseRevision?: string | null
  /** The cover the save drew, which a provider that shows covers, as Cloud does, stores with it. */
  cover?: Uint8Array | null
}

/**
 * Draws a cover of `graph` with `renderer`, starting from `pageId`, the page in view; null when
 * there is nothing to draw.
 */
export type StorageCoverDrawer = (
  graph: SceneGraph,
  renderer: SkiaRenderer,
  pageId: string
) => Uint8Array | null

export type StoragePutResult = {
  /** The revision the write created, or null when the provider does not track revisions. */
  revision: string | null
}

export type StorageTransferOptions = {
  signal?: AbortSignal
  onProgress?: (progress: StorageTransferProgress) => void
  /** Exact account/grant that must still own every provider request in this operation. */
  expectedAuthority?: StorageDocumentAuthority
}

export type StoragePutDocumentOptions = StorageTransferOptions & {
  cover?: Uint8Array | null
  baseRevision?: string | null
  expectedRemoteRevision?: StorageRemoteRevision | null
}

export type StorageGetDocumentResult = {
  revision?: string | null
  bytes: Uint8Array
  metadata: StorageDocumentMetadata
  remoteRevision: StorageRemoteRevision | null
}

export type StoragePutDocumentResult =
  | {
      outcome: 'created' | 'updated'
      revision?: string | null
      remoteRevision: StorageRemoteRevision | null
    }
  | {
      outcome: 'conflict'
      revision?: string | null
      remoteRevision: StorageRemoteRevision | null
    }
  | {
      outcome: 'conflict-copy'
      /** Revision of the original bound document after conflict detection. */
      revision?: string | null
      remoteRevision: StorageRemoteRevision | null
      conflictDocumentId: string
      /** Provider revision of the preserved copy, when available. */
      conflictCopyRevision?: StorageRemoteRevision | null
    }

export type StorageUsage = {
  bytesUsed: number
  objectCount: number
  documentCount: number
}

export type StorageConnectionResult = {
  ok: boolean
  message: string
}

export interface LibraryObjectSummary {
  key: string
  size: number | null
  etag: string | null
}

export interface LibraryObjectValue {
  bytes: Uint8Array | null
  etag: string | null
}

export interface LibraryObjectWriteOptions {
  ifMatch?: string
  ifNoneMatch?: '*'
}

export interface LibraryObjectStore {
  getObject(key: string): Promise<Uint8Array | null>
  getObjectValue?(key: string): Promise<LibraryObjectValue>
  putObject(
    key: string,
    bytes: Uint8Array,
    contentType: string,
    options?: LibraryObjectWriteOptions
  ): Promise<void>
  listObjects(prefix: string): Promise<LibraryObjectSummary[]>
}

export interface StorageAdapter {
  testConnection(options?: Pick<StorageTransferOptions, 'signal'>): Promise<StorageConnectionResult>
  listDocuments(options?: Pick<StorageTransferOptions, 'signal'>): Promise<StorageDocument[]>
  reserveDocumentId?(
    options?: Pick<StorageTransferOptions, 'signal' | 'expectedAuthority'>
  ): Promise<string>
  getAuthority?(
    options?: Pick<StorageTransferOptions, 'signal'>
  ): Promise<StorageDocumentAuthority | null>
  getDocument(id: string, options?: StorageTransferOptions): Promise<StorageGetDocumentResult>
  putDocument(
    id: string,
    bytes: Uint8Array,
    metadata: StorageDocumentMetadata,
    options?: StoragePutDocumentOptions
  ): Promise<StoragePutDocumentResult>
  deleteDocument(
    id: string,
    options?: Pick<StorageTransferOptions, 'signal' | 'expectedAuthority'>
  ): Promise<void>
  getDocumentMetadata?(
    id: string,
    options?: Pick<StorageTransferOptions, 'signal' | 'expectedAuthority'>
  ): Promise<(StorageDocumentMetadata & { remoteRevision: StorageRemoteRevision | null }) | null>
  getUsage(options?: Pick<StorageTransferOptions, 'signal'>): Promise<StorageUsage>
  getThumbnail?(
    id: string,
    options?: Pick<StorageTransferOptions, 'signal' | 'expectedAuthority'>
  ): Promise<Uint8Array | null>
  putThumbnail?(id: string, bytes: Uint8Array, options?: StorageTransferOptions): Promise<void>
  libraryObjects?: LibraryObjectStore
}

export type StoragePreferenceField = {
  id: StorageFieldID
  label: string
  kind: 'text' | 'url'
  required?: boolean
  placeholder?: string
}

export type StorageCredentialField = {
  id: StorageFieldID
  label: string
  required?: boolean
  placeholder?: string
}

export type StorageProviderRuntime = {
  preferences: Readonly<Record<StorageFieldID, string>>
  profileId: string
  credentialManager: CredentialManager
  credentialResolver: CredentialResolver
  resolveCredential(field: StorageFieldID): Promise<string | null>
  containerId?: string
}

export type StorageProviderRegistration = {
  id: StorageProviderID
  label: string
  description: string
  /** Whether durable work must remain bound to an exact account/grant. */
  authorityMode?: 'account-grant' | 'configuration'
  /** User-facing deletion behavior implemented by the provider. */
  deletionMode?: 'trash' | 'permanent'
  /** Whether ordinary local .fig files can be queued through the workspace. */
  supportsLocalFigImport?: boolean
  preferenceFields: readonly StoragePreferenceField[]
  credentialFields: readonly StorageCredentialField[]
  /**
   * Whether the provider keeps its documents' comments itself, as Cloud does: the files it stores
   * then leave them out, and the app reads them from the provider.
   */
  keepsComments?: boolean
  /**
   * Draws the cover the provider shows of each saved file, as Cloud's gallery and link previews
   * do; a provider without one shows none, and its saves draw none.
   */
  drawCover?: StorageCoverDrawer
  createAdapter(runtime: StorageProviderRuntime): StorageAdapter
}

export type StorageAdapterContext = {
  preferences: Readonly<Record<StorageFieldID, string>>
  credentials: CredentialResolver
  credentialManager: CredentialManager
  profileId?: string
  containerId?: string
}
