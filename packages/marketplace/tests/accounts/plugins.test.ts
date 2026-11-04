import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { bootstrapAccountAdministrator } from '#marketplace/accounts/admin/bootstrap'
import { catalogDisplayEntries } from '#marketplace/accounts/admin/display'
import { createSMTPSettingsService } from '#marketplace/accounts/admin/settings'
import { migrateAccountControls } from '#marketplace/accounts/database'
import { createMarketplaceAccountApp } from '#marketplace/accounts/http'
import { pluginAdminDirectorySchema } from '#marketplace/accounts/schema'
import { createMarketplaceAccounts, ACCOUNT_API_PATH } from '#marketplace/accounts/service'
import { createMarketplaceHttpApp } from '#marketplace/http'
import { prepareMarketplacePublication } from '#marketplace/publication'
import { getMigrations } from 'better-auth/db/migration'
import * as v from 'valibot'

import { publishedPluginFixture } from './plugin-fixture'
const origin = 'https://accounts.example'
const password = 'Fixture admin password 2026!'
let databaseDirectory = '',
  databasePath = ''
let database: Database,
  fixture: Awaited<ReturnType<typeof publishedPluginFixture>>,
  app: ReturnType<typeof createMarketplaceAccountApp>,
  cookie: string
function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return app.request(origin + ACCOUNT_API_PATH + '/' + path, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', cookie, ...headers },
    body: JSON.stringify(body)
  })
}
async function directory(query = '', auth = cookie) {
  const response = await app.request(origin + ACCOUNT_API_PATH + '/admin/plugins?' + query, {
    headers: { cookie: auth }
  })
  return { status: response.status, text: await response.text() }
}
async function list(query = '') {
  const response = await directory(query)
  expect(response.status).toBe(200)
  return v.parse(v.pipe(v.string(), v.parseJson(), pluginAdminDirectorySchema), response.text)
}
async function change(
  action: 'suspend' | 'restore',
  head?: string,
  headers: Record<string, string> = {}
) {
  return post(
    'admin/plugins/availability',
    {
      ...fixture.release.coordinate,
      action,
      reason: '验收测试操作原因',
      confirmation: 'cli-publisher.summary@1.0.0#stable',
      expectedHead: head ?? (await list()).head
    },
    headers
  )
}
const accountSecret = 'test-only-secret'.repeat(4)

