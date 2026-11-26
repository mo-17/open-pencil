const ACCOUNT_SERVER_RESTART_DELAY_MS = 5_000

import { Database } from 'bun:sqlite'
import { chmod, readFile } from 'node:fs/promises'
import { isAbsolute, dirname, join } from 'node:path'

import { getMigrations } from 'better-auth/db/migration'
import * as v from 'valibot'

import { importEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'

import { createFileMarketplaceArtifactStore } from '../artifacts'
import { createMarketplaceService } from '../service'
import { createSqliteMarketplaceRepository } from '../sqlite-repository'
import { bootstrapAccountAdministrator } from './admin/bootstrap'
import { createSMTPSettingsService } from './admin/settings'
import { assertAccountDatabase, migrateAccountControls } from './database'
import { createMarketplaceAccountApp } from './http'
import { accountConfigSchema, accountMarketplaceConfigSchema, registrationSchema } from './schema'
import { createMarketplaceAccounts } from './service'

let startupStage = 'configuration'

async function main(): Promise<void> {
  const [command, configPath] = process.argv.slice(2)
  if (!['migrate', 'bootstrap-admin', 'serve'].includes(command) || !configPath) {
    throw new Error(
      'Usage: accounts.js migrate|bootstrap-admin|serve /absolute/private/config.json'
    )
  }
  const config = v.parse(
    v.pipe(v.string(), v.parseJson(), accountConfigSchema),
    await readFile(configPath, 'utf8')
  )
  const secret = process.env[config.secretEnvironment]
  if (!secret || secret.length < 32 || !isAbsolute(config.databasePath)) {
    throw new Error('Private account secret or absolute database path unavailable.')
  }
  startupStage = 'identity-database'
  const database = new Database(config.databasePath, {
    create: command === 'migrate',
    strict: true
  })
  await chmod(config.databasePath, 0o600)
  database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  const auth = createMarketplaceAccounts({ database, publicURL: config.publicURL, secret })
  if (command === 'migrate') {
    await (await getMigrations(auth.options)).runMigrations()
    migrateAccountControls(database)
    database.close()
    console.debug('Marketplace account database migrated.')
    return
  }
  assertAccountDatabase(database)
  if (command === 'bootstrap-admin') {
    const input = await Bun.stdin.text()
    if (input.length > 8192) throw new Error('Administrator input is too large.')
    const identity = v.parse(v.pipe(v.string(), v.parseJson(), registrationSchema), input)
    await bootstrapAccountAdministrator(database, auth, identity)
    database.close()
    console.debug(
      'Initial administrator created. Sign in and configure SMTP in /marketplace/admin/.'
    )
    return
  }
  const smtp = createSMTPSettingsService({ database, secret })
  let marketConfig = config.marketplace
  startupStage = 'marketplace-configuration'
  if (!marketConfig) {
    try {
      marketConfig = v.parse(
        v.pipe(v.string(), v.parseJson(), accountMarketplaceConfigSchema),
        await readFile(join(dirname(configPath), 'marketplace.json'), 'utf8')
      )
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
  }

  if (
    marketConfig &&
    [marketConfig.databasePath, marketConfig.artifactsPath, marketConfig.rootPublicKeyPath].some(
      (path) => !isAbsolute(path)
    )
  )
    throw new Error('Marketplace paths must be absolute')
  startupStage = 'marketplace-repository'
  const repository = marketConfig
    ? createSqliteMarketplaceRepository({ path: marketConfig.databasePath })
    : null
  startupStage = 'marketplace-trust'
  const marketplace =
    repository && marketConfig
      ? createMarketplaceService({
          repository,
          artifacts: createFileMarketplaceArtifactStore(marketConfig.artifactsPath),
          marketplaceId: marketConfig.marketplaceId,
          publicBaseUrl: marketConfig.publicBaseUrl,
          root: {
            keyId: marketConfig.rootKeyId,
            publicKey: await importEd25519PublicKeyPem(
              await readFile(marketConfig.rootPublicKeyPath, 'utf8')
            )
          }
        })
      : undefined
  const app = createMarketplaceAccountApp({
    auth,
    database,
    publicURL: config.publicURL,
    mailReady: () => smtp.ready(),
    smtp,
    marketplace
  })
  let pending: Promise<void> | null = null
  const timer = setInterval(() => {
    if (pending) return
    pending = smtp
      .deliverQueued()
      .catch(() => {
        console.error('Account mail worker unavailable.')
      })
      .finally(() => {
        pending = null
      })
  }, ACCOUNT_SERVER_RESTART_DELAY_MS)
  startupStage = 'listener'
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: config.port,
    fetch(request, server) {
      const peer = server.requestIP(request)?.address
      if (peer !== '127.0.0.1' && peer !== '::1') return new Response(null, { status: 403 })
      return app.fetch(request)
    }
  })
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    clearInterval(timer)
    await server.stop(true)
    await pending
    await repository?.close()
    database.close()
  }
  process.once('SIGTERM', () => {
    void stop()
  })
  process.once('SIGINT', () => {
    void stop()
  })
  console.debug(
    'Marketplace account service listening on loopback. SMTP may be configured in the administrator panel.'
  )
}

if (import.meta.main)
  void main().catch((error: unknown) => {
    const code =
      error instanceof Error &&
      'code' in error &&
      typeof error.code === 'string' &&
      ['EROFS', 'EACCES', 'EPERM', 'ENOENT', 'SQLITE_READONLY'].includes(error.code)
        ? error.code
        : 'unavailable'
    console.error(
      `Marketplace account startup failed: stage=${startupStage}; code=${code}. Check private configuration or service permissions.`
    )
    process.exitCode = 1
  })
