import {
  toMarketplaceControlPublisherKey,
  toMarketplaceControlRelease,
  toMarketplaceControlSubmissionSummary
} from '#marketplace/control-contract'
import { authenticateAdmin } from '#marketplace/http/auth'
import { boundedJSON, exactRecord, stringValue } from '#marketplace/http/body'
import {
  type CreateMarketplaceHttpAppOptions,
  PUBLISHER_STATUSES,
  PUBLISHER_KEY_STATUSES,
  OWNERSHIP_STATUSES,
  SUBMISSION_STATUSES
} from '#marketplace/http/contracts'
import {
  impactRequest,
  statusValue,
  mutationContext,
  authorityDigest
} from '#marketplace/http/parameters'
import { privateJSON, channel, HttpError } from '#marketplace/http/responses'
import { parseMarketplaceImpactPreview } from '#marketplace/impact'
import { parseMarketplaceOwnership, parseMarketplacePublisher } from '#marketplace/types'
import type { Hono } from 'hono'

export function registerLegacyAdminMutations(
  app: Hono,
  options: CreateMarketplaceHttpAppOptions,
  now: () => number
): void {
  app.post('/admin/impact-preview', async (context) => {
    await authenticateAdmin(context, options.admin, now, options.service.nonces)
    const body = await boundedJSON(context)
    return privateJSON(
      parseMarketplaceImpactPreview(await options.service.previewImpact(impactRequest(body.value)))
    )
  })

  app.post('/admin/publishers/:publisherId/status', async (context) => {
    const principal = await authenticateAdmin(context, options.admin, now, options.service.nonces)
    const body = exactRecord(
      (await boundedJSON(context)).value,
      'publisher status',
      ['status', 'reason', 'authorityDigest'],
      ['status', 'authorityDigest']
    )
    return privateJSON(
      parseMarketplacePublisher(
        await options.service.transitionPublisher(
          context.req.param('publisherId'),
          statusValue(body.status, PUBLISHER_STATUSES, 'publisher status'),
          mutationContext(body, principal.actor),
          authorityDigest(body.authorityDigest)
        )
      )
    )
  })

  app.post('/admin/publisher-keys/:keyId/status', async (context) => {
    const principal = await authenticateAdmin(context, options.admin, now, options.service.nonces)
    const body = exactRecord(
      (await boundedJSON(context)).value,
      'publisher key status',
      ['status', 'reason', 'authorityDigest'],
      ['status', 'authorityDigest']
    )
    return privateJSON(
      toMarketplaceControlPublisherKey(
        await options.service.transitionPublisherKey(
          context.req.param('keyId'),
          statusValue(body.status, PUBLISHER_KEY_STATUSES, 'publisher key status'),
          mutationContext(body, principal.actor),
          authorityDigest(body.authorityDigest)
        )
      )
    )
  })

  app.post('/admin/ownerships/:pluginId/status', async (context) => {
    const principal = await authenticateAdmin(context, options.admin, now, options.service.nonces)
    const body = exactRecord(
      (await boundedJSON(context)).value,
      'ownership status',
      ['status', 'reason', 'authorityDigest'],
      ['status', 'authorityDigest']
    )
    return privateJSON(
      parseMarketplaceOwnership(
        await options.service.transitionOwnership(
          context.req.param('pluginId'),
          statusValue(body.status, OWNERSHIP_STATUSES, 'ownership status'),
          mutationContext(body, principal.actor),
          authorityDigest(body.authorityDigest)
        )
      )
    )
  })

  app.post('/admin/submissions/:submissionId/status', async (context) => {
    const principal = await authenticateAdmin(context, options.admin, now, options.service.nonces)
    const body = exactRecord(
      (await boundedJSON(context)).value,
      'submission status',
      ['status', 'reason', 'authorityDigest'],
      ['status', 'authorityDigest']
    )
    const status = statusValue(body.status, SUBMISSION_STATUSES, 'submission status')
    if (status === 'published' || status === 'yanked') {
      throw new TypeError('Submission publish and yank require their dedicated release routes')
    }
    return privateJSON(
      toMarketplaceControlSubmissionSummary(
        await options.service.transitionSubmission(
          context.req.param('submissionId'),
          status,
          mutationContext(body, principal.actor),
          authorityDigest(body.authorityDigest)
        )
      )
    )
  })

  app.post('/admin/submissions/:submissionId/publish', async (context) => {
    const principal = await authenticateAdmin(context, options.admin, now, options.service.nonces)
    const body = exactRecord((await boundedJSON(context)).value, 'submission publish', [
      'authorityDigest'
    ])
    return privateJSON(
      toMarketplaceControlRelease(
        await options.service.publishSubmission(
          context.req.param('submissionId'),
          { actor: principal.actor },
          authorityDigest(body.authorityDigest)
        )
      )
    )
  })

  app.post('/admin/releases/yank', async (context) => {
    const principal = await authenticateAdmin(context, options.admin, now, options.service.nonces)
    const body = exactRecord((await boundedJSON(context)).value, 'release yank', [
      'pluginId',
      'version',
      'channel',
      'reason',
      'authorityDigest'
    ])
    return privateJSON(
      toMarketplaceControlRelease(
        await options.service.yankRelease(
          {
            pluginId: stringValue(body.pluginId, 'release plugin id'),
            version: stringValue(body.version, 'release version'),
            channel: channel(stringValue(body.channel, 'release channel'))
          },
          { actor: principal.actor, reason: stringValue(body.reason, 'yank reason') },
          authorityDigest(body.authorityDigest)
        )
      )
    )
  })

  app.post('/admin/publish', () => {
    throw new HttpError(404, 'Online marketplace signing is disabled')
  })
}
