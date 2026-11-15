import {
  MARKETPLACE_CONTROL_SCHEMA_VERSION,
  parseMarketplaceControlSubmissionValidation
} from '#marketplace/control-contract'
import { authenticatePublisherMutation, authenticate } from '#marketplace/http/auth'
import {
  boundedJSON,
  exactRecord,
  record,
  stringValue,
  positiveSafeIntegerValue
} from '#marketplace/http/body'
import type { CreateMarketplaceHttpAppOptions } from '#marketplace/http/contracts'
import { publisherMutation } from '#marketplace/http/mutations'
import {
  publisherMutationResponse,
  channel,
  HttpError,
  privateJSON
} from '#marketplace/http/responses'
import { type RegisterMarketplacePublisherInput } from '#marketplace/service'
import { parseRegisterMarketplacePublisherKeyInput } from '#marketplace/types'
import type { Hono } from 'hono'

import { importEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'

export function registerPublisherMutations(
  app: Hono,
  options: CreateMarketplaceHttpAppOptions
): void {
  app.post('/v1/publishers/register', async (context) => {
    const body = await boundedJSON(context)
    const source = exactRecord(body.value, 'publisher registration', ['publisher', 'key'])
    const publisher = exactRecord(source.publisher, 'publisher registration.publisher', [
      'id',
      'displayName'
    ])
    const key = record(source.key, 'publisher registration.key')
    const input: RegisterMarketplacePublisherInput = {
      publisher: {
        id: stringValue(publisher.id, 'publisher id'),
        displayName: stringValue(publisher.displayName, 'publisher display name')
      },
      key: parseRegisterMarketplacePublisherKeyInput(key)
    }
    const authenticated = await authenticatePublisherMutation(
      context,
      body.bytes,
      options,
      'publisher.register',
      async (publisherId, keyId) => {
        if (
          input.publisher.id !== publisherId ||
          input.key.keyId !== keyId ||
          input.key.publisherId !== publisherId
        ) {
          return null
        }
        try {
          return await importEd25519PublicKeyPem(input.key.publicKeyPem)
        } catch {
          return null
        }
      }
    )
    return publisherMutationResponse(
      await publisherMutation(() =>
        options.service.executePublisherMutation(
          authenticated,
          {
            type: 'publisher.register',
            input
          },
          authenticated.verifiedAt
        )
      )
    )
  })

  app.post('/v1/ownerships', async (context) => {
    const body = await boundedJSON(context)
    const source = exactRecord(body.value, 'ownership request', ['pluginId', 'publisherId'])
    const pluginId = stringValue(source.pluginId, 'ownership plugin id')
    const publisherId = stringValue(source.publisherId, 'ownership publisher id')
    const authenticated = await authenticatePublisherMutation(
      context,
      body.bytes,
      options,
      'ownership.request'
    )
    return publisherMutationResponse(
      await publisherMutation(() =>
        options.service.executePublisherMutation(
          authenticated,
          {
            type: 'ownership.request',
            pluginId,
            publisherId
          },
          authenticated.verifiedAt
        )
      )
    )
  })

  app.post('/v1/publisher-keys', async (context) => {
    const body = await boundedJSON(context)
    const input = parseRegisterMarketplacePublisherKeyInput(body.value)
    const authenticated = await authenticatePublisherMutation(
      context,
      body.bytes,
      options,
      'key.rotate'
    )
    return publisherMutationResponse(
      await publisherMutation(() =>
        options.service.executePublisherMutation(
          authenticated,
          {
            type: 'key.rotate',
            input
          },
          authenticated.verifiedAt
        )
      )
    )
  })

  app.post('/v1/submissions', async (context) => {
    const body = await boundedJSON(context)
    const source = exactRecord(
      body.value,
      'plugin submission',
      ['id', 'publisherId', 'channel', 'manifest', 'listing', 'runtimePackage'],
      ['id', 'publisherId', 'channel', 'manifest', 'listing']
    )
    const input = {
      id: stringValue(source.id, 'submission id'),
      publisherId: stringValue(source.publisherId, 'submission publisher id'),
      channel: channel(stringValue(source.channel, 'submission channel')),
      manifest: source.manifest,
      listing: source.listing as never,
      ...(Object.hasOwn(source, 'runtimePackage') ? { runtimePackage: source.runtimePackage } : {})
    }
    const authenticated = await authenticatePublisherMutation(
      context,
      body.bytes,
      options,
      'submission.create'
    )
    return publisherMutationResponse(
      await publisherMutation(() =>
        options.service.executePublisherMutation(
          authenticated,
          {
            type: 'submission.create',
            input: {
              ...input,
              authenticatedRequestKeyId: authenticated.keyId
            }
          },
          authenticated.verifiedAt
        )
      )
    )
  })

  app.post('/v1/submissions/validate', async (context) => {
    const body = await boundedJSON(context)
    const source = exactRecord(
      body.value,
      'submission validation',
      ['id', 'publisherId', 'channel', 'manifest', 'listing', 'runtimePackage'],
      ['id', 'publisherId', 'channel', 'manifest', 'listing']
    )
    const authenticated = await authenticate(context, body.bytes, options)
    if (source.publisherId !== authenticated.publisherId) {
      throw new HttpError(401, 'Submission publisher does not match its signature')
    }
    const validation = await options.service.validateSubmission({
      id: stringValue(source.id, 'submission id'),
      publisherId: authenticated.publisherId,
      channel: channel(stringValue(source.channel, 'submission channel')),
      manifest: source.manifest,
      listing: source.listing as never,
      ...(Object.hasOwn(source, 'runtimePackage') ? { runtimePackage: source.runtimePackage } : {}),
      authenticatedRequestKeyId: authenticated.keyId
    })
    return privateJSON(
      parseMarketplaceControlSubmissionValidation({
        schemaVersion: MARKETPLACE_CONTROL_SCHEMA_VERSION,
        ...validation
      })
    )
  })

  app.post('/v1/submissions/:submissionId/revise', async (context) => {
    const body = await boundedJSON(context)
    const source = exactRecord(
      body.value,
      'submission revision',
      ['publisherId', 'expectedRevision', 'manifest', 'listing', 'runtimePackage'],
      ['publisherId', 'expectedRevision', 'manifest', 'listing']
    )
    const input = {
      publisherId: stringValue(source.publisherId, 'submission publisher id'),
      expectedRevision: positiveSafeIntegerValue(
        source.expectedRevision,
        'submission expectedRevision'
      ),
      manifest: source.manifest,
      listing: source.listing as never,
      ...(Object.hasOwn(source, 'runtimePackage') ? { runtimePackage: source.runtimePackage } : {})
    }
    const authenticated = await authenticatePublisherMutation(
      context,
      body.bytes,
      options,
      'submission.revise'
    )
    const submissionId = context.req.param('submissionId')
    return publisherMutationResponse(
      await publisherMutation(() =>
        options.service.executePublisherMutation(
          authenticated,
          {
            type: 'submission.revise',
            submissionId,
            input
          },
          authenticated.verifiedAt
        )
      )
    )
  })

  app.post('/v1/submissions/:submissionId/withdraw', async (context) => {
    const body = await boundedJSON(context)
    const source = exactRecord(body.value, 'submission withdrawal', ['reason'])
    const reason = stringValue(source.reason, 'withdrawal reason')
    const authenticated = await authenticatePublisherMutation(
      context,
      body.bytes,
      options,
      'submission.withdraw'
    )
    return publisherMutationResponse(
      await publisherMutation(() =>
        options.service.executePublisherMutation(
          authenticated,
          {
            type: 'submission.withdraw',
            submissionId: context.req.param('submissionId'),
            publisherId: authenticated.publisherId,
            reason
          },
          authenticated.verifiedAt
        )
      )
    )
  })
}
