import { afterEach, beforeEach, expect, spyOn, test, vi } from 'bun:test'

import * as storage from '@/app/integrations/storage'
import type {
  StorageAdapter,
  StorageDocument,
  StorageDocumentAuthority,
  StorageLocation
} from '@/app/integrations/storage'
import { createMemoryLocalCanvasStore } from '@/app/storage/local-store'
import { resetLocalCanvasStoreForTests } from '@/app/storage/local-store/store'
import { emitStorageWorkspaceEvent } from '@/app/storage/workspace/events'
import {
  createStorageWorkspaceSource,
  type StorageWorkspaceSnapshot
} from '@/app/storage/workspace/source'

const ORIGINAL_AUTHORITY = { accountId: 'bucket-account', authorizationVersion: 'configuration-1' }
let authority: StorageDocumentAuthority
let location: StorageLocation
let local: ReturnType<typeof createMemoryLocalCanvasStore>
let listing: () => Promise<StorageDocument[]>
let configuredResult: boolean
let thumbnail: NonNullable<StorageAdapter['getThumbnail']>
const restorers: (() => void)[] = []

beforeEach(() => {
  authority = { ...ORIGINAL_AUTHORITY }
  location = { providerId: 's3-compatible', profileId: 'work' }
  local = createMemoryLocalCanvasStore()
  resetLocalCanvasStoreForTests(local)
  listing = async () => []
  configuredResult = true
  thumbnail = async () => new Uint8Array([9])
  const adapter = {
    listDocuments: () => listing(),
    getThumbnail: (id, options) => thumbnail(id, options)
  } as StorageAdapter
  const configured = spyOn(storage, 'isStorageConfigured').mockImplementation(
    async () => configuredResult
  )
  const storedAuthority = spyOn(storage, 'readStoredStorageAuthority').mockImplementation(
    async () => authority
  )
  const createAdapter = spyOn(storage, 'createStorageAdapter').mockReturnValue(adapter)
  restorers.push(
    () => configured.mockRestore(),
    () => storedAuthority.mockRestore(),
    () => createAdapter.mockRestore()
  )
})

afterEach(() => {
  for (const restore of restorers.splice(0)) restore()
  resetLocalCanvasStoreForTests()
})

function fixture() {
  const snapshots: StorageWorkspaceSnapshot[] = []
  return {
    snapshots,
    source: createStorageWorkspaceSource(
      (snapshot) => snapshots.push(snapshot),
      () => location
    )
  }
}

const remote = (id: string): StorageDocument => ({
  id,
  name: id,
  updatedAt: '2026-01-02T03:04:05.000Z'
})

test('lists and seeds the captured profile and authority without mixing colliding local IDs', async () => {
  await local.writeCanvas({
    ...location,
    authority,
    id: 'draft',
    name: 'Work draft',
    figBytes: new Uint8Array([1]),
    syncStatus: 'pending'
  })
  await local.writeCanvas({
    ...location,
    profileId: 'personal',
    authority,
    id: 'draft',
    name: 'Personal draft',
    figBytes: new Uint8Array([2]),
    syncStatus: 'pending'
  })
  listing = async () => [remote('remote')]
  const { source } = fixture()
  expect((await source.refresh())?.map((document) => document.name).sort()).toEqual([
    'Work draft',
    'remote'
  ])
  expect(storage.isStorageConfigured).toHaveBeenCalledWith('s3-compatible', 'work')
  expect(await local.getMeta({ ...location, authority, documentId: 'remote' })).toMatchObject({
    profileId: 'work',
    authority
  })
  expect(
    await local.getMeta({ ...location, profileId: 'personal', authority, documentId: 'draft' })
  ).toMatchObject({ name: 'Personal draft' })
})

test('a profile switch while listing prevents stale cache writes and publication', async () => {
  const pending = Promise.withResolvers<StorageDocument[]>()
  const started = Promise.withResolvers<undefined>()
  listing = () => {
    started.resolve(undefined)
    return pending.promise
  }
  const { source, snapshots } = fixture()
  const refresh = source.refresh()
  await started.promise
  location = { ...location, profileId: 'personal' }
  pending.resolve([remote('old-profile')])
  expect(await refresh).toBeNull()
  expect(await local.listMetas(true)).toEqual([])
  expect(snapshots).toEqual([])
})

test('an older refresh cannot overwrite a newer listing or seed its stale rows', async () => {
  const pending = Promise.withResolvers<StorageDocument[]>()
  const started = Promise.withResolvers<undefined>()
  listing = () => {
    started.resolve(undefined)
    return pending.promise
  }
  const { source, snapshots } = fixture()
  const first = source.refresh()
  await started.promise
  listing = async () => [remote('new')]
  expect(await source.refresh()).toEqual([remote('new')])
  pending.resolve([remote('old')])
  expect(await first).toBeNull()
  expect(snapshots).toHaveLength(1)
  expect((await local.listMetas(true)).map((entry) => entry.id)).toEqual(['new'])
})

test('authorization changes discard a pending preview before caching or displaying it', async () => {
  const pending = Promise.withResolvers<Uint8Array>()
  const started = Promise.withResolvers<undefined>()
  const original = { ...authority }
  thumbnail = vi.fn(async (_id, options) => {
    expect(options?.expectedAuthority).toEqual(original)
    started.resolve(undefined)
    return pending.promise
  })
  const { source } = fixture()
  const preview = source.loadPreview('document')
  await started.promise
  authority = { ...authority, authorizationVersion: 'configuration-2' }
  pending.resolve(new Uint8Array([7]))
  expect(await preview).toBeNull()
  expect(
    await local.readThumb({ ...location, authority: original, documentId: 'document' })
  ).toBeNull()
})

test('a disconnected profile still lists its pending work without exposing another authority', async () => {
  configuredResult = false
  await local.writeCanvas({
    ...location,
    authority,
    id: 'draft',
    name: 'Current work',
    figBytes: new Uint8Array([1]),
    syncStatus: 'pending'
  })
  await local.writeCanvas({
    ...location,
    authority: { ...authority, authorizationVersion: 'other' },
    id: 'draft',
    name: 'Other work',
    figBytes: new Uint8Array([2]),
    syncStatus: 'pending'
  })
  listing = vi.fn(async () => [])
  const { source, snapshots } = fixture()
  expect((await source.refresh())?.map((document) => document.name)).toEqual(['Current work'])
  expect(listing).not.toHaveBeenCalled()
  expect(snapshots[0]?.configured).toBe(false)
})

test('workspace events invalidate only their provider, profile and container', () => {
  const { source } = fixture()
  const changed = vi.fn()
  const unsubscribe = source.subscribe(changed)
  try {
    emitStorageWorkspaceEvent({ ...location, profileId: 'personal', authority, kind: 'synced' })
    expect(changed).not.toHaveBeenCalled()
    emitStorageWorkspaceEvent({ ...location, authority, kind: 'synced' })
    expect(changed).toHaveBeenCalledTimes(1)
  } finally {
    unsubscribe()
  }
})
