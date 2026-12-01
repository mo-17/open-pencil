import { createMutex } from '@open-pencil/std/async'

import { invoke } from '@tauri-apps/api/core'
import * as nativePluginFsModule from '@tauri-apps/plugin-fs'

import * as v from 'valibot'

import { describeDiagnosticError, recordDocumentFailure } from '@/app/diagnostics'
import type { DocumentKeeper } from '@/app/document/io/types'
import type { NamedDocumentState } from '@/app/document/io/state'
import { storageLocationOf } from '@/app/integrations/storage/location'
import type { StorageDocumentBinding } from '@/app/integrations/storage/types'
import type { StorageProfileMutationLease } from '@/app/storage/mutation-drain'
import { persistStorageCanvasLocally } from '@/app/storage/sync/persist'
import { isTauri } from '@/app/tauri/env'

export type DocumentWriteTarget =
  | Readonly<{
      kind: 'storage'
      binding: StorageDocumentBinding
      documentName: string
    }>
  | Readonly<{ kind: 'keeper'; keeper: DocumentKeeper; fileName: string }>
  | Readonly<{ kind: 'tauri-path'; path: string }>
  | Readonly<{ kind: 'browser-handle'; handle: FileSystemFileHandle }>

export type DocumentWriteOptions = Readonly<{
  coverBytes?: Uint8Array | null
  storageMutationLease?: StorageProfileMutationLease
}>

type DocumentWriterOptions = {
  state: NamedDocumentState
  getFilePath: () => string | null
  getFileHandle: () => FileSystemFileHandle | null
  getStorageBinding: () => StorageDocumentBinding | null
  getDocumentKeeper?: () => DocumentKeeper | null
  getDownloadName?: () => string | null
  setSavedVersion: (version: number) => void
  setLastWriteTime: (time: number) => void
  onWriteSuccess?: (version: number) => void | Promise<void>
}

type DocumentWriteData = Uint8Array | ReadableStream<Uint8Array>

type TargetDocumentWriter = (
  target: DocumentWriteTarget,
  data: DocumentWriteData,
  options?: DocumentWriteOptions
) => Promise<void>

type CurrentDocumentWriter = (data: DocumentWriteData, version?: number) => Promise<boolean>

function currentWriteTarget(options: DocumentWriterOptions): DocumentWriteTarget | null {
  const storage = options.getStorageBinding()
  if (storage) {
    return { kind: 'storage', binding: { ...storage }, documentName: options.state.documentName }
  }
  const keeper = options.getDocumentKeeper?.()
  if (keeper) {
    const fileName = options.getDownloadName?.() ?? `${options.state.documentName || 'Untitled'}.fig`
    return { kind: 'keeper', keeper, fileName }
  }
  const path = options.getFilePath()
  if (path && isTauri()) return { kind: 'tauri-path', path }
  const handle = options.getFileHandle()
  return handle ? { kind: 'browser-handle', handle } : null
}

async function writeDocumentTarget(
  target: DocumentWriteTarget,
  data: DocumentWriteData,
  options?: DocumentWriteOptions
): Promise<void> {
  const stream =
    data instanceof Uint8Array
      ? new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(data)
            controller.close()
          }
        })
      : data
  try {
    if (target.kind === 'storage') {
      await persistStorageCanvasLocally({
        ...storageLocationOf(target.binding),
        canvasId: target.binding.documentId,
        name: target.documentName || 'Untitled',
        figBytes: data instanceof Uint8Array ? data : await new Response(stream).blob(),
        coverBytes: options?.coverBytes,
        mutationLease: options?.storageMutationLease
      })
      return
    }
    if (target.kind === 'keeper') {
      const file = new File([await new Response(stream).blob()], target.fileName, {
        type: 'application/octet-stream'
      })
      await target.keeper.keep(file)
      return
    }
    if (target.kind === 'tauri-path') {
      if (!isTauri()) throw new Error('Cannot write a Tauri path outside the Tauri runtime')
      await saveTauriFile(target.path, stream)
      return
    }
    await stream.pipeTo(await target.handle.createWritable())
  } catch (error) {
    await stream.cancel(error).catch(() => undefined)
    throw error
  }
}

/** How many bytes one raw `write_file` call carries; smaller archive chunks are gathered. */
const TAURI_WRITE_BYTES = 8 * 1024 * 1024

/**
 * Writes `stream` to `path` as raw request bodies of up to `TAURI_WRITE_BYTES`, the first replacing
 * what is there: `FileHandle.write` would send each chunk as a JSON number array.
 */
async function writeTauriFile(path: string, stream: ReadableStream<Uint8Array>): Promise<void> {
  const { writeFile: tauriWrite } = nativePluginFsModule
  const pending = new Uint8Array(TAURI_WRITE_BYTES)
  let used = 0
  let append = false
  const flush = async () => {
    await tauriWrite(path, pending.subarray(0, used), { append })
    append = true
    used = 0
  }
  await stream.pipeTo(
    new WritableStream<Uint8Array>({
      async write(chunk) {
        for (let offset = 0; offset < chunk.byteLength;) {
          const take = Math.min(TAURI_WRITE_BYTES - used, chunk.byteLength - offset)
          pending.set(chunk.subarray(offset, offset + take), used)
          used += take
          offset += take
          if (used === TAURI_WRITE_BYTES) await flush()
        }
      },
      close: () => (used > 0 || !append ? flush() : undefined)
    })
  )
}

/**
 * Writes `stream` beside `path` and moves it over `path` once it is complete, so a save that fails
 * partway leaves the file as it was. The editor reaches only files it was given, so the desktop
 * app names and allows each save's copy, beside a document it was given (`allow_save_partial`). A
 * symbolic link is written through instead, so it keeps pointing at its target, as a save always
 * did.
 * @returns whether the file was replaced rather than written in place.
 */
async function saveTauriFile(path: string, stream: ReadableStream<Uint8Array>): Promise<boolean> {
  const { lstat, remove, rename } = nativePluginFsModule
  if ((await lstat(path).catch(() => null))?.isSymlink) {
    await writeTauriFile(path, stream)
    return false
  }
  const partial = v.parse(v.string(), await invoke<unknown>('allow_save_partial', { path }))
  try {
    await writeTauriFile(partial, stream)
    await rename(partial, path)
    return true
  } catch (error) {
    await remove(partial).catch(() => undefined)
    throw error
  }
}

export function createDocumentWriter(): TargetDocumentWriter
export function createDocumentWriter(options: DocumentWriterOptions): CurrentDocumentWriter
export function createDocumentWriter(
  options?: DocumentWriterOptions
): TargetDocumentWriter | CurrentDocumentWriter {
  if (!options) return writeDocumentTarget

  const { state, setSavedVersion, setLastWriteTime, onWriteSuccess } = options

  const writes = createMutex()

  return (data: DocumentWriteData, version?: number): Promise<boolean> => {
    const target = currentWriteTarget(options)
    if (!target) return Promise.resolve(false)
    const savedVersion = version ?? state.sceneVersion
    return writes.run(async () => {

      setLastWriteTime(Date.now())
      try {
        await writeDocumentTarget(target, data)
        setSavedVersion(savedVersion)
        try {
          await onWriteSuccess?.(savedVersion)
        } catch (error) {
          console.warn('[Recovery] Cleanup after document write failed:', error)
        }
        return true
      } catch (error) {
        recordDocumentFailure({
          operation: 'save',
          format: 'fig',
          ...describeDiagnosticError(error)
        })
        throw error
      }
    })
  }
}
