import type { Database } from 'bun:sqlite'

const RECORD_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export function queueVerificationRecord(
  database: Database,
  input: {
    digest: string
    email: string
    purpose: 'verify' | 'reset'
    createdAt: number
    expiresAt: number
  }
): void {
  database
    .query(`INSERT INTO marketplace_verification_records
    (id, tokenDigest, email, purpose, createdAt, queuedAt, expiresAt, deliveryState)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'queued')
    ON CONFLICT(tokenDigest) DO UPDATE SET queuedAt = excluded.queuedAt,
      expiresAt = excluded.expiresAt, deliveryState = 'queued', redeemedAt = NULL,
      usedAt = NULL, lastErrorCode = NULL`)
    .run(
      crypto.randomUUID(),
      input.digest,
      input.email,
      input.purpose,
      input.createdAt,
      input.createdAt,
      input.expiresAt
    )
}

export function recordMailAttempt(database: Database, digest: string): void {
  database
    .query(`UPDATE marketplace_verification_records SET
    attempts = attempts + 1, lastAttemptAt = ? WHERE tokenDigest = ?`)
    .run(Date.now(), digest)
}

export function recordMailOutcome(
  database: Database,
  digest: string,
  accepted: boolean,
  failedAttempts: number
): void {
  if (accepted) {
    database
      .query(`UPDATE marketplace_verification_records SET deliveryState = 'accepted',
      acceptedAt = ?, lastErrorCode = NULL WHERE tokenDigest = ?`)
      .run(Date.now(), digest)
  } else {
    database
      .query(`UPDATE marketplace_verification_records SET deliveryState = ?,
      lastErrorCode = 'smtp_failed' WHERE tokenDigest = ?`)
      .run(failedAttempts >= 5 ? 'failed' : 'queued', digest)
  }
}

export function pruneVerificationRecords(database: Database, now: number): void {
  database
    .query(`UPDATE marketplace_verification_records SET deliveryState = 'expired'
    WHERE expiresAt <= ? AND deliveryState = 'queued'`)
    .run(now)
  database
    .query(`DELETE FROM marketplace_verification_records
    WHERE COALESCE(queuedAt, createdAt, expiresAt) < ?`)
    .run(now - RECORD_RETENTION_MS)
}
