import type { Database } from 'bun:sqlite'

export function accountIsActive(database: Database, userId: string): boolean {
  return Boolean(
    database
      .query<{ id: string }, [string]>(`SELECT u.id FROM user u
    LEFT JOIN marketplace_account_status s ON s.userId = u.id
    WHERE u.id = ? AND COALESCE(s.status, 'active') = 'active'`)
      .get(userId)
  )
}

export function emailIsRestricted(database: Database, email: string): boolean {
  return Boolean(
    database
      .query<{ id: string }, [string]>(`SELECT u.id FROM user u
    JOIN marketplace_account_status s ON s.userId = u.id
    WHERE u.email = ? COLLATE NOCASE AND s.status <> 'active'`)
      .get(email)
  )
}

/** Called in the same transaction as disabling/deleting; restoring never restores capabilities. */
export function revokeAccountAccess(database: Database, userId: string, email: string): void {
  database
    .query(`DELETE FROM marketplace_account_reauthentication
    WHERE sessionId IN (SELECT id FROM session WHERE userId = ?)`)
    .run(userId)
  database.query('DELETE FROM session WHERE userId = ?').run(userId)
  database
    .query(`DELETE FROM marketplace_account_links WHERE digest IN
    (SELECT tokenDigest FROM marketplace_verification_records WHERE email = ? COLLATE NOCASE)`)
    .run(email)
  database
    .query(`UPDATE marketplace_verification_records
    SET redeemedAt = ?, deliveryState = CASE WHEN deliveryState = 'queued' THEN 'cancelled' ELSE deliveryState END
    WHERE email = ? COLLATE NOCASE AND usedAt IS NULL AND redeemedAt IS NULL AND expiresAt > ?`)
    .run(Date.now(), email, Date.now())
  database
    .query('DELETE FROM marketplace_account_mail WHERE recipient = ? COLLATE NOCASE')
    .run(email)
  database.query('DELETE FROM verification WHERE value = ?').run(userId)
}
