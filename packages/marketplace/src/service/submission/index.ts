import { parseVersionedPluginManifest } from '@open-pencil/plugin-contracts'

import { MARKETPLACE_REQUEST_AUTH_LIMITS } from '#marketplace/auth'
import { assertMarketplaceImpactAuthority } from '#marketplace/impact'
import { MarketplacePublisherMutationTerminalError } from '#marketplace/publisher/idempotency'
import { assertActiveMarketplacePublisherMutationAuthority } from '#marketplace/repository'
import {
  parseMarketplaceIdentity,
  parseMarketplaceReason,
  type MarketplaceSubmissionV1
} from '#marketplace/types'
import {
  currentTime,
  normalizedContext,
  artifactURL,
  isolatedPublisherMutationAuthority
} from '#marketplace/service/common'
import type { CreateMarketplaceServiceOptions, MarketplaceService } from '#marketplace/service/contracts'
import {
  type PublisherMutationExecutionContext,
  executePublisherRegistration,
  executePublisherOwnership,
  executePublisherKeyRotation,
  executePublisherSubmissionCreation,
  executePublisherSubmissionRevision,
  executePublisherSubmissionWithdrawal,
  unsupportedPublisherMutation
} from '#marketplace/service/publisher/mutation'
import {
  prepareSubmission,
  persistPreparedSubmissionArtifacts,
  verifySubmissionArtifacts
} from './artifacts'

export function marketplaceSubmissionMethods(
  options: CreateMarketplaceServiceOptions,
  publicBaseURL: string
): Pick<
  MarketplaceService,
  | 'submit'
  | 'validateSubmission'
  | 'executePublisherMutation'
  | 'reviseSubmission'
  | 'transitionSubmission'
  | 'withdrawSubmission'
  | 'publishSubmission'
