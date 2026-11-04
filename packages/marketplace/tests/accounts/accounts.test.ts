import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { migrateAccountControls } from '#marketplace/accounts/database'
import { createMarketplaceAccountApp } from '#marketplace/accounts/http'
import { deliverAccountMail } from '#marketplace/accounts/mail'
import { ACCOUNT_API_PATH, createMarketplaceAccounts } from '#marketplace/accounts/service'
import { getMigrations } from 'better-auth/db/migration'
import * as v from 'valibot'

const origin = 'https://market.example'
const password = 'Long local test password 123!'
const identity = { name: '设计师', email: 'designer@example.com', password }
const sessionSchema = v.object({
  user: v.nullable(v.object({ name: v.string(), email: v.string(), emailVerified: v.boolean() }))
})
let database: Database
let app: ReturnType<typeof createMarketplaceAccountApp>
let mailReady = true

beforeEach(async () => {
  database = new Database(':memory:')
  const auth = createMarketplaceAccounts({
    database,
    publicURL: origin,
    secret: 'account-integration-test-only-secret-1234567890'
  })
  await (await getMigrations(auth.options)).runMigrations()
  migrateAccountControls(database)
  mailReady = true
  app = createMarketplaceAccountApp({
    auth,
    database,
    publicURL: origin,
    mailReady: () => mailReady
  })
})
afterEach(() => database.close())

function post(operation: string, body: unknown, cookie = '', extra: Record<string, string> = {}) {
  return app.request(`${origin}${ACCOUNT_API_PATH}/${operation}`, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      'x-openpencil-client-ip': '192.0.2.1',
      cookie,
      ...extra
    },
    body: JSON.stringify(body)
  })
}
async function session(cookie = '') {
  const response = await app.request(`${origin}${ACCOUNT_API_PATH}/session`, {
    headers: { cookie }
  })
  return v.parse(v.pipe(v.string(), v.parseJson(), sessionSchema), await response.text()).user
}
function link(kind: string) {
  const row = database
    .query<{ url: string }, [string]>('SELECT url FROM marketplace_account_mail WHERE kind = ?')
    .get(kind)
  if (!row) throw new Error('Expected captured mail.')
  const url = new URL(row.url)
  expect(url.origin).toBe(origin)
  expect(url.search).toBe('')
  const token = new URLSearchParams(url.hash.slice(1)).get('token')
  if (!token) throw new Error('Expected link token.')
  return token
}
async function registerAndVerify() {
  expect((await post('register', identity)).status).toBe(200)
  expect((await post('verify', { token: link('verify') })).status).toBe(200)
}
function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')
}

