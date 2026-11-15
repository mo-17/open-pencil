import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  createMemoryMarketplaceRepository,
  createMarketplacePublisherMutationResponse,
  type MarketplaceVerifiedPublisherMutationRequest
} from '@open-pencil/marketplace'

export const NOW = Date.parse('2026-08-27T12:00:00.000Z')

export const temporaryDirectories: string[] = []

export function databasePath(): string {
  const directory = join(tmpdir(), `openpencil-publisher-idempotency-${randomUUID()}`)
  temporaryDirectories.push(directory)
  return join(directory, 'marketplace.sqlite')
}

export function digest(value: string): string {
  return createHash('sha256').update(value).digest('base64url')
}

export function request(
  overrides: Partial<MarketplaceVerifiedPublisherMutationRequest> = {}
): MarketplaceVerifiedPublisherMutationRequest {
  return {
    authVersion: 2,
    operation: 'publisher.register',
    audience: 'openpencil-marketplace',
    publisherId: 'sqlite-publisher',
    keyId: 'sqlite-publisher-2026',
    method: 'POST',
    target: '/v1/publishers/register',
    timestamp: '2026-08-27T12:00:00.000Z',
    nonce: 'sqlitenonce000001',
    bodyDigest: digest('body'),
    requestDigest: digest('request'),
    signatureDigest: digest('signature'),
    freshUntil: NOW + 300_000,
    ...overrides
  }
}

export async function syntheticSuccessResponse() {
  const fixture = createMemoryMarketplaceRepository({ now: () => NOW })
  const publisher = await fixture.transaction((transaction) =>
    transaction.createPublisher(
      { id: 'synthetic-success', displayName: 'Synthetic Success' },
      { actor: 'admin:test', time: '2026-08-27T12:00:00.000Z' }
    )
  )
  return createMarketplacePublisherMutationResponse('publisher.register', publisher)
}
