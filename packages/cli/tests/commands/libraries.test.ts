import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import * as v from 'valibot'

import { FileSystemLibraryCatalog } from '@open-pencil/cli/library'
import { parseFigFile } from '@open-pencil/core/io/formats/fig'
import { isLibraryComponentAsset } from '@open-pencil/core/library'
import { expectString } from '@open-pencil/test-support/assert'
import { runCLI } from '@open-pencil/test-support/cli'

setDefaultTimeout(60_000)
const librarySchema = v.object({ latestRevisionId: v.string() })

describe('libraries CLI', () => {
  test('keeps imported component identities and source bytes across publications with --write', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'open-pencil-libraries-cli-'))
    const authored = join(dir, 'library.pen')
    const source = join(dir, 'library.fig')
    const catalog = join(dir, 'catalog')
    await Bun.write(
      authored,
      JSON.stringify({
        version: '2.21',
        children: [{ id: 'button', type: 'frame', name: 'Primary Button', reusable: true }]
      })
    )
    const created = await runCLI(['convert', authored, '-o', source])
    expect(created.exitCode).toBe(0)

    const publish = (...extra: string[]) =>
      runCLI([
        'libraries',
        'publish',
        source,
        '--root',
        catalog,
        '--id',
        'ds',
        '--name',
        'DS',
        ...extra
      ])
    const latest = async () => {
      const listed = await runCLI(['libraries', 'list', '--root', catalog, '--json'])
      const [library] = v.parse(
        v.pipe(v.string(), v.parseJson(), v.array(librarySchema)),
        listed.stdout
      )
      return library?.latestRevisionId ?? ''
    }
    const authoredBytes = await readFile(source)
    const graph = await parseFigFile(new Uint8Array(authoredBytes).buffer)
    const importedComponent = [...graph.getAllNodes()].find(
      (node) => node.type === 'COMPONENT' && node.name === 'Primary Button'
    )
    const sourceKey = expectString(importedComponent?.source.id, 'component source key')

    const first = await publish()
    expect(first.exitCode).toBe(0)
    expect(await readFile(source)).toEqual(authoredBytes)
    const initial = await new FileSystemLibraryCatalog(catalog).getRevision('ds')
    expect(
      initial.manifest.assets.filter(isLibraryComponentAsset).map((asset) => asset.key)
    ).toEqual([sourceKey])
    const keys = initial.manifest.assets.map((asset) => asset.key)

    // A publication that fails leaves the source as it was, even with --write.
    const stale = await publish('--previous', 'stale', '--write')
    expect(stale.exitCode).not.toBe(0)
    expect(await readFile(source)).toEqual(authoredBytes)

    const saved = await publish('--previous', await latest(), '--write')
    expect(saved.exitCode).toBe(0)
    expect(await readFile(source)).toEqual(authoredBytes)

    // The next publication reads the key the source now keeps instead of giving a new one.
    const third = await publish('--previous', await latest())
    expect(third.exitCode).toBe(0)

    const revision = await new FileSystemLibraryCatalog(catalog).getRevision('ds')
    expect(revision.manifest.assets.map((asset) => asset.key)).toEqual(keys)
    expect(
      revision.manifest.assets.filter(isLibraryComponentAsset).map((asset) => asset.key)
    ).toEqual([sourceKey])
  })
})
