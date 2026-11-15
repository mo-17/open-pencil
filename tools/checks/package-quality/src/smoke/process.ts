import { compact } from 'es-toolkit/array'

import { repositoryRoot, usingPreparedPublishDirectories } from '../packages'

export const rootDir = repositoryRoot

export const PUBLISHED_SCOPE_PREFIX = '@open-pencil-lowcode/'

const SOURCE_SCOPE_PREFIX = '@open-pencil/'

export function run(command: string[], cwd = rootDir, env: Record<string, string> = {}): string {
  const proc = Bun.spawnSync(command, {
    cwd,
    env: { ...Bun.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe'
  })
  const stdout = proc.stdout.toString()
  const stderr = proc.stderr.toString()
  if (!proc.success) {
    throw new Error(
      compact([
        `$ ${command.join(' ')}`,
        stdout.trim(),
        stderr.trim(),
        `Exited with code ${proc.exitCode || 1}`
      ]).join('\n')
    )
  }
  return stdout.trim()
}

const EVAL_TIMEOUT_S = 30

export function packageCode(value: string): string {
  return usingPreparedPublishDirectories
    ? value
    : value.replaceAll(PUBLISHED_SCOPE_PREFIX, SOURCE_SCOPE_PREFIX)
}

export function nodeEval(code: string, cwd: string): void {
  const timeoutBin =
    process.platform === 'win32' ? null : (Bun.which('timeout') ?? Bun.which('gtimeout'))
  const args = timeoutBin
    ? [timeoutBin, String(EVAL_TIMEOUT_S), 'node', '--input-type=module', '--eval', code]
    : ['node', '--input-type=module', '--eval', code]
  run(args, cwd)
}

export function bunEval(code: string, cwd: string): void {
  run(['bun', '--eval', code], cwd)
}
