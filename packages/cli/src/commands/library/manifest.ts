import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, extname } from 'node:path'

import * as v from 'valibot'

import { type LibraryManifest } from '@open-pencil/scene-graph/libraries'
import {
  parseRemoteComponentLibraryDescriptor,
  type RemoteComponentLibraryDescriptor
} from '@open-pencil/scene-graph/remote-library-manifest'

export function documentFormat(file: string): string {
  const ext = extname(file).slice(1).toLowerCase()
  return ext || 'fig'
}

const libraryManifestSchema: v.GenericSchema<unknown, LibraryManifest> = v.object({
  libraryId: v.string(),
  name: v.string(),
  source: v.optional(v.object({ kind: v.picklist(['file', 'url']), ref: v.string() })),
  components: v.array(
    v.object({
      key: v.string(),
      name: v.string(),
      version: v.string(),
      nodeId: v.string(),
      type: v.picklist(['COMPONENT', 'COMPONENT_SET'])
    })
  )
})

export async function readManifest(file: string): Promise<LibraryManifest> {
  return v.parse(
    v.pipe(v.string(), v.parseJson(), libraryManifestSchema),
    await readFile(file, 'utf8')
  )
}

export async function readRemoteLibraryDescriptor(
  file: string
): Promise<RemoteComponentLibraryDescriptor> {
  const value = JSON.parse(await readFile(file, 'utf8')) as unknown
  return parseRemoteComponentLibraryDescriptor(value, 'manifest', {
    allowExtraKeys: true
  })
}

export async function writeManifest(file: string, manifest: LibraryManifest): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`)
}
