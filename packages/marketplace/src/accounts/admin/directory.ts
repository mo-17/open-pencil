import type { Database } from 'bun:sqlite'

import type * as v from 'valibot'

import type {
  userDirectoryQuerySchema,
  verificationDirectoryQuerySchema,
  verificationDirectorySchema
} from '../schema'
import { countDirectoryRows, searchPattern, type DirectoryBindings } from './query'

type UserRow = {
  id: string
  name: string
  email: string
  emailVerified: number
  administrator: number
  createdAt: string | number | null
  activeSessions: number
  status: 'active' | 'disabled' | 'deleted'
  version: number
  statusChangedAt: number | null
}
type VerificationRow = v.InferOutput<typeof verificationDirectorySchema>['records'][number]

function timestamp(value: string | number | null): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (value === null) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function listAccountUsers(
  database: Database,
  query: v.InferOutput<typeof userDirectoryQuerySchema>
) {
  const where: string[] = []
  const bindings: DirectoryBindings = []
  if (query.search) {
    where.push("(u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')")
    bindings.push(searchPattern(query.search), searchPattern(query.search))
  }
  if (query.verified !== 'all') {
    where.push('u.emailVerified = ?')
    bindings.push(query.verified === 'verified' ? 1 : 0)
  }
  if (query.role !== 'all') {
    where.push(
      `EXISTS(SELECT 1 FROM marketplace_account_administrators a WHERE a.userId = u.id) = ?`
    )
    bindings.push(query.role === 'administrator' ? 1 : 0)
  }
  if (query.status === 'current') where.push("COALESCE(s.status, 'active') <> 'deleted'")
  else if (query.status !== 'all') {
    where.push("COALESCE(s.status, 'active') = ?")
    bindings.push(query.status)
  }
  const from = `FROM user u LEFT JOIN marketplace_account_status s ON s.userId = u.id${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`
  const rows = database
    .query<UserRow, DirectoryBindings>(`SELECT u.id, u.name, u.email, u.emailVerified, u.createdAt,
    COALESCE(s.status, 'active') AS status, COALESCE(s.version, 0) AS version, s.changedAt AS statusChangedAt,
    EXISTS(SELECT 1 FROM marketplace_account_administrators a WHERE a.userId = u.id) AS administrator,
    (SELECT COUNT(*) FROM session ss WHERE ss.userId = u.id AND ss.expiresAt > ?) AS activeSessions
    ${from} ORDER BY u.createdAt DESC, u.id DESC LIMIT ? OFFSET ?`)
    .all(new Date().toISOString(), ...bindings, query.pageSize, (query.page - 1) * query.pageSize)
  return {
    users: rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      emailVerified: Boolean(row.emailVerified),
      role: row.administrator ? ('administrator' as const) : ('user' as const),
      createdAt: timestamp(row.createdAt),
      activeSessions: row.activeSessions,
      status: row.status,
      version: row.version,
      statusChangedAt: row.statusChangedAt
    })),
    total: countDirectoryRows(database, from, bindings),
    page: query.page,
    pageSize: query.pageSize
  }
}

export function listVerificationRecords(
  database: Database,
  query: v.InferOutput<typeof verificationDirectoryQuerySchema>
) {
  const where: string[] = []
  const bindings: DirectoryBindings = [Date.now()]
  if (query.search) {
    where.push("r.email LIKE ? ESCAPE '\\'")
    bindings.push(searchPattern(query.search))
  }
  if (query.purpose !== 'all') {
    where.push('r.purpose = ?')
    bindings.push(query.purpose)
  }
  if (query.delivery !== 'all') {
    where.push('r.deliveryState = ?')
    bindings.push(query.delivery)
  }
  if (query.usage !== 'all') {
    where.push('r.usageState = ?')
    bindings.push(query.usage)
  }
  const from = `FROM (SELECT id, email, purpose, createdAt, queuedAt, expiresAt,
    CASE WHEN deliveryState = 'queued' AND expiresAt <= ?1 THEN 'expired' ELSE deliveryState END AS deliveryState,
    attempts, lastAttemptAt, acceptedAt, redeemedAt, usedAt, lastErrorCode,
    CASE WHEN usedAt IS NOT NULL THEN 'used' WHEN redeemedAt IS NOT NULL THEN 'invalidated'
      WHEN expiresAt <= ?1 THEN 'expired' ELSE 'active' END AS usageState
    FROM marketplace_verification_records) r${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`
  const records = database
    .query<VerificationRow, DirectoryBindings>(`SELECT * ${from}
    ORDER BY COALESCE(r.queuedAt, r.createdAt, r.expiresAt) DESC, r.id DESC LIMIT ? OFFSET ?`)
    .all(...bindings, query.pageSize, (query.page - 1) * query.pageSize)
  return {
    records,
    total: countDirectoryRows(database, from, bindings),
    page: query.page,
    pageSize: query.pageSize,
    retentionDays: 30 as const
  }
}
