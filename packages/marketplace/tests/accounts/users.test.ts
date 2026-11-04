import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'

import { bootstrapAccountAdministrator } from '#marketplace/accounts/admin/bootstrap'
import { createSMTPSettingsService } from '#marketplace/accounts/admin/settings'
import { migrateAccountControls } from '#marketplace/accounts/database'
import { createMarketplaceAccountApp } from '#marketplace/accounts/http'
import { deliverAccountMail } from '#marketplace/accounts/mail'
import { userDirectorySchema, type userActionSchema } from '#marketplace/accounts/schema'
import { ACCOUNT_API_PATH, createMarketplaceAccounts } from '#marketplace/accounts/service'
import { getMigrations } from 'better-auth/db/migration'
import * as v from 'valibot'

const origin = 'https://user-controls.example'
const password = 'User controls fixture password 2026!'
const email = 'user@example.com'
let database: Database
let auth: ReturnType<typeof createMarketplaceAccounts>
let app: ReturnType<typeof createMarketplaceAccountApp>
let adminCookie: string

function cookie(response: Response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
}
function post(path: string, body: unknown, session = '') {
  return app.request(`${origin}${ACCOUNT_API_PATH}/${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', cookie: session },
    body: JSON.stringify(body)
  })
}
async function directory(query = '', session = adminCookie) {
  const response = await app.request(`${origin}${ACCOUNT_API_PATH}/admin/users?${query}`, {
    headers: { cookie: session }
  })
  expect(response.status).toBe(200)
  return v.parse(v.pipe(v.string(), v.parseJson(), userDirectorySchema), await response.text())
}
async function row(address = email) {
  const result = await directory(`status=all&search=${encodeURIComponent(address)}`)
  const found = result.users.find((user) => user.email === address)
  if (!found) throw new Error('Missing user control fixture.')
  return found
}
function reauthenticate(session = adminCookie, currentPassword = password) {
  return post('admin/users/reauthenticate', { currentPassword }, session)
}
async function action(
  operation: v.InferOutput<typeof userActionSchema>,
  version?: number,
  address = email,
  session = adminCookie
) {
  const user = await row(address)
  return post(
    `admin/users/${user.id}/${operation}`,
    { version: version ?? user.version, confirmationEmail: address },
    session
  )
}
function capability(kind: string) {
  const mail = database
    .query<{ url: string }, [string, string]>(
      'SELECT url FROM marketplace_account_mail WHERE recipient = ? AND kind = ?'
    )
    .get(email, kind)
  if (!mail) throw new Error('Missing test mail.')
  const value = new URLSearchParams(new URL(mail.url).hash.slice(1)).get('token')
  if (!value) throw new Error('Missing local token.')
  return value
}
async function sessionUser(session: string) {
  const response = await app.request(`${origin}${ACCOUNT_API_PATH}/session`, {
    headers: { cookie: session }
  })
  const parsed = v.parse(
    v.pipe(
      v.string(),
      v.parseJson(),
      v.object({ user: v.nullable(v.object({ email: v.string() })) })
    ),
    await response.text()
  )
  return parsed.user
}

beforeEach(async () => {
  database = new Database(':memory:')
  auth = createMarketplaceAccounts({
    database,
    publicURL: origin,
    secret: 'user-controls-secret-12345678901234567890'
  })
  await (await getMigrations(auth.options)).runMigrations()
  migrateAccountControls(database)
  await bootstrapAccountAdministrator(database, auth, {
    name: 'Admin fixture',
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
      secret: 'user-controls-secret-12345678901234567890'
    })
  })
  adminCookie = cookie(await post('login', { email: 'admin@example.com', password }))
  expect((await post('register', { name: 'Disposable user', email, password })).status).toBe(200)
  expect((await post('verify', { token: capability('verify') })).status).toBe(200)
})
afterEach(() => database.close())

describe('administrator user controls', () => {
  test('requires a verified administrator, same origin, JSON and password reauthentication', async () => {
    const user = await row()
    const body = { version: user.version, confirmationEmail: email }
    const path = `admin/users/${user.id}/disable`
    const ordinary = cookie(await post('login', { email, password }))
    expect((await post(path, body)).status).toBe(401)
    expect((await post(path, body, ordinary)).status).toBe(403)
    expect((await post(path, body, adminCookie)).status).toBe(403)
    expect((await reauthenticate(ordinary)).status).toBe(403)
    expect((await reauthenticate(adminCookie, 'wrong password')).status).toBe(403)
    const variations: Record<string, string>[] = [
      { origin: 'https://other.example', 'content-type': 'application/json' },
      { origin, 'content-type': 'text/plain' },
      { origin, 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }
    ]
    for (const headers of variations) {
      const response = await app.request(`${origin}${ACCOUNT_API_PATH}/${path}`, {
        method: 'POST',
        headers: { ...headers, cookie: adminCookie },
        body: JSON.stringify(body)
      })
      expect(response.status).not.toBe(200)
    }
    expect((await row()).status).toBe('active')
  })
  test('disabling immediately revokes sessions and rejects correct-password sign-in', async () => {
    const old = cookie(await post('login', { email, password }))
    expect(await sessionUser(old)).not.toBeNull()
    await reauthenticate()
    expect((await action('disable')).status).toBe(200)
    expect((await row()).status).toBe('disabled')
    expect((await row()).activeSessions).toBe(0)
    expect(await sessionUser(old)).toBeNull()
    expect((await post('login', { email, password })).status).toBe(400)
    expect((await action('enable')).status).toBe(200)
    expect(await sessionUser(old)).toBeNull()
    const fresh = cookie(await post('login', { email, password }))
    expect(await sessionUser(fresh)).toMatchObject({ email })
  })
  test('disabling cancels queued mail and invalidates old reset and verification links', async () => {
    await post('forgot', { email })
    const token = capability('reset')
    await reauthenticate()
    await action('disable')
    let sends = 0
    await deliverAccountMail(database, async () => {
      sends++
    })
    expect(sends).toBe(0)
    expect((await post('forgot', { email })).status).toBe(200)
    expect((await post('resend', { email })).status).toBe(200)
    expect(
      database
        .query<{ count: number }, []>(
          "SELECT COUNT(*) AS count FROM marketplace_account_mail WHERE recipient = 'user@example.com'"
        )
        .get()?.count
    ).toBe(0)
    await action('enable')
    expect(
      (await post('reset', { token, newPassword: 'Replacement fixture password 2026!' })).status
    ).toBe(400)
    const records = database
      .query<{ usedAt: number | null; redeemedAt: number | null }, [string]>(
        "SELECT usedAt, redeemedAt FROM marketplace_verification_records WHERE email = ? AND purpose = 'reset'"
      )
      .get(email)
    expect(records?.usedAt).toBeNull()
    expect(records?.redeemedAt).toBeGreaterThan(0)
  })
  test('deletion is recoverable, reserves the email, and restores only to disabled', async () => {
    await reauthenticate()
    expect((await action('delete')).status).toBe(200)
    expect((await directory()).total).toBe(1)
    expect((await directory('status=deleted')).users[0]?.email).toBe(email)
    expect((await row()).status).toBe('deleted')
    expect((await post('register', { email, name: 'Duplicate', password })).status).toBe(200)
    expect((await directory('status=all')).total).toBe(2)
    expect((await post('login', { email, password })).status).toBe(400)
    expect((await action('restore')).status).toBe(200)
    expect((await row()).status).toBe('disabled')
    expect((await post('login', { email, password })).status).toBe(400)
    expect((await action('enable')).status).toBe(200)
    expect((await post('login', { email, password })).status).toBe(200)
  })
  test('revocation preserves historical successfully used and expired records', async () => {
    await post('forgot', { email })
    database
      .query(
        "UPDATE marketplace_verification_records SET expiresAt = 0 WHERE email = ? AND purpose = 'reset'"
      )
      .run(email)
    const usedBefore = database
      .query<{ usedAt: number }, [string]>(
        "SELECT usedAt FROM marketplace_verification_records WHERE email = ? AND purpose = 'verify'"
      )
      .get(email)?.usedAt
    await reauthenticate()
    await action('disable')
    expect(
      database
        .query<{ usedAt: number }, [string]>(
          "SELECT usedAt FROM marketplace_verification_records WHERE email = ? AND purpose = 'verify'"
        )
        .get(email)?.usedAt
    ).toBe(usedBefore)
    expect(
      database
        .query<{ redeemedAt: number | null }, [string]>(
          "SELECT redeemedAt FROM marketplace_verification_records WHERE email = ? AND purpose = 'reset'"
        )
        .get(email)?.redeemedAt
    ).toBeNull()
  })
  test('rejects stale versions, mismatched confirmation email and invalid transitions atomically', async () => {
    await reauthenticate()
    const initial = await row()
    await action('disable')
    expect((await action('enable', initial.version)).status).toBe(409)
    const current = await row()
    expect(
      (
        await post(
          `admin/users/${current.id}/enable`,
          { version: current.version, confirmationEmail: 'other@example.com' },
          adminCookie
        )
      ).status
    ).toBe(400)
    expect((await action('restore')).status).toBe(409)
    expect((await row()).version).toBe(1)
    expect(
      database
        .query<{ count: number }, []>(
          'SELECT COUNT(*) AS count FROM marketplace_account_user_audit'
        )
        .get()?.count
    ).toBe(1)
  })
  test('protects the current and every administrator account', async () => {
    await reauthenticate()
    for (const operation of ['disable', 'delete'] as const)
      expect((await action(operation, undefined, 'admin@example.com')).status).toBe(403)
    const user = await row()
    database.query('INSERT INTO marketplace_account_administrators VALUES (?)').run(user.id)
    expect((await action('disable')).status).toBe(403)
    expect((await row()).status).toBe('active')
    expect(
      database
        .query<{ count: number }, []>(
          'SELECT COUNT(*) AS count FROM marketplace_account_user_audit'
        )
        .get()?.count
    ).toBe(0)
  })
  test('binds a short password grant to one live session and expires it', async () => {
    await reauthenticate()
    const other = cookie(await post('login', { email: 'admin@example.com', password }))
    expect((await action('disable', undefined, email, other)).status).toBe(403)
    database.query('UPDATE marketplace_account_reauthentication SET expiresAt = 0').run()
    expect((await action('disable')).status).toBe(403)
    expect((await row()).status).toBe('active')
  })
  test('records successful actions without password or token values and preserves identity on migration', async () => {
    await reauthenticate()
    await action('disable')
    await action('enable')
    const audit = database
      .query<{ action: string; revision: number }, []>(
        'SELECT action, revision FROM marketplace_account_user_audit ORDER BY revision'
      )
      .all()
    expect(audit).toEqual([
      { action: 'disable', revision: 1 },
      { action: 'enable', revision: 2 }
    ])
    expect(JSON.stringify(audit)).not.toContain(password)
    migrateAccountControls(database)
    expect((await row()).version).toBe(2)
    expect((await row()).status).toBe('active')
  })
  test('does not resurrect cancelled mail when an already-started send completes', async () => {
    await post('forgot', { email })
    await reauthenticate()
    await deliverAccountMail(database, async () => {
      await action('disable')
    })
    const result = database
      .query<{ deliveryState: string; usedAt: number | null }, [string]>(
        "SELECT deliveryState, usedAt FROM marketplace_verification_records WHERE email = ? AND purpose = 'reset'"
      )
      .get(email)
    expect(result?.deliveryState).toBe('cancelled')
    expect(result?.usedAt).toBeNull()
  })
  test('rejects a sign-in that races with disabling and removes its newly created session', async () => {
    await reauthenticate()
    const original = auth.handler
    const spy = spyOn(auth, 'handler').mockImplementation(async (request) => {
      const result = await original(request)
      if (new URL(request.url).pathname.endsWith('/sign-in/email')) await action('disable')
      return result
    })
    try {
      const result = await post('login', { email, password })
      expect(result.status).toBe(400)
      expect(result.headers.getSetCookie()).toHaveLength(0)
      expect((await row()).activeSessions).toBe(0)
    } finally {
      spy.mockRestore()
    }
  })
  test('does not send stale mail after disabling and enabling during SMTP connection', async () => {
    await post('forgot', { email })
    await reauthenticate()
    let cancelDuringConnect = false
    let sends = 0
    const smtp = createSMTPSettingsService({
      database,
      secret: 'user-controls-secret-12345678901234567890',
      connect: async () => {
        if (cancelDuringConnect) {
          await action('disable')
          await action('enable')
        }
        return {
          verify: async () => true,
          send: async () => {
            sends++
          },
          close: () => undefined
        }
      }
    })
    const administrator = await row('admin@example.com')
    await smtp.execute(
      'save',
      {
        host: 'smtp.example.com',
        port: 465,
        user: 'sender@example.com',
        from: 'sender@example.com',
        password: 'fixture-smtp-password',
        currentPassword: password,
        revision: 0,
        enabled: true
      },
      administrator
    )
    cancelDuringConnect = true
    await smtp.deliverQueued()
    expect(sends).toBe(0)
    expect((await row()).status).toBe('active')
  })
})
