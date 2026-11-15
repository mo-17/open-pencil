import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import {
  npmPackFileList,
  DEFAULT_PACKAGES,
  discoverPublishPackages,
  PREPARED_PUBLISH_PLAN,
  parsePreparedPublishPlan,
  PUBLIC_PACKAGE_NAME_MAP,
  PUBLISH_REPOSITORY_URL,
  preparePublishDirectories,
  publishPackageJSON,
  remapPublicPackageSpecifiersInText
} from '#release/publish-dirs'
import * as v from 'valibot'

import {
  parseJSONObject,
  parseWorkspace,
  parseWorkspacePackageJSON
} from '@open-pencil/package-artifacts-tools'

const VERSION = '0.13.2'
const LICENSE_BYTES = Buffer.from('OpenPencil fixture license\n\0binary-safe\n')
const KIWI_NOTICE = 'Kiwi fixture attribution\nPermission notice must ship.\n'
const fixtureRoots: string[] = []

async function writeJSON(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`)
}

async function fixturePackageFiles(sourceDir: string): Promise<string[]> {
  return (await readdir(sourceDir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(sourceDir.length + 1))
}

async function fixtureRoot({
  rootLicense = true,
  license
}: { rootLicense?: boolean; license?: string } = {}): Promise<string> {
  const root = join(tmpdir(), `open-pencil-release-packages-${crypto.randomUUID()}`)
  fixtureRoots.push(root)

  const publicWorkspaces = DEFAULT_PACKAGES.map((pkg) => pkg.dir)
  const workspaces = [...publicWorkspaces, 'packages/compiler']
  await mkdir(root, { recursive: true })
  await writeJSON(join(root, 'package.json'), { version: VERSION, workspaces })
  if (rootLicense) await writeFile(join(root, 'LICENSE'), LICENSE_BYTES)

  for (const packageDir of publicWorkspaces) {
    const packageName = `@open-pencil/${basename(packageDir)}`
    const manifest: Record<string, unknown> = {
      name: packageName,
      version: VERSION,
      ...(license ? { license } : {})
    }
    if (packageName === '@open-pencil/core') {
      Object.assign(manifest, {
        description: 'Use @open-pencil/core/motion with @open-pencil/yoga-layout.',
        exports: {
          '.': {
            types: './dist/index.d.ts',
            bun: './src/index.ts',
            import: './dist/index.js'
          }
        },
        imports: { '#core/*': './src/*' },
        scripts: { build: 'tsdown' },
        dependencies: {
          '@open-pencil/motion': 'workspace:*',
          '@open-pencil/yoga-layout': '^3.0.0'
        },
        devDependencies: { '@open-pencil/compiler': 'workspace:*' },
        peerDependencies: { '@open-pencil/plugin-contracts': 'workspace:^' },
        optionalDependencies: { '@open-pencil/fig': 'workspace:*' },
        peerDependenciesMeta: { '@open-pencil/plugin-contracts': { optional: true } },
        publishConfig: {
          access: 'public',
          main: './dist/index.js',
          provenance: true,
          types: './dist/index.d.ts'
        },
        repository: {
          directory: 'packages/core',
          type: 'git',
          url: 'git+https://github.com/open-pencil/open-pencil.git'
        }
      })
    }
    await mkdir(join(root, packageDir), { recursive: true })
    await writeJSON(join(root, packageDir, 'package.json'), manifest)
  }

  await mkdir(join(root, 'packages/compiler'), { recursive: true })
  await writeJSON(join(root, 'packages/compiler/package.json'), {
    name: '@open-pencil/compiler',
    private: true,
    version: VERSION
  })

  await mkdir(join(root, 'packages/scene-graph/dist'), { recursive: true })
  await writeFile(
    join(root, 'packages/scene-graph/dist/index.js'),
    "import '@open-pencil/core/motion'\nexport const yoga = '@open-pencil/yoga-layout'\n"
  )
  await writeJSON(join(root, 'packages/scene-graph/dist/index.js.map'), {
    sources: ['../src/index.ts'],
    sourcesContent: ["export * from '@open-pencil/motion'\n"]
  })
  await writeFile(
    join(root, 'packages/scene-graph/README.md'),
    '# @open-pencil/scene-graph\n\nWorks with @open-pencil/yoga-layout.\n'
  )
  await writeFile(join(root, 'packages/kiwi/NOTICE'), KIWI_NOTICE)

  const coreRuntimeFiles = {
    'dist/io/formats/fig/export-worker.js': 'export {}\n',
    'dist/io/formats/fig/export.js':
      "new Worker(new URL('./export-worker.js', import.meta.url), { type: 'module' })\n",
    'dist/io/formats/fig/read.js':
      "new Worker(new URL('../../../kiwi/fig/session/worker.js', import.meta.url), { type: 'module' })\n",
    'dist/io/formats/pen/read.js':
      "new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })\n",
    'dist/io/formats/pen/worker.js': 'export {}\n',
    'dist/kiwi/fig/session/worker.js': 'export {}\n'
  }
  for (const [path, contents] of Object.entries(coreRuntimeFiles)) {
    const destination = join(root, 'packages/core', path)
    await mkdir(dirname(destination), { recursive: true })
    await writeFile(destination, contents)
  }
  await mkdir(join(root, 'packages/motion/dist/runtime'), { recursive: true })
  await writeFile(
    join(root, 'packages/motion/dist/runtime/load.js'),
    "export const runtime = new URL('./runtime.wasm', import.meta.url)\n"
  )
  await writeFile(
    join(root, 'packages/motion/dist/runtime/runtime.wasm'),
    new Uint8Array([0, 97, 115, 109])
  )
  await mkdir(join(root, 'packages/core/src'), { recursive: true })
  await writeFile(
    join(root, 'packages/core/src/index.ts'),
    "export { answer } from '#core/value'\n"
  )
  await writeFile(join(root, 'packages/core/src/value.ts'), 'export const answer = 42\n')
  await writeFile(join(root, 'packages/core/dist/index.js'), 'export const answer = 42\n')
  await writeFile(
    join(root, 'packages/core/dist/index.d.ts'),
    'export declare const answer: number\n'
  )
  return root
}

async function readJSON<T>(path: string, decode: (source: string) => T): Promise<T> {
  return decode(await readFile(path, 'utf8'))
}

function readManifest(path: string) {
  return readJSON(path, (source) => parseWorkspacePackageJSON(source, path))
}

afterEach(async () => {
  await Promise.all(
    fixtureRoots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  )
})

describe('publishPackageJSON', () => {
  test('preserves runtime aliases and removes only package development aliases', () => {
    const source = {
      name: '@open-pencil/core',
      imports: {
        '#core/*': './src/*',
        '#core-tests/*': './tests/*',
        '#runtime/missing': './missing.ts'
      },
      files: ['dist', 'src']
    }
    expect(publishPackageJSON(source, VERSION).imports).toEqual({
      '#core/*': './src/*',
      '#runtime/missing': './missing.ts'
    })
    expect(source.imports['#core-tests/*']).toBe('./tests/*')
    expect(
      publishPackageJSON(
        {
          name: '@open-pencil/cli',
          files: ['bin', 'dist'],
          imports: { '#cli/*': './src/*.ts', '#cli-tests/*': './tests/*.ts' }
        },
        VERSION
      ).imports
    ).toBeUndefined()
    expect(publishPackageJSON({ ...source, files: ['dist'] }, VERSION).imports).toEqual({
      '#core/*': './src/*',
      '#runtime/missing': './missing.ts'
    })
  })

  test('maps package metadata and exact workspace dependency keys', () => {
    const json = publishPackageJSON(
      {
        name: '@open-pencil/core',
        private: true,
        description: 'Use @open-pencil/core/motion with @open-pencil/yoga-layout.',
        exports: {
          '.': {
            types: './dist/index.d.ts',
            bun: './src/index.ts',
            import: './dist/index.js'
          }
        },
        imports: { '#core/*': './src/*' },
        scripts: { build: 'tsdown' },
        dependencies: {
          '@open-pencil/motion': 'workspace:*',
          '@open-pencil/yoga-layout': '^3.0.0'
        },
        devDependencies: { typescript: '^5.0.0' },
        peerDependencies: { '@open-pencil/plugin-contracts': 'workspace:^' },
        optionalDependencies: { '@open-pencil/fig': 'workspace:*' },
        peerDependenciesMeta: { '@open-pencil/plugin-contracts': { optional: true } },
        publishConfig: { access: 'public', main: './dist/index.js', types: './dist/index.d.ts' },
        repository: { directory: 'packages/core' }
      },
      VERSION
    )

    expect(json).toEqual({
      name: '@open-pencil-lowcode/core',
      imports: { '#core/*': './src/*' },
      description: 'Use @open-pencil-lowcode/core/motion with @open-pencil/yoga-layout.',
      exports: {
        '.': {
          types: './dist/index.d.ts',
          bun: './src/index.ts',
          import: './dist/index.js'
        }
      },
      dependencies: {
        '@open-pencil-lowcode/motion': `^${VERSION}`,
        '@open-pencil/yoga-layout': '^3.0.0'
      },
      peerDependencies: { '@open-pencil-lowcode/plugin-contracts': `^${VERSION}` },
      optionalDependencies: { '@open-pencil-lowcode/fig': `^${VERSION}` },
      peerDependenciesMeta: { '@open-pencil-lowcode/plugin-contracts': { optional: true } },
      main: './dist/index.js',
      types: './dist/index.d.ts',
      repository: {
        directory: 'packages/core',
        type: 'git',
        url: PUBLISH_REPOSITORY_URL
      }
    })
  })

  test('does not wildcard-rewrite external or similarly prefixed package names', () => {
    expect(
      remapPublicPackageSpecifiersInText(
        '@open-pencil/core @open-pencil/core/motion @open-pencil/core-extra @open-pencil/yoga-layout'
      )
    ).toBe(
      '@open-pencil-lowcode/core @open-pencil-lowcode/core/motion @open-pencil/core-extra @open-pencil/yoga-layout'
    )
  })

  test('rejects publishConfig attempts to override protected identity or lifecycle fields', () => {
    expect(() =>
      publishPackageJSON(
        {
          name: '@open-pencil/core',
          version: VERSION,
          publishConfig: {
            name: '@open-pencil-lowcode/evil',
            private: true,
            scripts: { postinstall: 'danger' },
            version: '9.9.9'
          }
        },
        VERSION
      )
    ).toThrow('@open-pencil/core: publishConfig cannot override protected field name')
  })
})

describe('DEFAULT_PACKAGES', () => {
  test('has an exact one-to-one mapping for every published workspace', () => {
    expect(DEFAULT_PACKAGES.map((pkg) => pkg.dir)).toEqual([
      'packages/scene-graph',
      'packages/oxlint-plugin',
      'packages/motion',
      'packages/plugin-contracts',
      'packages/lowcode',
      'packages/pen',
      'packages/drawio',
      'packages/mermaid',
      'packages/kiwi',
      'packages/fig',
      'packages/emit',
      'packages/design-jsx',
      'packages/dom-css',
      'packages/canvaskit',
      'packages/taffy',
      'packages/html-engine',
      'packages/core',
      'packages/motion-runtime',
      'packages/mcp',
      'packages/harness',
      'packages/cloud',
      'packages/vue',
      'packages/cli'
    ])
    expect(Object.keys(PUBLIC_PACKAGE_NAME_MAP)).toHaveLength(DEFAULT_PACKAGES.length)
    expect(Object.values(PUBLIC_PACKAGE_NAME_MAP) as string[]).toEqual(
      DEFAULT_PACKAGES.map((pkg) => `@open-pencil-lowcode/${basename(pkg.dir)}`)
    )
  })
})

describe('preparePublishDirectories', () => {
  test('remaps copied dist, source map, source, README, and manifest text', async () => {
    const root = await fixtureRoot()
    const outRoot = join(root, '.publish')

    await preparePublishDirectories({
      coreVersion: VERSION,
      outRoot,
      packages: DEFAULT_PACKAGES,
      root,
      listPackageFiles: fixturePackageFiles
    })

    expect(await readFile(join(outRoot, 'scene-graph/dist/index.js'), 'utf8')).toBe(
      "import '@open-pencil-lowcode/core/motion'\nexport const yoga = '@open-pencil/yoga-layout'\n"
    )
    expect(
      await readJSON(join(outRoot, 'scene-graph/dist/index.js.map'), (source) =>
        v.parse(
          v.pipe(
            v.string(),
            v.parseJson(),
            v.looseObject({ sources: v.array(v.string()), sourcesContent: v.array(v.string()) })
          ),
          source
        )
      )
    ).toEqual({
      sources: ['../src/index.ts'],
      sourcesContent: ["export * from '@open-pencil-lowcode/motion'\n"]
    })
    expect(await readFile(join(outRoot, 'scene-graph/README.md'), 'utf8')).toBe(
      '# @open-pencil-lowcode/scene-graph\n\nWorks with @open-pencil/yoga-layout.\n'
    )
    expect(await readFile(join(outRoot, 'kiwi/NOTICE'), 'utf8')).toBe(KIWI_NOTICE)
    const coreManifest = await readManifest(join(outRoot, 'core/package.json'))
    expect(coreManifest.name).toBe('@open-pencil-lowcode/core')
    expect(await readFile(join(outRoot, 'core/src/index.ts'), 'utf8')).toContain('#core/value')
    expect(await readFile(join(outRoot, 'core/src/value.ts'), 'utf8')).toContain('42')
    expect(coreManifest.imports).toEqual({ '#core/*': './src/*' })
    expect(JSON.stringify(coreManifest.exports)).toContain('"bun"')
    expect(coreManifest.repository).toEqual({
      directory: 'packages/core',
      type: 'git',
      url: PUBLISH_REPOSITORY_URL
    })
    expect(await readJSON(join(outRoot, PREPARED_PUBLISH_PLAN), parsePreparedPublishPlan)).toEqual({
      packages: DEFAULT_PACKAGES.map((pkg) => ({
        dir: basename(pkg.dir),
        name: `@open-pencil-lowcode/${basename(pkg.dir)}`,
        requiredFiles: pkg.extraFiles,
        version: VERSION
      })),
      repository: PUBLISH_REPOSITORY_URL,
      version: VERSION
    })
    for (const pkg of DEFAULT_PACKAGES) {
      expect(await readFile(join(outRoot, basename(pkg.dir), 'LICENSE'))).toEqual(LICENSE_BYTES)
    }
  }, 30_000)

  test('rejects a public manifest dependency on a private workspace', async () => {
    const root = await fixtureRoot()
    const manifestPath = join(root, 'packages/cli/package.json')
    const manifest = await readManifest(manifestPath)
    manifest.dependencies = { '@open-pencil/compiler': 'workspace:*' }
    await writeJSON(manifestPath, manifest)

    await expect(
      preparePublishDirectories({
        coreVersion: VERSION,
        packages: DEFAULT_PACKAGES,
        root,
        listPackageFiles: fixturePackageFiles
      })
    ).rejects.toThrow(
      '@open-pencil/cli: dependencies must not reference private workspace @open-pencil/compiler'
    )
  })

  test('rejects a newly added public workspace without an explicit publish mapping', async () => {
    const root = await fixtureRoot()
    const rootManifestPath = join(root, 'package.json')
    const rootManifest = await readJSON(rootManifestPath, (source) =>
      parseWorkspace(parseJSONObject(source, rootManifestPath), rootManifestPath)
    )
    rootManifest.workspaces.push('packages/new-public')
    await writeJSON(rootManifestPath, rootManifest)
    await mkdir(join(root, 'packages/new-public'), { recursive: true })
    await writeJSON(join(root, 'packages/new-public/package.json'), {
      name: '@open-pencil/new-public',
      version: VERSION
    })

    await expect(
      preparePublishDirectories({
        coreVersion: VERSION,
        packages: DEFAULT_PACKAGES,
        root,
        listPackageFiles: fixturePackageFiles
      })
    ).rejects.toThrow('Public workspace has no publish-name mapping: @open-pencil/new-public')
  })

  test('rejects copied output that retains any private workspace specifier', async () => {
    const root = await fixtureRoot()
    await mkdir(join(root, 'packages/cli/dist'), { recursive: true })
    await writeJSON(join(root, 'packages/cli/dist/index.mjs.map'), {
      sources: ['../src/index.ts'],
      sourcesContent: ["export * from '@open-pencil/compiler'\n"]
    })

    await expect(
      preparePublishDirectories({
        coreVersion: VERSION,
        packages: DEFAULT_PACKAGES,
        root,
        listPackageFiles: fixturePackageFiles
      })
    ).rejects.toThrow(
      'Published output contains unreplaced workspace package specifiers:\ncli/dist/index.mjs.map: @open-pencil/compiler'
    )
  })

  test('rejects a prepared worker whose final resource target is missing', async () => {
    const root = await fixtureRoot()
    await rm(join(root, 'packages/core/dist/io/formats/pen/worker.js'))

    await expect(
      preparePublishDirectories({
        coreVersion: VERSION,
        packages: DEFAULT_PACKAGES,
        root,
        listPackageFiles: fixturePackageFiles
      })
    ).rejects.toThrow(
      'dist/io/formats/pen/read.js:1:12: resource target is missing: dist/io/formats/pen/worker.js'
    )
  })

  test('rejects a prepared non-worker URL whose final resource target is missing', async () => {
    const root = await fixtureRoot()
    await rm(join(root, 'packages/motion/dist/runtime/runtime.wasm'))

    await expect(
      preparePublishDirectories({
        coreVersion: VERSION,
        packages: DEFAULT_PACKAGES,
        root,
        listPackageFiles: fixturePackageFiles
      })
    ).rejects.toThrow(
      'dist/runtime/load.js:1:24: resource target is missing: dist/runtime/runtime.wasm'
    )
  })
})

test('rejects conflicting publication settings before preparing a fork release', () => {
  for (const publishConfig of [
    { access: 'restricted' },
    { provenance: false },
    { registry: 'https://other.invalid/' }
  ] as const) {
    expect(() =>
      publishPackageJSON({ name: '@open-pencil/core', version: VERSION, publishConfig }, VERSION)
    ).toThrow('conflicts with the public npm release policy')
  }
})

test('rejects conflicting existing runtime exports in publishConfig', () => {
  expect(() =>
    publishPackageJSON(
      {
        name: '@open-pencil/core',
        version: VERSION,
        exports: { '.': './dist/index.js' },
        publishConfig: { exports: { '.': './missing.js' } }
      },
      VERSION
    )
  ).toThrow('publishConfig must not rewrite exports')
})

test('discovers every mapped public fork package and excludes private workspaces', async () => {
  expect(await discoverPublishPackages(await fixtureRoot())).toEqual(DEFAULT_PACKAGES)
})

test('fails before packing when neither the package nor repository supplies a license', async () => {
  const root = await fixtureRoot()
  await rm(join(root, 'LICENSE'))
  await expect(
    preparePublishDirectories({
      coreVersion: VERSION,
      packages: DEFAULT_PACKAGES,
      root,
      listPackageFiles: fixturePackageFiles
    })
  ).rejects.toThrow('no LICENSE in the package or the repository root')
})

describe('package license text', () => {
  test.each(['Apache-2.0 AND MIT', '(mit AND Apache-2.0)', 'Apache-2.0 OR MIT+'])(
    'ships the repository’s MIT text beside a package’s own license when it is MIT in part: %s',
    async (license) => {
      const root = await fixtureRoot({ license })
      await writeFile(join(root, 'packages/core/LICENSE'), 'apache license\n')
      const outRoot = join(root, '.publish')

      await preparePublishDirectories({
        coreVersion: '0.13.2',
        outRoot,
        packages: DEFAULT_PACKAGES,
        listPackageFiles: fixturePackageFiles,
        root
      })

      expect(await readFile(join(outRoot, 'core/LICENSE'), 'utf8')).toBe('apache license\n')
      expect(await readFile(join(outRoot, 'core/LICENSE-MIT'))).toEqual(LICENSE_BYTES)
      // Packed from the prepared directory, as releases are, both license texts ship.
      expect(await npmPackFileList(join(outRoot, 'core'))).toEqual(
        expect.arrayContaining(['LICENSE', 'LICENSE-MIT'])
      )
    },
    30_000
  )

  test('ships no MIT text beside a license that only resembles it, such as MIT-0', async () => {
    const root = await fixtureRoot({ license: 'MIT-0' })
    await writeFile(join(root, 'packages/core/LICENSE'), 'mit-0 license\n')
    const outRoot = join(root, '.publish')

    await preparePublishDirectories({
      coreVersion: '0.13.2',
      outRoot,
      packages: DEFAULT_PACKAGES,
      listPackageFiles: fixturePackageFiles,
      root
    })

    expect(existsSync(join(outRoot, 'core/LICENSE-MIT'))).toBe(false)
  }, 30_000)

  test('refuses to prepare a package without any license text before packing', async () => {
    const root = await fixtureRoot({ rootLicense: false })

    await expect(
      preparePublishDirectories({
        coreVersion: '0.13.2',
        outRoot: join(root, '.publish'),
        packages: DEFAULT_PACKAGES,
        listPackageFiles: fixturePackageFiles,
        root
      })
    ).rejects.toThrow('no LICENSE in the package or the repository root')
  })
})
