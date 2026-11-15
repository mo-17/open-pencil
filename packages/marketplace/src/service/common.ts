import { validateModuleIdentity } from '@open-pencil/scene-graph/module'
import {
  exportEd25519PublicKeyPem,
  importEd25519PublicKeyPem
} from '@open-pencil/scene-graph/signed-manifest'

import { findActiveMarketplacePublisherKey } from '../publisher/trust'
import { type MarketplacePublisherMutationAuthority } from '../repository'
import {
  parseMarketplaceIdentity,
  parseMarketplaceListingMetadata,
  parseMarketplacePublicURL,
  parseMarketplaceTimestamp,
  parseRegisterMarketplacePublisherKeyInput,
  type MarketplaceListingMetadataV1,
  type MarketplaceMutationContext,
  type MarketplaceStateV1,
  type RegisterMarketplacePublisherKeyInput
} from '../types'

export const encoder = new TextEncoder()

export function currentTime(now: (() => Date) | undefined): string {
  const date = (now ?? (() => new Date()))()
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new TypeError('Marketplace service clock must return a valid Date')
  }
  return parseMarketplaceTimestamp(date.toISOString(), 'marketplace service time')
}

export function normalizedContext(
  context: MarketplaceMutationContext,
  fallbackTime: string
): MarketplaceMutationContext {
  return { ...context, time: context.time ?? fallbackTime }
}

export function isolatedPublisherMutationAuthority(
  authority: MarketplacePublisherMutationAuthority | undefined
): MarketplacePublisherMutationAuthority | undefined {
  if (!authority) return undefined
  return Object.freeze({
    publisherId: parseMarketplaceIdentity(authority.publisherId, 'authenticated publisher id'),
    keyId: parseMarketplaceIdentity(authority.keyId, 'authenticated publisher key id')
  })
}

export function baseURL(value: string): string {
  const parsed = new URL(parseMarketplacePublicURL(value, 'marketplace public base URL'))
  if (parsed.pathname !== '/' || parsed.search !== '') {
    throw new TypeError('Marketplace public base URL must be an HTTPS origin')
  }
  return parsed.href
}

export function artifactURL(publicBaseURL: string, digest: string): string {
  return new URL(`v1/artifacts/${digest}`, publicBaseURL).href
}

function assertCategory(value: string, index: number): void {
  const reason = validateModuleIdentity(value, `marketplace listing category ${index}`)
  if (reason) throw new TypeError(reason)
}

export function publicListing(value: MarketplaceListingMetadataV1): MarketplaceListingMetadataV1 {
  const listing = parseMarketplaceListingMetadata(value)
  if (listing.displayName.length > 128 || listing.summary.length > 512) {
    throw new TypeError('Marketplace listing name or summary exceeds the public snapshot limit')
  }
  if (listing.categories.length > 8) {
    throw new TypeError('Marketplace listing may contain at most 8 public categories')
  }
  listing.categories.forEach(assertCategory)
  const categories = [...listing.categories].sort()
  if (new Set(categories).size !== categories.length) {
    throw new TypeError('Marketplace listing categories must be unique')
  }
  return parseMarketplaceListingMetadata({ ...listing, categories })
}

export function activePublisherKey(
  state: MarketplaceStateV1,
  publisherId: string,
  keyId: string,
  at: number
) {
  const publisher = state.publishers.find(({ id }) => id === publisherId)
  if (publisher?.status !== 'active') throw new Error(`Publisher ${publisherId} is not active`)
  const ownership = (pluginId: string) =>
    state.ownerships.some(
      (candidate) =>
        candidate.pluginId === pluginId &&
        candidate.publisherId === publisherId &&
        candidate.status === 'active'
    )
  const key = findActiveMarketplacePublisherKey(state, publisherId, keyId, at)
  if (!key) {
    throw new Error(`Publisher key ${keyId} is not active at the submission time`)
  }
  return { key, ownership }
}

export async function canonicalPublicKey(input: RegisterMarketplacePublisherKeyInput) {
  const parsed = parseRegisterMarketplacePublisherKeyInput(input)
  const publicKey = await importEd25519PublicKeyPem(parsed.publicKeyPem)
  if ((await exportEd25519PublicKeyPem(publicKey)) !== parsed.publicKeyPem) {
    throw new TypeError('Marketplace publisher key must use canonical Ed25519 SPKI PEM encoding')
  }
  return { input: parsed, publicKey }
}
