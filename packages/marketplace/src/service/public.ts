import {
  parseMarketplaceSnapshotBytes,
  verifyMarketplaceSnapshot,
  type SignedMarketplaceSnapshotV1,
  type VerifiedMarketplaceSnapshot
} from '@open-pencil/plugin-contracts'

import { projectLiveMarketplaceListings, searchLiveMarketplaceListings } from '../live-listings'
import {
  MARKETPLACE_RELEASE_CHANNELS,
  parseMarketplaceIdentity,
  type MarketplaceStateV1
} from '../types'
import { currentTime } from './common'
import {
  type CreateMarketplaceServiceOptions,
  type MarketplaceRootTrust,
  type MarketplaceService,
  MARKETPLACE_PUBLIC_AUDIT_PAGE_LIMITS
} from './contracts'

export function marketplacePublicMethods(
  options: CreateMarketplaceServiceOptions,
  marketplaceId: string,
  root: MarketplaceRootTrust | undefined
): Pick<
  MarketplaceService,
  | 'artifact'
  | 'publicArtifact'
  | 'latestSnapshotArtifact'
  | 'latestSnapshot'
  | 'latestVerifiedSnapshot'
  | 'latestCatalog'
  | 'latestRuntimeIndex'
  | 'search'
  | 'listing'
  | 'publicAuditPage'
> {
  async function latestSnapshotFromState(
    state: MarketplaceStateV1
  ): Promise<SignedMarketplaceSnapshotV1 | null> {
    const publication = state.publications.at(-1)
    if (!publication) return null
    const artifact = await options.artifacts.get(publication.snapshotArtifactDigest)
    if (!artifact) throw new Error('Published marketplace snapshot artifact is unavailable')
    const snapshot = parseMarketplaceSnapshotBytes(artifact.bytes)
    if (snapshot.integrity.digest !== publication.snapshotDigest) {
      throw new Error('Published marketplace snapshot digest does not match repository state')
    }
    return snapshot
  }

  async function latestVerifiedSnapshotFromState(
    state: MarketplaceStateV1,
    at: string
  ): Promise<VerifiedMarketplaceSnapshot | null> {
    const snapshot = await latestSnapshotFromState(state)
    if (!snapshot) return null
    if (!root?.publicKey) throw new Error('Marketplace root public key is not configured')
    return verifyMarketplaceSnapshot(snapshot, root.publicKey, {
      expectedMarketplaceId: marketplaceId,
      expectedKeyId: root.keyId,
      now: at
    })
  }

  function immutablePublicState(): Promise<MarketplaceStateV1> {
    return options.repository.immutableSnapshot
      ? options.repository.immutableSnapshot()
      : options.repository.snapshot()
  }

  return {
    artifact: (digest) => options.artifacts.get(digest),
    async publicArtifact(digest) {
      const state = await immutablePublicState()
      const isPublic =
        state.releases.some(
          (release) =>
            release.artifactDigest === digest ||
            release.runtimeCoordinate?.packageUrl.endsWith(`/v1/artifacts/${digest}`)
        ) ||
        state.publications.some(
          (publication) =>
            publication.snapshotArtifactDigest === digest ||
            publication.runtimeIndexArtifactDigest === digest ||
            publication.catalogs.some(({ artifactDigest }) => artifactDigest === digest)
        )
      return isPublic ? options.artifacts.get(digest) : null
    },
    async latestSnapshotArtifact() {
      const publication = (await immutablePublicState()).publications.at(-1)
      if (!publication) return null
      const artifact = await options.artifacts.get(publication.snapshotArtifactDigest)
      if (!artifact) throw new Error('Published marketplace snapshot artifact is unavailable')
      return artifact
    },
    async latestSnapshot() {
      const state = await options.repository.snapshot()
      return latestSnapshotFromState(state)
    },
    async latestVerifiedSnapshot() {
      const state = await options.repository.snapshot()
      return latestVerifiedSnapshotFromState(state, currentTime(options.now))
    },
    async latestCatalog(channel) {
      if (!MARKETPLACE_RELEASE_CHANNELS.includes(channel)) {
        throw new TypeError('Marketplace catalog channel must be stable or beta')
      }
      const publication = (await immutablePublicState()).publications.at(-1)
      const digest = publication?.catalogs.find(
        (catalog) => catalog.channel === channel
      )?.artifactDigest
      return digest ? options.artifacts.get(digest) : null
    },
    async latestRuntimeIndex() {
      const publication = (await immutablePublicState()).publications.at(-1)
      return publication?.runtimeIndexArtifactDigest
        ? options.artifacts.get(publication.runtimeIndexArtifactDigest)
        : null
    },
    async search(searchOptions = {}) {
      const state = await immutablePublicState()
      const at = currentTime(options.now)
      const snapshot = await latestVerifiedSnapshotFromState(state, at)
      if (!snapshot) return []
      const listings = projectLiveMarketplaceListings(state, snapshot, Date.parse(at))
      return searchLiveMarketplaceListings(snapshot, listings, searchOptions)
    },
    async listing(pluginId) {
      const id = parseMarketplaceIdentity(pluginId, 'marketplace plugin id')
      const state = await immutablePublicState()
      const at = currentTime(options.now)
      const snapshot = await latestVerifiedSnapshotFromState(state, at)
      if (!snapshot) return null
      return (
        projectLiveMarketplaceListings(state, snapshot, Date.parse(at)).find(
          (candidate) => candidate.pluginId === id
        ) ?? null
      )
    },
    async publicAuditPage(query = {}) {
      const keys = Object.keys(query)
      if (keys.some((key) => key !== 'after' && key !== 'limit')) {
        throw new TypeError('Public audit query contains unknown fields')
      }
      const after = query.after ?? 0
      if (!Number.isSafeInteger(after) || after < 0) {
        throw new TypeError('Public audit after must be a non-negative safe integer')
      }
      const limit = query.limit ?? MARKETPLACE_PUBLIC_AUDIT_PAGE_LIMITS.defaultPageSize
      if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > MARKETPLACE_PUBLIC_AUDIT_PAGE_LIMITS.maxPageSize
      ) {
        throw new TypeError(
          `Public audit limit must be between 1 and ${MARKETPLACE_PUBLIC_AUDIT_PAGE_LIMITS.maxPageSize}`
        )
      }
      const auditEvents = (await immutablePublicState()).auditEvents
      if (after > auditEvents.length) {
        throw new TypeError('Public audit after references an unavailable sequence')
      }
      const end = Math.min(after + limit, auditEvents.length)
      return Object.freeze({
        events: Object.freeze(auditEvents.slice(after, end)),
        head: auditEvents.at(-1)?.eventHash ?? null,
        nextAfter: end < auditEvents.length ? end : null
      })
    }
  }
}
