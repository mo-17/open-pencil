#!/usr/bin/env bun
import { resolve } from 'node:path'

import { chunk } from 'es-toolkit/array'

import { resolveWorkspaceRoot } from '@open-pencil/package-artifacts-tools'
import { appendAll } from '@open-pencil/std/arrays'
import { errorMessage } from '@open-pencil/std/errors'

import {
  cancellationCode,
  listenForTestCancellation,
  runTestProcess,
  type TestProcessOptions
} from './process'
import { listHeavyUnitTests, listUnitTests, type UnitTestGroup, unitTestGroupNames } from './shards'

const REPO_ROOT = await resolveWorkspaceRoot(import.meta.dir)
const CORE_FILES_PER_PROCESS = 128

export type ConcreteUnitTestGroup = Exclude<UnitTestGroup, 'all'>

export interface UnitTestRun {
  group: ConcreteUnitTestGroup
  files: string[]
}

export interface UnitTestRunnerDeps extends TestProcessOptions {
  executable?: string
  bunTestArgs?: string[]
  includeHeavy?: boolean
  runProcess?: typeof runTestProcess
}

export function parseUnitTestRunArgs(argv: string[]): UnitTestGroup {
  if (argv.length > 1) {
    throw new Error(`Expected at most one unit-test group, received: ${argv.join(' ')}`)
  }
  const group = argv[0] ?? 'all'
  const groups = unitTestGroupNames()
  if (!groups.includes(group as UnitTestGroup)) {
    throw new Error(`Unknown unit test group: ${group}. Expected one of: ${groups.join(', ')}`)
  }
  return group as UnitTestGroup
}

export interface UnitTestRunOptions {
  includeHeavy?: boolean
  heavyOnly?: boolean
  isolate?: boolean
  coverage?: boolean
}

export function parseUnitTestRunOptions(argv: string[]) {
  const separator = argv.indexOf('--')
  const ownArgs = separator === -1 ? argv : argv.slice(0, separator)
  const bunTestArgs = separator === -1 ? [] : argv.slice(separator + 1)
  const flags = ownArgs.filter((arg) => arg.startsWith('--'))
  for (const flag of flags) {
    if (flag !== '--include-heavy' && flag !== '--heavy-only' && flag !== '--isolate') {
      throw new Error(`Unknown unit test flag: ${flag}`)
    }
  }
  return {
    group: parseUnitTestRunArgs(ownArgs.filter((arg) => !arg.startsWith('--'))),
    includeHeavy: flags.includes('--include-heavy') || flags.includes('--heavy-only'),
    heavyOnly: flags.includes('--heavy-only'),
    isolate: flags.includes('--isolate'),
    bunTestArgs
  }
}

export async function buildUnitTestRunPlan(
  group: UnitTestGroup,
  options: UnitTestRunOptions = {}
): Promise<UnitTestRun[]> {
  const groups = (
    group === 'all' ? unitTestGroupNames().filter((candidate) => candidate !== 'all') : [group]
  ) as ConcreteUnitTestGroup[]
  const plan: UnitTestRun[] = []

  for (const currentGroup of groups) {
    const lightFiles = options.heavyOnly ? [] : await listUnitTests(currentGroup)
    const heavyFiles =
      options.includeHeavy || options.heavyOnly ? await listHeavyUnitTests(currentGroup) : []
    const files = [...lightFiles, ...heavyFiles]
    // Raster files retain the high-water WASM heap. Business fixtures build large projects.
    const isolateGroup =
      !options.coverage && (currentGroup === 'render' || currentGroup === 'app-business')
    if (options.isolate || currentGroup === 'compiler-browser' || isolateGroup) {
      appendAll(
        plan,
        files.map((file) => ({ group: currentGroup, files: [file] }))
      )
    } else if (options.coverage) {
      if (files.length > 0) plan.push({ group: currentGroup, files })
    } else {
      const batches =
        currentGroup === 'core' ? chunk(lightFiles, CORE_FILES_PER_PROCESS) : [lightFiles]
      for (const batch of batches) {
        if (batch.length > 0) plan.push({ group: currentGroup, files: batch })
      }
      appendAll(
        plan,
        heavyFiles.map((file) => ({ group: currentGroup, files: [file] }))
      )
    }
  }

  return plan
}

export async function runUnitTestPlan(
  plan: UnitTestRun[],
  {
    executable = process.execPath,
    bunTestArgs = [],
    includeHeavy = false,
    runProcess = runTestProcess,
    ...processOptions
  }: UnitTestRunnerDeps = {}
): Promise<number> {
  for (const { group, files } of plan) {
    if (processOptions.signal?.aborted) return cancellationCode(processOptions.signal)
    // Absolute paths select exact files; bare paths are Bun discovery filters.
    const code = await runProcess(
      [
        executable,
        'test',
        ...bunTestArgs,
        ...(plan.length > 1 ? ['--pass-with-no-tests'] : []),
        ...files.map((file) => resolve(REPO_ROOT, file))
      ],
      REPO_ROOT,
      files.length === 1 ? files[0] : `${group} (${files.length} files)`,
      includeHeavy,
      processOptions
    )
    if (code !== 0) return code
  }
  return 0
}

/**
 * Modules packages build from another language, with the shard groups whose tests load them:
 * Core and its front ends read HTML with the HTML engine, and the `.fig` reader crate is checked
 * against the TypeScript reader. Each script checks a current module without its compiler, so
 * only a stale one needs Rust.
 */
const MODULE_BUILDS: { script: string; groups: readonly UnitTestGroup[] }[] = [
  {
    script: 'packages/html-engine/scripts/wasm.ts',
    groups: ['all', 'core', 'dom', 'cli', 'mcp', 'app', 'compiler', 'compiler-browser']
  },
  { script: 'packages/fig/scripts/wasm.ts', groups: ['all', 'fig'] },
  // The fig package's crate tests compare variables with the scene graph crate.
  { script: 'packages/scene-graph/scripts/wasm.ts', groups: ['all', 'fig'] }
]

async function buildModules(group: UnitTestGroup): Promise<void> {
  for (const { script: build, groups: needed } of MODULE_BUILDS) {
    if (!needed.includes(group)) continue
    const child = Bun.spawn([process.execPath, build], { stdio: ['inherit', 'inherit', 'inherit'] })
    if ((await child.exited) !== 0) throw new Error(`${build} failed`)
  }
}

if (import.meta.main) {
  try {
    const options = parseUnitTestRunOptions(process.argv.slice(2))
    const plan = await buildUnitTestRunPlan(options.group, {
      ...options,
      coverage: options.bunTestArgs.some((arg) => arg.startsWith('--coverage'))
    })
    if (plan.length > 0) await buildModules(options.group)
    const cancellation = listenForTestCancellation()
    try {
      process.exitCode = await runUnitTestPlan(plan, { ...options, signal: cancellation.signal })
    } finally {
      cancellation.dispose()
    }
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`)
    process.exitCode = 1
  }
}
