import type { Database } from 'bun:sqlite'

import * as v from 'valibot'

import { catalogDisplayEntrySchema, type pluginDisplayMutationSchema } from '../schema'
import { searchPattern } from './query'
import { reauthenticatedUntil } from './users'

type Display = v.InferOutput<typeof catalogDisplayEntrySchema>
export class DisplayConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DisplayConflictError'
  }
}
function parse(text: string): Display {
  return v.parse(v.pipe(v.string(), v.parseJson(), catalogDisplayEntrySchema), text)
}
export function catalogDisplayEntries(database: Database): Display[] {
  const rows = database
    .query<{ pluginId: string; valueJSON: string }, []>(
      'SELECT pluginId,valueJSON AS valueJSON FROM marketplace_catalog_display ORDER BY pluginId LIMIT 8193'
    )
    .all()
  if (rows.length > 8192) throw new Error('Catalog display capacity exceeded')
  return rows.map((row) => {
    const value = parse(row.valueJSON)
    if (value.pluginId !== row.pluginId) throw new Error('Catalog display identity mismatch')
    return value
  })
}
export function catalogDisplayHistory(database: Database, search: string) {
  return database
    .query<
      { sequence: number; plugin: string; actor: string; reason: string; at: number },
      [string, string]
    >(
      `SELECT d.id AS sequence,d.target AS plugin,COALESCE(u.email,d.actor) AS actor,d.reason,d.at FROM marketplace_catalog_display_audit d LEFT JOIN user u ON u.id=d.actor LEFT JOIN marketplace_catalog_display m ON m.pluginId=d.pluginId WHERE (d.pluginId LIKE ? ESCAPE '\\' OR json_extract(m.valueJson,'$.name') LIKE ? ESCAPE '\\') ORDER BY d.at DESC,d.id DESC LIMIT 50`
    )
    .all(searchPattern(search), searchPattern(search))
    .map((row) => ({
      sequence: row.sequence,
      plugin: row.plugin,
      actor: row.actor,
      reason: row.reason,
      time: new Date(row.at).toISOString(),
      action: 'display.updated' as const
    }))
}
/** Website presentation data is separate from signed package/release identity. */
export function updateCatalogDisplay(
  database: Database,
  actor: { id: string; sessionId: string },
  publisherId: string,
  input: v.InferOutput<typeof pluginDisplayMutationSchema>
) {
  return database.transaction(() => {
    if (!reauthenticatedUntil(database, actor.sessionId))
      throw new DisplayConflictError('管理员身份验证已过期。')
    const live = database
      .query<{ id: string }, [string, string, string]>(
        `SELECT s.id FROM session s JOIN user u ON u.id=s.userId AND u.emailVerified=1 JOIN marketplace_account_administrators a ON a.userId=s.userId LEFT JOIN marketplace_account_status t ON t.userId=s.userId WHERE s.id=? AND s.userId=? AND s.expiresAt>? AND COALESCE(t.status,'active')='active'`
      )
      .get(actor.sessionId, actor.id, new Date().toISOString())
    if (!live) throw new DisplayConflictError('管理员会话已失效。')
    const old = database
      .query<{ valueJSON: string }, [string]>(
        'SELECT valueJSON AS valueJSON FROM marketplace_catalog_display WHERE pluginId=?'
      )
      .get(input.pluginId)
    const current = old ? parse(old.valueJSON) : null
    if (
      (current?.revision ?? 0) !== input.expectedDisplayRevision ||
      (current && current.publisherId !== publisherId)
    )
      throw new DisplayConflictError('展示资料已发生变化，请刷新后重新确认。')
    const next = v.parse(catalogDisplayEntrySchema, {
      pluginId: input.pluginId,
      publisherId,
      name: input.name,
      summary: input.summary,
      categories: input.categories,
      revision: input.expectedDisplayRevision + 1,
      updatedAt: Date.now()
    })
    const valueJSON = JSON.stringify(next)
    database
      .query(
        'INSERT INTO marketplace_catalog_display VALUES(?,?) ON CONFLICT(pluginId) DO UPDATE SET valueJSON=excluded.valueJSON'
      )
      .run(input.pluginId, valueJSON)
    database
      .query(
        'INSERT INTO marketplace_catalog_display_audit(pluginId,target,actor,reason,revision,beforeJson,afterJson,at) VALUES(?,?,?,?,?,?,?,?)'
      )
      .run(
        input.pluginId,
        `${input.pluginId}@${input.version}#${input.channel}`,
        actor.id,
        input.reason,
        next.revision,
        old?.valueJSON ?? null,
        valueJSON,
        next.updatedAt
      )
    return next
  })()
}
