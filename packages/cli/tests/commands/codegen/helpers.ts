import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'

import { runCommand } from 'citty'

import { SceneGraph } from '@open-pencil/scene-graph'

import type { CodegenDependencies } from '#cli/codegen'

import { repoPath } from '@open-pencil/test-support/paths'

const COMMANDS = ['compile', 'build', 'deploy'] as const
const TARGETS = ['react', 'vue'] as const
const SCENARIOS = [
  'missing-file',
  'no-pages',
  'bad-page',
  'unsupported-feature',
  'compiler-policy-error',
  'empty-compiler-seam',
  'load-rejection',
  'success'
] as const

type CodegenCommand = (typeof COMMANDS)[number]
type CodegenTarget = (typeof TARGETS)[number]
type CodegenScenario = (typeof SCENARIOS)[number]

const ROOT = repoPath()
const SENTINEL = 'preserve this existing output file'

function readLines(path: string): string[] {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .filter((line) => line.length > 0)
}

/** Actual command/compiler/build in an isolated process; only document loading
 * and network are doubles, except the explicitly named empty Compiler seam. */
export async function runCodegenScenario(
  command: CodegenCommand,
  scenario: CodegenScenario,
  target: CodegenTarget
): Promise<{
  exitCode: number
  stdout: string
  stderr: string
  events: string[]
  requests: string[]
  outputDirectory: string
  temporaryDirectory: string
  outputEntries: string[]
  sentinelPreserved: boolean
  temporaryEntries: string[]
}> {
  const directory = mkdtempSync(join(tmpdir(), 'openpencil-codegen-test-'))
  const temporaryDirectory = join(directory, 'child-tmp')
  const outputDirectory = join(directory, 'output')
  const eventsPath = join(directory, 'events.log')
  const requestsPath = join(directory, 'requests.log')
  const sentinelPath = join(outputDirectory, 'keep.txt')
  mkdirSync(temporaryDirectory)
  mkdirSync(outputDirectory)
  if (scenario !== 'success') writeFileSync(sentinelPath, SENTINEL)
  const child = Bun.spawn(
    [process.execPath, import.meta.path, command, scenario, target, eventsPath],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        TMPDIR: temporaryDirectory,
        TEMP: temporaryDirectory,
        TMP: temporaryDirectory,
        OPENPENCIL_DEPLOY_RUNTIME_MODE: 'explicit',
        OPENPENCIL_DEPLOY_SUPABASE_URL: '',
        OPENPENCIL_DEPLOY_SUPABASE_PUBLISHABLE_KEY: '',
        OPENPENCIL_DEPLOY_SUPABASE_ANON_KEY: '',
        OPENPENCIL_DEPLOY_SUPABASE_SCHEMA: ''
      },
      stdout: 'pipe',
      stderr: 'pipe'
    }
  )
  const timeout = setTimeout(() => child.kill(), 30_000)
  try {
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text()
    ])
    return {
      exitCode,
      stdout,
      stderr,
      events: readLines(eventsPath),
      requests: readLines(requestsPath),
      outputDirectory,
      temporaryDirectory,
      outputEntries: readdirSync(outputDirectory, { recursive: true, encoding: 'utf8' })
        .map((entry) => entry.split(sep).join('/'))
        .sort(),
      sentinelPreserved:
        existsSync(sentinelPath) && readFileSync(sentinelPath, 'utf8') === SENTINEL,
      temporaryEntries: readdirSync(temporaryDirectory).sort()
    }
  } finally {
    clearTimeout(timeout)
    rmSync(directory, { recursive: true, force: true })
  }
}

function scenarioGraph(scenario: CodegenScenario): SceneGraph {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  if (!page) throw new Error('Expected the default SceneGraph page')
  if (scenario === 'no-pages') {
    graph.deleteNode(page.id)
    return graph
  }
  graph.createNode('RECTANGLE', page.id, { width: 100, height: 100 })
  if (scenario === 'compiler-policy-error') {
    graph.updateNode(graph.rootId, { lowcodeSeoMetadata: { title: 'Fixture title' } })
  }
  return graph
}

function rejectNetwork(requestsPath: string): typeof fetch {
  return Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input)
      appendFileSync(requestsPath, `${JSON.stringify({ url, method: init?.method })}\n`)
      throw new Error('Unexpected network request in the isolated codegen test')
    },
    {
      preconnect: () => {
        appendFileSync(requestsPath, 'preconnect\n')
        throw new Error('Unexpected preconnect in the isolated codegen test')
      }
    }
  )
}

async function runIsolatedCommand(): Promise<void> {
  const name = COMMANDS.find((value) => value === process.argv[2])
  const scenario = SCENARIOS.find((value) => value === process.argv[3])
  const target = TARGETS.find((value) => value === process.argv[4])
  const eventsPath = process.argv[5]
  if (!name || !scenario || !target || !eventsPath) throw new Error('Invalid codegen test scenario')
  const directory = dirname(eventsPath)
  if (resolve(tmpdir()) !== resolve(directory, 'child-tmp')) {
    throw new Error('Codegen fixture temporary directory is not isolated')
  }
  const graph = scenarioGraph(scenario)
  const dependencies: CodegenDependencies = {
    loadDocument: async () => {
      appendFileSync(eventsPath, 'load-document\n')
      if (scenario === 'load-rejection') throw new Error('Fixture document loading rejected')
      return graph
    }
  }
  globalThis.fetch = rejectNetwork(join(directory, 'requests.log'))
  if (scenario === 'empty-compiler-seam') {
    // Current closed CLI page/target guards make an empty real Compiler result
    // unreachable. This seam preserves the defensive diagnostic/JSON contract.
    dependencies.compile = () => {
      appendFileSync(eventsPath, 'empty-compiler-seam\n')
      return {
        files: new Map(),
        warnings: [{ code: 'fixture-empty-output', message: 'Defensive empty Compiler seam' }]
      }
    }
  }

  const loaders = {
    compile: async () => (await import('#cli/commands/compile')).createCompileCommand(dependencies),
    build: async () => (await import('#cli/commands/build')).createBuildCommand(dependencies),
    deploy: async () => (await import('#cli/commands/deploy')).createDeployCommand(dependencies)
  }
  // An empty positional value exercises the command's own missing-path diagnostic,
  // while Citty supplies the public argument shape and defaults in every case.
  const rawArgs = [
    scenario === 'missing-file' ? '' : join(directory, 'fixture.fig'),
    '--out',
    join(directory, 'output'),
    '--target',
    target,
    '--json',
    '--provider',
    'netlify',
    '--environment',
    'production',
    '--token',
    'local-codegen-fixture-token',
    '--site',
    'local-codegen-fixture-site',
    ...(scenario === 'bad-page' ? ['--page', 'Missing page'] : []),
    ...(scenario === 'unsupported-feature' ? ['--i18n'] : []),
    ...(scenario === 'compiler-policy-error'
      ? ['--packaging', 'microfrontend', '--app-id', 'fixture-app']
      : [])
  ]
  try {
    const options = { rawArgs }
    if (name === 'compile') await runCommand(await loaders.compile(), options)
    else if (name === 'build') await runCommand(await loaders.build(), options)
    else await runCommand(await loaders.deploy(), options)
    appendFileSync(eventsPath, 'command-returned\n')
  } catch (cause) {
    appendFileSync(eventsPath, 'command-rejected\n')
    throw cause
  }
}

if (import.meta.main) await runIsolatedCommand()
