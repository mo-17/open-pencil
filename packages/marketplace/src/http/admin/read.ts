import {
  parseMarketplaceControlListQuery,
  parseMarketplaceControlSummary
} from '#marketplace/control-contract'
import { authenticateAdmin } from '#marketplace/http/auth'
import type { CreateMarketplaceHttpAppOptions } from '#marketplace/http/contracts'
import type { HttpPagination } from '#marketplace/http/pagination'
import { privateJSON } from '#marketplace/http/responses'
import { parseMarketplacePublication } from '#marketplace/types'
import type { Hono } from 'hono'

export function registerLegacyAdminRoutes(
  app: Hono,
  options: CreateMarketplaceHttpAppOptions,
  now: () => number,
  paginated: HttpPagination['paginated']
): void {
  app.get('/admin/summary', async (context) => {
    await authenticateAdmin(context, options.admin, now, options.service.nonces)
    if (new URL(context.req.url).search !== '') {
      throw new TypeError('Admin summary does not accept query fields')
    }
    return privateJSON(parseMarketplaceControlSummary(await options.service.control.summary()))
  })

  app.get('/admin/publications', async (context) => {
    const principal = await authenticateAdmin(context, options.admin, now, options.service.nonces)
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['sequence'],
      defaultSort: 'sequence'
    })
    return paginated(
      context,
      'publications',
      `admin:${principal.actor}`,
      query,
      parseMarketplacePublication,
      (page) => options.service.control.publications(page)
    )
  })
}
