import { appendFileSync } from 'node:fs'

import { repoPath } from '@open-pencil/test-support/paths'

export async function runPreflightChild(
  script: string,
  args: string[],
  temporaryDirectory: string
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const child = Bun.spawn([process.execPath, script, ...args], {
    cwd: repoPath(),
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
  })
  const timeout = setTimeout(() => child.kill(), 30_000)
  try {
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text()
    ])
    return { exitCode, stdout, stderr }
  } finally {
    clearTimeout(timeout)
  }
}

export function recordFetchRequest(
  requestsPath: string,
  input: RequestInfo | URL,
  init?: RequestInit
): void {
  const url = input instanceof Request ? input.url : String(input)
  appendFileSync(requestsPath, `${JSON.stringify({ url, method: init?.method })}\n`)
}
