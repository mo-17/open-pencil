import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { compact } from 'es-toolkit'

import { parsePackageManifest } from '@open-pencil/package-artifacts-tools'
import { validateTarballImportTargets } from '@open-pencil/package-artifacts-tools/tarball'

import type { PublishedLegalFiles } from './legal-files'
import {
  PUBLISH_REPOSITORY_URL,
  type PreparedPublishPackage,
  type PreparedPublishPlan
} from './publish-dirs'
import { validatePackageResourceReferences } from './resource-references'

const execFileAsync = promisify(execFile)

type PackageExports =
  | string
  | null
  | PackageExports[]
  | { [key: string]: PackageExports | undefined }

type PackageJSON = {
  bin?: Record<string, string> | string
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  exports?: PackageExports
  imports?: unknown
  name: string
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  private?: boolean
  publishConfig?: unknown
  repository?: string | { url?: string }
  scripts?: unknown
  version?: string
}

const PUBLISHED_DEPENDENCY_FIELDS = [
  'dependencies',
  'peerDependencies',
  'optionalDependencies'
] as const

export function packageBinTargets(packageJSON: PackageJSON): Record<string, string> {
  if (typeof packageJSON.bin === 'string') return { [packageJSON.name]: packageJSON.bin }
  return packageJSON.bin ?? {}
}

function packageExportTargets(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(packageExportTargets)
  if (!value || typeof value !== 'object') return []
  return Object.values(value).flatMap(packageExportTargets)
}

export function packageExportTargetPaths(packageJSON: Pick<PackageJSON, 'exports'>): string[] {
  return packageExportTargets(packageJSON.exports)
}

export async function tarballEntries(tarballPath: string): Promise<Set<string>> {
  const { stdout } = await execFileAsync('tar', ['-tf', tarballPath], { encoding: 'utf8' })
  return new Set(compact(stdout.trim().split('\n')))
}

export async function tarballPackageJSON(tarballPath: string): Promise<PackageJSON> {
  const { stdout } = await execFileAsync('tar', ['-xOf', tarballPath, 'package/package.json'], {
    encoding: 'utf8'
  })
  return parsePackageManifest(stdout, tarballPath)
}

export async function validateTarballBinTargets(tarballPath: string): Promise<void> {
  const entries = await tarballEntries(tarballPath)
  const packageJSON = await tarballPackageJSON(tarballPath)

  for (const [name, target] of Object.entries(packageBinTargets(packageJSON))) {
    const entry = `package/${target.replace(/^\.\//, '')}`
    if (!entries.has(entry)) {
      throw new Error(`${tarballPath}: bin ${name} target missing from tarball: ${entry}`)
    }
  }
}

export async function validateTarballLicense(
  tarballPath: string,
  expectedLicense: Uint8Array,
  licenseEntry = 'package/LICENSE'
): Promise<void> {
  const entries = await tarballEntries(tarballPath)
  if (!entries.has(licenseEntry)) {
    throw new Error(`${tarballPath}: ${licenseEntry} is missing from tarball`)
  }

  const { stdout } = await execFileAsync('tar', ['-xOf', tarballPath, licenseEntry])
  const packedLicense = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout)
  if (!packedLicense.equals(expectedLicense)) {
    throw new Error(
      `${tarballPath}: ${licenseEntry} does not match repository ${licenseEntry.slice('package/'.length)}`
    )
  }
}

export async function validateTarballRequiredFiles(
  tarballPath: string,
  requiredFiles: readonly string[]
): Promise<void> {
  const entries = await tarballEntries(tarballPath)
  for (const relativePath of requiredFiles) {
    const entry = `package/${relativePath.replace(/^\.\//, '')}`
    if (!entries.has(entry)) {
      throw new Error(`${tarballPath}: required file is missing from tarball: ${entry}`)
    }
  }
}

function tarballFilename(pkg: PreparedPublishPackage): string {
  return `${pkg.name.replace(/^@/, '').replaceAll('/', '-')}-${pkg.version}.tgz`
}

function repositoryURL(repository: PackageJSON['repository']): string | undefined {
  return typeof repository === 'string' ? repository : repository?.url
}