beforeEach(async () => {
  fixture = await publishedPluginFixture()
  databaseDirectory = await mkdtemp(join(tmpdir(), 'op-display-admin-'))
  databasePath = join(databaseDirectory, 'accounts.sqlite')
  database = new Database(databasePath)
  const auth = createMarketplaceAccounts({
    database,
    publicURL: origin,
    secret: accountSecret
  })
  await (await getMigrations(auth.options)).runMigrations()
  migrateAccountControls(database)
  await bootstrapAccountAdministrator(database, auth, {
    email: 'admin@example.test',
    name: 'Fixture admin',
    password
  })
  app = createMarketplaceAccountApp({
    auth,
    database,
    publicURL: origin,
    mailReady: () => true,
    smtp: createSMTPSettingsService({
      database,
      secret: accountSecret
    }),
    marketplace: fixture.service
  })
  const response = await post('login', { email: 'admin@example.test', password })
  cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
})
afterEach(async () => {
  database.close()
  await rm(databaseDirectory, { recursive: true, force: true })
})
test('lists real immutable releases, supports filters and excludes credentials', async () => {
  const result = await list()
  expect(result.total).toBe(1)
  expect(result.plugins[0]).toMatchObject({
    name: 'Summary',
    status: 'listed',
    pluginId: 'cli-publisher.summary'
  })
  expect((await list('search=CLI-PUBLISHER')).total).toBe(1)
  expect((await list('status=suspended')).total).toBe(0)
  expect((await list('search=%25_')).total).toBe(0)
  expect((await directory('page=0')).status).toBe(400)
  for (const field of ['password', 'token', 'secret', 'publicKeyPem'])
    expect((await directory()).text).not.toContain('"' + field + '"')
})
test('requires administrator, same origin, valid confirmation and recent password verification', async () => {
  expect((await directory('', '')).status).toBe(401)
  expect((await change('suspend', undefined, { cookie: '' })).status).toBe(401)
  expect((await change('suspend', undefined, { origin: 'https://hostile.example' })).status).toBe(
    403
  )
  expect((await change('suspend')).status).toBe(403)
  expect((await post('admin/users/reauthenticate', { currentPassword: password })).status).toBe(200)
  const input = {
    ...fixture.release.coordinate,
    action: 'suspend',
    reason: 'valid reason',
    confirmation: 'wrong',
    expectedHead: (await list()).head
  }
  expect((await post('admin/plugins/availability', input)).status).toBe(400)
  expect(
    (
      await post('admin/plugins/availability', {
        ...input,
        confirmation: 'cli-publisher.summary@1.0.0#stable',
        actor: 'admin:forged'
      })
    ).status
  ).toBe(400)
  expect((await list()).logs).toHaveLength(0)
})
test('suspends and restores in owned transactions, updates live search and preserves signed bytes', async () => {
  await post('admin/users/reauthenticate', { currentPassword: password })
  const publicApp = createMarketplaceHttpApp({
    service: fixture.service,
    now: () => Date.parse(fixture.NOW)
  })
  const before = await Promise.resolve(publicApp.request('/v1/snapshot')).then((r) => r.text())
  expect((await fixture.service.search()).length).toBe(1)
  expect((await change('suspend')).status).toBe(200)
  expect((await fixture.service.search()).length).toBe(0)
  expect((await list('status=suspended')).total).toBe(1)
  expect((await list()).logs[0]).toMatchObject({
    action: 'release.suspended',
    actor: 'admin@example.test',
    reason: '验收测试操作原因'
  })
  const hidden = await prepareMarketplacePublication(
    await fixture.repository.snapshot(),
    fixture.artifacts,
    {
      marketplaceId: 'cli-marketplace',
      publicBaseUrl: 'https://plugins.example.com/',
      rootKeyId: 'fixture-root',
      rootPrivateKey: fixture.root.privateKey,
      now: () => new Date(fixture.NOW)
    }
  )
  expect(hidden.snapshot.listings).toHaveLength(0)
  expect(await Promise.resolve(publicApp.request('/v1/snapshot')).then((r) => r.text())).toBe(
    before
  )
  const availability = await Promise.resolve(
    publicApp.request('/v1/plugins?view=availability')
  ).then((r) => r.text())
  expect(availability).toContain('cli-publisher.summary')
  expect((await change('restore')).status).toBe(200)
  expect((await fixture.service.search()).length).toBe(1)
  expect((await list()).logs.map((log) => log.action)).toEqual([
    'release.restored',
    'release.suspended'
  ])
  expect((await fixture.service.snapshot()).releases).toEqual([fixture.release])
})
test('rejects stale concurrent confirmations without double committing', async () => {
  await post('admin/users/reauthenticate', { currentPassword: password })
  const head = (await list()).head
  const responses = await Promise.all([change('suspend', head), change('suspend', head)])
  expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409])
  expect((await list()).logs).toHaveLength(1)
  expect((await change('restore', head)).status).toBe(409)
  expect((await list()).plugins[0]?.status).toBe('suspended')
})
test('expired identity grant prevents plugin changes', async () => {
  await post('admin/users/reauthenticate', { currentPassword: password })
  database.query('UPDATE marketplace_account_reauthentication SET expiresAt=0').run()
  expect((await change('suspend')).status).toBe(403)
  expect((await list()).logs).toHaveLength(0)
})

test('rejects ordinary accounts and revoked administrator sessions', async () => {
  await post('register', { email: 'ordinary@example.test', name: 'Ordinary', password })
  const mail = database
    .query<{ url: string }, [string]>('SELECT url FROM marketplace_account_mail WHERE recipient=?')
    .get('ordinary@example.test')
  if (!mail) throw new Error('Missing local verification mail')
  await post('verify', { token: new URLSearchParams(new URL(mail.url).hash.slice(1)).get('token') })
  const login = await post('login', { email: 'ordinary@example.test', password })
  const ordinary = login.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
  expect((await directory('', ordinary)).status).toBe(403)
  expect((await change('suspend', undefined, { cookie: ordinary })).status).toBe(403)
  database.query('DELETE FROM session').run()
  expect((await directory()).status).toBe(401)
})

test('restoration rechecks publisher trust and cannot revive a permanently withdrawn version', async () => {
  await post('admin/users/reauthenticate', { currentPassword: password })
  expect((await change('suspend')).status).toBe(200)
  await fixture.service.transitionPublisher('cli-publisher', 'suspended', {
    actor: 'admin:fixture',
    reason: 'Publisher trust review'
  })
  expect((await change('restore')).status).toBe(409)
  expect((await list()).plugins[0]?.status).toBe('suspended')
  await fixture.repository.transaction((tx) =>
    tx.yankRelease(fixture.release.coordinate, {
      actor: 'admin:fixture',
      reason: 'Permanent withdrawal',
      time: fixture.NOW
    })
  )
  expect((await change('restore')).status).toBe(409)
  expect((await list()).plugins[0]?.status).toBe('withdrawn')
})

