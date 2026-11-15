import { type MarketplaceImpactRequest } from '#marketplace/impact'
import { type MarketplaceOperatorActionOperation } from '#marketplace/operator-authorization'
import {
  MarketplacePublisherMutationCapacityError,
  MarketplacePublisherMutationConflictError
} from '#marketplace/publisher/idempotency'
import { MarketplacePublisherMutationAuthorityError } from '#marketplace/repository'
import { type MarketplaceService } from '#marketplace/service'

import {
  PUBLISHER_KEY_IMPACT_ACTIONS,
  OWNERSHIP_IMPACT_ACTIONS,
  SUBMISSION_IMPACT_ACTIONS
} from './contracts'
import { HttpError } from './responses'

export async function publisherMutation<Value>(operation: () => Promise<Value>): Promise<Value> {
  try {
    return await operation()
  } catch (error) {
    if (error instanceof MarketplacePublisherMutationAuthorityError) {
      throw new HttpError(401, error.message)
    }
    if (error instanceof MarketplacePublisherMutationConflictError) {
      throw new HttpError(409, error.message)
    }
    if (error instanceof MarketplacePublisherMutationCapacityError) {
      throw new HttpError(503, error.message)
    }
    throw new HttpError(500, 'Internal marketplace server error')
  }
}

export async function prospectiveOperatorAction(
  service: MarketplaceService,
  request: MarketplaceImpactRequest
): Promise<MarketplaceOperatorActionOperation> {
  switch (request.operation) {
    case 'publisher.status': {
      const publisher = await service.control.publisher(request.publisherId)
      if (!publisher) throw new TypeError('Impact preview publisher does not exist')
      if (request.status === 'active') {
        return publisher.status === 'suspended' ? 'publisher.reactivate' : 'publisher.approve'
      }
      if (request.status === 'rejected') return 'publisher.reject'
      if (request.status === 'suspended') return 'publisher.suspend'
      break
    }
    case 'publisher-key.status': {
      const action = PUBLISHER_KEY_IMPACT_ACTIONS[request.status]
      if (action) return action
      break
    }
    case 'ownership.status': {
      const action = OWNERSHIP_IMPACT_ACTIONS[request.status]
      if (action) return action
      break
    }
    case 'submission.status': {
      const action = SUBMISSION_IMPACT_ACTIONS[request.status]
      if (action) return action
      break
    }
    case 'submission.publish':
      return 'release.publish'
    case 'release.yank':
      return 'release.yank'
    case 'marketplace.publish':
      return 'publication.publish'
  }
  throw new TypeError('Impact preview does not map to a supported operator action')
}
