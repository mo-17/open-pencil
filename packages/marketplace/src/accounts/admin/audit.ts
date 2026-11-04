import type { Database } from 'bun:sqlite'

import type * as v from 'valibot'

import type { userAuditDirectorySchema, userAuditQuerySchema } from '../schema'
import { countDirectoryRows, searchPattern, type DirectoryBindings } from './query'

type AuditRow = v.InferOutput<typeof userAuditDirectorySchema>['logs'][number]

export function listUserAudit(
  database: Database,
  query: v.InferOutput<typeof userAuditQuerySchema>
) {
  const where: string[] = []
  const bindings: DirectoryBindings = []
  if (query.search) {
    where.push(
      "(targetUser.name LIKE ? ESCAPE '\\' OR targetUser.email LIKE ? ESCAPE '\\' OR a.target = ?)"
    )
    bindings.push(searchPattern(query.search), searchPattern(query.search), query.search)
  }
  if (query.actor) {
    where.push(
      "(actorUser.name LIKE ? ESCAPE '\\' OR actorUser.email LIKE ? ESCAPE '\\' OR a.actor = ?)"
    )
    bindings.push(searchPattern(query.actor), searchPattern(query.actor), query.actor)
  }
  if (query.action !== 'all') {
    where.push('a.action = ?')
    bindings.push(query.action)
  }
  if (query.from !== null) {
    where.push('a.at >= ?')
    bindings.push(query.from)
  }
  if (query.to !== null) {
    where.push('a.at <= ?')
    bindings.push(query.to)
  }
  const from = `FROM marketplace_account_user_audit a
    LEFT JOIN user targetUser ON targetUser.id = a.target
    LEFT JOIN user actorUser ON actorUser.id = a.actor${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`
  const logs = database
    .query<AuditRow, DirectoryBindings>(`SELECT a.id, a.target AS userId,
    targetUser.name AS userName, targetUser.email AS userEmail,
    a.actor AS actorId, actorUser.name AS actorName, actorUser.email AS actorEmail,
    a.action, a.revision AS version, a.at ${from}
    ORDER BY a.at DESC, a.revision DESC, a.id DESC LIMIT ? OFFSET ?`)
    .all(...bindings, query.pageSize, (query.page - 1) * query.pageSize)
  return {
    logs,
    total: countDirectoryRows(database, from, bindings),
    page: query.page,
    pageSize: query.pageSize
  }
}
