import { assertMarketplaceImpactAuthority, MarketplaceImpactAuthorityError } from '#marketplace/impact'
import {
  MarketplacePublisherMutationAuthorityError,
  assertActiveMarketplacePublisherMutationAuthority
} from '#marketplace/repository'
import { parseMarketplaceIdentity } from '#marketplace/types'
import {
  canonicalPublicKey,
  normalizedContext,
  currentTime,
  isolatedPublisherMutationAuthority
} from '#marketplace/service/common'
import type { CreateMarketplaceServiceOptions, MarketplaceService } from '#marketplace/service/contracts'

export function marketplacePublisherMethods(
  options: CreateMarketplaceServiceOptions
): Pick<
  MarketplaceService,
  | 'registerPublisher'
  | 'registerPublisherKey'
  | 'transitionPublisher'
  | 'transitionPublisherKey'
  | 'requestOwnership'
  | 'transitionOwnership'
> {
  return {
    async registerPublisher(input, context) {
      const id = parseMarketplaceIdentity(input.publisher.id, 'publisher id')
      if (id === 'admin-assertion-v1' || id === 'admin-assertion-v2') {
        throw new TypeError('Publisher id is reserved for a Marketplace authority namespace')
      }
      if (input.key.publisherId !== id) {
        throw new TypeError('Initial publisher key must belong to the registered publisher')
      }
      if (input.publisher.displayName.length > 128) {
        throw new TypeError('Publisher display name exceeds the public snapshot limit')
      }
      const canonical = await canonicalPublicKey(input.key)
      const mutationContext = normalizedContext(context, currentTime(options.now))
      return options.repository.transaction(async (transaction) => {
        const publisher = await transaction.createPublisher(
          { id, displayName: input.publisher.displayName },
          mutationContext
        )
        await transaction.registerPublisherKey(canonical.input, mutationContext)
        return publisher
      })
    },
    async registerPublisherKey(input, context, authority) {
      const mutationAuthority = isolatedPublisherMutationAuthority(authority)
      const canonical = await canonicalPublicKey(input)
      return options.repository.transaction((transaction) => {
        const mutationContext = normalizedContext(context, currentTime(options.now))
        if (mutationAuthority) {
          assertActiveMarketplacePublisherMutationAuthority(
            transaction.snapshot(),
            mutationAuthority,
            canonical.input.publisherId,
            mutationContext.time as string
          )
          if (canonical.input.predecessorKeyId !== mutationAuthority.keyId) {
            throw new MarketplacePublisherMutationAuthorityError(
              'Publisher key rotation is not bound to the authenticated predecessor key'
            )
          }
        }
        return transaction.registerPublisherKey(canonical.input, mutationContext)
      })
    },
    transitionPublisher(publisherId, status, context, authorityDigest, activationIntent) {
      const mutationContext = normalizedContext(context, currentTime(options.now))
      return options.repository.transaction(async (transaction) => {
        const state = transaction.snapshot()
        if (activationIntent !== undefined) {
          if (status !== 'active') {
            throw new TypeError('Publisher activation intent requires active target status')
          }
          const expectedStatus = activationIntent === 'approve' ? 'pending' : 'suspended'
          const current = state.publishers.find(({ id }) => id === publisherId)
          if (current?.status !== expectedStatus) {
            throw new MarketplaceImpactAuthorityError(
              `Publisher ${activationIntent} requires current ${expectedStatus} status`
            )
          }
        }
        await assertMarketplaceImpactAuthority(
          state,
          {
            operation: 'publisher.status',
            publisherId,
            status,
            reason: mutationContext.reason ?? null
          },
          mutationContext.time as string,
          authorityDigest
        )
        return transaction.transitionPublisher(publisherId, status, mutationContext)
      })
    },
    transitionPublisherKey(keyId, status, context, authorityDigest) {
      const mutationContext = normalizedContext(context, currentTime(options.now))
      return options.repository.transaction(async (transaction) => {
        await assertMarketplaceImpactAuthority(
          transaction.snapshot(),
          {
            operation: 'publisher-key.status',
            keyId,
            status,
            reason: mutationContext.reason ?? null
          },
          mutationContext.time as string,
          authorityDigest
        )
        return transaction.transitionPublisherKey(keyId, status, mutationContext)
      })
    },
    requestOwnership(pluginId, publisherId, context, authority) {
      const mutationAuthority = isolatedPublisherMutationAuthority(authority)
      return options.repository.transaction((transaction) => {
        const mutationContext = normalizedContext(context, currentTime(options.now))
        if (mutationAuthority) {
          assertActiveMarketplacePublisherMutationAuthority(
            transaction.snapshot(),
            mutationAuthority,
            publisherId,
            mutationContext.time as string
          )
        }
        return transaction.requestOwnership({ pluginId, publisherId }, mutationContext)
      })
    },
    transitionOwnership(pluginId, status, context, authorityDigest) {
      const mutationContext = normalizedContext(context, currentTime(options.now))
      return options.repository.transaction(async (transaction) => {
        await assertMarketplaceImpactAuthority(
          transaction.snapshot(),
          {
            operation: 'ownership.status',
            pluginId,
            status,
            reason: mutationContext.reason ?? null
          },
          mutationContext.time as string,
          authorityDigest
        )
        return transaction.transitionOwnership(pluginId, status, mutationContext)
      })
    }
  }
}
