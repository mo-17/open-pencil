import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { bootstrapAccountAdministrator } from '#marketplace/accounts/admin/bootstrap'
import { createSMTPSettingsService } from '#marketplace/accounts/admin/settings'
import { isPublicSMTPAddress, type SMTPSettings } from '#marketplace/accounts/admin/transport'
import { migrateAccountControls } from '#marketplace/accounts/database'
import { createMarketplaceAccountApp } from '#marketplace/accounts/http'
import { smtpAdminSnapshotSchema } from '#marketplace/accounts/schema'
import { createMarketplaceAccounts, ACCOUNT_API_PATH } from '#marketplace/accounts/service'
import { getMigrations } from 'better-auth/db/migration'
import * as v from 'valibot'

const origin = 'https://market.example'
const admin = {
  name: '邮件管理员',
  email: 'admin@example.com',
  password: 'Admin test password 2026!'
}
const smtpPassword = 'private-smtp-authorization-password'
let database: Database
let auth: ReturnType<typeof createMarketplaceAccounts>
let smtp: ReturnType<typeof createSMTPSettingsService>
let app: ReturnType<typeof createMarketplaceAccountApp>
let cookie: string
let connected: SMTPSettings[]
let sent: { to: string; subject: string; text: string }[]
let fail: boolean
const input = {
  host: 'smtp.example.com',
  port: 465 as const,
  user: 'sender@example.com',
  from: 'sender@example.com',
  enabled: true,
  password: smtpPassword,
  currentPassword: admin.password,
  revision: 0
}

beforeEach(async () => {
  database = new Database(':memory:')
  auth = createMarketplaceAccounts({
    database,
    publicURL: origin,
    secret: 'smtp-settings-test-key-12345678901234567890'
  })
  await (await getMigrations(auth.options)).runMigrations()
  migrateAccountControls(database)
  await bootstrapAccountAdministrator(database, auth, admin)
  connected = []
  sent = []
  fail = false
  smtp = createSMTPSettingsService({
    database,
    secret: 'smtp-settings-test-key-12345678901234567890',
    connect: async (settings) => {
      connected.push(settings)
      if (fail) throw new Error(smtpPassword)
      return {
        verify: async () => true,
        send: async (message) => {
          sent.push(message)
        },
        close: () => undefined
      }
    }
  })
  app = createMarketplaceAccountApp({
    database,
    auth,
    publicURL: origin,
    mailReady: () => smtp.ready(),
    smtp
  })
  cookie = await signIn(admin.email, admin.password)
})
afterEach(() => database.close())

async function signIn(email: string, password: string) {
  const response = await app.request(`${origin}${ACCOUNT_API_PATH}/login`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password })
  })
  expect(response.status).toBe(200)
  return response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
}
function request(
  action: string,
  body: unknown = input,
  sessionCookie = cookie,
  extra: Record<string, string> = {}
) {
  return app.request(`${origin}${ACCOUNT_API_PATH}/admin/smtp/${action}`, {
    method: 'POST',
    headers: { origin, cookie: sessionCookie, 'content-type': 'application/json', ...extra },
    body: JSON.stringify(body)
  })
}
async function snapshot() {
  const response = await app.request(`${origin}${ACCOUNT_API_PATH}/admin/smtp`, {
    headers: { cookie }
  })
  expect(response.status).toBe(200)
  return v.parse(v.pipe(v.string(), v.parseJson(), smtpAdminSnapshotSchema), await response.text())
}

