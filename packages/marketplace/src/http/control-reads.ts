import {
  MARKETPLACE_CONTROL_SCHEMA_VERSION,
  parseMarketplaceControlDetail,
  parseMarketplaceControlAuditEvent,
  parseMarketplaceControlListQuery,
  parseMarketplaceControlPublisherKey,
  parseMarketplaceControlRelease,
  parseMarketplaceControlSubmission,
  parseMarketplaceControlSubmissionSummary
} from '#marketplace/control-contract'
import type { CreateMarketplaceHttpAppOptions } from '#marketplace/http/contracts'
import type { HttpPagination } from '#marketplace/http/pagination'
import {
  rejectQuery,
  releaseCoordinateFilters,
  submissionStatusFilter,
  statusQuery,
  enumQueryFilter,
  positivePathSequence
} from '#marketplace/http/parameters'
import { privateJSON, HttpError, channel } from '#marketplace/http/responses'
import { submissionRevisionResponse } from '#marketplace/http/submission-revision'
import type { MarketplaceOperatorOperation } from '#marketplace/operator-authorization'
import { parseMarketplaceSubmissionPresentation } from '#marketplace/presentation'
import {
  MARKETPLACE_AUDIT_ACTIONS,
  MARKETPLACE_OWNERSHIP_STATUSES,
  MARKETPLACE_PUBLISHER_KEY_STATUSES,
  MARKETPLACE_PUBLISHER_STATUSES,
  MARKETPLACE_RELEASE_CHANNELS,
  MARKETPLACE_SUBMISSION_STATUSES,
  parseMarketplaceOwnership,
  parseMarketplacePublication,
  parseMarketplacePublisher,
  parseMarketplaceReleaseCoordinate
} from '#marketplace/types'
import type { Context, Hono } from 'hono'

type ControlReadScope = 'admin' | 'operator'
type AuthorizeControlRead = (
  context: Context,
  operation: MarketplaceOperatorOperation
) => Promise<{ actor: string }>