describe('independent marketplace email accounts', () => {
  test('register, verify, sign in, reopen session and sign out', async () => {
    const registration = await post('register', identity)
    expect(registration.status).toBe(200)
    expect(registration.headers.get('set-cookie')).toBeNull()
    expect((await post('login', { email: identity.email, password })).status).toBe(400)
    const token = link('verify')
    const verified = await post('verify', { token })
    expect(verified.status).toBe(200)
    expect(verified.headers.get('set-cookie')).toBeNull()
    expect((await post('verify', { token })).status).toBe(400)
    const login = await post('login', { email: identity.email, password })
    expect(login.status).toBe(200)
    const setCookie = login.headers.getSetCookie().join(';')
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('Secure')
    expect(setCookie).toContain('Path=/marketplace')
    expect(setCookie.toLowerCase()).toContain('samesite=lax')
    expect(await login.text()).not.toContain('token')
    const cookie = cookies(login)
    expect(await session(cookie)).toEqual({
      name: identity.name,
      email: identity.email,
      emailVerified: true
    })
    expect((await post('logout', {}, cookie)).status).toBe(200)
    expect(await session(cookie)).toBeNull()
  })

  test('password reset is one use, revokes sessions and requires new password', async () => {
    await registerAndVerify()
    const login = await post('login', { email: identity.email, password })
    const cookie = cookies(login)
    expect((await post('forgot', { email: identity.email })).status).toBe(200)
    const token = link('reset')
    const newPassword = 'New test password 456!'
    const responses = await Promise.all([
      post('reset', { token, newPassword }),
      post('reset', { token, newPassword })
    ])
    expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 400])
    expect(await session(cookie)).toBeNull()
    expect((await post('login', { email: identity.email, password })).status).toBe(400)
    expect((await post('login', { email: identity.email, password: newPassword })).status).toBe(200)
  })

  test('does not enumerate registered emails in signup and reset responses', async () => {
    const registered = await post('register', identity)
    const duplicate = await post('register', identity)
    expect(duplicate.status).toBe(registered.status)
    expect(await duplicate.text()).toBe(await registered.text())
    const known = await post('forgot', { email: identity.email })
    const unknown = await post('forgot', { email: 'missing@example.com' })
    expect(known.status).toBe(unknown.status)
    expect(await known.text()).toBe(await unknown.text())
  })

  test('rejects cross-origin, non-JSON, malformed and oversized requests', async () => {
    expect(
      (await post('register', identity, '', { origin: 'https://attacker.example' })).status
    ).toBe(403)
    expect((await post('register', identity, '', { 'sec-fetch-site': 'cross-site' })).status).toBe(
      403
    )
    expect((await post('register', identity, '', { 'content-type': 'text/plain' })).status).toBe(
      415
    )
    expect((await post('register', { ...identity, password: 'short' })).status).toBe(400)
    expect((await post('register', { ...identity, name: 'x'.repeat(9000) })).status).toBe(413)
    const invalid = await app.request(`${origin}${ACCOUNT_API_PATH}/register`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: '{'
    })
    expect(invalid.status).toBe(400)
  })

  test('rejects forged roles and redirects; hides unexposed auth and admin endpoints', async () => {
    for (const extra of [
      { role: 'admin' },
      { publisherId: 'owner' },
      { callbackURL: 'https://attacker.example' }
    ]) {
      expect((await post('register', { ...identity, ...extra })).status).toBe(400)
    }
    for (const path of [
      '/admin/create-user',
      '/sign-up/email',
      '/verify-email?token=fake',
      '/get-session'
    ]) {
      expect((await app.request(`${origin}${ACCOUNT_API_PATH}${path}`)).status).toBe(404)
    }
    const forged = await app.request(`${origin}${ACCOUNT_API_PATH}/session`, {
      headers: { 'x-user-id': 'admin', authorization: 'Bearer forged' }
    })
    expect(await forged.text()).toBe('{"user":null}')
  })

  test('mail unavailability fails registration explicitly without creating an account', async () => {
    mailReady = false
    expect((await post('register', identity)).status).toBe(503)
    expect(
      database.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM user').get()?.count
    ).toBe(0)
  })

  test('limits repeated emails across changed client IPs and repeated login attempts', async () => {
    for (let i = 0; i < 3; i++)
      expect(
        (
          await post('forgot', { email: identity.email }, '', {
            'x-openpencil-client-ip': `192.0.2.${i}`
          })
        ).status
      ).toBe(200)
    expect(
      (
        await post('forgot', { email: identity.email }, '', {
          'x-openpencil-client-ip': '192.0.2.9'
        })
      ).status
    ).toBe(429)
    const responses = []
    for (let i = 0; i < 12; i++)
      responses.push(await post('login', { email: identity.email, password }))
    expect(responses.some((r) => r.status === 429)).toBe(true)
  })

  test('delivers captured mail, retries transient failure and removes expired links', async () => {
    await post('register', identity)
    await deliverAccountMail(database, async () => {
      throw new Error('SMTP unavailable')
    })
    expect(
      database
        .query<{ attempts: number }, []>('SELECT attempts FROM marketplace_account_mail')
        .get()?.attempts
    ).toBe(1)
    database.query('UPDATE marketplace_account_mail SET next = 0').run()
    const delivered: string[] = []
    await deliverAccountMail(database, async (mail) => {
      delivered.push(mail.to)
    })
    expect(delivered).toEqual([identity.email])
    expect(
      database
        .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM marketplace_account_mail')
        .get()?.count
    ).toBe(0)
    database.query('UPDATE marketplace_account_links SET expires = 0').run()
    await deliverAccountMail(database, async () => undefined)
    expect(
      database
        .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM marketplace_account_links')
        .get()?.count
    ).toBe(0)
  })
})
