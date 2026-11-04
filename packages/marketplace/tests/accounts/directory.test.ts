import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { bootstrapAccountAdministrator } from '#marketplace/accounts/admin/bootstrap'
import { createSMTPSettingsService } from '#marketplace/accounts/admin/settings'
import { accountDigest, migrateAccountControls } from '#marketplace/accounts/database'
import { createMarketplaceAccountApp } from '#marketplace/accounts/http'
import { deliverAccountMail, pruneAccountMail } from '#marketplace/accounts/mail'
import { userDirectorySchema, verificationDirectorySchema } from '#marketplace/accounts/schema'
import { ACCOUNT_API_PATH, createMarketplaceAccounts } from '#marketplace/accounts/service'
import { getMigrations } from 'better-auth/db/migration'
import * as v from 'valibot'

const origin = 'https://directory.example'
const password = 'Directory test password 2026!'
const address = 'designer@example.com'
let database: Database
let auth: ReturnType<typeof createMarketplaceAccounts>
let app: ReturnType<typeof createMarketplaceAccountApp>
let adminCookie: string

beforeEach(async () => {
  database = new Database(':memory:')
  auth = createMarketplaceAccounts({
    database,
    publicURL: origin,
    secret: 'directory-test-secret-12345678901234567890'
  })
  await (await getMigrations(auth.options)).runMigrations()
  migrateAccountControls(database)
  await bootstrapAccountAdministrator(database, auth, {
    name: '管理员',
    email: 'admin@example.com',
    password
  })
  const smtp = createSMTPSettingsService({
    database,
    secret: 'directory-test-secret-12345678901234567890'
  })
  app = createMarketplaceAccountApp({
    database,
    auth,
    publicURL: origin,
    mailReady: () => true,
    smtp
  })
  adminCookie = cookies(await post('login', { email: 'admin@example.com', password }))
})
afterEach(() => database.close())
function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
}
function post(operation: string, body: unknown) {
  return app.request(`${origin}${ACCOUNT_API_PATH}/${operation}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
}
function get(path: string, cookie = adminCookie) {
  return app.request(`${origin}${ACCOUNT_API_PATH}/admin/${path}`, { headers: { cookie } })
}
async function users(query = '') {
  const response = await get(`users?${query}`)
  expect(response.status).toBe(200)
  const text = await response.text()
  expect(text).not.toContain('"token"')
  expect(text).not.toContain('"password"')
  return v.parse(v.pipe(v.string(), v.parseJson(), userDirectorySchema), text)
}
async function records(query = `search=${encodeURIComponent(address)}`) {
  const response = await get(`verifications?${query}`)
  expect(response.status).toBe(200)
  const text = await response.text()
  for (const secret of ['tokenDigest', '"url"', '"token"', '"password"', 'credentialId'])
    expect(text).not.toContain(secret)
  return v.parse(v.pipe(v.string(), v.parseJson(), verificationDirectorySchema), text)
}
async function register(email = address, name = '设计师') {
  expect((await post('register', { email, name, password })).status).toBe(200)
}
function token(kind: string) {
  const row = database
    .query<{ url: string }, [string, string]>(
      'SELECT url FROM marketplace_account_mail WHERE recipient = ? AND kind = ?'
    )
    .get(address, kind)
  if (!row) throw new Error('Expected local test mail.')
  const value = new URLSearchParams(new URL(row.url).hash.slice(1)).get('token')
  if (!value) throw new Error('Expected local capability token.')
  return value
}

describe('administrator user and verification directories', () => {
  test('requires a verified administrator for both lists and ignores forged roles', async () => {
    await register()
    const value = token('verify')
    await post('verify', { token: value })
    const ordinary = cookies(await post('login', { email: address, password }))
    for (const route of ['users', 'verifications']) {
      expect((await get(route, '')).status).toBe(401)
      expect((await get(route, ordinary)).status).toBe(403)
      const forged = await app.request(`${origin}${ACCOUNT_API_PATH}/admin/${route}`, {
        headers: { 'x-user-id': 'admin', 'x-user-role': 'admin' }
      })
      expect(forged.status).toBe(401)
    }
  })
  test('lists searchable users with verification, role, timestamps and current sessions', async () => {
    await register(address, '<script>alert(1)</script>')
    const result = await users(`search=${encodeURIComponent(address)}`)
    expect(result.total).toBe(1)
    expect(result.users[0]).toMatchObject({
      email: address,
      emailVerified: false,
      role: 'user',
      activeSessions: 0,
      name: '<script>alert(1)</script>'
    })
    expect(result.users[0]?.createdAt).toBeGreaterThan(0)
    expect((await users('verified=unverified')).total).toBe(1)
    expect((await users('role=administrator')).users[0]?.activeSessions).toBe(1)
    expect((await users('role=user')).total).toBe(1)
    expect((await users('search=%25')).total).toBe(0)
  })
  test('returns stable bounded pages without duplicate users', async () => {
    const insert = database.query(
      'INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,?,?,?)'
    )
    const date = new Date().toISOString()
    for (let index = 0; index < 24; index++)
      insert.run(crypto.randomUUID(), `用户 ${index}`, `user${index}@example.com`, 0, date, date)
    const first = await users('page=1&pageSize=20')
    const second = await users('page=2&pageSize=20')
    expect(first.total).toBe(25)
    expect(first.users).toHaveLength(20)
    expect(second.users).toHaveLength(5)
    expect(first.users.some((row) => second.users.some((other) => other.id === row.id))).toBe(false)
    expect((await users('search=missing')).users).toHaveLength(0)
  })
  test('rejects invalid pagination, excessive page sizes, unknown filters and extra parameters', async () => {
    for (const query of [
      'page=0',
      'page=-1',
      'page=abc',
      'page=10001',
      'pageSize=51',
      'role=root',
      'publisherId=owner'
    ]) {
      expect((await get(`users?${query}`)).status).toBe(400)
    }
    for (const query of [
      'purpose=unknown',
      'delivery=sent',
      'usage=unknown',
      'pageSize=100',
      'token=secret'
    ]) {
      expect((await get(`verifications?${query}`)).status).toBe(400)
    }
  })
  test('retains accepted and successfully used verification records after queue and link removal', async () => {
    await register()
    const value = token('verify')
    expect((await records()).records[0]).toMatchObject({
      purpose: 'verify',
      deliveryState: 'queued',
      usageState: 'active',
      attempts: 0
    })
    await deliverAccountMail(database, async () => undefined)
    expect((await records()).records[0]).toMatchObject({ deliveryState: 'accepted', attempts: 1 })
    expect(
      database
        .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM marketplace_account_mail')
        .get()?.count
    ).toBe(0)
    expect((await post('verify', { token: value })).status).toBe(200)
    const used = (await records()).records[0]
    expect(used).toMatchObject({ usageState: 'used' })
    expect(used.acceptedAt).toBeGreaterThan(0)
    expect(used.usedAt).toBeGreaterThan(0)
    const response = await get(`verifications?search=${encodeURIComponent(address)}`)
    const text = await response.text()
    expect(text).not.toContain(value)
    expect(text).not.toContain(accountDigest(value))
  })
  test('records password-reset usage only after successful completion', async () => {
    await register()
    await post('verify', { token: token('verify') })
    await post('forgot', { email: address })
    const value = token('reset')
    expect((await post('reset', { token: value, newPassword: 'short' })).status).toBe(400)
    expect(
      (await records(`search=${encodeURIComponent(address)}&purpose=reset`)).records[0]?.usageState
    ).toBe('active')
    expect(
      (await post('reset', { token: value, newPassword: 'New directory test password 2026!' }))
        .status
    ).toBe(200)
    const result = await records(`search=${encodeURIComponent(address)}&purpose=reset&usage=used`)
    expect(result.total).toBe(1)
    expect(result.records[0]?.usedAt).toBeGreaterThan(0)
    expect((await post('reset', { token: value, newPassword: password })).status).toBe(400)
    expect(
      (await records(`search=${encodeURIComponent(address)}&purpose=reset&usage=used`)).total
    ).toBe(1)
  })
  test('records rejected consumed links as invalidated rather than successfully used', async () => {
    await register()
    const value = token('verify')
    const changed = createMarketplaceAccounts({
      database,
      publicURL: origin,
      secret: 'different-test-secret-12345678901234567890'
    })
    app = createMarketplaceAccountApp({
      database,
      auth: changed,
      publicURL: origin,
      mailReady: () => true
    })
    expect((await post('verify', { token: value })).status).toBe(400)
    const row = database
      .query<{ redeemedAt: number | null; usedAt: number | null }, [string]>(
        'SELECT redeemedAt,usedAt FROM marketplace_verification_records WHERE tokenDigest = ?'
      )
      .get(accountDigest(value))
    expect(row?.redeemedAt).toBeGreaterThan(0)
    expect(row?.usedAt).toBeNull()
  })
  test('tracks retry attempts and exhausted failures without retaining provider error text', async () => {
    await register()
    for (let index = 0; index < 5; index++) {
      database.query('UPDATE marketplace_account_mail SET next = 0').run()
      await deliverAccountMail(database, async () => {
        throw new Error('SMTP password must never appear in records')
      })
    }
    const result = await records(`search=${encodeURIComponent(address)}&delivery=failed`)
    expect(result.total).toBe(1)
    expect(result.records[0]).toMatchObject({
      attempts: 5,
      deliveryState: 'failed',
      lastErrorCode: 'smtp_failed'
    })
    expect(JSON.stringify(result)).not.toContain('SMTP password must never appear')
    database
      .query('UPDATE marketplace_verification_records SET expiresAt = 0 WHERE email = ?')
      .run(address)
    pruneAccountMail(database)
    expect(
      (await records(`search=${encodeURIComponent(address)}&delivery=failed&usage=expired`)).total
    ).toBe(1)
  })
  test('retains expired records while removing capabilities, then prunes after retention', async () => {
    await register()
    database
      .query('UPDATE marketplace_verification_records SET expiresAt = 0 WHERE email = ?')
      .run(address)
    database.query('UPDATE marketplace_account_mail SET expires = 0').run()
    database.query('UPDATE marketplace_account_links SET expires = 0').run()
    expect(
      (await records(`search=${encodeURIComponent(address)}&usage=expired&delivery=expired`)).total
    ).toBe(1)
    pruneAccountMail(database)
    const expired = await records(
      `search=${encodeURIComponent(address)}&usage=expired&delivery=expired`
    )
    expect(expired.total).toBe(1)
    const old = Date.now() - 31 * 24 * 60 * 60 * 1000
    database
      .query(
        'UPDATE marketplace_verification_records SET createdAt = ?, queuedAt = ? WHERE email = ?'
      )
      .run(old, old, address)
    pruneAccountMail(database)
    expect((await records()).total).toBe(0)
  })
  test('migrations remain idempotent without changing users or administrator authority', async () => {
    await register()
    const before = await users()
    migrateAccountControls(database)
    migrateAccountControls(database)
    expect((await users()).total).toBe(before.total)
    expect((await records()).total).toBe(1)
    expect(
      database
        .query<{ version: number }, []>(
          'SELECT MAX(version) AS version FROM marketplace_account_version'
        )
        .get()?.version
    ).toBe(5)
  })
  test('upgrades a version-2 database and backfills only pending metadata without changing SMTP or identities', async () => {
    await register()
    const before = await users()
    const administrator = before.users.find((user) => user.role === 'administrator')
    if (!administrator) throw new Error('Missing administrator fixture.')
    const smtp = createSMTPSettingsService({
      database,
      secret: 'directory-test-secret-12345678901234567890'
    })
    await smtp.execute(
      'save',
      {
        host: 'smtp.example.com',
        port: 465,
        user: 'sender@example.com',
        from: 'sender@example.com',
        password: 'private-legacy-smtp-fixture',
        enabled: false,
        currentPassword: password,
        revision: 0
      },
      { id: administrator.id, email: administrator.email }
    )
    const original = database
      .query<{ encrypted: string }, []>('SELECT encrypted FROM marketplace_smtp_settings')
      .get()?.encrypted
    // Remove additive tables to recreate the shipped version-2 layout.
    database.exec(
      'DROP TABLE marketplace_catalog_display_audit; DROP TABLE marketplace_catalog_display; DROP TABLE marketplace_account_reauthentication; DROP TABLE marketplace_account_status; DROP TABLE marketplace_account_user_audit; DROP TABLE marketplace_verification_records; DELETE FROM marketplace_account_version WHERE version >= 3;'
    )
    migrateAccountControls(database)
    expect((await users()).total).toBe(before.total)
    expect(
      database
        .query<{ encrypted: string }, []>('SELECT encrypted FROM marketplace_smtp_settings')
        .get()?.encrypted
    ).toBe(original)
    const result = await records()
    expect(result.total).toBe(1)
    expect(result.records[0]).toMatchObject({
      email: address,
      createdAt: null,
      queuedAt: null,
      deliveryState: 'queued',
      usageState: 'active'
    })
    migrateAccountControls(database)
    expect((await records()).total).toBe(1)
  })
})