export function registerControlReads(
  app: Hono,
  options: CreateMarketplaceHttpAppOptions,
  { paginated, publisherAuditPage }: HttpPagination,
  scope: ControlReadScope,
  authorize: AuthorizeControlRead
): void {
  const prefix = scope === 'operator' ? '/admin/operator' : '/admin'
  const title = scope === 'operator' ? 'Operator' : 'Admin'

  app.get(`${prefix}/publishers`, async (context) => {
    const principal = await authorize(context, 'operator.publishers.read')
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['created'],
      defaultSort: 'created',
      filters: { status: statusQuery(MARKETPLACE_PUBLISHER_STATUSES) }
    })
    return paginated(
      context,
      'publishers',
      `${scope}:${principal.actor}`,
      query,
      parseMarketplacePublisher,
      (page) =>
        options.service.control.publishers({
          ...page,
          ...(query.filters.status
            ? {
                status: enumQueryFilter(
                  query.filters.status,
                  MARKETPLACE_PUBLISHER_STATUSES,
                  'publisher status filter'
                )
              }
            : {})
        })
    )
  })

  app.get(`${prefix}/publishers/:publisherId`, async (context) => {
    await authorize(context, 'operator.publisher.read')
    rejectQuery(context, `${title} publisher detail`)
    const publisher = await options.service.control.publisher(context.req.param('publisherId'))
    if (!publisher) throw new HttpError(404, 'Marketplace publisher was not found')
    return privateJSON(parseMarketplacePublisher(publisher))
  })

  app.get(`${prefix}/publishers/:publisherId/audit`, async (context) => {
    await authorize(context, 'operator.audit.read')
    const publisherId = context.req.param('publisherId')
    if (!(await options.service.control.publisher(publisherId))) {
      throw new HttpError(404, 'Marketplace publisher was not found')
    }
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['sequence'],
      defaultSort: 'sequence',
      filters: { action: statusQuery(MARKETPLACE_AUDIT_ACTIONS) }
    })
    return publisherAuditPage(context, publisherId, query)
  })

  app.get(
    `${prefix}/publishers/:publisherId/submissions/:submissionId/presentation`,
    async (context) => {
      await authorize(context, 'operator.submission.presentation.read')
      rejectQuery(context, `${title} submission presentation`)
      const presentation = await options.service.submissionPresentation(
        context.req.param('submissionId'),
        context.req.param('publisherId')
      )
      if (!presentation) throw new HttpError(404, 'Marketplace submission was not found')
      return privateJSON(parseMarketplaceSubmissionPresentation(presentation))
    }
  )

  app.get(
    `${prefix}/publishers/:publisherId/submissions/:submissionId/revision-diff/:fromRevision/:toRevision`,
    async (context) => {
      await authorize(context, 'operator.submission.revision-diff.read')
      rejectQuery(context, `${title} submission revision diff`)
      return submissionRevisionResponse(
        context,
        options.service,
        context.req.param('submissionId'),
        context.req.param('publisherId')
      )
    }
  )

  app.get(`${prefix}/publisher-keys`, async (context) => {
    const principal = await authorize(context, 'operator.publisher-keys.read')
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['created'],
      defaultSort: 'created',
      filters: {
        status: statusQuery(MARKETPLACE_PUBLISHER_KEY_STATUSES),
        publisherId: { kind: 'identity' }
      }
    })
    return paginated(
      context,
      'publisher-keys',
      `${scope}:${principal.actor}`,
      query,
      parseMarketplaceControlPublisherKey,
      (page) =>
        options.service.control.publisherKeys({
          ...page,
          ...(query.filters.status
            ? {
                status: enumQueryFilter(
                  query.filters.status,
                  MARKETPLACE_PUBLISHER_KEY_STATUSES,
                  'publisher key status filter'
                )
              }
            : {}),
          ...(query.filters.publisherId ? { publisherId: query.filters.publisherId } : {})
        })
    )
  })

  app.get(`${prefix}/publisher-keys/:keyId`, async (context) => {
    await authorize(context, 'operator.publisher-key.read')
    rejectQuery(context, `${title} publisher key detail`)
    const key = await options.service.control.publisherKey(context.req.param('keyId'))
    if (!key) throw new HttpError(404, 'Marketplace publisher key was not found')
    return privateJSON(parseMarketplaceControlPublisherKey(key))
  })

  app.get(`${prefix}/ownerships`, async (context) => {
    const principal = await authorize(context, 'operator.ownerships.read')
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['created'],
      defaultSort: 'created',
      filters: {
        status: statusQuery(MARKETPLACE_OWNERSHIP_STATUSES),
        publisherId: { kind: 'identity' }
      }
    })
    return paginated(
      context,
      'ownerships',
      `${scope}:${principal.actor}`,
      query,
      parseMarketplaceOwnership,
      (page) =>
        options.service.control.ownerships({
          ...page,
          ...(query.filters.status
            ? {
                status: enumQueryFilter(
                  query.filters.status,
                  MARKETPLACE_OWNERSHIP_STATUSES,
                  'ownership status filter'
                )
              }
            : {}),
          ...(query.filters.publisherId ? { publisherId: query.filters.publisherId } : {})
        })
    )
  })

  app.get(`${prefix}/ownerships/:pluginId`, async (context) => {
    await authorize(context, 'operator.ownership.read')
    rejectQuery(context, `${title} ownership detail`)
    const ownership = await options.service.control.ownership(context.req.param('pluginId'))
    if (!ownership) throw new HttpError(404, 'Marketplace ownership was not found')
    return privateJSON(parseMarketplaceOwnership(ownership))
  })

  app.get(`${prefix}/submissions`, async (context) => {
    const principal = await authorize(context, 'operator.submissions.read')
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['created'],
      defaultSort: 'created',
      filters: {
        status: statusQuery(MARKETPLACE_SUBMISSION_STATUSES),
        publisherId: { kind: 'identity' },
        channel: statusQuery(MARKETPLACE_RELEASE_CHANNELS),
        pluginId: { kind: 'identity' }
      }
    })
    return paginated(
      context,
      'submissions',
      `${scope}:${principal.actor}`,
      query,
      parseMarketplaceControlSubmissionSummary,
      (page) =>
        options.service.control.submissions({
          ...page,
          ...submissionStatusFilter(query.filters.status),
          ...(query.filters.publisherId ? { publisherId: query.filters.publisherId } : {}),
          ...releaseCoordinateFilters(query.filters, 'submission')
        })
    )
  })

  app.get(`${prefix}/submissions/:submissionId`, async (context) => {
    await authorize(context, 'operator.submission.read')
    rejectQuery(context, `${title} submission detail`)
    const submission = await options.service.control.submission(context.req.param('submissionId'))
    if (!submission) throw new HttpError(404, 'Marketplace submission was not found')
    return privateJSON(parseMarketplaceControlSubmission(submission))
  })

  app.get(`${prefix}/releases`, async (context) => {
    const principal = await authorize(context, 'operator.releases.read')
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['published'],
      defaultSort: 'published',
      filters: {
        publisherId: { kind: 'identity' },
        channel: statusQuery(MARKETPLACE_RELEASE_CHANNELS),
        pluginId: { kind: 'identity' }
      }
    })
    return paginated(
      context,
      'releases',
      `${scope}:${principal.actor}`,
      query,
      parseMarketplaceControlRelease,
      (page) =>
        options.service.control.releases({
          ...page,
          ...(query.filters.publisherId ? { publisherId: query.filters.publisherId } : {}),
          ...releaseCoordinateFilters(query.filters, 'release')
        })
    )
  })

  app.get(`${prefix}/releases/:channel/:pluginId/:version`, async (context) => {
    await authorize(context, 'operator.release.read')
    rejectQuery(context, `${title} release detail`)
    const release = await options.service.control.release(
      parseMarketplaceReleaseCoordinate({
        channel: channel(context.req.param('channel')),
        pluginId: context.req.param('pluginId'),
        version: context.req.param('version')
      })
    )
    if (!release) throw new HttpError(404, 'Marketplace release was not found')
    return privateJSON(parseMarketplaceControlRelease(release))
  })

  app.get(`${prefix}/publications/:sequence`, async (context) => {
    await authorize(context, 'operator.publication.read')
    rejectQuery(context, `${title} publication detail`)
    const publication = await options.service.control.publication(
      positivePathSequence(context.req.param('sequence'), 'publication sequence')
    )
    if (!publication) throw new HttpError(404, 'Marketplace publication was not found')
    return privateJSON(parseMarketplacePublication(publication))
  })

  app.get(`${prefix}/audit`, async (context) => {
    const principal = await authorize(context, 'operator.audit.read')
    const query = parseMarketplaceControlListQuery(new URL(context.req.url).search, {
      sorts: ['sequence'],
      defaultSort: 'sequence',
      filters: {
        action: statusQuery(MARKETPLACE_AUDIT_ACTIONS),
        actor: { kind: 'text', maxBytes: 256 }
      }
    })
    return paginated(
      context,
      'audit',
      `${scope}:${principal.actor}`,
      query,
      parseMarketplaceControlAuditEvent,
      (page) =>
        options.service.control.audit({
          ...page,
          ...(query.filters.action
            ? {
                action: enumQueryFilter(
                  query.filters.action,
                  MARKETPLACE_AUDIT_ACTIONS,
                  'audit action filter'
                )
              }
            : {}),
          ...(query.filters.actor ? { actor: query.filters.actor } : {})
        })
    )
  })

  app.get(`${prefix}/audit/:sequence`, async (context) => {
    await authorize(context, 'operator.audit-event.read')
    rejectQuery(context, `${title} audit event detail`)
    const event = await options.service.control.auditEvent(
      positivePathSequence(context.req.param('sequence'), 'audit sequence')
    )
    if (!event) throw new HttpError(404, 'Marketplace audit event was not found')
    return privateJSON(
      parseMarketplaceControlDetail(
        { schemaVersion: MARKETPLACE_CONTROL_SCHEMA_VERSION, item: event },
        parseMarketplaceControlAuditEvent
      )
    )
  })
}