describe('administrator SMTP settings', () => {
  test('starts without SMTP, then tests and saves configuration without returning secrets', async () => {
    expect((await snapshot()).settings).toBeNull()
    expect(smtp.ready()).toBe(false)
    expect((await request('check')).status).toBe(200)
    expect(connected).toHaveLength(1)
    expect(sent).toHaveLength(0)
    expect((await snapshot()).revision).toBe(0)
    expect((await request('save')).status).toBe(200)
    const result = await snapshot()
    expect(result.revision).toBe(1)
    expect(result.settings?.passwordConfigured).toBe(true)
    expect(JSON.stringify(result)).not.toContain(smtpPassword)
    const stored = database
      .query<{ encrypted: string }, []>('SELECT encrypted FROM marketplace_smtp_settings')
      .get()
    expect(stored?.encrypted).not.toContain(smtpPassword)
    expect(stored?.encrypted).not.toContain(input.host)
    expect(smtp.ready()).toBe(true)
  })
  test('sends test mail only to the verified administrator and never accepts a caller-selected recipient', async () => {
    expect((await request('test')).status).toBe(200)
    expect(sent.map((message) => message.to)).toEqual([admin.email])
    expect((await request('test', { ...input, to: 'attacker@example.com' })).status).toBe(400)
    expect(sent).toHaveLength(1)
  })
  test('denies anonymous, ordinary accounts and forged headers before contacting SMTP', async () => {
    expect((await request('save', input, '')).status).toBe(401)
    expect(
      (await request('save', input, '', { 'x-user-role': 'admin', 'x-user-id': 'admin' })).status
    ).toBe(401)
    await auth.api.signUpEmail({
      body: { name: '普通用户', email: 'normal@example.com', password: admin.password }
    })
    database.query('UPDATE user SET emailVerified = 1 WHERE email = ?').run('normal@example.com')
    const normal = await signIn('normal@example.com', admin.password)
    expect((await request('save', input, normal)).status).toBe(403)
    expect(
      (
        await app.request(`${origin}${ACCOUNT_API_PATH}/admin/smtp`, {
          headers: { cookie: normal }
        })
      ).status
    ).toBe(403)
    expect(connected).toHaveLength(0)
  })
  test('requires the current administrator password and rejects cross-site mutations', async () => {
    expect((await request('save', { ...input, currentPassword: 'wrong' })).status).toBe(403)
    expect(
      (await request('save', input, cookie, { origin: 'https://attacker.example' })).status
    ).toBe(403)
    expect((await request('save', input, cookie, { 'sec-fetch-site': 'cross-site' })).status).toBe(
      403
    )
    expect(connected).toHaveLength(0)
  })
  test('retains an existing password but requires replacement when changing connection authority', async () => {
    expect((await request('save')).status).toBe(200)
    expect((await request('check', { ...input, revision: 1, password: '' })).status).toBe(200)
    expect(connected.at(-1)?.password).toBe(smtpPassword)
    expect(
      (await request('check', { ...input, revision: 1, password: '', host: 'other.example.com' }))
        .status
    ).toBe(400)
    expect(connected).toHaveLength(2)
  })
  test('failed checks do not replace working settings or leak provider errors', async () => {
    expect((await request('save')).status).toBe(200)
    fail = true
    const response = await request('save', {
      ...input,
      revision: 1,
      password: 'new-secret',
      host: 'new.example.com'
    })
    expect(response.status).toBe(502)
    expect(await response.text()).not.toContain(smtpPassword)
    expect((await snapshot()).settings?.host).toBe(input.host)
    expect((await snapshot()).revision).toBe(1)
  })
  test('rejects stale concurrent saves, supports disabling and requires no restart', async () => {
    const results = await Promise.all([request('save'), request('save')])
    expect(results.map((result) => result.status).sort((a, b) => a - b)).toEqual([200, 409])
    expect(
      (await request('save', { ...input, revision: 1, enabled: false, password: '' })).status
    ).toBe(200)
    expect(smtp.ready()).toBe(false)
  })
  test('rejects unsafe SMTP hosts, ports and caller-supplied TLS options', async () => {
    for (const changes of [
      { host: '127.0.0.1' },
      { host: 'localhost' },
      { port: 25 },
      { rejectUnauthorized: false }
    ]) {
      expect((await request('check', { ...input, ...changes })).status).toBe(400)
    }
    for (const address of [
      '127.0.0.1',
      '10.0.0.1',
      '169.254.169.254',
      '100.64.0.1',
      '172.16.0.1',
      '192.168.1.1',
      '::1',
      '224.0.0.1',
      '999.999.999.999'
    ]) {
      expect(isPublicSMTPAddress(address)).toBe(false)
    }
    expect(isPublicSMTPAddress('1.1.1.1')).toBe(true)
    expect(connected).toHaveLength(0)
  })
  test('uses saved settings to deliver registration mail and exposes only queue totals', async () => {
    await request('save')
    const registration = await app.request(`${origin}${ACCOUNT_API_PATH}/register`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '设计师',
        email: 'designer@example.com',
        password: admin.password
      })
    })
    expect(registration.status).toBe(200)
    expect((await snapshot()).queue.pending).toBe(1)
    await smtp.deliverQueued()
    expect(sent[0]?.to).toBe('designer@example.com')
    expect(sent[0]?.text).toContain('#mode=verify&token=')
    expect((await snapshot()).queue.pending).toBe(0)
  })
  test('retries delivery connection failures within the bounded queue', async () => {
    await request('save')
    await auth.api.signUpEmail({
      body: { name: '设计师', email: 'designer@example.com', password: admin.password }
    })
    fail = true
    await smtp.deliverQueued()
    expect(
      database
        .query<{ attempts: number }, []>('SELECT attempts FROM marketplace_account_mail')
        .get()?.attempts
    ).toBe(1)
    expect((await snapshot()).queue.pending).toBe(1)
  })
  test('bootstrap is local only, one use, and does not leave a verification message for the administrator', async () => {
    const result = await Promise.allSettled([
      bootstrapAccountAdministrator(database, auth, { ...admin, email: 'second@example.com' })
    ])
    expect(result[0].status).toBe('rejected')
    expect((await request('bootstrap-admin', input, '')).status).toBe(401)
    expect(
      database
        .query<{ count: number }, []>(
          'SELECT COUNT(*) AS count FROM marketplace_account_administrators'
        )
        .get()?.count
    ).toBe(1)
    expect(
      database
        .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM marketplace_account_mail')
        .get()?.count
    ).toBe(0)
  })

  test('prunes expired failed mail and capability links even when SMTP is disabled', async () => {
    await auth.api.signUpEmail({
      body: { name: '设计师', email: 'expired@example.com', password: admin.password }
    })
    database.query('UPDATE marketplace_account_mail SET expires = 0, attempts = 5').run()
    database.query('UPDATE marketplace_account_links SET expires = 0').run()
    await smtp.deliverQueued()
    expect(
      database
        .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM marketplace_account_mail')
        .get()?.count
    ).toBe(0)
    expect(
      database
        .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM marketplace_account_links')
        .get()?.count
    ).toBe(0)
    expect(connected).toHaveLength(0)
  })
  test('rate limits administrator mutations and keeps an audit without credentials', async () => {
    for (let count = 0; count < 5; count++) expect((await request('check')).status).toBe(200)
    expect((await request('check')).status).toBe(429)
    const audit = database.query('SELECT * FROM marketplace_account_admin_audit').all()
    expect(audit).toHaveLength(6)
    expect(JSON.stringify(audit)).not.toContain(smtpPassword)
    expect(JSON.stringify(audit)).not.toContain(admin.password)
  })
})
