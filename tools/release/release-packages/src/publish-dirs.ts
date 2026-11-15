import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative } from 'node:path'

import * as v from 'valibot'

import {
  collectExportTargets,
  discoverPublicPackages,
  parseNpmPack,
  parseJSONObject,
  parseWorkspace,
  parseWorkspacePackageJSON,
  readPackageManifest,
  runCommand
} from '@open-pencil/package-artifacts-tools'

import { packageLegalFiles, type PublishedLegalFiles } from './legal-files'
import { NPM_RELEASE_POLICY } from './policy'
import { validatePackageResourceReferences } from './resource-references'

export interface PackagePublishConfig {
  dir: string
  extraFiles: string[]
  include: string[]
}

/** Lists the files `npm pack` would ship from a package directory, relative to it. */
export type PackageFileLister = (sourceDir: string) => Promise<string[]>

export interface PreparePublishDirectoriesOptions {
  coreVersion: string
  packages: PackagePublishConfig[]
  root: string
  outRoot?: string
  /** Defaults to a real `npm pack --dry-run`; tests inject a listing to stay out of npm. */
  listPackageFiles?: PackageFileLister
  log?: (message: string) => void
}

type PackageJSON = ReturnType<typeof parseWorkspacePackageJSON>

interface WorkspacePackage {
  dir: string
  manifest: PackageJSON
  name: string
  private: boolean
}

const PUBLISHED_DEPENDENCY_FIELDS = [
  'dependencies',
  'peerDependencies',
  'optionalDependencies'
] as const
const IGNORED_PUBLISH_CONFIG_FIELDS = new Set(['access', 'provenance', 'registry'])
const PUBLISH_CONFIG_OVERRIDE_FIELDS = new Set([
  'bin',
  'browser',
  'exports',
  'files',
  'main',
  'module',
  'sideEffects',
  'types',
  'typesVersions',
  'typings'
])
const TEXT_EXTENSIONS = new Set([
  '.cjs',
  '.css',
  '.cts',
  '.d.ts',
  '.html',
  '.js',
  '.json',
  '.jsx',
  '.map',
  '.md',
  '.mjs',
  '.mts',
  '.svg',
  '.ts',
  '.tsx',
  '.txt',
  '.vue'
])
const LICENSE_FILE = 'LICENSE'
/** The repository's MIT text, for a package under its own license that is MIT in part. */
const MIT_LICENSE_FILE = 'LICENSE-MIT'

export const PUBLISH_REPOSITORY_URL = 'git+https://github.com/mo-17/open-pencil.git'
export const PREPARED_PUBLISH_PLAN = 'release-plan.json'

export const PUBLIC_PACKAGE_NAME_MAP = {
  '@open-pencil/scene-graph': '@open-pencil-lowcode/scene-graph',
  '@open-pencil/oxlint-plugin': '@open-pencil-lowcode/oxlint-plugin',
  '@open-pencil/motion': '@open-pencil-lowcode/motion',
  '@open-pencil/plugin-contracts': '@open-pencil-lowcode/plugin-contracts',
  '@open-pencil/lowcode': '@open-pencil-lowcode/lowcode',
  '@open-pencil/pen': '@open-pencil-lowcode/pen',
  '@open-pencil/drawio': '@open-pencil-lowcode/drawio',
  '@open-pencil/mermaid': '@open-pencil-lowcode/mermaid',
  '@open-pencil/kiwi': '@open-pencil-lowcode/kiwi',
  '@open-pencil/fig': '@open-pencil-lowcode/fig',
  '@open-pencil/emit': '@open-pencil-lowcode/emit',
  '@open-pencil/design-jsx': '@open-pencil-lowcode/design-jsx',
  '@open-pencil/dom-css': '@open-pencil-lowcode/dom-css',
  '@open-pencil/canvaskit': '@open-pencil-lowcode/canvaskit',
  '@open-pencil/taffy': '@open-pencil-lowcode/taffy',
  '@open-pencil/html-engine': '@open-pencil-lowcode/html-engine',
  '@open-pencil/core': '@open-pencil-lowcode/core',
  '@open-pencil/motion-runtime': '@open-pencil-lowcode/motion-runtime',
  '@open-pencil/mcp': '@open-pencil-lowcode/mcp',
  '@open-pencil/harness': '@open-pencil-lowcode/harness',
  '@open-pencil/cloud': '@open-pencil-lowcode/cloud',
  '@open-pencil/vue': '@open-pencil-lowcode/vue',
  '@open-pencil/cli': '@open-pencil-lowcode/cli'
} as const

