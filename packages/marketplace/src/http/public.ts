import { suspendedMarketplaceReleaseKeys } from '#marketplace/moderation'
import type { Hono } from 'hono'

import type { CreateMarketplaceHttpAppOptions } from './contracts'
import { publicAuditPageQuery } from './parameters'
import { artifactResponse, channel, HttpError } from './responses'

export function registerPublicRoutes(app: Hono, options: CreateMarketplaceHttpAppOptions): void {
  app.get('/health', (context) => context.json({ ok: true, service: 'openpencil-marketplace' }))

  app.get('/v1/snapshot', async () =>
    artifactResponse(await options.service.latestSnapshotArtifact(), false)
  )

  app.get('/v1/catalogs/:channel', async (context) =>
    artifactResponse(
      await options.service.latestCatalog(channel(context.req.param('channel'))),
      false
    )
  )

  app.get('/v1/runtime-index', async () =>
    artifactResponse(await options.service.latestRuntimeIndex(), false)
  )

  app.get('/v1/artifacts/:digest', async (context) => {
    const artifact = await options.service.publicArtifact(context.req.param('digest'))
    if (!artifact) {
      context.header('cache-control', 'no-store')
      throw new HttpError(404, 'Marketplace artifact was not found')
    }
    return artifactResponse(artifact)
  })

  app.get('/v1/plugins', async (context) => {
    context.header('cache-control', 'no-store')
    const view = context.req.query('view')
    if (view !== undefined) {
      if (view !== 'availability') throw new TypeError('Unknown public plugin view')
      const state = await options.service.snapshot()
      const suspended = suspendedMarketplaceReleaseKeys(state)
      return context.json({
        schemaVersion: 1,
        unavailable: state.releases
          .filter(
            (release) =>
              release.yankedAt !== null ||
              suspended.has(
                `${release.coordinate.pluginId}@${release.coordinate.version}#${release.coordinate.channel}`
              )
          )
          .map((release) => release.coordinate)
      })
    }

    const limitValue = context.req.query('limit')
    const limit = limitValue === undefined ? undefined : Number(limitValue)
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit <= 0 || limit > 100)) {
      throw new TypeError('Plugin search limit must be between 1 and 100')
    }
    const channelValue = context.req.query('channel')
    return context.json(
      await options.service.search({
        ...(context.req.query('q') ? { query: context.req.query('q') } : {}),
        ...(context.req.query('category') ? { category: context.req.query('category') } : {}),
        ...(channelValue ? { channel: channel(channelValue) } : {}),
        ...(limit === undefined ? {} : { limit })
      })
    )
  })

  app.get('/v1/plugins/:pluginId', async (context) => {
    context.header('cache-control', 'no-store')
    const pluginId = context.req.param('pluginId')
    const listing = await options.service.listing(pluginId)
    if (!listing) throw new HttpError(404, 'Marketplace plugin was not found')
    return context.json(listing)
  })

  app.get('/v1/audit', async (context) => {
    const page = await options.service.publicAuditPage(publicAuditPageQuery(context))
    context.header('cache-control', 'no-store')
    return context.json({
      events: page.events.map((event) => ({
        sequence: event.sequence,
        time: event.time,
        actor: event.actor,
        action: event.action,
        subject: event.subject,
        payloadDigest: event.payloadDigest,
        ...(event.contextDigest === undefined ? {} : { contextDigest: event.contextDigest }),
        previousHash: event.previousHash,
        eventHash: event.eventHash
      })),
      head: page.head,
      ...(page.nextAfter === null ? {} : { nextAfter: page.nextAfter })
    })
  })
}
