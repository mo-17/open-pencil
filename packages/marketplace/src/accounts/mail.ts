import type { Database } from 'bun:sqlite'

import { pruneVerificationRecords, recordMailAttempt, recordMailOutcome } from './history'
import { emailIsRestricted } from './status'

type AccountMail = {
  id: string
  recipient: string
  kind: string
  url: string
  attempts: number
  expires: number
}

export function pruneAccountMail(database: Database): void {
  const now = Date.now()
  pruneVerificationRecords(database, now)
  database.query('DELETE FROM marketplace_account_mail WHERE expires <= ?').run(now)
  database.query('DELETE FROM marketplace_account_links WHERE expires <= ?').run(now)
  database.query('DELETE FROM marketplace_account_limits WHERE until <= ?').run(now)
}

export async function deliverAccountMail(
  database: Database,
  send: (
    message: { to: string; subject: string; text: string },
    isCurrent: () => boolean
  ) => Promise<unknown>
): Promise<void> {
  const now = Date.now()
  pruneAccountMail(database)
  const messages = database
    .query<AccountMail, [number]>(
      'SELECT * FROM marketplace_account_mail WHERE next <= ? AND attempts < 5 ORDER BY next LIMIT 10'
    )
    .all(now)
  for (const message of messages) {
    const isCurrent = () =>
      !emailIsRestricted(database, message.recipient) &&
      Boolean(
        database
          .query<{ id: string }, [string, number]>(
            'SELECT id FROM marketplace_account_mail WHERE id = ? AND expires > ?'
          )
          .get(message.id, Date.now())
      )
    if (!isCurrent()) continue
    const action = message.kind === 'verify' ? '验证邮箱' : '重设密码'
    recordMailAttempt(database, message.id)
    try {
      await send(
        {
          to: message.recipient,
          subject: `OpenPencil Market · ${action}`,
          text: `你正在 OpenPencil 插件市场${action}。\n\n请在 30 分钟内打开：\n${message.url}\n\n如非本人操作，请忽略此邮件。`
        },
        isCurrent
      )
      database.transaction(() => {
        if (
          !database
            .query<{ id: string }, [string]>('SELECT id FROM marketplace_account_mail WHERE id = ?')
            .get(message.id)
        )
          return
        recordMailOutcome(database, message.id, true, message.attempts)
        database.query('DELETE FROM marketplace_account_mail WHERE id = ?').run(message.id)
      })()
    } catch {
      if (emailIsRestricted(database, message.recipient)) continue
      database
        .query('UPDATE marketplace_account_mail SET attempts = attempts + 1, next = ? WHERE id = ?')
        .run(now + Math.min(300_000, 30_000 * 2 ** message.attempts), message.id)
      recordMailOutcome(database, message.id, false, message.attempts + 1)
      // Mail contents, recipients, SMTP credentials and link tokens never enter logs.
    }
  }
}
