import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'

import { resolveWorkspaceRoot } from '@open-pencil/package-artifacts-tools'

import {
  buildUnitTestRunPlan,
  parseUnitTestRunArgs,
  parseUnitTestRunOptions,
  runUnitTestPlan,
  type UnitTestRun
} from '../src/run'

const REPO_ROOT = await resolveWorkspaceRoot(import.meta.dir)

describe('unit test runner arguments', () => {
  test('defaults to all and accepts a declared group', () => {
    expect(parseUnitTestRunArgs([])).toBe('all')
    expect(parseUnitTestRunArgs(['compiler-browser'])).toBe('compiler-browser')
  })

  test('rejects unknown groups and extra arguments', () => {
    expect(() => parseUnitTestRunArgs(['missing'])).toThrow('Unknown unit test group')
    expect(() => parseUnitTestRunArgs(['compiler', 'extra'])).toThrow(
      'Expected at most one unit-test group'
    )
  })
})

describe('unit test runner plan', () => {
  test('keeps an ordinary shard in one process and excludes browser tests', async () => {
    const plan = await buildUnitTestRunPlan('compiler')

    expect(plan).toHaveLength(1)
    expect(plan[0].group).toBe('compiler')
    expect(plan[0].files.length).toBeGreaterThan(0)
    expect(
      plan[0].files.some((file) => file.startsWith('tests/engine/compiler/preview/'))
    ).toBeFalse()
  })

  test('isolates every compiler browser file in its own process', async () => {
    const plan = await buildUnitTestRunPlan('compiler-browser')

    expect(plan.length).toBeGreaterThan(0)
    expect(plan.every((run) => run.group === 'compiler-browser')).toBeTrue()
    expect(plan.every((run) => run.files.length === 1)).toBeTrue()
    expect(
      plan.every((run) =>
        /(?:compiler\/preview|backend\/(?:business|commerce\/operations)\/browser)\//u.test(
          run.files[0]
        )
      )
    ).toBeTrue()
  })

  test('runs all ordinary shards separately while preserving browser isolation', async () => {
    const plan = await buildUnitTestRunPlan('all')
    const ordinaryGroups = plan
      .filter((run) => run.group !== 'compiler-browser')
      .map((run) => run.group)
    const browserRuns = plan.filter((run) => run.group === 'compiler-browser')

    expect(new Set(ordinaryGroups).size).toBe(ordinaryGroups.length)
    expect(ordinaryGroups).toContain('compiler')
    expect(ordinaryGroups).toContain('motion')
    expect(browserRuns.length).toBeGreaterThan(0)
    expect(browserRuns.every((run) => run.files.length === 1)).toBeTrue()
  })
})

describe('unit test runner execution', () => {
  const plan: UnitTestRun[] = [
    { group: 'compiler', files: ['compiler-a.test.ts', 'compiler-b.test.ts'] },
    { group: 'compiler-browser', files: ['browser.test.ts'] },
    { group: 'motion', files: ['motion.test.ts'] }
  ]

  test('uses argument arrays and executes every planned process once', () => {
    const commands: string[][] = []
    const exitCode = runUnitTestPlan(plan, {
      executable: '/test/bun',
      spawnSync(command) {
        commands.push(command)
        return { success: true, exitCode: 0 }
      }
    })

    expect(exitCode).toBe(0)
    expect(commands).toEqual([
      [
        '/test/bun',
        'test',
        '--pass-with-no-tests',
        resolve(REPO_ROOT, 'compiler-a.test.ts'),
        resolve(REPO_ROOT, 'compiler-b.test.ts')
      ],
      ['/test/bun', 'test', '--pass-with-no-tests', resolve(REPO_ROOT, 'browser.test.ts')],
      ['/test/bun', 'test', '--pass-with-no-tests', resolve(REPO_ROOT, 'motion.test.ts')]
    ])
  })

  test('stops immediately after the first failed process', () => {
    const commands: string[][] = []
    const exitCode = runUnitTestPlan(plan, {
      spawnSync(command) {
        commands.push(command)
        return commands.length === 2
          ? { success: false, exitCode: 23 }
          : { success: true, exitCode: 0 }
      }
    })

    expect(exitCode).toBe(23)
    expect(commands).toHaveLength(2)
  })
})

test('heavy controls remain separate from forwarded Bun arguments', () => {
  expect(parseUnitTestRunOptions(['core', '--heavy-only', '--', '--timeout', '180000'])).toEqual({
    group: 'core',
    includeHeavy: true,
    heavyOnly: true,
    isolate: false,
    bunTestArgs: ['--timeout', '180000']
  })
  expect(parseUnitTestRunOptions(['--include-heavy']).includeHeavy).toBeTrue()
  expect(parseUnitTestRunOptions([]).includeHeavy).toBeFalse()
  expect(() => parseUnitTestRunOptions(['--typo'])).toThrow('Unknown unit test flag')
})

test('heavy-only planning excludes quick files and forwards Bun options exactly', async () => {
  const plan = await buildUnitTestRunPlan('cli', { heavyOnly: true })
  expect(plan.flatMap((run) => run.files)).toContain('tests/engine/cli/eval.test.ts')
  expect(plan.flatMap((run) => run.files)).not.toContain('tests/engine/cli/args.test.ts')
  const commands: string[][] = []
  runUnitTestPlan([{ group: 'cli', files: ['heavy.test.ts'] }], {
    executable: '/test/bun',
    bunTestArgs: ['--timeout', '180000'],
    includeHeavy: true,
    spawnSync(command) {
      commands.push(command)
      return { success: true, exitCode: 0 }
    }
  })
  expect(commands).toEqual([
    ['/test/bun', 'test', '--timeout', '180000', resolve(REPO_ROOT, 'heavy.test.ts')]
  ])
})

test('explicit isolation runs each quick file in a fresh process', async () => {
  const options = parseUnitTestRunOptions(['cli', '--isolate'])
  const plan = await buildUnitTestRunPlan(options.group, options)
  expect(plan.length).toBeGreaterThan(0)
  expect(plan.every((run) => run.files.length === 1)).toBeTrue()
  expect(options.bunTestArgs).toEqual([])
})

test('full runs isolate every heavy fixture while coverage keeps shard files together', async () => {
  const { listHeavyUnitTests, listUnitTests } = await import('../src/shards')
  for (const group of ['cli', 'fig'] as const) {
    const heavy = await listHeavyUnitTests(group)
    const quick = await listUnitTests(group)
    const all = await listUnitTests(group, { includeHeavy: true })
    const full = await buildUnitTestRunPlan(group, { includeHeavy: true })
    expect(heavy.length).toBeGreaterThan(0)
    for (const file of heavy) {
      const batches = full.filter((run) => run.files.includes(file))
      expect(batches).toHaveLength(1)
      expect(batches[0].files).toEqual([file])
      expect(quick).not.toContain(file)
    }
    expect(full.flatMap((run) => run.files).sort()).toEqual(all.sort())
    const coverage = await buildUnitTestRunPlan(group, { includeHeavy: true, coverage: true })
    expect(coverage).toHaveLength(1)
    expect(coverage[0].files.sort()).toEqual(all.sort())
  }
})
