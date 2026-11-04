import type { Database } from 'bun:sqlite'

import type * as v from 'valibot'

import type { userActionSchema, userMutationSchema } from '../schema'
import { accountIsActive, revokeAccountAccess } from '../status'

type Action = v.InferOutput<typeof userActionSchema>
type Mutation = v.InferOutput<typeof userMutationSchema>
type Status = 'active' | 'disabled' | 'deleted'
type Principal = { id: string; sessionId: string }

export class UserAdminError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    message: string
  ) {
    super(message)
    this.name = 'UserAdminError'
  }
}

export function reauthenticatedUntil(database: Database, sessionId: string): number {
  return (
    database
      .query<{ expiresAt: number }, [string, number]>(
        'SELECT expiresAt FROM marketplace_account_reauthentication WHERE sessionId = ? AND expiresAt > ?'
      )
      .get(sessionId, Date.now())?.expiresAt ?? 0
  )
}

export function rememberReauthentication(database: Database, sessionId: string): number {
  const expiresAt = Date.now() + 5 * 60 * 1000
  database
    .query('DELETE FROM marketplace_account_reauthentication WHERE expiresAt <= ?')
    .run(Date.now())
  database
    .query(`INSERT INTO marketplace_account_reauthentication VALUES (?, ?)
    ON CONFLICT(sessionId) DO UPDATE SET expiresAt = excluded.expiresAt`)
    .run(sessionId, expiresAt)
  return expiresAt
}

export function mutateAccountUser(
  database: Database,
  actor: Principal,
  userId: string,
  action: Action,
  input: Mutation
) {
  return database.transaction(() => {
    if (!accountIsActive(database, actor.id) || !reauthenticatedUntil(database, actor.sessionId))
      throw new UserAdminError(403, '请先重新验证当前管理员密码。')
    const live = database
      .query<{ id: string }, [string, string, string]>(
        'SELECT id FROM session WHERE id = ? AND userId = ? AND expiresAt > ?'
      )
      .get(actor.sessionId, actor.id, new Date().toISOString())
    if (!live) throw new UserAdminError(403, '管理员会话已失效，请重新登录。')
    const row = database
      .query<{ email: string; status: Status; version: number; administrator: number }, [string]>(`
      SELECT u.email, COALESCE(s.status, 'active') AS status, COALESCE(s.version, 0) AS version,
      EXISTS(SELECT 1 FROM marketplace_account_administrators a WHERE a.userId = u.id) AS administrator
      FROM user u LEFT JOIN marketplace_account_status s ON s.userId = u.id WHERE u.id = ?`)
      .get(userId)
    if (!row) throw new UserAdminError(404, '用户不存在，请刷新列表。')
    if (userId === actor.id || row.administrator)
      throw new UserAdminError(403, '管理员账号受保护，不能在此禁用、删除或恢复。')
    if (row.version !== input.version)
      throw new UserAdminError(409, '用户状态已发生变化，请刷新列表后重新确认。')
    if (input.confirmationEmail !== row.email.toLowerCase())
      throw new UserAdminError(400, '确认邮箱与目标用户不一致。')
    const allowed: Record<Action, Status[]> = {
      disable: ['active'],
      enable: ['disabled'],
      delete: ['active', 'disabled'],
      restore: ['deleted']
    }
    if (!allowed[action].includes(row.status))
      throw new UserAdminError(409, '当前用户状态不支持此操作，请刷新列表。')
    const next: Record<Action, Status> = {
      disable: 'disabled',
      enable: 'active',
      delete: 'deleted',
      restore: 'disabled'
    }
    const status = next[action]
    const version = row.version + 1
    database
      .query(`INSERT INTO marketplace_account_status VALUES (?, ?, ?, ?)
      ON CONFLICT(userId) DO UPDATE SET status = excluded.status, version = excluded.version, changedAt = excluded.changedAt`)
      .run(userId, status, version, Date.now())
    revokeAccountAccess(database, userId, row.email)
    database
      .query('INSERT INTO marketplace_account_user_audit VALUES (?, ?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), actor.id, userId, action, version, Date.now())
    return {
      userId,
      status,
      version,
      message: {
        disable: '用户已禁用，登录会话和待用验证链接已撤销。',
        enable: '用户已启用，需要重新登录。',
        delete: '用户已移入回收站，登录会话和待用验证链接已撤销。',
        restore: '用户已恢复为禁用状态，请确认后再启用。'
      }[action]
    }
  })()
}
