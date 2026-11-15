import {
  parseMarketplaceControlListQuery,
  parseMarketplaceControlPublisherKey,
  parseMarketplaceControlRelease,
  parseMarketplaceControlSubmission,
  parseMarketplaceControlSubmissionSummary
} from '#marketplace/control-contract'
import { authenticate } from '#marketplace/http/auth'
import type { CreateMarketplaceHttpAppOptions } from '#marketplace/http/contracts'
import type { HttpPagination } from '#marketplace/http/pagination'
import { statusQuery, enumQueryFilter } from '#marketplace/http/parameters'
import { HttpError, privateJSON } from '#marketplace/http/responses'
import {
  MARKETPLACE_OWNERSHIP_STATUSES,
  MARKETPLACE_PUBLISHER_KEY_STATUSES,
  MARKETPLACE_RELEASE_CHANNELS,
  MARKETPLACE_SUBMISSION_STATUSES,
  parseMarketplaceOwnership,
  parseMarketplacePublisher
} from '#marketplace/types'
import type { Hono } from 'hono'

export function registerPublisherRoutes(
  app: Hono,
  options: CreateMarketplaceHttpAppOptions,
  paginated: HttpPagination['paginated']
): void {
  app.get('/v1/publishers/me', async (context) => {
    const authenticated = await authenticate(context, new Uint8Array(), options)
    if (new URL(context.req.url).search !== '') {
      throw new TypeError('Publisher profile does not accept query fields')
    }
    const publisher = await options.service.control.publisher(authenticated.publisherId)
    if (!publisher) throw new HttpError(404, 'Marketplace publisher was not found')
    return privateJSON(parseMarketplacePublisher(publisher))
  })

  app.get('/v1/publishers/me/keys', async (context) => {
    const authenticated = await authenticate(context, new Uint8Array(), options)
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['created'],
      defaultSort: 'created',
      filters: { status: statusQuery(MARKETPLACE_PUBLISHER_KEY_STATUSES) }
    })
    return paginated(
      context,
      'publisher-keys',
      `publisher:${authenticated.publisherId}`,
      query,
      parseMarketplaceControlPublisherKey,
      (page) =>
        options.service.control.publisherKeys({
          ...page,
          publisherId: authenticated.publisherId,
          ...(query.filters.status
            ? {
                status: enumQueryFilter(
                  query.filters.status,
                  MARKETPLACE_PUBLISHER_KEY_STATUSES,
                  'publisher key status filter'
                )
              }
            : {})
        })
    )
  })

  app.get('/v1/publishers/me/ownerships', async (context) => {
    const authenticated = await authenticate(context, new Uint8Array(), options)
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['created'],
      defaultSort: 'created',
      filters: { status: statusQuery(MARKETPLACE_OWNERSHIP_STATUSES) }
    })
    return paginated(
      context,
      'ownerships',
      `publisher:${authenticated.publisherId}`,
      query,
      parseMarketplaceOwnership,
      (page) =>
        options.service.control.ownerships({
          ...page,
          publisherId: authenticated.publisherId,
          ...(query.filters.status
            ? {
                status: enumQueryFilter(
                  query.filters.status,
                  MARKETPLACE_OWNERSHIP_STATUSES,
                  'ownership status filter'
                )
              }
            : {})
        })
    )
  })

  app.get('/v1/publishers/me/submissions', async (context) => {
    const authenticated = await authenticate(context, new Uint8Array(), options)
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['created'],
      defaultSort: 'created',
      filters: {
        status: statusQuery(MARKETPLACE_SUBMISSION_STATUSES),
        channel: statusQuery(MARKETPLACE_RELEASE_CHANNELS),
        pluginId: { kind: 'identity' }
      }
    })
    return paginated(
      context,
      'submissions',
      `publisher:${authenticated.publisherId}`,
      query,
      parseMarketplaceControlSubmissionSummary,
      (page) =>
        options.service.control.submissions({
          ...page,
          publisherId: authenticated.publisherId,
          ...(query.filters.status
            ? {
                status: enumQueryFilter(
                  query.filters.status,
                  MARKETPLACE_SUBMISSION_STATUSES,
                  'submission status filter'
                )
              }
            : {}),
          ...(query.filters.channel
            ? {
                channel: enumQueryFilter(
                  query.filters.channel,
                  MARKETPLACE_RELEASE_CHANNELS,
                  'submission channel filter'
                )
              }
            : {}),
          ...(query.filters.pluginId ? { pluginId: query.filters.pluginId } : {})
        })
    )
  })

  app.get('/v1/publishers/me/submissions/:submissionId', async (context) => {
    const authenticated = await authenticate(context, new Uint8Array(), options)
    if (new URL(context.req.url).search !== '') {
      throw new TypeError('Submission detail does not accept query fields')
    }
    const submission = await options.service.control.submission(
      context.req.param('submissionId'),
      authenticated.publisherId
    )
    if (!submission) throw new HttpError(404, 'Marketplace submission was not found')
    return privateJSON(parseMarketplaceControlSubmission(submission))
  })

  app.get('/v1/publishers/me/releases', async (context) => {
    const authenticated = await authenticate(context, new Uint8Array(), options)
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['published'],
      defaultSort: 'published',
      filters: {
        channel: statusQuery(MARKETPLACE_RELEASE_CHANNELS),
        pluginId: { kind: 'identity' }
      }
    })
    return paginated(
      context,
      'releases',
      `publisher:${authenticated.publisherId}`,
      query,
      parseMarketplaceControlRelease,
      (page) =>
        options.service.control.releases({
          ...page,
          publisherId: authenticated.publisherId,
          ...(query.filters.channel
            ? {
                channel: enumQueryFilter(
                  query.filters.channel,
                  MARKETPLACE_RELEASE_CHANNELS,
                  'release channel filter'
                )
              }
            : {}),
          ...(query.filters.pluginId ? { pluginId: query.filters.pluginId } : {})
        })
    )
  })
}
