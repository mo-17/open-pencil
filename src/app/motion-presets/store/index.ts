import {
  acceptSharedMotionPresetLibraryUpdate,
  checkSharedMotionPresetLibraryUpdate,
  createUserMotionPreset,
  createUserMotionPresetLibrary,
  instantiateSharedMotionPreset,
  instantiateUserMotionPreset,
  mergeUserMotionPresetLibraries,
  noteSharedMotionPresetLibraryUpdate,
  parseSharedMotionPresetLibraryState,
  parseSharedMotionPresetManifest,
  parseUserMotionPresetLibrary,
  removeUserMotionPreset,
  renameUserMotionPreset,
  serializeUserMotionPresetLibrary,
  userMotionPresetNameKey,
  updateUserMotionPreset,
  type MotionPresetMergePolicy,
  type MotionSpec,
  type SharedMotionPresetLibraryState,
  type SharedMotionPresetUpdateCheck,
  type UserMotionPreset,
  type UserMotionPresetCategory,
  type UserMotionPresetLibrary
} from '@open-pencil/scene-graph/motion'

import {
  browserMotionPresetStorage,
  readMotionPresetStorage,
  removeMotionPresetStorage,
  writeMotionPresetStorage,
  type MotionPresetKeyValueStorage
} from '@/app/motion-presets/storage'
import { type MotionPresetLibraryStoreError, storeError, asStoreError } from './errors'
import {
  parseSharedLibraries,
  parseStoredLibrary,
  sortedFavorites,
  serializeLocalMotionPresetLibrary,
  userPresetById,
  portableMotionSnapshot,
  isKnownFavoriteKey
} from '@/app/motion-presets/stored-library'
import { userMotionPresetKey, type MotionPresetLibraryKey } from '@/app/motion-presets/types'
export { serializeLocalMotionPresetLibrary } from '@/app/motion-presets/stored-library'
export {
  type MotionPresetLibraryStoreErrorCode,
  MotionPresetLibraryStoreError
} from './errors'

export interface MotionPresetLibraryStoreSnapshot {
  readonly library: UserMotionPresetLibrary
  readonly sharedLibraries: readonly SharedMotionPresetLibraryState[]
  readonly favorites: readonly MotionPresetLibraryKey[]
  readonly blocked: boolean
  readonly error: MotionPresetLibraryStoreError | null
}

export interface CreateLocalMotionPresetInput {
  readonly id?: string
  readonly name: string
  readonly description?: string
  readonly category?: UserMotionPresetCategory
  readonly motion: MotionSpec
}

export interface UpdateLocalMotionPresetInput {
  readonly description?: string | null
  readonly category?: UserMotionPresetCategory
  readonly motion?: MotionSpec
}

export interface EditLocalMotionPresetInput {
  readonly name: string
  readonly description?: string | null
  readonly category: UserMotionPresetCategory
  readonly motion?: MotionSpec
}

export interface CreateMotionPresetLibraryStoreOptions {
  readonly storage?: MotionPresetKeyValueStorage | null
  readonly createId?: () => string
}

type StoreListener = (snapshot: MotionPresetLibraryStoreSnapshot) => void

function sharedLibraryById(
  libraries: readonly SharedMotionPresetLibraryState[],
  id: string
): SharedMotionPresetLibraryState | undefined {
  return libraries.find((entry) => entry.manifest.library.id === id)
}

function defaultCreateId(): string {
  if (!('crypto' in globalThis) || typeof globalThis.crypto.randomUUID !== 'function') {
    throw storeError(
      'invalid-library',
      'Secure random identifiers are unavailable in this runtime.'
    )
  }
  return `user-${globalThis.crypto.randomUUID()}`
}

