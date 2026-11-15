import {
  type StorageDocumentBinding,
  type StoragePutDocumentResult
} from '@/app/integrations/storage'
import { type LocalCanvasMeta, type LocalCanvasStore } from '@/app/storage/local-store'

const MAX_CONFLICT_COPY_NAME_BYTES = 512

const CONFLICT_COPY_NAME_SUFFIX = ' (preserved conflict copy).fig'

function truncateUtf8(value: string, maxBytes: number): string {
  const encoder = new TextEncoder()
  let output = ''
  let usedBytes = 0
  for (const character of value) {
    const size = encoder.encode(character).byteLength
    if (usedBytes + size > maxBytes) break
    output += character
    usedBytes += size
  }
  return output
}

/** Bounded local label used until Drive reconciliation supplies the provider-owned name. */
export function conflictCopyIndexName(originalName: string): string {
  const cleaned = Array.from(originalName.trim(), (character) => {
    const code = character.charCodeAt(0)
    return code < 32 || code === 127 || character === '/' || character === '\\' ? '' : character
  }).join('')
  const base = (cleaned || 'Untitled').replace(/\.fig$/i, '') || 'Untitled'
  const suffixBytes = new TextEncoder().encode(CONFLICT_COPY_NAME_SUFFIX).byteLength
  return `${truncateUtf8(base, MAX_CONFLICT_COPY_NAME_BYTES - suffixBytes)}${CONFLICT_COPY_NAME_SUFFIX}`
}

type ConflictCopyResult = Extract<StoragePutDocumentResult, { outcome: 'conflict-copy' }>

export async function recordStorageConflictCopy(
  store: LocalCanvasStore,
  binding: StorageDocumentBinding,
  original: Pick<LocalCanvasMeta, 'name'>,
  result: ConflictCopyResult,
  now = new Date(),
  expectedRevision?: number
): Promise<boolean> {
  const updatedAt = now.toISOString()
  const record = await store.recordConflictCopy(
    binding,
    {
      copy: {
        id: result.conflictDocumentId,
        providerId: binding.providerId,
        profileId: binding.profileId,
        containerId: binding.containerId,
        authority: binding.authority ?? null,
        name: conflictCopyIndexName(original.name),
        updatedAt,
        syncStatus: 'synced',
        conflictRevision: null,
        lastSyncedAt: updatedAt,
        lastSyncError: null,
        remoteRevision: result.conflictCopyRevision ?? null,
        hasFig: false
      },
      originalRemoteRevision: result.remoteRevision,
      originalLastSyncError: `Remote conflict preserved as ${result.conflictDocumentId}`
    },
    expectedRevision === undefined
      ? undefined
      : {
          expectedRevision,
          expectedAuthority: binding.authority ?? null
        }
  )
  return record !== null
}
