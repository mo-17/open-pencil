import { expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import * as v from 'valibot'

import { resolveWorkspaceRoot } from '@open-pencil/package-artifacts-tools'

import {
  isHeavyUnitTest,
  LARGE_FIXTURES,
  listHeavyUnitTests,
  listUnitTests,
  pathsForUnitTestGroup,
  unitTestGroupNames
} from '../src/shards'

const REPO_ROOT = await resolveWorkspaceRoot(import.meta.dir)
// Packages whose tests run in their own CI job instead of the unit shards.
const OWN_SUITES = [
  'packages/harness/',
  'packages/feedback/',
  'packages/cloud/',
  'packages/oxlint-plugin/'
]

async function readPackageManifest() {
  const result = v.safeParse(
    v.pipe(
      v.string(),
      v.parseJson(),
      v.object({
        scripts: v.optional(v.record(v.string(), v.string())),
        workspaces: v.optional(v.array(v.string()))
      })
    ),
    await readFile(resolve(REPO_ROOT, 'package.json'), 'utf8')
  )
  if (!result.success) throw new Error('Invalid root package manifest')
  return result.output
}

async function discover(pattern: string): Promise<string[]> {
  return Array.fromAsync(new Bun.Glob(pattern).scan({ cwd: REPO_ROOT }))
}

test('every app, engine and package-local test belongs to exactly one shard', async () => {
  const discovered = [
    ...(await discover('tests/app/**/*.test.{ts,tsx}')),
    ...(await discover('tests/integration/**/*.test.{ts,tsx}')),
    ...(await discover('tests/engine/**/*.test.{ts,tsx}')),
    ...(await discover('packages/*/tests/**/*.test.{ts,tsx}'))
  ].filter((file) => !OWN_SUITES.some((suite) => file.startsWith(suite)))
  const groups = unitTestGroupNames().filter((group) => group !== 'all')
  const plans = await Promise.all(
    groups.map(async (group) => ({
      group,
      files: await listUnitTests(group, { includeHeavy: true })
    }))
  )
  const invalidAssignments = discovered.flatMap((file) => {
    const owners = plans.filter((plan) => plan.files.includes(file)).map((plan) => plan.group)
    return owners.length === 1 ? [] : [{ file, owners }]
  })

  expect(discovered.length).toBeGreaterThan(0)
  expect(invalidAssignments).toEqual([])
  expect((await listUnitTests('all', { includeHeavy: true })).sort()).toEqual(discovered.sort())
})

test('canonical destinations are registered before they hold files', async () => {
  const paths = pathsForUnitTestGroup('all')
  expect(paths).toContain('tests/app')
  expect(paths).toContain('tests/integration')
  for (const owner of [
    'core',
    'scene-graph',
    'vue',
    'fig',
    'kiwi',
    'dom-css',
    'design-jsx',
    'emit',
    'drawio',
    'mermaid',
    'pen',
    'cli',
    'mcp'
  ]) {
    expect(paths).toContain(`packages/${owner}/tests`)
  }
  await expect(listUnitTests('all')).resolves.toBeArray()
})

test('quick and explicit heavy tests partition the full engine suite', async () => {
  const quick = await listUnitTests('all')
  const heavy = await listHeavyUnitTests()
  const all = await listUnitTests('all', { includeHeavy: true })

  expect(quick.filter((file) => heavy.includes(file))).toEqual([])
  expect([...quick, ...heavy].sort()).toEqual(all)
})

test('unit test groups cover all declared shards', () => {
  expect(unitTestGroupNames()).toContain('all')
  expect(unitTestGroupNames()).toContain('compiler')
  expect(unitTestGroupNames()).toContain('compiler-browser')
  expect(unitTestGroupNames()).toContain('motion')
  expect(pathsForUnitTestGroup('dom')).toContain('packages/html-engine/tests')
  expect(pathsForUnitTestGroup('all')).toContain('tests/engine/io')
  expect(pathsForUnitTestGroup('compiler-browser')).toContain('tests/engine/compiler/preview')
  expect(pathsForUnitTestGroup('compiler')).toContain('packages/backend-compiler-sidecar/tests')
  expect(pathsForUnitTestGroup('motion')).toContain('packages/motion/tests')
  expect(pathsForUnitTestGroup('motion')).toContain('packages/motion-runtime/tests')
  expect(pathsForUnitTestGroup('app')).toContain('packages/plugin-contracts/tests')
  expect(pathsForUnitTestGroup('lowcode')).toContain('packages/lowcode/tests')
})

test('compiler browser tests are isolated from the non-browser compiler shard', async () => {
  const compilerFiles = await listUnitTests('compiler', { includeHeavy: true })
  const browserFiles = await listUnitTests('compiler-browser', { includeHeavy: true })

  expect(browserFiles.length).toBeGreaterThan(0)
  expect(
    browserFiles.every((file) =>
      /(?:compiler\/preview|backend\/(?:business|commerce\/operations)\/browser)\//u.test(file)
    )
  ).toBeTrue()
  expect(
    compilerFiles.some((file) => file.startsWith('tests/engine/compiler/preview/'))
  ).toBeFalse()
  expect(browserFiles).toContain(
    'tests/engine/compiler/preview/motion/sampler-parity-browser.test.ts'
  )
})

test('unit test groups own every repository unit test exactly once', async () => {
  const owners = new Map<string, string[]>()
  for (const group of unitTestGroupNames().filter((candidate) => candidate !== 'all')) {
    for (const file of await listUnitTests(group, { includeHeavy: true })) {
      owners.set(file, [...(owners.get(file) ?? []), group])
    }
  }
  const expected = [
    ...(await Array.fromAsync(
      new Bun.Glob('tests/engine/**/*.test.{ts,tsx}').scan({ cwd: REPO_ROOT })
    )),
    ...(await Array.fromAsync(
      new Bun.Glob('tests/app/**/*.test.{ts,tsx}').scan({ cwd: REPO_ROOT })
    )),
    ...(await Array.fromAsync(
      new Bun.Glob('tests/integration/**/*.test.{ts,tsx}').scan({ cwd: REPO_ROOT })
    )),
    ...(await Array.fromAsync(
      new Bun.Glob('packages/*/tests/**/*.test.{ts,tsx}').scan({ cwd: REPO_ROOT })
    ))
  ]
    .filter((file) => !OWN_SUITES.some((suite) => file.startsWith(suite)))
    .sort()
  const actual = [...owners.keys()].sort()
  const duplicates = [...owners]
    .filter(([, groups]) => groups.length !== 1)
    .map(([file, groups]) => ({ file, groups }))

  expect({
    missing: expected.filter((file) => !owners.has(file)),
    unexpected: actual.filter((file) => !expected.includes(file)),
    duplicates
  }).toEqual({ missing: [], unexpected: [], duplicates: [] })
})

test('PR CI delegates every declared quick shard to the cross-platform runner', async () => {
  const workflow = await readFile(resolve(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8')
  expect(workflow).toContain('pull_request:\n    branches: [master, lowcode-rebaseline]')
  const unitJobStart = workflow.indexOf('\n  unit-tests:')
  const unitJobEnd = workflow.indexOf('\n  p2-motion-e2e:')
  if (unitJobStart === -1 || unitJobEnd === -1)
    throw new Error('Unit-test CI job boundary is missing')
  const unitJob = workflow.slice(unitJobStart, unitJobEnd)
  const matrix = workflow.match(/group:\s*\[([^\]]+)\]/)
  if (!matrix?.[1]) throw new Error('Unit-test matrix group list is missing from CI')
  const ciGroups = matrix[1]
    .split(',')
    .map((group) => group.trim())
    .sort()
  const declaredGroups = unitTestGroupNames()
    .filter((group) => group !== 'all')
    .sort()

  expect(ciGroups).toEqual(declaredGroups)
  expect(unitJob).toContain("if: matrix.group == 'compiler-browser'")
  expect(unitJob).not.toContain("if: matrix.group == 'compiler'")
  expect(unitJob.match(/playwright install --with-deps chromium/g)).toHaveLength(1)
  expect(unitJob).toMatch(/bun tools\/dev\/unit-tests\/src\/run\.ts "\$\{\{ matrix\.group \}\}"/)
  expect(unitJob).not.toContain('mapfile')
  expect(unitJob).not.toContain('--retry')
})

test('heavy unit test matcher excludes fixture-heavy tests', () => {
  expect(isHeavyUnitTest('packages/core/tests/io/formats/fig/heavy/fixtures.test.ts')).toBe(true)
  expect(isHeavyUnitTest('packages/core/tests/io/formats/fig/roundtrip/glyph-blob.test.ts')).toBe(
    true
  )
  expect(isHeavyUnitTest('packages/dom-css/tests/runtime.test.ts')).toBe(false)
})

test('quick unit test listing excludes heavy tests', async () => {
  const quickFiles = await listUnitTests('all')
  expect(quickFiles).toContain('packages/dom-css/tests/runtime.test.ts')
  expect(quickFiles).not.toContain('packages/core/tests/io/formats/fig/heavy/fixtures.test.ts')
  expect(quickFiles).not.toContain(
    'packages/core/tests/io/formats/fig/roundtrip/glyph-blob.test.ts'
  )
})

test('heavy unit test listing contains only heavy tests', async () => {
  const heavyFiles = await listHeavyUnitTests()
  expect(heavyFiles).toContain('packages/core/tests/io/formats/fig/heavy/fixtures.test.ts')
  expect(heavyFiles.every(isHeavyUnitTest)).toBe(true)
})

test('every heavy-tagged suite enters the heavy test gate', async () => {
  const files = await listUnitTests('all', { includeHeavy: true })
  const tagged = (
    await Promise.all(
      files.map(async (file) => ({
        file,
        source: await readFile(resolve(REPO_ROOT, file), 'utf8')
      }))
    )
  )
    .filter(({ source }) => /\bheavy(?:\.serial)?\s*\(/.test(source))
    .map(({ file }) => file)
    .sort()
  const heavyFiles = await listHeavyUnitTests()

  expect(tagged.length).toBeGreaterThan(0)
  expect(tagged).toContain('packages/core/tests/io/formats/fig/heavy/incremental-fixtures.test.ts')
  expect(tagged.filter((file) => !isHeavyUnitTest(file))).toEqual([])
  expect(tagged.filter((file) => !heavyFiles.includes(file))).toEqual([])
})

test('root unit test scripts select heavy suites explicitly', async () => {
  const packageJSON = await readPackageManifest()

  expect(packageJSON.scripts?.['test:unit']).toBe(
    'bun tools/dev/unit-tests/src/run.ts all --include-heavy'
  )
  expect(packageJSON.scripts?.['test:unit:quick']).not.toContain('--include-heavy')
  expect(packageJSON.scripts?.['test:unit:quick']).toContain('tools/dev/unit-tests/src/run.ts all')
  expect(packageJSON.scripts?.['test:unit:heavy']).toBe('bun tools/dev/unit-tests/src/heavy.ts')
})

test('root quality gates own the private Backend Compiler sidecar without building a binary', async () => {
  const packageJSON = await readPackageManifest()
  const scripts = packageJSON.scripts ?? {}

  expect(packageJSON.workspaces).toContain('packages/backend-compiler-sidecar')
  expect(scripts['build:packages']).toContain('@open-pencil/backend-compiler-sidecar build')
  expect(scripts.lint).toContain('@open-pencil/backend-compiler-sidecar lint')
  for (const script of ['lint:structure', 'format']) {
    expect(scripts[script]).toContain('packages/backend-compiler-sidecar/src')
    expect(scripts[script]).toContain('packages/backend-compiler-sidecar/scripts')
    expect(scripts[script]).toContain('packages/backend-compiler-sidecar/tests')
  }
  expect(scripts['test:coverage']).toContain('run.ts all --include-heavy -- --coverage')
  expect(scripts['build:backend-compiler-sidecar']).toBe(
    'bun packages/backend-compiler-sidecar/scripts/build.ts'
  )
  expect(scripts['smoke:backend-compiler-sidecar']).toBe(
    'bun packages/backend-compiler-sidecar/scripts/smoke.ts'
  )
  expect(scripts['test:unit:quick']).not.toContain('build:backend-compiler-sidecar')
  expect(scripts['build:packages']).not.toContain('build:backend-compiler-sidecar')
})

test('weekly heavy CI tests lowcode-rebaseline and allows manual group selection', async () => {
  const workflow = await readFile(resolve(REPO_ROOT, '.github/workflows/heavy-tests.yml'), 'utf8')

  expect(workflow).toContain("cron: '17 3 * * 1'")
  expect(workflow).toContain('workflow_dispatch:')
  expect(workflow).toContain('group: heavy-tests-lowcode-rebaseline')
  expect(workflow).toContain(
    'uses: actions/checkout@v7\n        with:\n          ref: lowcode-rebaseline'
  )
  expect(workflow).toContain('bun run test:unit:heavy "$TEST_GROUP"')
  expect(workflow).toContain(`TEST_GROUP: \${{ inputs.group || 'all' }}`)
  expect(workflow).toContain('timeout-minutes: 30')
  expect(workflow).toContain("lfs: 'true'")
  expect(workflow).toContain('command -v ffmpeg')
  expect(workflow).toContain('command -v ffprobe')
  for (const group of unitTestGroupNames()) expect(workflow).toContain(`- ${group}\n`)
})

test('quick and explicit heavy tests partition the full repository suite', async () => {
  const quick = await listUnitTests('all')
  const heavy = await listHeavyUnitTests()
  const all = await listUnitTests('all', { includeHeavy: true })

  expect(quick.filter((file) => heavy.includes(file))).toEqual([])
  expect([...quick, ...heavy].sort()).toEqual(all)
})

test('business template browser suites run only in the Chromium-equipped isolated shard', async () => {
  const app = await listUnitTests('app', { includeHeavy: true })
  const browser = await listUnitTests('compiler-browser', { includeHeavy: true })
  const crm = 'tests/engine/app/lowcode/backend/business/browser/crm.test.ts'
  const commerce =
    'tests/engine/app/lowcode/backend/commerce/operations/browser/runtime-browser.test.ts'
  expect(browser).toContain(crm)
  expect(browser).toContain(commerce)
  expect(app).not.toContain(crm)
  expect(app).not.toContain(commerce)
})

test('every test that reads a large fixture is heavy', async () => {
  const quick = await listUnitTests('all')
  const readers = await Promise.all(
    quick.map(async (file) => {
      const source = await Bun.file(`${REPO_ROOT}/${file}`).text()
      return LARGE_FIXTURES.some((fixture) => source.includes(fixture)) ? [file] : []
    })
  )
  // One of these can take several gigabytes; add it to HEAVY_UNIT_TEST_PATTERNS.
  expect(readers.flat()).toEqual([])
})

test('a more specific path takes its files out of the broader group', async () => {
  const core = await listUnitTests('core', { includeHeavy: true })
  const render = await listUnitTests('render', { includeHeavy: true })
  expect(render.length).toBeGreaterThan(0)
  expect(render.every((file) => file.startsWith('packages/core/tests/canvas/'))).toBe(true)
  expect(core.some((file) => file.startsWith('packages/core/tests/canvas/'))).toBe(false)
})
