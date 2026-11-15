import {
  MARKETPLACE_SOURCE_LIMITS,
  type CanonicalMarketplaceSourceConfig,
  type MarketplaceSourceOrigin,
  type MarketplaceSourceRecordV1,
  type MarketplaceSourceStateV1,
  type MarketplaceSourceTrustHighWaterV1,
  type MarketplaceTrustDomainRecordV1
} from './contract'
import type { MarketplaceSourceCandidate } from './manager'

export function sameSource(
  source: MarketplaceSourceRecordV1,
  origin: MarketplaceSourceOrigin,
  config: CanonicalMarketplaceSourceConfig
): boolean {
  return (
    source.origin === origin &&
    source.normalizedSnapshotURL === config.snapshotUrl &&
    source.expectedMarketplaceId === config.expectedMarketplaceId &&
    source.channel === config.channel &&
    source.rootKeyId === config.expectedKeyId &&
    source.rootKeySpkiSha256 === config.rootKeySpkiSha256
  )
}

export function sameHighWater(
  left: MarketplaceSourceTrustHighWaterV1 | null,
  right: MarketplaceSourceTrustHighWaterV1
): boolean {
  return Boolean(
    left &&
    left.snapshotSequence === right.snapshotSequence &&
    left.snapshotVersion === right.snapshotVersion &&
    left.snapshotDigest === right.snapshotDigest &&
    left.auditSequence === right.auditSequence &&
    left.auditHeadDigest === right.auditHeadDigest
  )
}

export function stateJSON(state: MarketplaceSourceStateV1): string {
  return JSON.stringify(state)
}

export function committedSource(
  candidate: MarketplaceSourceCandidate,
  acceptedAt: string,
  previous: MarketplaceSourceRecordV1 | undefined
): MarketplaceSourceRecordV1 {
  const sameRootPredecessor =
    previous?.rootKeySpkiSha256 === candidate.config.rootKeySpkiSha256 ? previous : undefined
  return {
    schemaVersion: 1,
    sourceId: candidate.authority.sourceId,
    trustDomainId: candidate.authority.trustDomainId,
    origin: candidate.origin,
    normalizedSnapshotURL: candidate.config.snapshotUrl,
    expectedMarketplaceId: candidate.config.expectedMarketplaceId,
    channel: candidate.config.channel,
    rootKeyId: candidate.config.expectedKeyId,
    rootKeySpkiSha256: candidate.config.rootKeySpkiSha256,
    rootPublicKeyPem: candidate.config.rootPublicKeyPem,
    sourceGeneration: candidate.authority.sourceGeneration,
    predecessorRootFingerprint: candidate.requiresRootRotation
      ? candidate.previousRootFingerprint
      : (sameRootPredecessor?.predecessorRootFingerprint ?? null),
    rotationAt: candidate.requiresRootRotation
      ? acceptedAt
      : (sameRootPredecessor?.rotationAt ?? null)
  }
}

export function committedDomain(
  candidate: MarketplaceSourceCandidate,
  previous: MarketplaceTrustDomainRecordV1 | undefined,
  highWater: MarketplaceSourceTrustHighWaterV1
): MarketplaceTrustDomainRecordV1 {
  return {
    schemaVersion: 1,
    trustDomainId: candidate.authority.trustDomainId,
    expectedMarketplaceId: candidate.config.expectedMarketplaceId,
    currentRootFingerprint: candidate.config.rootKeySpkiSha256,
    retiredRootFingerprints:
      candidate.requiresRootRotation && previous
        ? [...previous.retiredRootFingerprints, previous.currentRootFingerprint]
        : (previous?.retiredRootFingerprints ?? []),
    highWater
  }
}

function upsertSource(
  values: readonly MarketplaceSourceRecordV1[],
  next: MarketplaceSourceRecordV1
): readonly MarketplaceSourceRecordV1[] {
  return values.some(({ sourceId }) => sourceId === next.sourceId)
    ? values.map((value) => (value.sourceId === next.sourceId ? next : value))
    : [...values, next]
}

function upsertDomain(
  values: readonly MarketplaceTrustDomainRecordV1[],
  next: MarketplaceTrustDomainRecordV1
): readonly MarketplaceTrustDomainRecordV1[] {
  return values.some(({ trustDomainId }) => trustDomainId === next.trustDomainId)
    ? values.map((value) => (value.trustDomainId === next.trustDomainId ? next : value))
    : [...values, next]
}

export function committedState(
  state: MarketplaceSourceStateV1,
  candidate: MarketplaceSourceCandidate,
  source: MarketplaceSourceRecordV1,
  domain: MarketplaceTrustDomainRecordV1
): MarketplaceSourceStateV1 {
  const switching = candidate.previousSourceId !== source.sourceId
  return {
    ...state,
    activeUserSourceId: candidate.origin === 'user' ? source.sourceId : state.activeUserSourceId,
    managedSourceId: candidate.origin === 'managed' ? source.sourceId : state.managedSourceId,
    nextGeneration: switching ? state.nextGeneration + 1 : state.nextGeneration,
    sources: upsertSource(state.sources, source),
    trustDomains: upsertDomain(state.trustDomains, domain)
  }
}

export function rootRotationRequirement(
  domain: MarketplaceTrustDomainRecordV1 | undefined,
  nextFingerprint: string
): { previous: string | null; required: boolean } {
  if (domain?.retiredRootFingerprints.includes(nextFingerprint)) {
    throw new Error('Marketplace source cannot restore a retired root key')
  }
  const previous = domain?.currentRootFingerprint ?? null
  const required = previous !== null && previous !== nextFingerprint
  if (
    required &&
    domain &&
    domain.retiredRootFingerprints.length >= MARKETPLACE_SOURCE_LIMITS.maxRetiredRoots
  ) {
    throw new Error('Marketplace root lineage history is full')
  }
  return { previous, required }
}

export function currentRootSource(
  state: MarketplaceSourceStateV1,
  domain: MarketplaceTrustDomainRecordV1 | undefined
): MarketplaceSourceRecordV1 | undefined {
  if (!domain) return undefined
  return state.sources
    .filter(
      (source) =>
        source.trustDomainId === domain.trustDomainId &&
        source.rootKeySpkiSha256 === domain.currentRootFingerprint
    )
    .sort((left, right) => right.sourceGeneration - left.sourceGeneration)[0]
}
