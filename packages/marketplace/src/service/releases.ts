import { assertMarketplaceImpactAuthority, createMarketplaceImpactPreview } from '../impact'
import { marketplaceReleaseCoordinateKey } from '../types'
import { normalizedContext, currentTime } from './common'
import type { CreateMarketplaceServiceOptions, MarketplaceService } from './contracts'
import { verifySubmissionArtifacts } from './submission/artifacts'

export function marketplaceReleaseMethods(
  options: CreateMarketplaceServiceOptions,
  publicBaseURL: string
): Pick<MarketplaceService, 'moderateRelease' | 'yankRelease' | 'previewImpact'> {
  return {
    moderateRelease(coordinate, suspended, expectedHead, context) {
      const mutationContext = normalizedContext(context, currentTime(options.now))
      return options.repository.transaction(async (transaction) => {
        if (!suspended) {
          const state = transaction.snapshot()
          const release = state.releases.find(
            (entry) =>
              marketplaceReleaseCoordinateKey(entry.coordinate) ===
              marketplaceReleaseCoordinateKey(coordinate)
          )
          const submission = state.submissions.find((entry) => entry.id === release?.submissionId)
          if (!submission) throw new Error('Release submission is unavailable')
          if (
            !state.publishers.some(
              (publisher) =>
                publisher.id === submission.publisherId && publisher.status === 'active'
            )
          )
            throw new Error('Release publisher is not active')
          if (
            !state.ownerships.some(
              (owner) =>
                owner.pluginId === coordinate.pluginId &&
                owner.publisherId === submission.publisherId &&
                owner.status === 'active'
            )
          )
            throw new Error('Release ownership is not active')
          await verifySubmissionArtifacts(
            options,
            publicBaseURL,
            state,
            submission,
            mutationContext.time as string,
            true
          )
        }
        return transaction.moderateRelease(coordinate, suspended, expectedHead, mutationContext)
      })
    },
    yankRelease(coordinate, context, authorityDigest) {
      const mutationContext = normalizedContext(context, currentTime(options.now))
      return options.repository.transaction(async (transaction) => {
        await assertMarketplaceImpactAuthority(
          transaction.snapshot(),
          {
            operation: 'release.yank',
            coordinate,
            reason: mutationContext.reason as string
          },
          mutationContext.time as string,
          authorityDigest
        )
        return transaction.yankRelease(coordinate, mutationContext)
      })
    },
    async previewImpact(input) {
      return createMarketplaceImpactPreview(
        await options.repository.snapshot(),
        input,
        currentTime(options.now)
      )
    }
  }
}
