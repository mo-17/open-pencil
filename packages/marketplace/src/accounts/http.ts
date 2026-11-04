import type { Database } from 'bun:sqlite'

import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'

import type { MarketplaceService } from '../service'
import { catalogDisplayEntries } from './admin/display'
import { createAccountAdminRoutes } from './admin/http'
import type { createSMTPSettingsService } from './admin/settings'
import { completeAccountLink } from './database'
import {
  accountJSON,
  accountOperationResponse,
  prepareAccountRequest,
  restrictedAccountResponse
} from './request'
import { ACCOUNT_API_PATH, type createMarketplaceAccounts } from './service'
import { accountIsActive, emailIsRestricted, revokeAccountAccess } from './status'

export function createMarketplaceAccountApp(options: {
  auth: ReturnType<typeof createMarketplaceAccounts>
  database: Database
  publicURL: string
  mailReady: () => boolean
  smtp?: ReturnType<typeof createSMTPSettingsService>
  marketplace?: MarketplaceService
}) {
  const app = new Hono()
  const origin = new URL(options.publicURL).origin
  app.use(
    '*',
    bodyLimit({ maxSize: 8192, onError: () => accountJSON({ message: '请求过大。' }, 413) })
  )
  app.onError(() => accountJSON({ message: '账号服务暂时不可用，请稍后重试。' }, 503))
  app.get(`${ACCOUNT_API_PATH}/health`, () =>
    accountJSON({ ready: true, mailReady: options.mailReady() })
  )
  app.get(`${ACCOUNT_API_PATH}/catalog-display`, () =>
    accountJSON({ schemaVersion: 1, entries: catalogDisplayEntries(options.database) })
  )
  app.get(`${ACCOUNT_API_PATH}/session`, async (context) => {
    const session = await options.auth.api.getSession({ headers: context.req.raw.headers })
    const user = session?.user
    const administrator =
      user &&
      options.database
        .query<{ userId: string }, [string]>(
          'SELECT userId FROM marketplace_account_administrators WHERE userId = ?'
        )
        .get(user.id)
    return accountJSON({
      user:
        user?.emailVerified && accountIsActive(options.database, user.id)
          ? {
              name: user.name,
              email: user.email,
              emailVerified: true,
              administrator: Boolean(administrator)
            }
          : null
    })
  })
  if (options.smtp)
    app.route(
      `${ACCOUNT_API_PATH}/admin`,
      createAccountAdminRoutes({
        database: options.database,
        auth: options.auth,
        origin,
        smtp: options.smtp,
        marketplace: options.marketplace
      })
    )
  app.post(`${ACCOUNT_API_PATH}/:operation`, async (context) => {
    const prepared = await prepareAccountRequest(context.req.raw, context.req.param('operation'), {
      ...options,
      origin
    })
    if (prepared instanceof Response) return prepared
    const result = await options.auth.handler(prepared.request)
    if (prepared.subjectEmail && emailIsRestricted(options.database, prepared.subjectEmail)) {
      const user = options.database
        .query<{ id: string; email: string }, [string]>(
          'SELECT id, email FROM user WHERE email = ? COLLATE NOCASE'
        )
        .get(prepared.subjectEmail)
      if (user)
        options.database.transaction(() =>
          revokeAccountAccess(options.database, user.id, user.email)
        )()
      return restrictedAccountResponse(prepared.operation)
    }
    if (result.ok && prepared.redeemedLinkDigest)
      completeAccountLink(options.database, prepared.redeemedLinkDigest)
    return accountOperationResponse(result, prepared.operation)
  })
  app.notFound(() => accountJSON({ message: 'Not found' }, 404))
  return app
}
