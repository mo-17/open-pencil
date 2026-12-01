import { sumBy } from 'es-toolkit'
import * as v from 'valibot'

import { LibraryRevisionConflictError } from '@open-pencil/core/library'
import { extractFigThumbnailFromReader } from '@open-pencil/fig'
import { appendAll } from '@open-pencil/std/arrays'
import { errorMessage } from '@open-pencil/std/errors'

import { isTauri } from '@/app/tauri/env'

import {
  NAMESPACE_MARKER_BODY,
  STORAGE_DOCUMENTS_PREFIX,
  STORAGE_NAMESPACE,
  STORAGE_NAMESPACE_MARKER,
  documentFigKey,
  documentIdFromFigKey,
  documentMetaKey,
  documentThumbnailKey
} from '../namespace'
import type {
  StorageAdapter,
  StorageDocument,
  StorageDocumentAuthority,
  StorageGetDocumentResult,
  StorageDocumentMetadata,
  StorageProviderRuntime,
  StorageTransferProgress,
  StorageTransferOptions
} from '../types'
import { assertS3StorageAuthority, ensureS3StorageAuthority } from './authority'
import {
  S3HttpError,
  deleteObject,
  getObject,
  getObjectValue,
  getObjectRange,
  headObject,
  headObjectSize,
  listObjects,
  putObject,
  type DownloadProgress,
  type UploadProgress
} from './client'
import { CloudCORSError, formatBrowserCORSHelpMessage, isLikelyCORSOrNetworkError } from './cors'
import { assertS3LegacyMigrationComplete } from './legacy-migration-state'
import type { S3CompatibleConfig, S3ConnectionResult } from './types'

const ENDPOINT_FIELD = 'endpoint'
const BUCKET_FIELD = 'bucket'
const REGION_FIELD = 'region'
const ACCESS_KEY_FIELD = 'access-key-id'
const SECRET_KEY_FIELD = 'secret-access-key'

function requiredPreference(runtime: StorageProviderRuntime, field: string): string {
  const value = runtime.preferences[field]?.trim()
  if (!value) throw new Error(`S3 ${field} is required`)
  return value
}

async function resolveConfig(
  runtime: StorageProviderRuntime,
  expectedAuthority?: StorageDocumentAuthority,
  authorityRequired = false
): Promise<S3CompatibleConfig> {
  assertS3StorageAuthority(runtime.profileId, expectedAuthority, authorityRequired)
  const [accessKeyId, secretAccessKey] = await Promise.all([
    runtime.resolveCredential(ACCESS_KEY_FIELD),
    runtime.resolveCredential(SECRET_KEY_FIELD)
  ])
  // Credential replacement rotates before the secret write. Recheck after resolution so
  // a job cannot combine a stale profile snapshot with a replacement credential.
  assertS3StorageAuthority(runtime.profileId, expectedAuthority, authorityRequired)
  if (!accessKeyId || !secretAccessKey) throw new Error('S3 credentials are required')

  const region = runtime.preferences[REGION_FIELD]?.trim()
  return {
    endpoint: requiredPreference(runtime, ENDPOINT_FIELD),
    bucket: requiredPreference(runtime, BUCKET_FIELD),
    accessKeyId,
    secretAccessKey,
    ...(region ? { region } : {})
  }
}

/** Each field falls back on its own; only a document with both fields is authoritative. */
const documentMetadataSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({
    name: v.fallback(
      v.nullable(
        v.pipe(
          v.string(),
          v.check((name) => name.trim() !== '')
        )
      ),
      null
    ),
    updatedAt: v.fallback(v.nullable(v.pipe(v.string(), v.nonEmpty())), null)
  })
)

function parseMetadata(
  bytes: Uint8Array | null,
  fallback: StorageDocumentMetadata
): { metadata: StorageDocumentMetadata; authoritative: boolean } {
  if (!bytes) return { metadata: fallback, authoritative: false }
  const parsed = v.safeParse(documentMetadataSchema, new TextDecoder().decode(bytes))
  if (!parsed.success) return { metadata: fallback, authoritative: false }
  const { name, updatedAt } = parsed.output
  return {
    metadata: { name: name ?? fallback.name, updatedAt: updatedAt ?? fallback.updatedAt },
    authoritative: name !== null && updatedAt !== null
  }
}

function connectionErrorMessage(error: unknown, isCORS: boolean): string {
  if (isCORS) return formatBrowserCORSHelpMessage()
  return errorMessage(error)
}

