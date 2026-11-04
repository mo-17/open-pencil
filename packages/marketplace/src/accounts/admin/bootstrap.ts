import type { Database } from 'bun:sqlite'

import type * as v from 'valibot'

import type { registrationSchema } from '../schema'
import type { createMarketplaceAccounts } from '../service'

/** Server console only: no HTTP route calls this function. */
export async function bootstrapAccountAdministrator(
  database: Database,
  auth: ReturnType<typeof createMarketplaceAccounts>,
  input: v.InferOutput<typeof registrationSchema>
) {
  const claimed = database.transaction(() => {
    const users = database.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM user').get()
    if (users?.count !== 0) return false
    return (
      database.query('INSERT OR IGNORE INTO marketplace_account_bootstrap VALUES (1)').run()
        .changes === 1
    )
  })()
  if (!claimed) throw new Error('First administrator bootstrap requires an empty account database.')
  try {
    const created = await auth.api.signUpEmail({ body: input })
    database.transaction(() => {
      database.query('UPDATE user SET emailVerified = 1 WHERE id = ?').run(created.user.id)
      database
        .query('INSERT INTO marketplace_account_administrators VALUES (?)')
        .run(created.user.id)
      database
        .query(`DELETE FROM marketplace_account_links WHERE digest IN
        (SELECT id FROM marketplace_account_mail WHERE recipient = ?)`)
        .run(input.email)
      database
        .query(`UPDATE marketplace_verification_records SET deliveryState = 'cancelled', redeemedAt = ?
        WHERE tokenDigest IN (SELECT id FROM marketplace_account_mail WHERE recipient = ?)`)
        .run(Date.now(), input.email)
      database.query('DELETE FROM marketplace_account_mail WHERE recipient = ?').run(input.email)
      database
        .query('INSERT INTO marketplace_account_admin_audit VALUES (?, ?, ?, 0, ?)')
        .run(crypto.randomUUID(), created.user.id, 'administrator.bootstrapped', Date.now())
    })()
  } catch {
    // No automatic rollback of an identity after a partial failure; operator review is required.
    throw new Error('Administrator bootstrap failed. Inspect local identity state before retrying.')
  }
}
