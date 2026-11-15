import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { installedMarkdownDependency } from '#compiler/markdown-dependencies'
import * as v from 'valibot'

/** Resolve the installed CLI from its manifest, including TypeScript's tsc6 alias. */
export function compilerTypecheckTool(target: 'react' | 'vue'): string {
  const manifestPath = fileURLToPath(
    import.meta.resolve(target === 'vue' ? 'vue-tsc/package.json' : 'typescript/package.json')
  )
  const manifest = v.parse(
    v.pipe(v.string(), v.parseJson(), v.object({ bin: v.record(v.string(), v.string()) })),
    readFileSync(manifestPath, 'utf8')
  )
  const entry = target === 'vue' ? manifest.bin['vue-tsc'] : (manifest.bin.tsc ?? manifest.bin.tsc6)
  if (!entry) throw new Error('Installed TypeScript package has no compiler CLI')
  return resolve(dirname(manifestPath), entry)
}

/** Type-check generated source against locally installed dependencies without installing or building. */
export function typeCheckCompilerFiles(
  files: ReadonlyMap<string, string | Uint8Array>,
  target: 'react' | 'vue',
  options: {
    preserveSymlinks?: boolean
    extraDependencies?: readonly string[]
    dependencyDirectories?: Readonly<Record<string, string>>
  } = {}
): void {
  const directory = mkdtempSync(join(tmpdir(), 'openpencil-control-types-'))
  try {
    const manifest = v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.looseObject({ dependencies: v.record(v.string(), v.string()) })
      ),
      (() => {
        const source = files.get('package.json')
        if (typeof source !== 'string') throw new Error('Expected a package.json source')
        return source
      })()
    )
    for (const dependency of [
      ...Object.keys(manifest.dependencies),
      ...(target === 'react' ? ['@types/react', '@types/react-dom'] : []),
      ...(options.extraDependencies ?? []),
      'vite'
    ]) {
      const installed =
        options.dependencyDirectories?.[dependency] ??
        ['packages/compiler', '.']
          .map((workspace) => resolve(workspace, 'node_modules', dependency))
          .find(existsSync) ??
        installedMarkdownDependency(dependency, process.cwd()) ??
        resolveInstalledDependency(dependency)
      linkCompilerFixtureDependency(directory, dependency, installed)
    }
    for (const [path, content] of files) {
      const destination = join(directory, path)
      mkdirSync(dirname(destination), { recursive: true })
      writeFileSync(destination, content)
    }
    const tool = compilerTypecheckTool(target)
    execFileSync(
      'node',
      [
        tool,
        '--noEmit',
        ...(options.preserveSymlinks ? ['--preserveSymlinks'] : []),
        '-p',
        join(directory, 'tsconfig.json')
      ],
      {
        cwd: directory,
        timeout: 30000,
        stdio: 'inherit'
      }
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

function resolveInstalledDependency(dependency: string): string | undefined {
  try {
    return dirname(fileURLToPath(import.meta.resolve(dependency + '/package.json')))
  } catch {
    return undefined
  }
}

export function linkCompilerFixtureDependency(
  directory: string,
  dependency: string,
  installed: string | undefined
): void {
  if (!installed) throw new Error('Missing workspace test dependency: ' + dependency)
  const destination = join(directory, 'node_modules', dependency)
  mkdirSync(dirname(destination), { recursive: true })
  symlinkSync(installed, destination, 'dir')
}
