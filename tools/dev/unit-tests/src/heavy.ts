#!/usr/bin/env bun
import { resolveWorkspaceRoot } from '@open-pencil/package-artifacts-tools'
import { errorMessage } from '@open-pencil/std/errors'

import {
  cancellationCode,
  listenForTestCancellation,
  runTestProcess,
  type TestProcessOptions
} from './process'
import { parseUnitTestRunArgs } from './run'
import { listHeavyUnitTests } from './shards'

const REPO_ROOT = await resolveWorkspaceRoot(import.meta.dir)
const TEST_TIMEOUT_MS = 180_000

/** A separate process also bounds synchronous parsing, which Bun's test timer cannot interrupt. */
export function runHeavyTestFile(file: string, options?: TestProcessOptions): Promise<number> {
  return runTestProcess(
    [process.execPath, 'test', '--timeout', String(TEST_TIMEOUT_MS), file],
    REPO_ROOT,
    file,
    true,
    options
  )
}

export async function runHeavyTests(
  files: string[],
  options: TestProcessOptions = {}
): Promise<number> {
  const log = options.log ?? console.log
  if (files.length === 0) {
    log('No heavy unit tests found in this group.')
    return 0
  }
  for (const [index, file] of files.entries()) {
    if (options.signal?.aborted) return cancellationCode(options.signal)
    log(`[${index + 1}/${files.length}] ${file}`)
    const started = performance.now()
    const code = await runHeavyTestFile(file, options)
    log(
      `${code === 0 ? 'PASS' : 'FAIL'} ${file} (${((performance.now() - started) / 1000).toFixed(1)}s, exit ${code})`
    )
    if (code !== 0) return code
  }
  log(`All ${files.length} heavy test files passed.`)
  return 0
}

if (import.meta.main) {
  const cancellation = listenForTestCancellation()
  try {
    const group = parseUnitTestRunArgs(process.argv.slice(2))
    process.exitCode = await runHeavyTests(await listHeavyUnitTests(group), {
      signal: cancellation.signal
    })
  } catch (error) {
    console.error(errorMessage(error))
    process.exitCode = 1
  } finally {
    cancellation.dispose()
  }
}