export function createMotionPresetLibraryStore(
  options: CreateMotionPresetLibraryStoreOptions = {}
) {
  const storage = options.storage === undefined ? browserMotionPresetStorage() : options.storage
  const createId = options.createId ?? defaultCreateId
  const listeners = new Set<StoreListener>()
  let library = createUserMotionPresetLibrary()
  let sharedLibraries: SharedMotionPresetLibraryState[] = []
  let favorites: MotionPresetLibraryKey[] = []
  let blocked = false
  let error: MotionPresetLibraryStoreError | null = null

  function snapshot(): MotionPresetLibraryStoreSnapshot {
    return {
      library: parseUserMotionPresetLibrary(library),
      sharedLibraries: parseSharedLibraries(sharedLibraries),
      favorites: [...favorites],
      blocked,
      error
    }
  }

  function notify(): void {
    const value = snapshot()
    for (const listener of listeners) listener(value)
  }

  function setError(next: MotionPresetLibraryStoreError | null, nextBlocked = blocked): void {
    error = next
    blocked = nextBlocked
    notify()
  }

  function load(): MotionPresetLibraryStoreSnapshot {
    const result = readMotionPresetStorage(storage)
    if (result.error) {
      setError(storeError('read-failed', result.error.message, result.error), true)
      return snapshot()
    }
    if (result.value === null) {
      library = createUserMotionPresetLibrary()
      sharedLibraries = []
      favorites = []
      blocked = false
      error = null
      notify()
      return snapshot()
    }
    try {
      const parsed = parseStoredLibrary(result.value)
      library = parsed.library
      sharedLibraries = parsed.sharedLibraries
      favorites = parsed.favorites
      blocked = false
      error = null
    } catch (cause) {
      error = asStoreError(cause)
      blocked = true
    }
    notify()
    return snapshot()
  }

  function assertWritable(): void {
    if (!blocked) return
    throw storeError(
      'blocked',
      'The local motion preset library is preserved because its stored data could not be read. Import a valid library before editing.'
    )
  }

  function commit(
    nextLibrary: UserMotionPresetLibrary,
    nextFavorites: Iterable<MotionPresetLibraryKey>,
    nextSharedLibraries: readonly SharedMotionPresetLibraryState[] = sharedLibraries
  ): MotionPresetLibraryStoreSnapshot {
    const nextFavoriteList = sortedFavorites(nextFavorites)
    const nextSharedLibraryList = parseSharedLibraries([...nextSharedLibraries])
    const writeError = writeMotionPresetStorage(
      storage,
      serializeLocalMotionPresetLibrary(nextLibrary, nextFavoriteList, nextSharedLibraryList)
    )
    if (writeError) {
      const failure = storeError('write-failed', writeError.message, writeError)
      setError(failure, blocked)
      throw failure
    }
    library = nextLibrary
    sharedLibraries = nextSharedLibraryList
    favorites = nextFavoriteList
    blocked = false
    error = null
    notify()
    return snapshot()
  }

  function assertUniqueName(name: string, exceptId?: string): void {
    const candidate = userMotionPresetNameKey(name)
    if (!candidate) throw storeError('invalid-library', 'Motion preset name cannot be empty.')
    const duplicate = library.presets.some(
      (preset) => preset.id !== exceptId && userMotionPresetNameKey(preset.name) === candidate
    )
    if (duplicate)
      throw storeError('duplicate-name', `A motion preset named “${name.trim()}” already exists.`)
  }

  function requireUserPreset(id: string): UserMotionPreset {
    const preset = userPresetById(library, id)
    if (!preset) throw storeError('unknown-preset', `Unknown user motion preset: ${id}`)
    return preset
  }

  function publicUserPreset(id: string): UserMotionPreset {
    const preset = createUserMotionPresetLibrary([requireUserPreset(id)]).presets[0]
    return preset
  }

  function createPreset(input: CreateLocalMotionPresetInput): UserMotionPreset {
    assertWritable()
    assertUniqueName(input.name)
    const id = input.id ?? createId()
    const nextLibrary = createUserMotionPreset(library, {
      id,
      name: input.name,
      ...(input.description === undefined ? {} : { description: input.description }),
      category: input.category ?? 'custom',
      motion: portableMotionSnapshot(input.motion)
    })
    commit(nextLibrary, favorites)
    return publicUserPreset(id)
  }

  function updatePreset(id: string, updates: UpdateLocalMotionPresetInput): UserMotionPreset {
    assertWritable()
    requireUserPreset(id)
    const nextLibrary = updateUserMotionPreset(library, id, {
      ...updates,
      ...(updates.motion === undefined ? {} : { motion: portableMotionSnapshot(updates.motion) })
    })
    commit(nextLibrary, favorites)
    return publicUserPreset(id)
  }

  function renamePreset(id: string, name: string): UserMotionPreset {
    assertWritable()
    requireUserPreset(id)
    assertUniqueName(name, id)
    const nextLibrary = renameUserMotionPreset(library, id, name)
    commit(nextLibrary, favorites)
    return publicUserPreset(id)
  }

  function editPreset(id: string, updates: EditLocalMotionPresetInput): UserMotionPreset {
    assertWritable()
    requireUserPreset(id)
    assertUniqueName(updates.name, id)
    const renamed = renameUserMotionPreset(library, id, updates.name)
    const nextLibrary = updateUserMotionPreset(renamed, id, {
      description: updates.description ?? null,
      category: updates.category,
      ...(updates.motion === undefined ? {} : { motion: portableMotionSnapshot(updates.motion) })
    })
    commit(nextLibrary, favorites)
    return publicUserPreset(id)
  }

  function deletePreset(id: string): MotionPresetLibraryStoreSnapshot {
    assertWritable()
    requireUserPreset(id)
    const nextLibrary = removeUserMotionPreset(library, id)
    const deletedKey = userMotionPresetKey(id)
    return commit(
      nextLibrary,
      favorites.filter((key) => key !== deletedKey)
    )
  }

  function toggleFavorite(key: MotionPresetLibraryKey): MotionPresetLibraryStoreSnapshot {
    assertWritable()
    if (!isKnownFavoriteKey(key, library)) {
      throw storeError('unknown-preset', `Unknown motion preset favorite: ${key}`)
    }
    const next = new Set(favorites)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return commit(library, next)
  }

  function importJSON(
    json: string,
    policy: MotionPresetMergePolicy = 'error'
  ): MotionPresetLibraryStoreSnapshot {
    const incoming = parseStoredLibrary(json)
    const baseLibrary = blocked ? createUserMotionPresetLibrary() : library
    const baseFavorites = blocked ? [] : favorites
    let merged: UserMotionPresetLibrary
    try {
      merged = mergeUserMotionPresetLibraries(baseLibrary, incoming.library, policy)
    } catch (cause) {
      const failure = asStoreError(cause)
      setError(failure, blocked)
      throw failure
    }
    const mergedFavorites = [...baseFavorites, ...incoming.favorites].filter((key) =>
      isKnownFavoriteKey(key, merged)
    )
    return commit(merged, mergedFavorites)
  }

  function exportJSON(): string {
    assertWritable()
    return serializeUserMotionPresetLibrary(library)
  }

  function instantiatePreset(id: string): MotionSpec {
    return instantiateUserMotionPreset(requireUserPreset(id))
  }

  function checkSharedLibrary(value: unknown): SharedMotionPresetUpdateCheck {
    const source = parseSharedMotionPresetManifest(value)
    const id = source.library.id
    const current = sharedLibraryById(sharedLibraries, id) ?? null
    const check = checkSharedMotionPresetLibraryUpdate(current, source)
    if (current) {
      const next = sharedLibraries.map((entry) =>
        entry.manifest.library.id === id
          ? noteSharedMotionPresetLibraryUpdate(entry, source)
          : entry
      )
      commit(library, favorites, next)
    }
    return check
  }

  function acceptSharedLibrary(value: unknown): SharedMotionPresetLibraryState {
    assertWritable()
    const source = parseSharedMotionPresetManifest(value)
    const id = source.library.id
    const current = sharedLibraryById(sharedLibraries, id) ?? null
    const accepted = acceptSharedMotionPresetLibraryUpdate(current, source)
    const next = current
      ? sharedLibraries.map((entry) => (entry.manifest.library.id === id ? accepted : entry))
      : [...sharedLibraries, accepted]
    commit(library, favorites, next)
    return parseSharedMotionPresetLibraryState(accepted)
  }

  function removeSharedLibrary(id: string): MotionPresetLibraryStoreSnapshot {
    assertWritable()
    if (!sharedLibraryById(sharedLibraries, id)) {
      throw storeError('unknown-library', `Unknown shared motion preset library: ${id}`)
    }
    return commit(
      library,
      favorites,
      sharedLibraries.filter((entry) => entry.manifest.library.id !== id)
    )
  }

  function instantiateSharedPreset(libraryId: string, presetId: string): MotionSpec {
    const shared = sharedLibraryById(sharedLibraries, libraryId)
    if (!shared) {
      throw storeError('unknown-library', `Unknown shared motion preset library: ${libraryId}`)
    }
    return instantiateSharedMotionPreset(shared, presetId)
  }

  function reset(): MotionPresetLibraryStoreSnapshot {
    const removeError = removeMotionPresetStorage(storage)
    if (removeError) {
      const failure = storeError('write-failed', removeError.message, removeError)
      setError(failure, blocked)
      throw failure
    }
    library = createUserMotionPresetLibrary()
    sharedLibraries = []
    favorites = []
    blocked = false
    error = null
    notify()
    return snapshot()
  }

  function subscribe(listener: StoreListener): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  load()

  return {
    snapshot,
    subscribe,
    reload: load,
    createPreset,
    updatePreset,
    editPreset,
    renamePreset,
    deletePreset,
    toggleFavorite,
    importJSON,
    exportJSON,
    instantiatePreset,
    checkSharedLibrary,
    acceptSharedLibrary,
    removeSharedLibrary,
    instantiateSharedPreset,
    reset
  }
}