> {
  return {
    async submit(input, context) {
      const submittedAt = context.time ?? currentTime(options.now)
      const initialState = await options.repository.snapshot()
      const prepared = await prepareSubmission(
        options,
        publicBaseURL,
        initialState,
        input,
        submittedAt
      )
      const mutationContext = normalizedContext(context, submittedAt)
      return options.repository.transaction(async (transaction) => {
        const currentKey = transaction
          .snapshot()
          .publisherKeys.find(({ keyId }) => keyId === prepared.validation.signingKeyId)
        if (currentKey?.publicKeyPem !== prepared.signingPublicKeyPem) {
          throw new Error('Publisher trust changed while the submission was being verified')
        }
        const submission = await transaction.createSubmission(
          {
            id: parseMarketplaceIdentity(input.id, 'submission id'),
            publisherId: prepared.validation.publisherId,
            coordinate: prepared.validation.coordinate,
            manifestDigest: prepared.validation.manifestDigest,
            artifactDigest: prepared.validation.artifactDigest,
            manifestUrl: artifactURL(publicBaseURL, prepared.validation.artifactDigest),
            listing: prepared.listing,
            listingDigest: prepared.validation.listingDigest,
            runtimeCoordinate: prepared.runtimeCoordinate,
            signingKeyId: prepared.validation.signingKeyId,
            authenticatedRequestKeyId: prepared.validation.authenticatedRequestKeyId
          },
          mutationContext
        )
        await transaction.transitionSubmission(submission.id, 'awaiting_review', mutationContext)
        await persistPreparedSubmissionArtifacts(options.artifacts, prepared)
        return transaction
          .snapshot()
          .submissions.find(({ id }) => id === submission.id) as MarketplaceSubmissionV1
      })
    },
    async validateSubmission(input) {
      const state = await options.repository.snapshot()
      return (
        await prepareSubmission(options, publicBaseURL, state, input, currentTime(options.now))
      ).validation
    },
    async executePublisherMutation(request, command, verifiedAt) {
      if (request.operation !== command.type) {
        throw new TypeError('Publisher mutation command does not match its signed route')
      }
      const signedAt = Date.parse(request.timestamp)
      if (
        !Number.isSafeInteger(verifiedAt) ||
        !Number.isSafeInteger(signedAt) ||
        request.freshUntil !== signedAt + MARKETPLACE_REQUEST_AUTH_LIMITS.maxClockSkewMs ||
        Math.abs(verifiedAt - signedAt) > MARKETPLACE_REQUEST_AUTH_LIMITS.maxClockSkewMs
      ) {
        throw new TypeError('Publisher mutation verification time is invalid')
      }
      const serverTime = verifiedAt
      const mutationTime = new Date(serverTime).toISOString()
      const cached = await options.repository.inspectPublisherMutation(request, serverTime)
      if (cached) return cached
      const context: PublisherMutationExecutionContext = {
        options,
        publicBaseURL,
        request,
        actor: `publisher:${request.publisherId}`,
        mutationTime,
        serverTime
      }
      try {
        switch (command.type) {
          case 'publisher.register':
            return await executePublisherRegistration(context, command)
          case 'ownership.request':
            return await executePublisherOwnership(context, command)
          case 'key.rotate':
            return await executePublisherKeyRotation(context, command)
          case 'submission.create':
            return await executePublisherSubmissionCreation(context, command)
          case 'submission.revise':
            return await executePublisherSubmissionRevision(context, command)
          case 'submission.withdraw':
            return await executePublisherSubmissionWithdrawal(context, command)
        }
        return unsupportedPublisherMutation(command)
      } catch (error) {
        if (!(error instanceof MarketplacePublisherMutationTerminalError)) throw error
        return options.repository.executePublisherMutation(request, serverTime, async () => {
          throw error
        })
      }
    },
    async reviseSubmission(submissionIdValue, input, context) {
      const submissionId = parseMarketplaceIdentity(submissionIdValue, 'submission id')
      const publisherId = parseMarketplaceIdentity(input.publisherId, 'publisher id')
      if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) {
        throw new TypeError('expectedRevision must be a positive safe integer')
      }
      const revisedAt = context.time ?? currentTime(options.now)
      const initialState = await options.repository.snapshot()
      const current = initialState.submissions.find(({ id }) => id === submissionId)
      if (!current || current.publisherId !== publisherId) {
        throw new Error('Submission does not belong to the authenticated publisher')
      }
      if (current.status !== 'validation_failed' && current.status !== 'changes_requested') {
        throw new Error(`Submission cannot be revised from ${current.status}`)
      }
      if (current.revision !== input.expectedRevision) {
        throw new Error('Submission revision changed before validation')
      }
      if (current.coordinate.channel !== input.channel) {
        throw new Error('Submission revision cannot change its release coordinate channel')
      }
      const prepared = await prepareSubmission(
        options,
        publicBaseURL,
        initialState,
        {
          id: submissionId,
          publisherId,
          channel: input.channel,
          manifest: input.manifest,
          listing: input.listing,
          ...(input.runtimePackage === undefined ? {} : { runtimePackage: input.runtimePackage }),
          authenticatedRequestKeyId:
            context.authenticatedRequestKeyId ??
            parseVersionedPluginManifest(input.manifest).publisher.keyId
        },
        revisedAt,
        submissionId
      )
      if (
        prepared.validation.coordinate.pluginId !== current.coordinate.pluginId ||
        prepared.validation.coordinate.version !== current.coordinate.version ||
        prepared.validation.coordinate.channel !== current.coordinate.channel
      ) {
        throw new Error('Submission revision cannot change its release coordinate')
      }
      if (prepared.validation.manifestDigest === current.manifestDigest) {
        throw new Error('Submission revision must use a newly signed manifest')
      }
      const mutationContext = normalizedContext(
        { actor: context.actor, ...(context.reason ? { reason: context.reason } : {}) },
        revisedAt
      )
      return options.repository.transaction(async (transaction) => {
        const revised = await transaction.reviseSubmission(
          {
            id: submissionId,
            publisherId,
            coordinate: prepared.validation.coordinate,
            manifestDigest: prepared.validation.manifestDigest,
            artifactDigest: prepared.validation.artifactDigest,
            manifestUrl: artifactURL(publicBaseURL, prepared.validation.artifactDigest),
            listing: prepared.listing,
            listingDigest: prepared.validation.listingDigest,
            runtimeCoordinate: prepared.runtimeCoordinate,
            signingKeyId: prepared.validation.signingKeyId,
            authenticatedRequestKeyId: prepared.validation.authenticatedRequestKeyId
          },
          input.expectedRevision,
          mutationContext
        )
        await persistPreparedSubmissionArtifacts(options.artifacts, prepared)
        return revised
      })
    },
    transitionSubmission(submissionId, status, context, authorityDigest) {
      const mutationContext = normalizedContext(context, currentTime(options.now))
      return options.repository.transaction(async (transaction) => {
        await assertMarketplaceImpactAuthority(
          transaction.snapshot(),
          {
            operation: 'submission.status',
            submissionId,
            status,
            reason: mutationContext.reason ?? null
          },
          mutationContext.time as string,
          authorityDigest
        )
        return transaction.transitionSubmission(submissionId, status, mutationContext)
      })
    },
    withdrawSubmission(submissionId, publisherId, reason, context, authority) {
      const parsedReason = parseMarketplaceReason(reason, 'withdrawal reason')
      const mutationAuthority = isolatedPublisherMutationAuthority(authority)
      return options.repository.transaction((transaction) => {
        const mutationContext = normalizedContext(
          { ...context, reason: parsedReason },
          context.time ?? currentTime(options.now)
        )
        if (mutationAuthority) {
          assertActiveMarketplacePublisherMutationAuthority(
            transaction.snapshot(),
            mutationAuthority,
            publisherId,
            mutationContext.time as string
          )
        }
        const submission = transaction.snapshot().submissions.find(({ id }) => id === submissionId)
        if (!submission || submission.publisherId !== publisherId) {
          throw new Error('Submission does not belong to the authenticated publisher')
        }
        if (submission.status === 'published' || submission.status === 'yanked') {
          throw new Error(
            'Published submissions cannot be withdrawn; an administrator must yank them'
          )
        }
        return transaction.transitionSubmission(submissionId, 'withdrawn', mutationContext)
      })
    },
    publishSubmission(submissionId, context, authorityDigest) {
      const mutationContext = normalizedContext(context, currentTime(options.now))
      return options.repository.transaction(async (transaction) => {
        const state = transaction.snapshot()
        await assertMarketplaceImpactAuthority(
          state,
          { operation: 'submission.publish', submissionId },
          mutationContext.time as string,
          authorityDigest
        )
        const submission = state.submissions.find(({ id }) => id === submissionId)
        if (!submission) throw new Error(`Submission ${submissionId} does not exist`)
        const verifiedSigningKeyId = (
          await verifySubmissionArtifacts(
            options,
            publicBaseURL,
            state,
            submission,
            mutationContext.time as string,
            true
          )
        ).signingKeyId
        if (submission.signingKeyId === null) {
          await transaction.pinLegacySubmissionSigningKey(
            submissionId,
            verifiedSigningKeyId,
            mutationContext
          )
        }
        return transaction.publishSubmission(submissionId, mutationContext)
      })
    }
  }
}