function forwardProgress<T extends { totalBytes: number | null }>(
  options: StorageTransferOptions | undefined,
  transferredBytes: (progress: T) => number
): ((progress: T) => void) | undefined {
  const onProgress = options?.onProgress
  return onProgress
    ? (progress) =>
        onProgress({
          transferredBytes: transferredBytes(progress),
          totalBytes: progress.totalBytes
        })
    : undefined
}

async function getMetadataBytes(
  config: S3CompatibleConfig,
  id: string,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  return getObject(config, documentMetaKey(id), undefined, signal).catch((error: unknown) => {
    if (signal?.aborted) throw error
    console.warn('[Storage] Document metadata fetch failed:', id, error)
    return null
  })
}

async function ensureNamespace(config: S3CompatibleConfig, signal?: AbortSignal): Promise<void> {
  if (await headObject(config, STORAGE_NAMESPACE_MARKER, signal)) return
  try {
    await putObject(
      config,
      STORAGE_NAMESPACE_MARKER,
      NAMESPACE_MARKER_BODY,
      'application/json',
      undefined,
      signal
    )
  } catch (error) {
    if (error instanceof S3HttpError && (error.status === 403 || error.status === 401)) {
      throw new Error('Cannot write to this bucket. Check access permissions and bucket name.')
    }
    throw error
  }
}

export interface S3StorageAdapter extends StorageAdapter {
  testConnection(options?: Pick<StorageTransferOptions, 'signal'>): Promise<S3ConnectionResult>
  getDocument(id: string, options?: StorageTransferOptions): Promise<StorageGetDocumentResult>
  /** Compatibility overload for the pre-options cancellation/progress call shape. */
  getDocument(
    id: string,
    onProgress: ((progress: StorageTransferProgress) => void) | undefined,
    signal?: AbortSignal
  ): Promise<StorageGetDocumentResult>
}

