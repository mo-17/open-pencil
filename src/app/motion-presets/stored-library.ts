import {
  MOTION_PRESET_IDS,
  SHARED_MOTION_PRESET_LIMITS,
  USER_MOTION_PRESET_FORMAT,
  USER_MOTION_PRESET_LIMITS,
  USER_MOTION_PRESET_SCHEMA_VERSION,
  cloneMotionSpec,
  isMotionPresetId,
  parseSharedMotionPresetLibraryState,
  parseUserMotionPresetLibrary,
  serializeUserMotionPresetLibrary,
  type MotionSpec,
  type SharedMotionPresetLibraryState,
  type UserMotionPreset,
  type UserMotionPresetLibrary
} from '@open-pencil/scene-graph/motion'

import { storeError } from './store-errors'
import {
  isUserMotionPresetKey,
  motionUserPresetIdFromKey,
  type MotionPresetLibraryKey
} from './types'

interface ParsedStoredLibrary {
  library: UserMotionPresetLibrary
  sharedLibraries: SharedMotionPresetLibraryState[]
  favorites: MotionPresetLibraryKey[]
}

interface UnknownRecord {
  [key: string]: unknown
}

const LOCAL_MOTION_PRESET_STORAGE_FORMAT = 'openpencil-motion-preset-settings' as const

const LOCAL_MOTION_PRESET_STORAGE_SCHEMA_VERSION = 2 as const

const LEGACY_LOCAL_MOTION_PRESET_STORAGE_MAX_BYTES = USER_MOTION_PRESET_LIMITS.maxJsonBytes + 16_384

const LOCAL_MOTION_PRESET_STORAGE_MAX_BYTES =
  USER_MOTION_PRESET_LIMITS.maxJsonBytes +
  SHARED_MOTION_PRESET_LIMITS.maxAggregateJsonBytes +
  32_768

const LOCAL_MOTION_PRESET_MAX_FAVORITES =
  MOTION_PRESET_IDS.length + USER_MOTION_PRESET_LIMITS.maxPresets

const LOCAL_MOTION_PRESET_MAX_FAVORITE_KEY_LENGTH = 80

const PORTABLE_LIBRARY_KEYS = ['format', 'schemaVersion', 'presets', 'favorites'] as const

const LOCAL_LIBRARY_V1_KEYS = ['format', 'schemaVersion', 'library', 'favorites'] as const

const LOCAL_LIBRARY_V2_KEYS = [
  'format',
  'schemaVersion',
  'library',
  'favorites',
  'sharedLibraries'
] as const

function objectRecord(value: unknown): UnknownRecord | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null ? (value as UnknownRecord) : null
}

function strictRecord(
  value: unknown,
  allowedKeys: readonly string[],
  message: string
): UnknownRecord {
  const record = objectRecord(value)
  if (!record) throw storeError('invalid-library', message)
  for (const key of Object.keys(record)) {
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') {
      throw storeError('invalid-library', `Unsafe motion preset library field: ${key}`)
    }
    if (!allowedKeys.includes(key)) {
      throw storeError('invalid-library', `Unknown motion preset library field: ${key}`)
    }
  }
  return record
}

export function userPresetById(
  library: UserMotionPresetLibrary,
  id: string
): UserMotionPreset | undefined {
  return library.presets.find((preset) => preset.id === id)
}

export function parseSharedLibraries(value: unknown): SharedMotionPresetLibraryState[] {
  const rawLibraries = value ?? []
  if (!Array.isArray(rawLibraries)) {
    throw storeError('invalid-library', 'Shared motion preset libraries must be an array.')
  }
  if (rawLibraries.length > SHARED_MOTION_PRESET_LIMITS.maxLibraries) {
    throw storeError(
      'invalid-library',
      `At most ${SHARED_MOTION_PRESET_LIMITS.maxLibraries} shared motion preset libraries are supported.`
    )
  }
  let libraries: SharedMotionPresetLibraryState[]
  try {
    libraries = rawLibraries.map(parseSharedMotionPresetLibraryState)
  } catch (cause) {
    throw storeError(
      'invalid-library',
      cause instanceof Error ? cause.message : 'Invalid shared motion preset library.',
      cause
    )
  }
  const ids = new Set<string>()
  for (const entry of libraries) {
    const id = entry.manifest.library.id
    if (ids.has(id)) {
      throw storeError('invalid-library', `Duplicate shared motion preset library: ${id}`)
    }
    ids.add(id)
  }
  const bytes = new TextEncoder().encode(JSON.stringify(libraries)).byteLength
  if (bytes > SHARED_MOTION_PRESET_LIMITS.maxAggregateJsonBytes) {
    throw storeError(
      'invalid-library',
      `Shared motion preset data may not exceed ${SHARED_MOTION_PRESET_LIMITS.maxAggregateJsonBytes} bytes.`
    )
  }
  return libraries
}