const PUBLIC_PACKAGE_REPLACEMENTS = Object.entries(PUBLIC_PACKAGE_NAME_MAP)
  .sort(([left], [right]) => right.length - left.length)
  .map(([source, target]) => ({
    pattern: new RegExp(`${escapeRegExp(source)}(?![A-Za-z0-9._-])`, 'g'),
    source,
    target
  }))

export const DEFAULT_PACKAGES: PackagePublishConfig[] = [
  { dir: 'packages/scene-graph', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/oxlint-plugin', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/motion', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/plugin-contracts', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/lowcode', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/pen', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/drawio', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/mermaid', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/kiwi', include: ['dist'], extraFiles: ['README.md', 'NOTICE'] },
  { dir: 'packages/fig', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/emit', include: ['dist', 'src'], extraFiles: ['README.md'] },
  { dir: 'packages/design-jsx', include: ['dist', 'src'], extraFiles: ['README.md'] },
  { dir: 'packages/dom-css', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/canvaskit', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/taffy', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/html-engine', include: ['dist', 'src', 'wasm'], extraFiles: ['README.md'] },
  { dir: 'packages/core', include: ['dist', 'src', 'assets'], extraFiles: [] },
  { dir: 'packages/motion-runtime', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/mcp', include: ['dist'], extraFiles: [] },
  { dir: 'packages/harness', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/cloud', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/vue', include: ['dist'], extraFiles: ['README.md'] },
  { dir: 'packages/cli', include: ['bin', 'dist'], extraFiles: [] }
]

export interface PreparedPublishPackage {
  dir: string
  name: string
  requiredFiles?: string[]
  version: string
}

const preparedPublishPlanSchema = v.object({
  packages: v.array(
    v.object({
      dir: v.string(),
      name: v.string(),
      requiredFiles: v.optional(v.array(v.string())),
      version: v.string()
    })
  ),
  repository: v.string(),
  version: v.string()
})
export type PreparedPublishPlan = v.InferOutput<typeof preparedPublishPlanSchema>
export function parsePreparedPublishPlan(source: string): PreparedPublishPlan {
  return v.parse(v.pipe(v.string(), v.parseJson(), preparedPublishPlanSchema), source)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function remapPublicPackageSpecifiersInText(value: string): string {
  let output = value
  for (const replacement of PUBLIC_PACKAGE_REPLACEMENTS) {
    output = output.replace(replacement.pattern, replacement.target)
  }
  return output
}

function remapDependencyRecord(
  dependencies: Record<string, string>,
  workspaceVersion: string
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(dependencies).map(([name, version]) => [
      PUBLIC_PACKAGE_NAME_MAP[name as keyof typeof PUBLIC_PACKAGE_NAME_MAP] ?? name,
      version.startsWith('workspace:') ? `^${workspaceVersion}` : version
    ])
  )
}

function remapPackageKeyRecord<T>(value: Record<string, T>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(value).map(([name, metadata]) => [
      PUBLIC_PACKAGE_NAME_MAP[name as keyof typeof PUBLIC_PACKAGE_NAME_MAP] ?? name,
      metadata
    ])
  )
}

function assertPublishConfig(source: PackageJSON): void {
  for (const [field, expected] of Object.entries(NPM_RELEASE_POLICY)) {
    if (
      source.publishConfig &&
      field in source.publishConfig &&
      source.publishConfig[field] !== expected
    ) {
      throw new Error(
        `${source.name}: publishConfig.${field} conflicts with the public npm release policy`
      )
    }
  }
  for (const field of ['exports', 'imports', 'main', 'types', 'bin'] as const) {
    if (
      source.publishConfig &&
      field in source.publishConfig &&
      source[field] !== undefined &&
      JSON.stringify(source.publishConfig[field]) !== JSON.stringify(source[field])
    ) {
      throw new Error(`${source.name}: publishConfig must not rewrite ${field}`)
    }
  }
}

function publishedImports(source: PackageJSON): PackageJSON['imports'] {
  const entries = Object.entries(source.imports ?? {}).filter(([alias, target]) => {
    const targets = collectExportTargets(target).map(({ target: path }) => path)
    if (targets.length === 0) return true
    const testOnly =
      /^#[a-z0-9-]+-tests(?:\/|$)/.test(alias) &&
      targets.every((path) => path.startsWith('./tests/'))
    const bundledCLI =
      source.name === '@open-pencil/cli' &&
      source.files !== undefined &&
      !source.files.includes('src') &&
      targets.every((path) => path.startsWith('./src/'))
    return !testOnly && !bundledCLI
  })
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

export function publishPackageJSON(source: PackageJSON, coreVersion: string): PackageJSON {
  assertPublishConfig(source)
  const json = structuredClone(source)
  const imports = publishedImports(source)
  if (imports) json.imports = imports
  else delete json.imports
  const sourceName = json.name
  const publishedName =
    sourceName && PUBLIC_PACKAGE_NAME_MAP[sourceName as keyof typeof PUBLIC_PACKAGE_NAME_MAP]
  if (!sourceName || !publishedName) {
    throw new Error(`Public package has no publish-name mapping: ${sourceName ?? '<missing name>'}`)
  }
  json.name = publishedName

  for (const field of PUBLISHED_DEPENDENCY_FIELDS) {
    const dependencies = json[field]
    if (!dependencies) continue
    json[field] = remapDependencyRecord(dependencies, coreVersion)
  }
  if (json.peerDependenciesMeta) {
    json.peerDependenciesMeta = remapPackageKeyRecord(json.peerDependenciesMeta)
  }

  delete json.scripts
  delete json.devDependencies
  delete json.private

  if (json.publishConfig) {
    for (const [key, value] of Object.entries(json.publishConfig)) {
      if (IGNORED_PUBLISH_CONFIG_FIELDS.has(key)) continue
      if (!PUBLISH_CONFIG_OVERRIDE_FIELDS.has(key)) {
        throw new Error(`${sourceName}: publishConfig cannot override protected field ${key}`)
      }
      json[key] = value
    }
    delete json.publishConfig
  }

  const repository =
    json.repository && typeof json.repository === 'object' && !Array.isArray(json.repository)
      ? json.repository
      : {}
  json.repository = { ...repository, type: 'git', url: PUBLISH_REPOSITORY_URL }

  const published = parseWorkspacePackageJSON(
    remapPublicPackageSpecifiersInText(JSON.stringify(json)),
    'published package.json'
  )
  published.name = publishedName
  delete published.devDependencies
  delete published.private
  delete published.scripts
  return published
}

async function workspacePackages(root: string): Promise<WorkspacePackage[]> {
  const rootPackageJSON = parseWorkspace(
    parseJSONObject(await readFile(join(root, 'package.json'), 'utf8'), 'workspace root'),
    root
  )
  if (
    !Array.isArray(rootPackageJSON.workspaces) ||
    !rootPackageJSON.workspaces.every((workspace) => typeof workspace === 'string')
  ) {
    throw new Error('Root package.json must declare explicit string workspace directories')
  }

  const packages: WorkspacePackage[] = []
  for (const dir of rootPackageJSON.workspaces) {
    const manifest = parseWorkspacePackageJSON(
      await readFile(join(root, dir, 'package.json'), 'utf8'),
      dir
    )
    if (typeof manifest.name !== 'string')
      throw new Error(`${dir}: workspace package name is missing`)
    packages.push({
      dir,
      manifest,
      name: manifest.name,
      private: manifest.private === true
    })
  }
  return packages
}

function assertNoPrivateWorkspaceDependencies(
  workspace: WorkspacePackage,
  workspaceByName: ReadonlyMap<string, WorkspacePackage>
): void {
  for (const field of PUBLISHED_DEPENDENCY_FIELDS) {
    for (const dependencyName of Object.keys(workspace.manifest[field] ?? {})) {
      const dependencyWorkspace = workspaceByName.get(dependencyName)
      if (dependencyWorkspace?.private) {
        throw new Error(
          `${workspace.name}: ${field} must not reference private workspace ${dependencyName}`
        )
      }
    }
  }
}

function validatePublishPlan(
  configuredPackages: readonly PackagePublishConfig[],
  workspaces: readonly WorkspacePackage[]
): void {
  const workspaceByDir = new Map(workspaces.map((workspace) => [workspace.dir, workspace]))
  const workspaceByName = new Map(workspaces.map((workspace) => [workspace.name, workspace]))
  if (workspaceByDir.size !== workspaces.length || workspaceByName.size !== workspaces.length) {
    throw new Error('Workspace directories and package names must be unique')
  }

  const configuredDirs = new Set(configuredPackages.map((pkg) => pkg.dir))
  if (configuredDirs.size !== configuredPackages.length) {
    throw new Error('Publish package directories must be unique')
  }

  const mappedSources = new Set(Object.keys(PUBLIC_PACKAGE_NAME_MAP))
  const mappedTargets = new Set(Object.values(PUBLIC_PACKAGE_NAME_MAP))
  if (mappedTargets.size !== mappedSources.size)
    throw new Error('Published package names must be unique')

  for (const workspace of workspaces) {
    if (workspace.private) continue
    if (!mappedSources.has(workspace.name)) {
      throw new Error(
        `Public workspace has no publish-name mapping: ${workspace.name} (${workspace.dir})`
      )
    }
    if (!configuredDirs.has(workspace.dir)) {
      throw new Error(
        `Mapped public workspace is missing from publish directories: ${workspace.dir}`
      )
    }

    assertNoPrivateWorkspaceDependencies(workspace, workspaceByName)
  }

  for (const sourceName of mappedSources) {
    const workspace = workspaceByName.get(sourceName)
    if (!workspace || workspace.private) {
      throw new Error(`Publish-name mapping does not resolve to a public workspace: ${sourceName}`)
    }
  }

  for (const configured of configuredPackages) {
    const workspace = workspaceByDir.get(configured.dir)
    if (!workspace || workspace.private || !mappedSources.has(workspace.name)) {
      throw new Error(
        `Publish directory is not an exactly mapped public workspace: ${configured.dir}`
      )
    }
  }
}

async function filesUnder(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true })
  const files = await Promise.all(
    entries.map(async (entry) => {
      const path = join(root, entry.name)
      return entry.isDirectory() ? filesUnder(path) : [path]
    })
  )
  return files.flat()
}

function isPublishTextFile(path: string): boolean {
  const name = basename(path).toLowerCase()
  if (name.startsWith('readme') || name.startsWith('license')) return true
  if (name.endsWith('.d.ts')) return true
  return TEXT_EXTENSIONS.has(extname(name))
}

async function remapPublishTree(root: string): Promise<void> {
  for (const path of await filesUnder(root)) {
    if (!isPublishTextFile(path)) continue
    const source = await readFile(path, 'utf8')
    const remapped = remapPublicPackageSpecifiersInText(source)
    if (remapped !== source) await writeFile(path, remapped)
  }
}

function containsExactPackageSpecifier(bytes: Buffer, packageName: string): boolean {
  const needle = Buffer.from(packageName)
  let offset = 0
  while (offset < bytes.length) {
    const index = bytes.indexOf(needle, offset)
    if (index === -1) return false
    const next = bytes.at(index + needle.length)
    const nextIsPackageNameCharacter =
      next !== undefined &&
      ((next >= 48 && next <= 57) ||
        (next >= 65 && next <= 90) ||
        (next >= 97 && next <= 122) ||
        next === 45 ||
        next === 46 ||
        next === 95)
    if (!nextIsPackageNameCharacter) return true
    offset = index + needle.length
  }
  return false
}

async function assertNoWorkspaceSpecifiers(
  outRoot: string,
  workspaceNames: readonly string[]
): Promise<void> {
  const failures: string[] = []
  for (const path of await filesUnder(outRoot)) {
    const bytes = await readFile(path)
    const names = workspaceNames.filter((name) => containsExactPackageSpecifier(bytes, name))
    if (names.length > 0) failures.push(`${relative(outRoot, path)}: ${names.join(', ')}`)
  }
  if (failures.length > 0) {
    throw new Error(
      `Published output contains unreplaced workspace package specifiers:\n${failures.join('\n')}`
    )
  }
}

/** Keep publication inventory explicit while discovering newly added unmapped workspaces. */
export async function discoverPublishPackages(root: string): Promise<PackagePublishConfig[]> {
  const discovered = await discoverPublicPackages(root)
  for (const { directory, manifest } of discovered) {
    if (
      !DEFAULT_PACKAGES.some((pkg) => pkg.dir === directory) ||
      !(manifest.name in PUBLIC_PACKAGE_NAME_MAP)
    ) {
      throw new Error(
        `Public workspace has no publish-name mapping: ${manifest.name} (${directory})`
      )
    }
  }
  return DEFAULT_PACKAGES.filter((pkg) => discovered.some(({ directory }) => directory === pkg.dir))
}

export async function npmPackFileList(sourceDir: string): Promise<string[]> {
  const listing = await runCommand({
    command: 'npm',
    args: ['pack', '--dry-run', '--json', '--ignore-scripts'],
    cwd: sourceDir,
    timeoutMs: 60_000
  })
  return parseNpmPack(listing.stdout).files
}

/** Anchor tarball legal text to the source tree, including package-specific licenses. */
export async function expectedPublishedLegalFiles(root: string): Promise<PublishedLegalFiles> {
  const packages = await discoverPublicPackages(root)
  return new Map(
    await Promise.all(
      packages.map(async ({ directory, manifest }) => {
        const name = PUBLIC_PACKAGE_NAME_MAP[manifest.name as keyof typeof PUBLIC_PACKAGE_NAME_MAP]
        if (!name) throw new Error(`Public package has no publish-name mapping: ${manifest.name}`)
        return [
          name,
          await packageLegalFiles(root, join(root, directory), manifest.license)
        ] as const
      })
    )
  )
}

export async function preparePublishDirectories(
  options: PreparePublishDirectoriesOptions
): Promise<void> {
  const outRoot = options.outRoot ?? join(options.root, '.publish')
  const log = options.log
  const workspaces = await workspacePackages(options.root)
  validatePublishPlan(options.packages, workspaces)

  const listPackageFiles = options.listPackageFiles ?? npmPackFileList
  await rm(outRoot, { recursive: true, force: true })
  await mkdir(outRoot, { recursive: true })
  const preparedPackages: PreparedPublishPackage[] = []

  for (const pkg of options.packages) {
    const sourceDir = join(options.root, pkg.dir)
    const destinationDir = join(outRoot, basename(pkg.dir))
    await mkdir(destinationDir, { recursive: true })

    // npm always packs a root LICENSE, so a package without its own gets the repository's text.
    const hasOwnLicense = existsSync(join(sourceDir, LICENSE_FILE))
    const rootLicense = join(options.root, LICENSE_FILE)
    if (!hasOwnLicense && !existsSync(rootLicense)) {
      throw new Error(`${pkg.dir}: no LICENSE in the package or the repository root`)
    }

    const files = await listPackageFiles(sourceDir)
    for (const relativePath of files) {
      const destination = join(destinationDir, relativePath)
      await mkdir(dirname(destination), { recursive: true })
      await cp(join(sourceDir, relativePath), destination, { dereference: false })
    }

    const packageJSON = await readPackageManifest(join(sourceDir, 'package.json'))
    const legalFiles = await packageLegalFiles(options.root, sourceDir, packageJSON.license)
    const publishJSON = publishPackageJSON(packageJSON, options.coreVersion)
    if (publishJSON.version !== options.coreVersion || typeof publishJSON.name !== 'string') {
      throw new Error(
        `${pkg.dir}: prepared identity must match release ${options.coreVersion} (${String(publishJSON.name)}@${String(publishJSON.version)})`
      )
    }
    if (!hasOwnLicense) await cp(rootLicense, join(destinationDir, LICENSE_FILE))
    else if (legalFiles[MIT_LICENSE_FILE]) {
      await cp(rootLicense, join(destinationDir, MIT_LICENSE_FILE))
      // npm packs LICENSE by itself but not LICENSE-MIT, so a `files` list has to name it.
      if (publishJSON.files && !publishJSON.files.includes(MIT_LICENSE_FILE)) {
        publishJSON.files = [...publishJSON.files, MIT_LICENSE_FILE]
      }
    }

    await writeFile(
      join(destinationDir, 'package.json'),
      `${JSON.stringify(publishJSON, null, 2)}\n`
    )
    await remapPublishTree(destinationDir)
    // Legal text must retain its exact source bytes after namespace remapping.
    for (const [name, bytes] of Object.entries(legalFiles)) {
      await writeFile(join(destinationDir, name), bytes)
    }
    await validatePackageResourceReferences(destinationDir)
    preparedPackages.push({
      dir: basename(pkg.dir),
      name: publishJSON.name,
      requiredFiles: [...pkg.extraFiles],
      version: publishJSON.version
    })
    log?.(`Prepared ${destinationDir}`)
  }

  const plan: PreparedPublishPlan = {
    packages: preparedPackages,
    repository: PUBLISH_REPOSITORY_URL,
    version: options.coreVersion
  }
  await writeFile(join(outRoot, PREPARED_PUBLISH_PLAN), `${JSON.stringify(plan, null, 2)}\n`)

  await assertNoWorkspaceSpecifiers(
    outRoot,
    workspaces.map((workspace) => workspace.name)
  )
}
