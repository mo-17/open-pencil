import { createMarketplaceControlReader } from './control-reader'
import { baseURL } from './service/common'
import type { CreateMarketplaceServiceOptions, MarketplaceService } from './service/contracts'
import { marketplaceKeyMethods } from './service/keys'
import { marketplacePublicMethods } from './service/public'
import { marketplacePublisherMethods } from './service/publisher/index'
import { marketplaceReleaseMethods } from './service/releases'
import { marketplaceReviewMethods } from './service/reviews'
import { marketplaceSubmissionMethods } from './service/submission/index'
import { parseMarketplaceIdentity } from './types'
export {
  type MarketplaceRootTrust,
  type CreateMarketplaceServiceOptions,
  type RegisterMarketplacePublisherInput,
  type SubmitMarketplacePluginInput,
  type ReviseMarketplaceSubmissionInput,
  type MarketplaceSubmissionValidationV1,
  type MarketplacePublisherMutationCommand,
  type MarketplaceAuthenticatedMutationContext,
  type MarketplacePublisherActivationIntent,
  MARKETPLACE_PUBLIC_AUDIT_PAGE_LIMITS,
  type MarketplacePublicAuditPageQuery,
  type MarketplacePublicAuditPage,
  type MarketplaceService
} from './service/contracts'

export function createMarketplaceService(
  options: CreateMarketplaceServiceOptions
): MarketplaceService {
  if (options.root && Object.hasOwn(options.root, 'privateKey')) {
    throw new TypeError(
      'Marketplace service does not accept Root private keys; use the offline publication signer'
    )
  }
  const marketplaceId = parseMarketplaceIdentity(options.marketplaceId, 'marketplace id')
  const publicBaseURL = baseURL(options.publicBaseUrl)
  const root = options.root
    ? { ...options.root, keyId: parseMarketplaceIdentity(options.root.keyId, 'root key id') }
    : undefined
  const control = createMarketplaceControlReader(options.repository, options.now)

  return {
    control,
    marketplaceId,
    nonces: options.repository.nonces,
    snapshot: () => options.repository.snapshot(),
    ...marketplacePublisherMethods(options),
    ...marketplaceSubmissionMethods(options, publicBaseURL),
    ...marketplaceReleaseMethods(options, publicBaseURL),
    ...marketplaceReviewMethods(options, publicBaseURL),
    ...marketplaceKeyMethods(options),
    ...marketplacePublicMethods(options, marketplaceId, root)
  }
}