export function portableMotionSnapshot(motion: MotionSpec): MotionSpec {
  const snapshot = cloneMotionSpec(motion)
  delete snapshot.preset
  return snapshot
}

function favoriteSortKey(key: MotionPresetLibraryKey): string {
  return key.startsWith('builtin:') ? `0:${key}` : `1:${key}`
}

export function sortedFavorites(
  values: Iterable<MotionPresetLibraryKey>
): MotionPresetLibraryKey[] {
  return [...new Set(values)].sort((left, right) =>
    favoriteSortKey(left).localeCompare(favoriteSortKey(right), 'en')
  )
}

export function isKnownFavoriteKey(key: string, library: UserMotionPresetLibrary): boolean {
  if (key.startsWith('builtin:')) return isMotionPresetId(key.slice('builtin:'.length))
  return (
    isUserMotionPresetKey(key) && Boolean(userPresetById(library, motionUserPresetIdFromKey(key)))
  )
}

function assertLocalJSONSize(json: string): void {
  if (new TextEncoder().encode(json).byteLength > LOCAL_MOTION_PRESET_STORAGE_MAX_BYTES) {
    throw storeError(
      'invalid-library',
      `Motion preset data may not exceed ${LOCAL_MOTION_PRESET_STORAGE_MAX_BYTES} bytes.`
    )
  }
}

function localJSONByteLength(json: string): number {
  return new TextEncoder().encode(json).byteLength
}

function assertLegacyLocalJSONSize(json: string): void {
  if (localJSONByteLength(json) > LEGACY_LOCAL_MOTION_PRESET_STORAGE_MAX_BYTES) {
    throw storeError(
      'invalid-library',
      `Motion preset data may not exceed ${LEGACY_LOCAL_MOTION_PRESET_STORAGE_MAX_BYTES} bytes.`
    )
  }
}

function parseFavorites(
  value: unknown,
  library: UserMotionPresetLibrary
): MotionPresetLibraryKey[] {
  const rawFavorites = value ?? []
  if (!Array.isArray(rawFavorites) || !rawFavorites.every((key) => typeof key === 'string')) {
    throw storeError('invalid-library', 'Motion preset favorites must be an array of keys.')
  }
  if (rawFavorites.length > LOCAL_MOTION_PRESET_MAX_FAVORITES) {
    throw storeError(
      'invalid-library',
      `Motion preset favorites may contain at most ${LOCAL_MOTION_PRESET_MAX_FAVORITES} keys.`
    )
  }
  for (const key of rawFavorites) {
    if (Array.from(key).length > LOCAL_MOTION_PRESET_MAX_FAVORITE_KEY_LENGTH) {
      throw storeError('invalid-library', 'Motion preset favorite keys are too long.')
    }
    if (!isKnownFavoriteKey(key, library)) {
      throw storeError('invalid-library', `Unknown motion preset favorite: ${key}`)
    }
  }
  return sortedFavorites(rawFavorites as MotionPresetLibraryKey[])
}

function storedLibraryKeys(localEnvelope: boolean, localSchema: unknown): readonly string[] {
  if (!localEnvelope) return PORTABLE_LIBRARY_KEYS
  return localSchema === LOCAL_MOTION_PRESET_STORAGE_SCHEMA_VERSION
    ? LOCAL_LIBRARY_V2_KEYS
    : LOCAL_LIBRARY_V1_KEYS
}