export function validatePublishedPackageJSON(
  packageJSON: PackageJSON,
  expected: PreparedPublishPackage,
  expectedRepository: string
): void {
  if (packageJSON.name !== expected.name || packageJSON.version !== expected.version) {
    throw new Error(
      `${expected.dir}: tarball identity mismatch (${packageJSON.name}@${String(packageJSON.version)})`
    )
  }
  if (repositoryURL(packageJSON.repository) !== expectedRepository) {
    throw new Error(`${expected.name}: tarball repository does not point to ${expectedRepository}`)
  }
  for (const field of ['devDependencies', 'private', 'publishConfig', 'scripts'] as const) {
    if (packageJSON[field] !== undefined) {
      throw new Error(`${expected.name}: tarball must not contain ${field}`)
    }
  }
  for (const field of PUBLISHED_DEPENDENCY_FIELDS) {
    for (const [name, version] of Object.entries(packageJSON[field] ?? {})) {
      if (version.startsWith('workspace:')) {
        throw new Error(`${expected.name}: tarball ${field}.${name} retains ${version}`)
      }
      if (name.startsWith('@open-pencil/') && name !== '@open-pencil/yoga-layout') {
        throw new Error(
          `${expected.name}: tarball ${field} retains source scope dependency ${name}`
        )
      }
    }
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

async function auditTarballFiles(
  tarballPath: string,
  workspaceNames: readonly string[]
): Promise<void> {
  const extractRoot = await mkdtemp(join(tmpdir(), 'open-pencil-tarball-audit-'))
  try {
    await execFileAsync('tar', ['-xzf', tarballPath, '-C', extractRoot])
    await validatePackageResourceReferences(join(extractRoot, 'package'))
    const failures: string[] = []
    for (const path of await filesUnder(extractRoot)) {
      const bytes = await readFile(path)
      const names = workspaceNames.filter((name) => containsExactPackageSpecifier(bytes, name))
      if (names.length > 0) failures.push(`${path}: ${names.join(', ')}`)
    }
    if (failures.length > 0) {
      throw new Error(
        `${tarballPath}: retained workspace package specifiers\n${failures.join('\n')}`
      )
    }
  } finally {
    await rm(extractRoot, { recursive: true, force: true })
  }
}

function exportTargetPattern(target: string): RegExp {
  const escaped = target.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^${escaped.replace(/\*/g, '.*')}$`)
}

export async function validateTarballExportTargets(tarballPath: string): Promise<void> {
  const entries = await tarballEntries(tarballPath)
  const packageJSON = await tarballPackageJSON(tarballPath)

  for (const target of packageExportTargetPaths(packageJSON)) {
    if (!target.startsWith('./')) continue
    const relativeTarget = target.slice(2)
    let matchingEntries: string[]
    if (relativeTarget.includes('*')) {
      const pattern = exportTargetPattern(relativeTarget)
      matchingEntries = [...entries].filter(
        (entry) => entry.startsWith('package/') && pattern.test(entry.slice('package/'.length))
      )
    } else {
      const exactEntry = `package/${relativeTarget}`
      matchingEntries = entries.has(exactEntry) ? [exactEntry] : []
    }
    if (matchingEntries.length === 0) {
      throw new Error(
        `${tarballPath}: export target missing from tarball: package/${relativeTarget}`
      )
    }
  }
}

export async function validatePackedTarballs(
  directory: string,
  plan: PreparedPublishPlan,
  expectedLicense: Uint8Array,
  forbiddenWorkspaceNames: readonly string[] = [],
  legalFiles: PublishedLegalFiles = new Map()
): Promise<void> {
  if (plan.repository !== PUBLISH_REPOSITORY_URL) {
    throw new Error(`Release plan repository must be ${PUBLISH_REPOSITORY_URL}`)
  }
  for (const expected of plan.packages) {
    if (expected.version !== plan.version) {
      throw new Error(
        `${expected.name}: release plan package version ${expected.version} does not match ${plan.version}`
      )
    }
  }

  const tarballs = (await readdir(directory)).filter((name) => name.endsWith('.tgz')).sort()
  const expectedTarballs = plan.packages.map(tarballFilename).sort()
  if (JSON.stringify(tarballs) !== JSON.stringify(expectedTarballs)) {
    throw new Error(
      `Packed tarball set mismatch\nexpected: ${expectedTarballs.join(', ')}\nactual: ${tarballs.join(', ')}`
    )
  }

  for (const expected of plan.packages) {
    const tarballPath = join(directory, tarballFilename(expected))
    const packageJSON = await tarballPackageJSON(tarballPath)
    validatePublishedPackageJSON(packageJSON, expected, plan.repository)
    await validateTarballBinTargets(tarballPath)
    await validateTarballExportTargets(tarballPath)
    await validateTarballImportTargets(tarballPath)
    for (const [name, bytes] of Object.entries(
      legalFiles.get(expected.name) ?? { LICENSE: expectedLicense }
    )) {
      await validateTarballLicense(tarballPath, bytes, `package/${name}`)
    }
    await validateTarballRequiredFiles(tarballPath, expected.requiredFiles ?? [])
    await auditTarballFiles(tarballPath, forbiddenWorkspaceNames)
  }
}
