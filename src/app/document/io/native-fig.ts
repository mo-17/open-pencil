import { invoke } from '@tauri-apps/api/core'

import {
  encodeNativeFigBuildPayload,
  setFigArchiveAssembler
} from '@open-pencil/core/io/formats/fig'

/** Packs desktop archives in Rust without expanding their bytes into JSON arrays. */
export function installNativeFigArchives(): void {
  setFigArchiveAssembler(async (parts) => {
    const payload = encodeNativeFigBuildPayload({
      schemaDeflated: parts.schemaDeflated,
      kiwiData: parts.kiwiData,
      thumbnailPng: parts.thumbnailPNG,
      metaJson: parts.metaJSON,
      images: parts.images,
      figKiwiVersion: parts.figKiwiVersion,
      compressionLevel: parts.compressionLevel,
      board: parts.documentKind === 'board'
    })
    const data = await invoke<ArrayBuffer | Uint8Array | number[]>('build_fig_file', payload)
    return data instanceof ArrayBuffer ? new Uint8Array(data) : Uint8Array.from(data)
  })
}
