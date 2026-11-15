import { describe, expect, spyOn, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { resolveWorkspaceRoot } from '@open-pencil/package-artifacts-tools'

import { runTestProcess } from '../src/process'
import {
  buildUnitTestRunPlan,
  parseUnitTestRunArgs,
  parseUnitTestRunOptions,
  runUnitTestPlan,
  type UnitTestRun
} from '../src/run'
import { listUnitTests } from '../src/shards'

const REPO_ROOT = await resolveWorkspaceRoot(import.meta.dir)

test.skipIf(process.platform !== 'darwin')(
  'an exited Darwin group cannot strand the runner',
  async () => {
    const kill = spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('Process group has exited'), { code: 'EPERM' })
    })
    try {
      await expect(
        runTestProcess(
          [process.execPath, '-e', 'process.exit(0)'],
          REPO_ROOT,
          'exiting test',
          false
        )
      ).resolves.toBe(0)
      expect(kill).toHaveBeenCalledWith(expect.any(Number), 'SIGKILL')
    } finally {
      kill.mockRestore()
    }
  }
)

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
    expect(plan[0].files.some((file) => /compiler\/(?:tests\/)?preview\//u.test(file))).toBeFalse()
  })

  test('isolates every compiler browser file in its own process', async () => {
    const plan = await buildUnitTestRunPlan('compiler-browser')

    expect(plan.length).toBeGreaterThan(0)
    expect(plan.every((run) => run.group === 'compiler-browser')).toBeTrue()
    expect(plan.every((run) => run.files.length === 1)).toBeTrue()
    expect(
      plan.every((run) =>
        /(?:compiler\/(?:tests\/)?preview|backend\/(?:business|commerce\/operations)\/browser)\//u.test(
          run.files[0]
        )
      )
    ).toBeTrue()
  })

  test('isolates expensive files and splits the large Core shard without losing tests', async () => {
    const plan = await buildUnitTestRunPlan('all')
    for (const group of ['compiler-browser', 'render', 'app-business', 'core'] as const) {
      const batches = plan.filter((run) => run.group === group)
      expect(batches.length).toBeGreaterThan(1)
      expect(batches.flatMap(({ files }) => files)).toEqual(await listUnitTests(group))
      if (group !== 'core') expect(batches.every(({ files }) => files.length === 1)).toBeTrue()
    }
    expect(plan.filter(({ group }) => group === 'compiler')).toHaveLength(1)
    expect(plan.filter(({ group }) => group === 'motion')).toHaveLength(1)
  })
})

describe('unit test runner execution', () => {
  const plan: UnitTestRun[] = [
    { group: 'compiler', files: ['compiler-a.test.ts', 'compiler-b.test.ts'] },
    { group: 'compiler-browser', files: ['browser.test.ts'] },
    { group: 'motion', files: ['motion.test.ts'] }
  ]

  test('uses argument arrays and executes every planned process once', async () => {
    const commands: string[][] = []
    const exitCode = await runUnitTestPlan(plan, {
      executable: '/test/bun',
      async runProcess(command) {
        commands.push(command)
        return 0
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

  test('stops immediately after the first failed process', async () => {
    const commands: string[][] = []
    const exitCode = await runUnitTestPlan(plan, {
      async runProcess(command) {
        commands.push(command)
        return commands.length === 2 ? 23 : 0
      }
    })

    expect(exitCode).toBe(23)
    expect(commands).toHaveLength(2)
  })
})

function runningPIDs(pids: string[]): string[] {
  const result = spawnSync('ps', ['-p', pids.join(','), '-o', 'pid=,stat='], { encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.stderr) throw new Error(result.stderr)
  return result.stdout
    .trim()
    .split('\n')
    .flatMap((line) => {
      const [pid, state] = line.trim().split(/\s+/)
      return pid && state && !state.startsWith('Z') ? [pid] : []
    })
}

test.skipIf(process.platform === 'win32').each([
  ['normal exit', false],
  ['wall-clock timeout', true]
] as const)('reaps the ordinary batch and its CLI child after %s', async (_scenario, hangs) => {
  const directory = await mkdtemp(join(tmpdir(), 'open-pencil-unit-runner-'))
  try {
    const file = join(directory, 'batch test.test.ts')
    const ready = join(directory, 'child-ready')
    const pidsFile = join(directory, 'pids')
    const child = `
        process.on('SIGTERM', () => undefined)
        await Bun.write(${JSON.stringify(ready)}, String(process.pid))
        await Bun.sleep(6000)
      `
    await writeFile(
      file,
      `
        import { test } from 'bun:test'
        process.on('SIGTERM', () => undefined)
        test('fixture', async () => {
          Bun.spawn([process.execPath, '-e', ${JSON.stringify(child)}], {
            stdout: 'inherit', stderr: 'inherit'
          }).unref()
          const ready = Bun.file(${JSON.stringify(ready)})
          while (!(await ready.exists())) await Bun.sleep(10)
          await Bun.write(${JSON.stringify(pidsFile)}, [process.pid, await ready.text()].join(' '))
          if (${hangs}) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000)
        })
      `
    )

    const logs: string[] = []
    const code = await runUnitTestPlan([{ group: 'compiler', files: [file] }], {
      timeoutMs: hangs ? 1200 : 3000,
      killGraceMs: 100,
      log: (message) => logs.push(message)
    })
    expect(code).toBe(hangs ? 124 : 0)
    expect(logs.length).toBe(hangs ? 1 : 0)
    const pids = (await readFile(pidsFile, 'utf8')).split(' ')
    expect(pids).toHaveLength(2)
    const deadline = performance.now() + 1000
    let running = runningPIDs(pids)
    while (running.length > 0 && performance.now() < deadline) {
      await Bun.sleep(10)
      running = runningPIDs(pids)
    }
    expect(running).toEqual([])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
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
  const files = plan.flatMap((run) => run.files)
  expect(files).toContain('packages/cli/tests/commands/eval/results.test.ts')
  expect(files).not.toContain('packages/cli/tests/commands/microfrontend/args.test.ts')
  const commands: string[][] = []
  await runUnitTestPlan([{ group: 'cli', files: ['heavy.test.ts'] }], {
    executable: '/test/bun',
    bunTestArgs: ['--timeout', '180000'],
    includeHeavy: true,
    async runProcess(command) {
      commands.push(command)
      return 0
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
