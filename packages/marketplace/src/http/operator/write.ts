import {
  toMarketplaceControlPublisherKey,
  toMarketplaceControlRelease,
  toMarketplaceControlSubmissionSummary
} from '#marketplace/control-contract'
import { authenticateOperator } from '#marketplace/http/auth'
import { boundedJSON, exactRecord } from '#marketplace/http/body'
import type { CreateMarketplaceHttpAppOptions } from '#marketplace/http/contracts'
import { prospectiveOperatorAction } from '#marketplace/http/mutations'
import {
  impactRequest,
  operatorMutationContext,
  authorityDigest,
  assertTypedIdentifier
} from '#marketplace/http/parameters'
import { HttpError, privateJSON } from '#marketplace/http/responses'
import { parseMarketplaceImpactPreview } from '#marketplace/impact'
import { assertMarketplaceOperatorImpactPreviewAuthorization } from '#marketplace/operator-authorization'
import {
  parseMarketplaceOwnership,
  parseMarketplacePublisher,
  parseMarketplaceReleaseCoordinate,
  type MarketplacePublisherStatus
} from '#marketplace/types'
import type { Hono } from 'hono'

export function registerOperatorMutations(
  app: Hono,
  options: CreateMarketplaceHttpAppOptions,
  now: () => number
): void {
  app.post('/admin/operator/impact-preview', async (context) => {
    const principal = await authenticateOperator(context, options, now, 'operator.impact.preview')
    const body = await boundedJSON(context)
    const request = impactRequest(body.value)
    const prospective = await prospectiveOperatorAction(options.service, request)
    try {
      assertMarketplaceOperatorImpactPreviewAuthorization(principal.authorization, prospective, {
        assertionTimestamp: principal.assertionTimestamp,
        now: now()
      })
    } catch {
      throw new HttpError(403, 'Marketplace operator cannot preview this action')
    }
    return privateJSON(parseMarketplaceImpactPreview(await options.service.previewImpact(request)))
  })

  app.post('/admin/operator/publishers/:publisherId/approve', async (context) => {
    const principal = await authenticateOperator(context, options, now, 'publisher.approve')
    const body = exactRecord((await boundedJSON(context)).value, 'publisher approve', [
      'reason',
      'authorityDigest'
    ])
    return privateJSON(
      parseMarketplacePublisher(
        await options.service.transitionPublisher(
          context.req.param('publisherId'),
          'active',
          operatorMutationContext(body, principal),
          authorityDigest(body.authorityDigest),
          'approve'
        )
      )
    )
  })

  for (const action of ['reject', 'suspend', 'reactivate'] as const) {
    const operation = `publisher.${action}` as const
    let status: MarketplacePublisherStatus = 'active'
    if (action === 'reject') status = 'rejected'
    else if (action === 'suspend') status = 'suspended'
    app.post(`/admin/operator/publishers/:publisherId/${action}`, async (context) => {
      const principal = await authenticateOperator(context, options, now, operation)
      const body = exactRecord((await boundedJSON(context)).value, `publisher ${action}`, [
        'reason',
        'typedIdentifier',
        'authorityDigest'
      ])
      assertTypedIdentifier(body.typedIdentifier, `publisher:${context.req.param('publisherId')}`)
      return privateJSON(
        parseMarketplacePublisher(
          await options.service.transitionPublisher(
            context.req.param('publisherId'),
            status,
            operatorMutationContext(body, principal),
            authorityDigest(body.authorityDigest),
            action === 'reactivate' ? 'reactivate' : undefined
          )
        )
      )
    })
  }

  app.post('/admin/operator/publisher-keys/:keyId/approve', async (context) => {
    const principal = await authenticateOperator(context, options, now, 'publisher-key.approve')
    const body = exactRecord((await boundedJSON(context)).value, 'publisher key approve', [
      'reason',
      'authorityDigest'
    ])
    return privateJSON(
      toMarketplaceControlPublisherKey(
        await options.service.transitionPublisherKey(
          context.req.param('keyId'),
          'active',
          operatorMutationContext(body, principal),
          authorityDigest(body.authorityDigest)
        )
      )
    )
  })

  for (const action of ['reject', 'revoke'] as const) {
    const operation = `publisher-key.${action}` as const
    const status = action === 'reject' ? 'rejected' : 'revoked'
    app.post(`/admin/operator/publisher-keys/:keyId/${action}`, async (context) => {
      const principal = await authenticateOperator(context, options, now, operation)
      const body = exactRecord((await boundedJSON(context)).value, `publisher key ${action}`, [
        'reason',
        'typedIdentifier',
        'authorityDigest'
      ])
      assertTypedIdentifier(body.typedIdentifier, `publisher-key:${context.req.param('keyId')}`)
      return privateJSON(
        toMarketplaceControlPublisherKey(
          await options.service.transitionPublisherKey(
            context.req.param('keyId'),
            status,
            operatorMutationContext(body, principal),
            authorityDigest(body.authorityDigest)
          )
        )
      )
    })
  }

  app.post('/admin/operator/ownerships/:pluginId/approve', async (context) => {
    const principal = await authenticateOperator(context, options, now, 'ownership.approve')
    const body = exactRecord((await boundedJSON(context)).value, 'ownership approve', [
      'reason',
      'authorityDigest'
    ])
    return privateJSON(
      parseMarketplaceOwnership(
        await options.service.transitionOwnership(
          context.req.param('pluginId'),
          'active',
          operatorMutationContext(body, principal),
          authorityDigest(body.authorityDigest)
        )
      )
    )
  })

  app.post('/admin/operator/ownerships/:pluginId/reject', async (context) => {
    const principal = await authenticateOperator(context, options, now, 'ownership.reject')
    const body = exactRecord((await boundedJSON(context)).value, 'ownership reject', [
      'reason',
      'typedIdentifier',
      'authorityDigest'
    ])
    assertTypedIdentifier(body.typedIdentifier, `ownership:${context.req.param('pluginId')}`)
    return privateJSON(
      parseMarketplaceOwnership(
        await options.service.transitionOwnership(
          context.req.param('pluginId'),
          'rejected',
          operatorMutationContext(body, principal),
          authorityDigest(body.authorityDigest)
        )
      )
    )
  })

  const submissionDecisions = [
    ['approve', 'submission.approve', 'approved'],
    ['request-changes', 'submission.request-changes', 'changes_requested'],
    ['reject', 'submission.reject', 'rejected']
  ] as const
  for (const [action, operation, status] of submissionDecisions) {
    app.post(`/admin/operator/submissions/:submissionId/${action}`, async (context) => {
      const principal = await authenticateOperator(context, options, now, operation)
      const highRisk = action === 'reject'
      const body = exactRecord(
        (await boundedJSON(context)).value,
        `submission ${action}`,
        highRisk ? ['reason', 'typedIdentifier', 'authorityDigest'] : ['reason', 'authorityDigest']
      )
      if (highRisk) {
        assertTypedIdentifier(
          body.typedIdentifier,
          `submission:${context.req.param('submissionId')}`
        )
      }
      return privateJSON(
        toMarketplaceControlSubmissionSummary(
          await options.service.transitionSubmission(
            context.req.param('submissionId'),
            status,
            operatorMutationContext(body, principal),
            authorityDigest(body.authorityDigest)
          )
        )
      )
    })
  }

  app.post('/admin/operator/submissions/:submissionId/publish', async (context) => {
    const principal = await authenticateOperator(context, options, now, 'release.publish')
    const body = exactRecord((await boundedJSON(context)).value, 'submission publish', [
      'reason',
      'typedIdentifier',
      'authorityDigest'
    ])
    assertTypedIdentifier(body.typedIdentifier, `submission:${context.req.param('submissionId')}`)
    return privateJSON(
      toMarketplaceControlRelease(
        await options.service.publishSubmission(
          context.req.param('submissionId'),
          operatorMutationContext(body, principal),
          authorityDigest(body.authorityDigest)
        )
      )
    )
  })

  app.post('/admin/operator/releases/yank', async (context) => {
    const principal = await authenticateOperator(context, options, now, 'release.yank')
    const body = exactRecord((await boundedJSON(context)).value, 'release yank', [
      'pluginId',
      'version',
      'channel',
      'reason',
      'typedIdentifier',
      'authorityDigest'
    ])
    const coordinate = parseMarketplaceReleaseCoordinate({
      pluginId: body.pluginId,
      version: body.version,
      channel: body.channel
    })
    assertTypedIdentifier(
      body.typedIdentifier,
      `release:${coordinate.pluginId}@${coordinate.version}#${coordinate.channel}`
    )
    return privateJSON(
      toMarketplaceControlRelease(
        await options.service.yankRelease(
          coordinate,
          operatorMutationContext(body, principal),
          authorityDigest(body.authorityDigest)
        )
      )
    )
  })

  app.post('/admin/operator/publications/publish', async (context) => {
    const principal = await authenticateOperator(context, options, now, 'publication.publish')
    const body = exactRecord((await boundedJSON(context)).value, 'publication publish', [
      'reason',
      'typedIdentifier',
      'authorityDigest'
    ])
    operatorMutationContext(body, principal)
    assertTypedIdentifier(body.typedIdentifier, 'publication:global')
    authorityDigest(body.authorityDigest)
    throw new HttpError(404, 'Online marketplace root signing is disabled')
  })
}