export function createS3StorageAdapter(runtime: StorageProviderRuntime): S3StorageAdapter {
  return {
    async getAuthority(options) {
      options?.signal?.throwIfAborted()
      return ensureS3StorageAuthority(runtime.profileId)
    },

    async testConnection(options) {
      const authority = ensureS3StorageAuthority(runtime.profileId)
      assertS3LegacyMigrationComplete(runtime.profileId, authority)
      const config = await resolveConfig(runtime)
      try {
        await ensureNamespace(config, options?.signal)
        await listObjects(config, STORAGE_DOCUMENTS_PREFIX, options?.signal)
      } catch (error) {
        if (options?.signal?.aborted) throw error
        const isCORS =
          error instanceof CloudCORSError || (!isTauri() && isLikelyCORSOrNetworkError(error))
        return {
          ok: false,
          message: connectionErrorMessage(error, isCORS),
          corsApplied: false,
          isCORSFailure: isCORS,
          corsError: null
        }
      }

      return {
        ok: true,
        message: 'Connected. Storage namespace is ready.',
        corsApplied: false,
        isCORSFailure: false,
        corsError: null
      }
    },

    async listDocuments(options) {
      const config = await resolveConfig(runtime)
      const objects = await listObjects(config, STORAGE_DOCUMENTS_PREFIX, options?.signal)
      const entries = objects
        .map((object) => {
          const id = documentIdFromFigKey(object.key)
          return id ? { id, lastModified: object.lastModified } : null
        })
        .filter((entry): entry is { id: string; lastModified: string | null } => entry !== null)

      const documents: StorageDocument[] = []
      // Bound sidecar reads so large buckets do not open hundreds of requests at once.
      for (let offset = 0; offset < entries.length; offset += 12) {
        const batch = entries.slice(offset, offset + 12)
        appendAll(
          documents,
          await Promise.all(
            batch.map(async ({ id, lastModified }) => {
              const fallback = {
                name: id,
                updatedAt: lastModified ?? new Date(0).toISOString()
              }
              const metadataBytes = await getMetadataBytes(config, id, options?.signal)
              const { metadata, authoritative } = parseMetadata(metadataBytes, fallback)
              return {
                id,
                ...metadata,
                metadataAuthoritative: authoritative,
                contentTimestampAuthoritative: lastModified !== null
              } satisfies StorageDocument
            })
          )
        )
      }
      return documents.sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))
    },

    async getDocument(
      id: string,
      optionsOrProgress?: StorageTransferOptions | ((progress: StorageTransferProgress) => void),
      legacySignal?: AbortSignal
    ) {
      const options: StorageTransferOptions | undefined =
        typeof optionsOrProgress === 'function' || legacySignal
          ? {
              ...(typeof optionsOrProgress === 'function' ? { onProgress: optionsOrProgress } : {}),
              ...(legacySignal ? { signal: legacySignal } : {})
            }
          : optionsOrProgress
      options?.signal?.throwIfAborted()
      const config = await resolveConfig(runtime, options?.expectedAuthority)
      const bytes = await getObject(
        config,
        documentFigKey(id),
        forwardProgress<DownloadProgress>(options, (progress) => progress.receivedBytes),
        options?.signal
      )
      if (!bytes) throw new Error(`Document not found: ${id}`)
      const metadataBytes = await getMetadataBytes(config, id, options?.signal)
      const { metadata } = parseMetadata(metadataBytes, {
        name: id,
        updatedAt: new Date(0).toISOString()
      })
      return { bytes, metadata, remoteRevision: null, revision: null }
    },

    async putDocument(id, bytes, metadata, options) {
      const config = await resolveConfig(runtime, options?.expectedAuthority, true)
      if (options?.expectedRemoteRevision) {
        throw new Error('S3-compatible storage does not support remote revision preconditions')
      }
      const existed = await headObject(config, documentFigKey(id), options?.signal)
      assertS3StorageAuthority(runtime.profileId, options?.expectedAuthority, true)
      await putObject(
        config,
        documentFigKey(id),
        bytes,
        'application/octet-stream',
        forwardProgress<UploadProgress>(options, (progress) => progress.sentBytes),
        options?.signal
      )
      assertS3StorageAuthority(runtime.profileId, options?.expectedAuthority, true)
      await putObject(
        config,
        documentMetaKey(id),
        JSON.stringify({
          name: metadata.name,
          updatedAt: metadata.updatedAt || new Date().toISOString()
        }),
        'application/json',
        undefined,
        options?.signal
      )
      return { outcome: existed ? 'updated' : 'created', remoteRevision: null, revision: null }
    },

    async getDocumentMetadata(id, options) {
      const config = await resolveConfig(runtime, options?.expectedAuthority)
      const bytes = await getObject(config, documentMetaKey(id), undefined, options?.signal)
      if (!bytes) return null
      const parsed = parseMetadata(bytes, {
        name: id,
        updatedAt: new Date(0).toISOString()
      })
      return parsed.authoritative ? { ...parsed.metadata, remoteRevision: null } : null
    },

    async deleteDocument(id, options) {
      const config = await resolveConfig(runtime, options?.expectedAuthority, true)
      const results = await Promise.allSettled([
        deleteObject(config, documentFigKey(id), options?.signal),
        deleteObject(config, documentMetaKey(id), options?.signal),
        deleteObject(config, documentThumbnailKey(id), options?.signal)
      ])
      const failure = results.find(
        (result): result is PromiseRejectedResult => result.status === 'rejected'
      )
      if (failure) throw failure.reason
    },

    async getUsage(options) {
      const config = await resolveConfig(runtime)
      const objects = await listObjects(config, `${STORAGE_NAMESPACE}/`, options?.signal)
      return {
        bytesUsed: sumBy(objects, (object) => object.size ?? 0),
        objectCount: objects.length,
        documentCount: objects.filter((object) => documentIdFromFigKey(object.key)).length
      }
    },

    async putThumbnail(id, bytes, options) {
      const config = await resolveConfig(runtime, options?.expectedAuthority, true)
      await putObject(
        config,
        documentThumbnailKey(id),
        bytes,
        'image/jpeg',
        options?.onProgress
          ? (progress) =>
              options.onProgress?.({
                transferredBytes: progress.sentBytes,
                totalBytes: progress.totalBytes
              })
          : undefined,
        options?.signal
      )
    },

    async getThumbnail(id, options) {
      const config = await resolveConfig(runtime, options?.expectedAuthority)
      const figKey = documentFigKey(id)
      const size = await headObjectSize(config, figKey, options?.signal)
      if (size == null) return null
      return extractFigThumbnailFromReader({
        size,
        async read(start: number, endExclusive: number) {
          return (
            (await getObjectRange(config, figKey, start, endExclusive, options?.signal)) ??
            new Uint8Array()
          )
        }
      })
    },

    libraryObjects: {
      async getObject(key) {
        return getObject(await resolveConfig(runtime), key)
      },
      async getObjectValue(key) {
        return getObjectValue(await resolveConfig(runtime), key)
      },
      async putObject(key, bytes, contentType, options) {
        try {
          await putObject(await resolveConfig(runtime), key, bytes, contentType, undefined, options)
        } catch (error) {
          if (error instanceof S3HttpError && (error.status === 409 || error.status === 412)) {
            throw new LibraryRevisionConflictError()
          }
          throw error
        }
      },
      async listObjects(prefix) {
        return (await listObjects(await resolveConfig(runtime), prefix)).map((object) => ({
          key: object.key,
          size: object.size,
          etag: null
        }))
      }
    }
  }
}
