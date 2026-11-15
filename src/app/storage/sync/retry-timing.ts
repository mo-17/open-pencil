import { minOf } from '@open-pencil/scene-graph/arrays'

import { type OutboxJob, PARKED_ATTEMPT_AT } from '@/app/storage/sync/types'

const BASE_BACKOFF_MS = 1500

const MAX_BACKOFF_MS = 60_000

export function backoffMs(attempts: number): number {
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1))
  const jitter = Math.floor(
    exp * 0.2 * ((crypto.getRandomValues(new Uint8Array(1)).at(0) ?? 0) / 255)
  )
  return exp + jitter
}

export function nextSyncWakeDelay(jobs: OutboxJob[], now = Date.now()): number | null {
  if (jobs.length === 0) return null
  const nextAt = minOf(jobs.map((job) => job.nextAttemptAt))
  return nextAt === PARKED_ATTEMPT_AT ? null : Math.max(250, nextAt - now)
}
