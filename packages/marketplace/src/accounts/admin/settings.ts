import type { Database } from 'bun:sqlite'

import * as v from 'valibot'

import { deliverAccountMail, pruneAccountMail } from '../mail'
import { smtpSecretSettingsSchema, type smtpAdminRequestSchema } from '../schema'
import { smtpSecretVault } from './secrets'
import { connectSMTP, type SMTPConnection, type SMTPSettings } from './transport'

export class AccountAdminError extends Error {
  constructor(
    readonly status: 400 | 409 | 429 | 502,
    message: string
  ) {
    super(message)
    this.name = 'AccountAdminError'
  }
}
type SettingsInput = v.InferOutput<typeof smtpAdminRequestSchema>
type StoredRow = { revision: number; encrypted: string }

export function createSMTPSettingsService(options: {
  database: Database
  secret: string
  connect?: (settings: SMTPSettings) => Promise<SMTPConnection>
}) {
  const database = options.database
  const vault = smtpSecretVault(options.secret)
  const connect = options.connect ?? connectSMTP
  function current() {
    const row = database
      .query<StoredRow, []>(
        'SELECT revision, encrypted FROM marketplace_smtp_settings WHERE id = 1'
      )
      .get()
    if (!row) return { revision: 0, settings: null }
    const settings = v.parse(
      v.pipe(v.string(), v.parseJson(), smtpSecretSettingsSchema),
      vault.open(row.encrypted)
    )
    return { revision: row.revision, settings }
  }
  function audit(actor: string, action: string, revision: number) {
    database
      .query('INSERT INTO marketplace_account_admin_audit VALUES (?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), actor, action, revision, Date.now())
  }
  function prepare(input: SettingsInput) {
    const stored = current()
    if (input.revision !== stored.revision)
      throw new AccountAdminError(409, '设置已被更新，请刷新后再操作。')
    let password = input.password
    if (!password) {
      const existing = stored.settings
      if (
        !existing ||
        existing.host !== input.host ||
        existing.port !== input.port ||
        existing.user !== input.user
      ) {
        throw new AccountAdminError(
          400,
          '首次配置或修改服务器、端口、账号时，请填写新的 SMTP 授权密码。'
        )
      }
      password = existing.password
    }
    return {
      host: input.host,
      port: input.port,
      user: input.user,
      from: input.from,
      enabled: input.enabled,
      password
    }
  }
  async function withConnection(
    settings: SMTPSettings,
    operation: (connection: SMTPConnection) => Promise<unknown>
  ) {
    let connection: SMTPConnection | undefined
    try {
      connection = await connect(settings)
      await operation(connection)
    } catch {
      throw new AccountAdminError(
        502,
        'SMTP 连接、认证或发送失败，请检查服务器、TLS、授权密码和发信权限。'
      )
    } finally {
      connection?.close()
    }
  }
  return {
    snapshot() {
      const { settings, revision } = current()
      const queue = database
        .query<{ pending: number; failed: number }, [number]>(`SELECT
        COUNT(CASE WHEN attempts < 5 THEN 1 END) AS pending,
        COUNT(CASE WHEN attempts >= 5 THEN 1 END) AS failed
        FROM marketplace_account_mail WHERE expires > ?`)
        .get(Date.now())
      return {
        revision,
        settings: settings
          ? {
              host: settings.host,
              port: settings.port,
              user: settings.user,
              from: settings.from,
              enabled: settings.enabled,
              passwordConfigured: true
            }
          : null,
        queue: { pending: queue?.pending ?? 0, failed: queue?.failed ?? 0 }
      }
    },
    ready() {
      return current().settings?.enabled === true
    },
    async execute(
      action: 'save' | 'check' | 'test',
      input: SettingsInput,
      actor: { id: string; email: string }
    ) {
      const settings = prepare(input)
      if (action !== 'save' || settings.enabled) {
        try {
          await withConnection(settings, async (connection) => {
            await connection.verify()
            if (action === 'test')
              await connection.send({
                to: actor.email,
                subject: 'OpenPencil Market · SMTP 测试邮件',
                text: '这是一封管理员手动发送的测试邮件。收到此邮件表示本次 SMTP 投递已到达你的邮箱。'
              })
          })
        } catch (error) {
          audit(actor.id, `smtp.${action}.failed`, input.revision)
          throw error
        }
      }
      if (action === 'save') {
        database.transaction(() => {
          const encrypted = vault.seal(JSON.stringify(settings))
          const result =
            input.revision === 0
              ? database
                  .query('INSERT OR IGNORE INTO marketplace_smtp_settings VALUES (1, 1, ?)')
                  .run(encrypted)
              : database
                  .query(
                    'UPDATE marketplace_smtp_settings SET revision = revision + 1, encrypted = ? WHERE id = 1 AND revision = ?'
                  )
                  .run(encrypted, input.revision)
          if (result.changes !== 1)
            throw new AccountAdminError(409, '设置已被更新，请刷新后再操作。')
          audit(actor.id, 'smtp.saved', input.revision + 1)
        })()
      } else audit(actor.id, `smtp.${action}`, input.revision)
      return {
        message: {
          save: 'SMTP 设置已保存并立即生效。',
          test: '测试邮件已交给邮件服务器，请检查当前管理员邮箱。',
          check: 'SMTP 连接与认证成功；尚未发送邮件。'
        }[action]
      }
    },
    async deliverQueued() {
      pruneAccountMail(database)
      const settings = current().settings
      if (!settings?.enabled) return
      const due = database
        .query<{ count: number }, [number]>(
          'SELECT COUNT(*) AS count FROM marketplace_account_mail WHERE next <= ? AND attempts < 5'
        )
        .get(Date.now())
      if (!due?.count) return
      let connection: SMTPConnection | undefined
      let connectionRequest: Promise<SMTPConnection> | undefined
      try {
        await deliverAccountMail(database, async (message, isCurrent) => {
          connectionRequest ??= connect(settings)
          connection = await connectionRequest
          if (!isCurrent()) return
          await connection.send(message)
        })
      } finally {
        connection?.close()
      }
    }
  }
}
