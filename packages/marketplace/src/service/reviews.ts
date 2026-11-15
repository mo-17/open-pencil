import { createMarketplaceSubmissionPresentation } from '../presentation'
import { findActiveMarketplacePublisherKey } from '../publisher/trust'
import { createMarketplaceSubmissionRevisionDiff } from '../revision-diff'
import {
  createMarketplaceSubmissionReviewerHistory,
  marketplaceSubmissionCheck,
  parseMarketplaceSubmissionCurrentCheckReport
} from '../submission-assurance'
import { parseMarketplaceIdentity, marketplaceListingDigest } from '../types'
import { currentTime } from './common'
import type { CreateMarketplaceServiceOptions, MarketplaceService } from './contracts'
import {
  verifySubmissionArtifacts,
  submissionAtRevision,
  inspectMarketplaceSubmissionAssurance
} from './submission/artifacts'

export function marketplaceReviewMethods(
  options: CreateMarketplaceServiceOptions,
  publicBaseURL: string
): Pick<
  MarketplaceService,
  | 'submissionPresentation'
  | 'submissionRevisionDiff'
  | 'submissionCurrentCheckReport'
  | 'submissionReviewerHistory'
> {
  return {
    async submissionPresentation(submissionIdValue, publisherIdValue) {
      const submissionId = parseMarketplaceIdentity(submissionIdValue, 'submission id')
      const publisherId = parseMarketplaceIdentity(publisherIdValue, 'publisher id')
      const state = await options.repository.snapshot()
      const submission = state.submissions.find(
        (candidate) => candidate.id === submissionId && candidate.publisherId === publisherId
      )
      if (!submission) return null
      const verified = await verifySubmissionArtifacts(
        options,
        publicBaseURL,
        state,
        submission,
        currentTime(options.now),
        false
      )
      return createMarketplaceSubmissionPresentation(
        submission,
        verified.manifest,
        verified.runtime
      )
    },
    async submissionRevisionDiff(submissionIdValue, publisherIdValue, fromRevision, toRevision) {
      const submissionId = parseMarketplaceIdentity(submissionIdValue, 'submission id')
      const publisherId = parseMarketplaceIdentity(publisherIdValue, 'publisher id')
      if (
        !Number.isSafeInteger(fromRevision) ||
        !Number.isSafeInteger(toRevision) ||
        fromRevision < 1 ||
        toRevision < 1 ||
        fromRevision >= toRevision
      ) {
        throw new TypeError('Submission revision diff must compare an older positive revision')
      }
      const state = await options.repository.snapshot()
      const submission = state.submissions.find(
        (candidate) => candidate.id === submissionId && candidate.publisherId === publisherId
      )
      if (!submission) return null
      const fromSubmission = submissionAtRevision(submission, fromRevision)
      const toSubmission = submissionAtRevision(submission, toRevision)
      const at = currentTime(options.now)
      const [fromVerified, toVerified] = await Promise.all([
        verifySubmissionArtifacts(options, publicBaseURL, state, fromSubmission, at, false),
        verifySubmissionArtifacts(options, publicBaseURL, state, toSubmission, at, false)
      ])
      const fromPresentation = createMarketplaceSubmissionPresentation(
        fromSubmission,
        fromVerified.manifest,
        fromVerified.runtime
      )
      const toPresentation = createMarketplaceSubmissionPresentation(
        toSubmission,
        toVerified.manifest,
        toVerified.runtime
      )
      return createMarketplaceSubmissionRevisionDiff(
        fromSubmission,
        toSubmission,
        fromPresentation,
        toPresentation
      )
    },
    async submissionCurrentCheckReport(submissionIdValue) {
      const submissionId = parseMarketplaceIdentity(submissionIdValue, 'submission id')
      const state = await options.repository.snapshot()
      const submission = state.submissions.find(({ id }) => id === submissionId)
      if (!submission) return null
      const evaluatedAt = currentTime(options.now)
      const { verifiedManifest, verifiedRuntime, runtimeArtifactDigest } =
        await inspectMarketplaceSubmissionAssurance(
          options,
          publicBaseURL,
          state,
          submission,
          evaluatedAt
        )
      const publisherActive = state.publishers.some(
        ({ id, status }) => id === submission.publisherId && status === 'active'
      )
      const ownershipActive = state.ownerships.some(
        ({ pluginId, publisherId, status }) =>
          pluginId === submission.coordinate.pluginId &&
          publisherId === submission.publisherId &&
          status === 'active'
      )
      const signingKeyActive =
        submission.signingKeyId !== null &&
        verifiedManifest !== null &&
        verifiedManifest.signingKeyId === submission.signingKeyId &&
        findActiveMarketplacePublisherKey(
          state,
          submission.publisherId,
          submission.signingKeyId,
          Date.parse(evaluatedAt)
        ) !== null
      const listingDigestValid =
        marketplaceListingDigest(submission.listing) === submission.listingDigest
      const manifestValid = verifiedManifest !== null
      let runtimeStatus: 'pass' | 'fail' | 'not_applicable' = 'not_applicable'
      if (submission.runtimeCoordinate) {
        runtimeStatus =
          verifiedRuntime &&
          runtimeArtifactDigest !== null &&
          verifiedRuntime.artifactDigest === runtimeArtifactDigest
            ? 'pass'
            : 'fail'
      }
      const checks = [
        marketplaceSubmissionCheck('publisher-active', publisherActive ? 'pass' : 'fail'),
        marketplaceSubmissionCheck('ownership-active', ownershipActive ? 'pass' : 'fail'),
        marketplaceSubmissionCheck('signing-key-active', signingKeyActive ? 'pass' : 'fail'),
        marketplaceSubmissionCheck('listing-digest-binding', listingDigestValid ? 'pass' : 'fail'),
        marketplaceSubmissionCheck(
          'manifest-artifact-signature-binding',
          manifestValid ? 'pass' : 'fail'
        ),
        marketplaceSubmissionCheck('runtime-artifact-signature-binding', runtimeStatus)
      ] as const
      return parseMarketplaceSubmissionCurrentCheckReport({
        schemaVersion: 1,
        scope: 'current',
        evaluatedAt,
        binding: {
          submissionId: submission.id,
          revision: submission.revision,
          publisherId: submission.publisherId,
          signingKeyId: submission.signingKeyId,
          coordinate: submission.coordinate,
          manifestDigest: submission.manifestDigest,
          artifactDigest: submission.artifactDigest,
          listingDigest: submission.listingDigest,
          runtime: submission.runtimeCoordinate
            ? {
                packageDigest: submission.runtimeCoordinate.packageDigest,
                artifactDigest: runtimeArtifactDigest,
                byteLength: submission.runtimeCoordinate.byteLength,
                kind: submission.runtimeCoordinate.kind
              }
            : null
        },
        valid: checks.every(({ status }) => status !== 'fail'),
        checks
      })
    },
    async submissionReviewerHistory(submissionId, query) {
      return createMarketplaceSubmissionReviewerHistory(
        await options.repository.snapshot(),
        submissionId,
        query
      )
    }
  }
}
