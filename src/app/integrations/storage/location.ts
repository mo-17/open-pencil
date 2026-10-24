import {
  storageDocumentAuthoritiesEqual,
  type StorageDocumentBinding,
  type StorageLocation
} from './types'

export const DEFAULT_STORAGE_PROFILE = 'default'

export function storageProfileId(
  location: Omit<StorageLocation, 'authority'> & { authority?: StorageLocation['authority'] | null }
): string {
  return location.profileId ?? DEFAULT_STORAGE_PROFILE
}

export function sameStorageLocation(first: StorageLocation, second: StorageLocation): boolean {
  return (
    first.providerId === second.providerId &&
    storageProfileId(first) === storageProfileId(second) &&
    first.containerId === second.containerId &&
    storageDocumentAuthoritiesEqual(first.authority, second.authority)
  )
}

export function sameStorageDocument(
  first: StorageDocumentBinding,
  second: StorageDocumentBinding
): boolean {
  return sameStorageLocation(first, second) && first.documentId === second.documentId
}

/** The location part of a binding or stored row, without its document. */
export function storageLocationOf(
  source: Omit<StorageLocation, 'authority'> & { authority?: StorageLocation['authority'] | null }
): StorageLocation {
  const location: StorageLocation = { providerId: source.providerId }
  if (source.profileId !== undefined) location.profileId = source.profileId
  if (source.containerId !== undefined) location.containerId = source.containerId
  if (source.authority) location.authority = { ...source.authority }
  return location
}
