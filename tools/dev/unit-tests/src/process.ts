import { spawnSync } from 'node:child_process'

const PROCESS_TIMEOUT_MS = 600_000
const KILL_GRACE_MS = 2_000

export type TestCommand = [executable: string, ...args: string[]]

export interface TestProcessOptions {
  timeoutMs?: number
  killGraceMs?: number
  signal?: AbortSignal
  log?: (message: string) => void
}

export function cancellationCode(signal: AbortSignal): number {
  return signal.reason === 143 ? 143 : 130
}

export function listenForTestCancellation() {
  const controller = new AbortController()
  const interrupt = () => controller.abort(130)
  const terminate = () => controller.abort(143)
  // Keep handling repeated signals until the owned process group is gone.
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', terminate)
  return {
    signal: controller.signal,
    dispose() {
      process.removeListener('SIGINT', interrupt)
      process.removeListener('SIGTERM', terminate)
    }
  }
}

function darwinGroupHasExited(pid: number): boolean {
  const processes = spawnSync('/bin/ps', ['-axo', 'pgid=,stat='], { encoding: 'utf8' })
  if (processes.status !== 0) return false
  return !processes.stdout.split('\n').some((line) => {
    const [groupId, state] = line.trim().split(/\s+/)
    return Number(groupId) === pid && state !== undefined && !state.startsWith('Z')
  })
}

/** The outer deadline can interrupt synchronous work that blocks Bun's own test timers. */
export function runTestProcess(
  [executable, ...args]: TestCommand,
  cwd: string,
  label: string,
  includeHeavy: boolean,
  {
    timeoutMs = PROCESS_TIMEOUT_MS,
    killGraceMs = KILL_GRACE_MS,
    signal,
    log = console.log
  }: TestProcessOptions = {}
): Promise<number> {
  if (signal?.aborted) return Promise.resolve(cancellationCode(signal))
  const processGroup = process.platform !== 'win32'

  return new Promise((resolve, reject) => {
    const child = Bun.spawn([executable, ...args], {
      cwd,
      env: { ...process.env, BUN_HEAVY_TESTS: includeHeavy ? 'true' : 'false' },
      stdio: ['inherit', 'inherit', 'inherit'],
      detached: processGroup
    })
    let forcedExit: number | undefined
    let killTimer: ReturnType<typeof setTimeout> | undefined
    const kill = (childSignal: NodeJS.Signals) => {
      try {
        if (processGroup) process.kill(-child.pid, childSignal)
        else child.kill(childSignal)
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException
        if (code === 'ESRCH') return
        // Darwin can report EPERM for an exiting process group with only zombies left.
        if (code === 'EPERM' && process.platform === 'darwin' && darwinGroupHasExited(child.pid))
          return
        reject(error)
      }
    }
    const stop = (code: number) => {
      if (forcedExit !== undefined) return
      forcedExit = code
      kill('SIGTERM')
      killTimer = setTimeout(() => kill('SIGKILL'), killGraceMs)
    }
    const deadline = setTimeout(() => {
      log(`TIMEOUT ${label}: exceeded ${timeoutMs}ms wall-clock limit`)
      stop(124)
    }, timeoutMs)
    const abort = () => {
      if (signal) stop(cancellationCode(signal))
    }
    const cleanup = () => {
      clearTimeout(deadline)
      if (killTimer) clearTimeout(killTimer)
      signal?.removeEventListener('abort', abort)
      // The test leader can exit while children it launched are still running.
      if (processGroup) kill('SIGKILL')
    }
    // Inherited output streams belong to the caller. Wait for the process itself.
    void child.exited.then(
      () => {
        cleanup()
        return resolve(forcedExit ?? child.exitCode ?? (child.signalCode === 'SIGINT' ? 130 : 1))
      },
      (error: unknown) => {
        cleanup()
        return reject(error)
      }
    )
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
  })
}