async function saveDisplay(
  overrides: Record<string, unknown> = {},
  headers: Record<string, string> = {}
) {
  const current = await list()
  return post(
    'admin/plugins/display',
    {
      ...fixture.release.coordinate,
      name: '客户管理助手',
      summary: '由管理员更新的插件简介。',
      categories: ['design', 'productivity'],
      confirmation: 'cli-publisher.summary@1.0.0#stable',
      reason: '更新公开展示资料',
      expectedHead: current.head,
      expectedDisplayRevision: current.plugins[0]?.displayRevision ?? 0,
      ...overrides
    },
    headers
  )
}
test('edits website presentation, preserves all signed state and records actor reason and values', async () => {
  await post('admin/users/reauthenticate', { currentPassword: password })
  const before = await fixture.service.snapshot()
  expect((await saveDisplay()).status).toBe(200)
  const current = await list('search=客户管理')
  expect(current.total).toBe(1)
  expect(current.plugins[0]).toMatchObject({
    name: '客户管理助手',
    summary: '由管理员更新的插件简介。',
    categories: ['design', 'productivity'],
    displayRevision: 1,
    sourceName: 'Summary'
  })
  expect(current.logs[0]).toMatchObject({
    action: 'display.updated',
    actor: 'admin@example.test',
    reason: '更新公开展示资料'
  })
  expect(await fixture.service.snapshot()).toEqual(before)
  const response = await app.request(origin + ACCOUNT_API_PATH + '/catalog-display')
  expect(response.status).toBe(200)
  const text = await response.text()
  expect(text).toContain('客户管理助手')
  for (const field of ['actor', 'reason', 'beforeJSON', 'afterJSON', 'password', 'token'])
    expect(text).not.toContain('"' + field + '"')
  expect(
    database
      .query<{ count: number }, []>(
        'SELECT COUNT(*) AS count FROM marketplace_catalog_display_audit'
      )
      .get()?.count
  ).toBe(1)
})
test('rejects unverified administrators, wrong confirmations and package identity fields for display edits', async () => {
  expect((await saveDisplay()).status).toBe(403)
  await post('admin/users/reauthenticate', { currentPassword: password })
  expect((await saveDisplay({}, { cookie: '' })).status).toBe(401)
  expect((await saveDisplay({}, { origin: 'https://hostile.example' })).status).toBe(403)
  expect((await saveDisplay({ confirmation: 'wrong' })).status).toBe(400)
  expect((await saveDisplay({ manifestUrl: 'https://hostile.example/plugin' })).status).toBe(400)
  expect((await saveDisplay({ publisherId: 'attacker' })).status).toBe(400)
  expect(
    (await saveDisplay({ pluginId: 'does.not.exist', confirmation: 'does.not.exist@1.0.0#stable' }))
      .status
  ).toBe(409)
  expect((await list()).logs).toHaveLength(0)
})
test('validates display fields and treats HTML as plain text', async () => {
  await post('admin/users/reauthenticate', { currentPassword: password })
  for (const values of [
    { name: '' },
    { name: 'x'.repeat(81) },
    { summary: '' },
    { summary: 'x'.repeat(301) },
    { categories: [] },
    { categories: ['design', 'design'] },
    { categories: ['x<script>'] },
    { categories: Array.from({ length: 17 }, (_, i) => 'category' + i) }
  ])
    expect((await saveDisplay(values)).status).toBe(400)
  expect(
    (await saveDisplay({ name: '<b>测试名称</b>', summary: '<img src=x onerror=alert(1)> 内容' }))
      .status
  ).toBe(200)
  expect((await list()).plugins[0]?.name).toBe('<b>测试名称</b>')
})
test('display revision rejects concurrent lost updates, persists on reopen and keeps failure atomic', async () => {
  await post('admin/users/reauthenticate', { currentPassword: password })
  const head = (await list()).head
  const results = await Promise.all([
    saveDisplay({ expectedHead: head, expectedDisplayRevision: 0 }),
    saveDisplay({ expectedHead: head, expectedDisplayRevision: 0, name: '并发名称' })
  ])
  expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409])
  expect((await list()).plugins[0]?.displayRevision).toBe(1)
  expect((await saveDisplay({ expectedDisplayRevision: 0 })).status).toBe(409)
  const old = database
    .query<{ value: string }, []>('SELECT valueJson AS value FROM marketplace_catalog_display')
    .get()?.value
  database.exec(
    "CREATE TRIGGER fail_display_audit BEFORE INSERT ON marketplace_catalog_display_audit BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END;"
  )
  expect((await saveDisplay({ name: '应当回滚' })).status).toBe(503)
  expect(
    database
      .query<{ value: string }, []>('SELECT valueJson AS value FROM marketplace_catalog_display')
      .get()?.value
  ).toBe(old)
  database.close()
  database = new Database(databasePath)
  migrateAccountControls(database)
  expect(catalogDisplayEntries(database)[0]?.revision).toBe(1)
  expect(
    database
      .query<{ count: number }, []>(
        'SELECT COUNT(*) AS count FROM marketplace_catalog_display_audit'
      )
      .get()?.count
  ).toBe(1)
})
