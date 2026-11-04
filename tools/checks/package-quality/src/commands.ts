import { defineCommand } from 'citty'

import { resolveWorkspaceRoot, runCommand } from '@open-pencil/package-artifacts-tools'

import { checkTypes } from './checks/attw'
import { validatePackageContents } from './checks/contents'
import { validateEntryExports } from './checks/exports'
import { formatPackageDiagnostics, validatePackageMetadata } from './checks/metadata'
import { checkPublint } from './checks/publint'
import { repositoryRoot } from './packages'
import { verifyPackagingGuards } from './smoke/guards'
import { verifyPackedPackages } from './smoke/verify'
import { measurePhase } from './timing'

async function smoke(root: string): Promise<void> {
  if (root !== repositoryRoot) return verifyPackedPackages(root)
  await measurePhase('packaging guards', () => verifyPackagingGuards())
  await runCommand({
    command: 'bun',
    args: ['tools/checks/package-quality/src/smoke.ts'],
    cwd: root,
    output: 'inherit',
    timeoutMs: 600_000
  })
}

const rootArg = { type: 'string', description: 'Explicit workspace root' } as const

async function check(root: string): Promise<void> {
  const diagnostics = await measurePhase('metadata', () => validatePackageMetadata(root))
  if (diagnostics.length > 0) throw new Error(formatPackageDiagnostics(diagnostics))
  const exportDiagnostics = await measurePhase('exports', () => validateEntryExports(root))
  if (exportDiagnostics.length > 0) throw new Error(formatPackageDiagnostics(exportDiagnostics))
  const contentDiagnostics = await measurePhase('contents', () => validatePackageContents(root))
  if (contentDiagnostics.length > 0) throw new Error(formatPackageDiagnostics(contentDiagnostics))
  await measurePhase('Publint', () => checkPublint(root))
  await measurePhase('ATTW', () => checkTypes(root))
  console.log('Package metadata, exports, contents, Publint and ATTW checks passed.')
}

export const checkCommand = defineCommand({
  meta: { name: 'check', description: 'Check public package metadata and declarations' },
  args: { root: rootArg },
  async run({ args }) {
    await check(await resolveWorkspaceRoot(process.cwd(), args.root))
  }
})

export const smokeCommand = defineCommand({
  meta: { name: 'smoke', description: 'Smoke-test built public packages' },
  args: { root: rootArg },
  async run({ args }) {
    await smoke(await resolveWorkspaceRoot(process.cwd(), args.root))
  }
})

export const verifyCommand = defineCommand({
  meta: { name: 'verify', description: 'Run package checks and built-package smoke tests' },
  args: { root: rootArg },
  async run({ args }) {
    const root = await resolveWorkspaceRoot(process.cwd(), args.root)
    await check(root)
    await smoke(root)
  }
})
