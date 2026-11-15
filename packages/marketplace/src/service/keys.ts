import { importEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'

import { parseMarketplaceIdentity } from '../types'
import { currentTime, activePublisherKey } from './common'
import type { CreateMarketplaceServiceOptions, MarketplaceService } from './contracts'

export function marketplaceKeyMethods(
  options: CreateMarketplaceServiceOptions
): Pick<MarketplaceService, 'resolveActivePublisherKey' | 'resolvePublisherKey'> {
  return {
    async resolveActivePublisherKey(publisherId, keyId, verifiedAt) {
      const state = await options.repository.snapshot()
      try {
        const at = verifiedAt ?? Date.parse(currentTime(options.now))
        if (!Number.isSafeInteger(at)) return null
        const trust = activePublisherKey(state, publisherId, keyId, at)
        return await importEd25519PublicKeyPem(trust.key.publicKeyPem)
      } catch {
        return null
      }
    },
    async resolvePublisherKey(publisherIdValue, keyIdValue) {
      const publisherId = parseMarketplaceIdentity(publisherIdValue, 'publisher id')
      const keyId = parseMarketplaceIdentity(keyIdValue, 'publisher key id')
      const state = await options.repository.snapshot()
      const key = state.publisherKeys.find(
        (candidate) => candidate.publisherId === publisherId && candidate.keyId === keyId
      )
      if (!key) return null
      try {
        return await importEd25519PublicKeyPem(key.publicKeyPem)
      } catch {
        return null
      }
    }
  }
}
