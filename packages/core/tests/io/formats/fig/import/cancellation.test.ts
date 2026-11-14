import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { compact } from 'es-toolkit'

import { parseFigFile } from '#core/io/formats/fig/read'

import { repoPath } from '@open-pencil/test-support/paths'

const ROOT = repoPath()
const READ_MODULE_URL = pathToFileURL(
  resolve(ROOT, 'packages/core/src/io/formats/fig/read.ts')
).href

describe('FIG parsing cancellation', () => {
  test('rejects before synchronous parsing when already aborted', async () => {
    const abort = new AbortController()
    abort.abort()

    await expect(parseFigFile(new ArrayBuffer(0), { signal: abort.signal })).rejects.toHaveProperty(
      'name',
      'AbortError'
    )
  })

  test('disposes an active first-page session exactly once when aborted', async () => {
    const script = `
      import { strict as assert } from 'node:assert'
      globalThis.window = {}
      const { parseFigFile } = await import(${JSON.stringify(READ_MODULE_URL)})
      let terminations = 0
      const workerStarted = Promise.withResolvers()
      class PendingSessionWorker {
        constructor() { workerStarted.resolve() }
        onerror = null
        onmessageerror = null
        postMessage(message, transfer) {
          structuredClone(message, { transfer })
        }
        terminate() {
          terminations++
        }
      }
      globalThis.Worker = PendingSessionWorker
      const controller = new AbortController()
      const input = new ArrayBuffer(8)
      const pending = parseFigFile(input, {
        populate: 'first-page',
        signal: controller.signal,
        allowMainThreadFallback: false
      })
      await workerStarted.promise
      controller.abort(new DOMException('session cancelled', 'AbortError'))
      await assert.rejects(pending, /session cancelled/)
      assert.equal(terminations, 1)
      assert.equal(input.byteLength, 0)
    `
    const process = Bun.spawn([globalThis.process.execPath, '-e', script], {
      cwd: ROOT,
      stdout: 'pipe',
      stderr: 'pipe'
    })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(process.stdout).text(),
      new Response(process.stderr).text(),
      process.exited
    ])

    expect(exitCode, compact([stdout, stderr]).join('\n')).toBe(0)
  })
})