function assertStoredLibrarySchema(record: UnknownRecord, localEnvelope: boolean): void {
  if (localEnvelope) {
    if (
      typeof record.schemaVersion === 'number' &&
      record.schemaVersion > LOCAL_MOTION_PRESET_STORAGE_SCHEMA_VERSION
    ) {
      throw storeError(
        'future-schema',
        `This local motion preset data uses unsupported schema version ${record.schemaVersion}.`
      )
    }
    if (
      record.schemaVersion !== 1 &&
      record.schemaVersion !== LOCAL_MOTION_PRESET_STORAGE_SCHEMA_VERSION
    ) {
      throw storeError('invalid-library', 'Unsupported local motion preset data schema.')
    }
    return
  }

  if (record.format !== USER_MOTION_PRESET_FORMAT) {
    throw storeError('invalid-library', 'Unknown motion preset file format.')
  }
  if (
    typeof record.schemaVersion === 'number' &&
    record.schemaVersion > USER_MOTION_PRESET_SCHEMA_VERSION
  ) {
    throw storeError(
      'future-schema',
      `This motion preset library uses unsupported schema version ${record.schemaVersion}.`
    )
  }
}

function parseStoredUserLibrary(
  record: UnknownRecord,
  localEnvelope: boolean
): UserMotionPresetLibrary {
  try {
    return localEnvelope
      ? parseUserMotionPresetLibrary(record.library)
      : parseUserMotionPresetLibrary({
          format: record.format,
          schemaVersion: record.schemaVersion,
          presets: record.presets
        })
  } catch (cause) {
    throw storeError(
      'invalid-library',
      cause instanceof Error ? cause.message : 'The saved motion preset library is invalid.',
      cause
    )
  }
}

export function parseStoredLibrary(json: string): ParsedStoredLibrary {
  assertLocalJSONSize(json)
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch (cause) {
    assertLegacyLocalJSONSize(json)
    throw storeError('invalid-json', 'The saved motion preset library is not valid JSON.', cause)
  }

  const candidate = objectRecord(value)
  if (!candidate) {
    throw storeError('invalid-library', 'The saved motion preset library must be an object.')
  }

  const localEnvelope = candidate.format === LOCAL_MOTION_PRESET_STORAGE_FORMAT
  const localSchema = localEnvelope ? candidate.schemaVersion : undefined
  if (!localEnvelope || localSchema !== LOCAL_MOTION_PRESET_STORAGE_SCHEMA_VERSION) {
    assertLegacyLocalJSONSize(json)
  }
  const record = strictRecord(
    candidate,
    storedLibraryKeys(localEnvelope, localSchema),
    'The saved motion preset library must be an object.'
  )
  assertStoredLibrarySchema(record, localEnvelope)
  const library = parseStoredUserLibrary(record, localEnvelope)

  return {
    library,
    sharedLibraries:
      localEnvelope && record.schemaVersion === LOCAL_MOTION_PRESET_STORAGE_SCHEMA_VERSION
        ? parseSharedLibraries(record.sharedLibraries)
        : [],
    favorites: parseFavorites(record.favorites, library)
  }
}

export function serializeLocalMotionPresetLibrary(
  library: UserMotionPresetLibrary,
  favorites: readonly MotionPresetLibraryKey[],
  sharedLibraries: readonly SharedMotionPresetLibraryState[] = []
): string {
  const parsedLibrary = parseUserMotionPresetLibrary(library)
  const canonical = JSON.parse(serializeUserMotionPresetLibrary(parsedLibrary)) as unknown
  const parsedFavorites = parseFavorites([...favorites], parsedLibrary)
  const parsedSharedLibraries = parseSharedLibraries([...sharedLibraries])
  return `${JSON.stringify(
    {
      format: LOCAL_MOTION_PRESET_STORAGE_FORMAT,
      schemaVersion: LOCAL_MOTION_PRESET_STORAGE_SCHEMA_VERSION,
      library: canonical,
      favorites: parsedFavorites,
      sharedLibraries: parsedSharedLibraries
    },
    null,
    2
  )}\n`
}
