import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { bootstrapAccountAdministrator } from '#marketplace/accounts/admin/bootstrap'
import { createSMTPSettingsService } from '#marketplace/accounts/admin/settings'
import { migrateAccountControls } from '#marketplace/accounts/database'
import { createMarketplaceAccountApp } from '#marketplace/accounts/http'
import { userAuditDirectorySchema, type userActionSchema } from '#marketplace/accounts/schema'
import { ACCOUNT_API_PATH, createMarketplaceAccounts } from '#marketplace/accounts/service'
import { getMigrations } from 'better-auth/db/migration'
import * as v from 'valibot'

const origin = 'https://audit.example'
const password = 'Audit fixture password 2026!'
const email = 'designer@example.com'
let database: Database
let app: ReturnType<typeof createMarketplaceAccountApp>
let adminCookie: string
let ordinaryCookie: string
let administratorId: string
let userId: string

function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
}
function post(path: string, body: unknown, cookie = '') {
  return app.request(`${origin}${ACCOUNT_API_PATH}/${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', cookie },
    body: JSON.stringify(body)
  })
}
function get(query = '', cookie = adminCookie) {
  return app.request(`${origin}${ACCOUNT_API_PATH}/admin/user-logs?${query}`, {
    headers: { cookie }
  })
}
async function logs(query = '') {
  const response = await get(query)
  expect(response.status).toBe(200)
  const text = await response.text()
  for (const field of ['password', 'token', 'encrypted', 'secret', 'sessionId'])
    expect(text).not.toContain(`"${field}":`)
  return v.parse(v.pipe(v.string(), v.parseJson(), userAuditDirectorySchema), text)
}
function seed(
  action: v.InferOutput<typeof userActionSchema>,
  at: number,
  revision: number,
  target = userId,
  actor = administratorId
) {
  database
    .query('INSERT INTO marketplace_account_user_audit VALUES (?, ?, ?, ?, ?, ?)')
    .run(crypto.randomUUID(), actor, target, action, revision, at)
}

beforeEach(async () => {
  database = new Database(':memory:')
  const auth = createMarketplaceAccounts({
    database,
    publicURL: origin,
    secret: 'audit-fixture-secret-12345678901234567890'
  })
  await (await getMigrations(auth.options)).runMigrations()
  migrateAccountControls(database)
  await bootstrapAccountAdministrator(database, auth, {
    name: '审计管理员',
    email: 'admin@example.com',
    password
  })
  app = createMarketplaceAccountApp({
    database,
    auth,
    publicURL: origin,
    mailReady: () => true,
    smtp: createSMTPSettingsService({
      database,
      secret: 'audit-fixture-secret-12345678901234567890'
    })
  })
  adminCookie = cookies(await post('login', { email: 'admin@example.com', password }))
  await post('register', { name: '林设计师', email, password })
  const mail = database
    .query<{ url: string }, [string]>(
      'SELECT url FROM marketplace_account_mail WHERE recipient = ?'
    )
    .get(email)
  if (!mail) throw new Error('Missing fixture mail.')
  const token = new URLSearchParams(new URL(mail.url).hash.slice(1)).get('token')
  await post('verify', { token })
  ordinaryCookie = cookies(await post('login', { email, password }))
  const identities = database
    .query<{ id: string; email: string }, []>('SELECT id,email FROM user')
    .all()
  const administrator = identities.find((user) => user.email === 'admin@example.com')
  const regular = identities.find((user) => user.email === email)
  if (!administrator || !regular) throw new Error('Missing fixture identity.')
  administratorId = administrator.id
  userId = regular.id
})
afterEach(() => database.close())

describe('administrator user activity log', () => {
  test('requires a live verified administrator and ignores forged role headers', async () => {
    seed('disable', 1000, 1)
    expect((await get('', '')).status).toBe(401)
    expect((await get('', ordinaryCookie)).status).toBe(403)
    const forged = await app.request(`${origin}${ACCOUNT_API_PATH}/admin/user-logs`, {
      headers: { 'x-user-role': 'admin', 'x-user-id': administratorId }
    })
    expect(forged.status).toBe(401)
    database.query('DELETE FROM session WHERE userId = ?').run(administratorId)
    expect((await get()).status).toBe(401)
  })
  test('shows real committed actions with their target, operator and order without password reauthentication', async () => {
    expect(
      (await post('admin/users/reauthenticate', { currentPassword: password }, adminCookie)).status
    ).toBe(200)
    const actions = ['disable', 'enable', 'delete', 'restore', 'enable'] as const
    for (const [version, action] of actions.entries())
      expect(
        (
          await post(
            `admin/users/${userId}/${action}`,
            { confirmationEmail: email, version },
            adminCookie
          )
        ).status
      ).toBe(200)
    database.query('UPDATE marketplace_account_reauthentication SET expiresAt = 0').run()
    const result = await logs()
    expect(result.total).toBe(5)
    expect(result.logs.map((log) => log.version)).toEqual([5, 4, 3, 2, 1])
    expect(result.logs[0]).toMatchObject({
      action: 'enable',
      userId,
      userEmail: email,
      userName: '林设计师',
      actorId: administratorId,
      actorEmail: 'admin@example.com',
      actorName: '审计管理员'
    })
    expect(result.logs[0]?.at).toBeGreaterThan(0)
    expect((await logs('action=enable')).total).toBe(2)
  })
  test('combines target, operator and action filters and treats wildcards literally', async () => {
    seed('disable', 1000, 1)
    seed('enable', 2000, 2)
    expect(
      (
        await logs(
          'search=' +
            encodeURIComponent('林设计师') +
            '&actor=' +
            encodeURIComponent('审计管理员') +
            '&action=enable'
        )
      ).total
    ).toBe(1)
    expect((await logs('search=designer%40example.com')).total).toBe(2)
    expect((await logs('actor=ADMIN%40example.com')).total).toBe(2)
    expect((await logs('search=' + userId)).total).toBe(2)
    expect((await logs('actor=' + administratorId)).total).toBe(2)
    expect((await logs('actor=designer')).total).toBe(0)
    expect((await logs('search=%25_')).total).toBe(0)
    expect((await logs('search=' + encodeURIComponent("%' OR 1=1 --"))).total).toBe(0)
  })
  test('applies inclusive instant boundaries, empty and one-sided ranges', async () => {
    seed('disable', 1000, 1)
    seed('enable', 2000, 2)
    seed('delete', 2001, 3)
    expect((await logs('from=2000&to=2000')).logs[0]?.version).toBe(2)
    expect((await logs('from=2000&to=2000')).total).toBe(1)
    expect((await logs('to=1999')).total).toBe(1)
    expect((await logs('from=2001')).total).toBe(1)
    expect((await logs('from=&to=')).total).toBe(3)
    expect((await logs('from=-1&to=999')).total).toBe(0)
    expect((await logs('from=0&to=2001')).total).toBe(3)
  })
  test('rejects inverted, malformed, unbounded or unsupported query values', async () => {
    for (const query of [
      'from=2001&to=2000',
      'from=NaN',
      'from=1.5',
      'to=1e3',
      'from=--1',
      'to=8640000000000001',
      'from=-8640000000000001',
      'action=reset',
      'page=0',
      'pageSize=51',
      'actor=' + 'x'.repeat(101),
      'search=' + 'x'.repeat(101),
      'password=secret'
    ])
      expect((await get(query)).status).toBe(400)
  })
  test('paginates equal-time events deterministically without duplicates', async () => {
    for (let version = 1; version <= 27; version++)
      seed(version % 2 ? 'disable' : 'enable', 1000, version)
    const first = await logs('page=1&pageSize=20')
    const second = await logs('page=2&pageSize=20')
    expect(first.total).toBe(27)
    expect(first.logs).toHaveLength(20)
    expect(second.logs).toHaveLength(7)
    expect(first.logs[0]?.version).toBe(27)
    expect(second.logs.at(-1)?.version).toBe(1)
    expect(first.logs.some((row) => second.logs.some((other) => row.id === other.id))).toBe(false)
    expect((await logs('page=3')).logs).toHaveLength(0)
  })
  test('keeps logs for soft-deleted users and tolerates missing historical identities', async () => {
    seed('delete', 1000, 1)
    database
      .query("INSERT INTO marketplace_account_status VALUES (?, 'deleted', 1, 1000)")
      .run(userId)
    expect((await logs()).logs[0]?.userEmail).toBe(email)
    database.query('DELETE FROM user WHERE id = ?').run(userId)
    const missing = await logs('search=' + userId)
    expect(missing.total).toBe(1)
    expect(missing.logs[0]).toMatchObject({
      userId,
      userName: null,
      userEmail: null,
      actorName: '审计管理员'
    })
  })
  test('querying never creates or rewrites operation history', async () => {
    seed('enable', 1000, 1)
    const before = database.query('SELECT * FROM marketplace_account_user_audit').all()
    await logs()
    await logs('action=enable')
    await logs('search=missing')
    expect(database.query('SELECT * FROM marketplace_account_user_audit').all()).toEqual(before)
  })
})
