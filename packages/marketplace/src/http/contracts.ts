import { type MarketplaceNonceStore } from '#marketplace/auth'
import {
  type MarketplaceOperatorActionOperation,
  type MarketplaceOperatorAuthorizationV2
} from '#marketplace/operator-authorization'
import { type MarketplaceService } from '#marketplace/service'
import {
  type MarketplaceOwnershipStatus,
  type MarketplacePublisherKeyStatus,
  type MarketplacePublisherStatus,
  type MarketplaceSubmissionStatus
} from '#marketplace/types'

export interface MarketplaceHttpAdminOptions {
  enabled?: boolean
  token?: string
  requireServiceAssertion?: boolean
  authenticate?: (request: Request) => Promise<{ actor: string; expiresAt: number | string } | null>
}

export interface CreateMarketplaceHttpAppOptions {
  service: MarketplaceService
  /** @deprecated Nonce authority is owned by service.repository and this value is ignored. */
  nonces?: MarketplaceNonceStore
  admin?: MarketplaceHttpAdminOptions
  now?: () => number
  cursorKey?: CryptoKey
}

export interface MarketplaceHttpAdminPrincipal {
  actor: string
  source: 'service-v1' | 'operator-v2' | 'custom' | 'legacy'
  requestId?: string
  correlationId?: string
  authorization?: MarketplaceOperatorAuthorizationV2
  assertionTimestamp?: string
}

export interface ParsedBody {
  bytes: Uint8Array
  value: unknown
}

export interface MarketplaceHttpRecord {
  [key: string]: unknown
}

export const encoder = new TextEncoder()

export const PUBLISHER_STATUSES = new Set<MarketplacePublisherStatus>([
  'pending',
  'active',
  'rejected',
  'suspended'
])

export const PUBLISHER_KEY_STATUSES = new Set<MarketplacePublisherKeyStatus>([
  'pending',
  'active',
  'rejected',
  'revoked'
])

export const OWNERSHIP_STATUSES = new Set<MarketplaceOwnershipStatus>([
  'requested',
  'active',
  'rejected',
  'revoked'
])

export const SUBMISSION_STATUSES = new Set<MarketplaceSubmissionStatus>([
  'submitted',
  'validation_failed',
  'awaiting_review',
  'changes_requested',
  'rejected',
  'approved',
  'published',
  'withdrawn',
  'yanked'
])

export const PUBLISHER_KEY_IMPACT_ACTIONS: Partial<
  Record<MarketplacePublisherKeyStatus, MarketplaceOperatorActionOperation>
> = Object.freeze({
  active: 'publisher-key.approve',
  rejected: 'publisher-key.reject',
  revoked: 'publisher-key.revoke'
})

export const OWNERSHIP_IMPACT_ACTIONS: Partial<
  Record<MarketplaceOwnershipStatus, MarketplaceOperatorActionOperation>
> = Object.freeze({
  active: 'ownership.approve',
  rejected: 'ownership.reject'
})

export const SUBMISSION_IMPACT_ACTIONS: Partial<
  Record<MarketplaceSubmissionStatus, MarketplaceOperatorActionOperation>
> = Object.freeze({
  approved: 'submission.approve',
  changes_requested: 'submission.request-changes',
  rejected: 'submission.reject'
})
