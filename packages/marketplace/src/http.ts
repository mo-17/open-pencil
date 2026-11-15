import { Hono } from 'hono'

import { MarketplaceControlStaleCursorError } from './control-contract'
import { registerLegacyAdminRoutes } from './http/admin/read'
import { registerLegacyAdminMutations } from './http/admin/write'
import { authenticateAdmin, authenticateOperator } from './http/auth'
import type { CreateMarketplaceHttpAppOptions } from './http/contracts'
import { registerControlReads } from './http/control-reads'
import { registerOperatorRoutes } from './http/operator/read'
import { registerOperatorMutations } from './http/operator/write'
import { createHttpPagination } from './http/pagination'
import { registerPublicRoutes } from './http/public'
import { registerPublisherRoutes } from './http/publisher/read'
import { registerPublisherMutations } from './http/publisher/write'
import { HttpError } from './http/responses'
import { MarketplaceImpactAuthorityError } from './impact'
import {
  MarketplacePublisherMutationCapacityError,
  MarketplacePublisherMutationConflictError
} from './publisher/idempotency'
export {
  type MarketplaceHttpAdminOptions,
  type CreateMarketplaceHttpAppOptions
} from './http/contracts'

export function createMarketplaceHttpApp(options: CreateMarketplaceHttpAppOptions): Hono {
  const app = new Hono()
  const now = options.now ?? Date.now
  const pagination = createHttpPagination(options)

  app.onError((error, context) => {
    let status: HttpError['status'] = 500
    if (error instanceof HttpError) status = error.status
    else if (error instanceof MarketplacePublisherMutationConflictError) status = 409
    else if (error instanceof MarketplacePublisherMutationCapacityError) status = 503
    else if (error instanceof MarketplaceControlStaleCursorError) status = 409
    else if (error instanceof MarketplaceImpactAuthorityError) status = 409
    else if (/already|cannot|changed|conflict/i.test(error.message)) status = 409
    else if (error instanceof TypeError) status = 400
    return context.json(
      { error: status === 500 ? 'Internal marketplace server error' : error.message },
      status
    )
  })

  app.use('/v1/publishers/*', async (context, next) => {
    context.header('cache-control', 'no-store')
    await next()
  })
  app.use('/v1/submissions/*', async (context, next) => {
    context.header('cache-control', 'no-store')
    await next()
  })
  app.use('/v1/submissions', async (context, next) => {
    context.header('cache-control', 'no-store')
    await next()
  })
  app.use('/v1/ownerships', async (context, next) => {
    context.header('cache-control', 'no-store')
    await next()
  })
  app.use('/v1/publisher-keys', async (context, next) => {
    context.header('cache-control', 'no-store')
    await next()
  })
  app.use('/admin/*', async (context, next) => {
    context.header('cache-control', 'no-store')
    await next()
  })

  registerPublicRoutes(app, options)
  registerPublisherRoutes(app, options, pagination.paginated)
  registerPublisherMutations(app, options)
  registerOperatorRoutes(app, options, now, pagination.paginatedValue)
  registerControlReads(app, options, pagination, 'operator', (context, operation) =>
    authenticateOperator(context, options, now, operation)
  )
  registerLegacyAdminRoutes(app, options, now, pagination.paginated)
  registerControlReads(app, options, pagination, 'admin', (context) =>
    authenticateAdmin(context, options.admin, now, options.service.nonces)
  )
  registerOperatorMutations(app, options, now)
  registerLegacyAdminMutations(app, options, now)
  return app
}
