import {
  type MarketplaceListingSearchOptions,
  type MarketplacePluginListingV1,
  type SignedMarketplaceSnapshotV1,
  type VerifiedMarketplaceSnapshot
} from '@open-pencil/plugin-contracts'

import { type MarketplaceArtifact, type MarketplaceArtifactStore } from '../artifacts'
import { type MarketplaceNonceStore } from '../auth'
import { type MarketplaceControlReader } from '../control-reader'
import { type MarketplaceImpactPreviewV1, type MarketplaceImpactRequest } from '../impact'
import { type MarketplaceSubmissionPresentationV1 } from '../presentation'
import {
  type MarketplacePublisherMutationExecution,
  type MarketplaceVerifiedPublisherMutationRequest
} from '../publisher/idempotency'
import {
  type MarketplacePublisherMutationAuthority,
  type MarketplaceRepository
} from '../repository'
import { type MarketplaceSubmissionRevisionDiffV1 } from '../revision-diff'
import {
  type MarketplaceSubmissionCurrentCheckReportV1,
  type MarketplaceSubmissionReviewerHistoryQuery,
  type MarketplaceSubmissionReviewerHistoryV1
} from '../submission-assurance'
import {
  type MarketplaceAuditEventV1,
  type MarketplaceListingMetadataV1,
  type MarketplaceMutationContext,
  type MarketplaceOwnershipV1,
  type MarketplaceOwnershipStatus,
  type MarketplacePublisherKeyV1,
  type MarketplacePublisherKeyStatus,
  type MarketplacePublisherStatus,
  type MarketplacePublisherV1,
  type MarketplaceReleaseChannel,
  type MarketplaceReleaseCoordinateV1,
  type MarketplaceReleaseV1,
  type MarketplaceStateV1,
  type MarketplaceSubmissionStatus,
  type MarketplaceSubmissionV1,
  type RegisterMarketplacePublisherKeyInput
} from '../types'

export interface MarketplaceRootTrust {
  keyId: string
  publicKey?: CryptoKey
}

export interface CreateMarketplaceServiceOptions {
  repository: MarketplaceRepository
  artifacts: MarketplaceArtifactStore
  marketplaceId: string
  publicBaseUrl: string
  root?: MarketplaceRootTrust
  now?: () => Date
}

export interface RegisterMarketplacePublisherInput {
  publisher: { id: string; displayName: string }
  key: RegisterMarketplacePublisherKeyInput
}

export interface SubmitMarketplacePluginInput {
  id: string
  publisherId: string
  channel: MarketplaceReleaseChannel
  manifest: unknown
  listing: MarketplaceListingMetadataV1
  runtimePackage?: unknown
  authenticatedRequestKeyId?: string
}

export interface ReviseMarketplaceSubmissionInput {
  publisherId: string
  expectedRevision: number
  channel: MarketplaceReleaseChannel
  manifest: unknown
  listing: MarketplaceListingMetadataV1
  runtimePackage?: unknown
}

export interface MarketplaceSubmissionValidationV1 {
  valid: true
  publisherId: string
  coordinate: MarketplaceReleaseCoordinateV1
  signingKeyId: string
  authenticatedRequestKeyId: string
  manifestDigest: string
  artifactDigest: string
  listingDigest: string
  runtimePackageDigest: string | null
  runtimeArtifactDigest: string | null
  manifestByteLength: number
  runtimeByteLength: number | null
}

export type MarketplacePublisherMutationCommand =
  | { readonly type: 'publisher.register'; readonly input: RegisterMarketplacePublisherInput }
  | {
      readonly type: 'ownership.request'
      readonly pluginId: string
      readonly publisherId: string
    }
  | {
      readonly type: 'key.rotate'
      readonly input: RegisterMarketplacePublisherKeyInput
    }
  | {
      readonly type: 'submission.create'
      readonly input: SubmitMarketplacePluginInput
    }
  | {
      readonly type: 'submission.revise'
      readonly submissionId: string
      readonly input: Omit<ReviseMarketplaceSubmissionInput, 'channel'>
    }
  | {
      readonly type: 'submission.withdraw'
      readonly submissionId: string
      readonly publisherId: string
      readonly reason: string
    }

export interface MarketplaceAuthenticatedMutationContext extends MarketplaceMutationContext {
  authenticatedRequestKeyId?: string
}

export type MarketplacePublisherActivationIntent = 'approve' | 'reactivate'

export const MARKETPLACE_PUBLIC_AUDIT_PAGE_LIMITS = Object.freeze({
  defaultPageSize: 1_000,
  maxPageSize: 1_000
})

export interface MarketplacePublicAuditPageQuery {
  readonly after?: number
  readonly limit?: number
}

export interface MarketplacePublicAuditPage {
  readonly events: readonly MarketplaceAuditEventV1[]
  readonly head: string | null
  readonly nextAfter: number | null
}

export interface MarketplaceService {
  moderateRelease(
    coordinate: MarketplaceReleaseCoordinateV1,
    suspended: boolean,
    expectedHead: string,
    context: MarketplaceMutationContext
  ): Promise<MarketplaceReleaseV1>
  readonly control: MarketplaceControlReader
  readonly marketplaceId: string
  readonly nonces: MarketplaceNonceStore
  snapshot(): Promise<MarketplaceStateV1>
  registerPublisher(
    input: RegisterMarketplacePublisherInput,
    context: MarketplaceMutationContext
  ): Promise<MarketplacePublisherV1>
  registerPublisherKey(
    input: RegisterMarketplacePublisherKeyInput,
    context: MarketplaceMutationContext,
    authority?: MarketplacePublisherMutationAuthority
  ): Promise<MarketplacePublisherKeyV1>
  transitionPublisher(
    publisherId: string,
    status: MarketplacePublisherStatus,
    context: MarketplaceMutationContext,
    authorityDigest?: string,
    activationIntent?: MarketplacePublisherActivationIntent
  ): Promise<MarketplacePublisherV1>
  transitionPublisherKey(
    keyId: string,
    status: MarketplacePublisherKeyStatus,
    context: MarketplaceMutationContext,
    authorityDigest?: string
  ): Promise<MarketplacePublisherKeyV1>
  requestOwnership(
    pluginId: string,
    publisherId: string,
    context: MarketplaceMutationContext,
    authority?: MarketplacePublisherMutationAuthority
  ): Promise<MarketplaceOwnershipV1>
  transitionOwnership(
    pluginId: string,
    status: MarketplaceOwnershipStatus,
    context: MarketplaceMutationContext,
    authorityDigest?: string
  ): Promise<MarketplaceOwnershipV1>
  submit(
    input: SubmitMarketplacePluginInput,
    context: MarketplaceMutationContext
  ): Promise<MarketplaceSubmissionV1>
  validateSubmission(
    input: SubmitMarketplacePluginInput
  ): Promise<MarketplaceSubmissionValidationV1>
  executePublisherMutation(
    request: MarketplaceVerifiedPublisherMutationRequest,
    command: MarketplacePublisherMutationCommand,
    verifiedAt: number
  ): Promise<MarketplacePublisherMutationExecution>
  reviseSubmission(
    submissionId: string,
    input: ReviseMarketplaceSubmissionInput,
    context: MarketplaceAuthenticatedMutationContext
  ): Promise<MarketplaceSubmissionV1>
  transitionSubmission(
    submissionId: string,
    status: MarketplaceSubmissionStatus,
    context: MarketplaceMutationContext,
    authorityDigest?: string
  ): Promise<MarketplaceSubmissionV1>
  withdrawSubmission(
    submissionId: string,
    publisherId: string,
    reason: string,
    context: Omit<MarketplaceMutationContext, 'reason'>,
    authority?: MarketplacePublisherMutationAuthority
  ): Promise<MarketplaceSubmissionV1>
  publishSubmission(
    submissionId: string,
    context: MarketplaceMutationContext,
    authorityDigest?: string
  ): Promise<MarketplaceReleaseV1>
  yankRelease(
    coordinate: MarketplaceReleaseCoordinateV1,
    context: MarketplaceMutationContext,
    authorityDigest?: string
  ): Promise<MarketplaceReleaseV1>
  previewImpact(input: MarketplaceImpactRequest): Promise<MarketplaceImpactPreviewV1>
  submissionPresentation(
    submissionId: string,
    publisherId: string
  ): Promise<MarketplaceSubmissionPresentationV1 | null>
  submissionRevisionDiff(
    submissionId: string,
    publisherId: string,
    fromRevision: number,
    toRevision: number
  ): Promise<MarketplaceSubmissionRevisionDiffV1 | null>
  submissionCurrentCheckReport(
    submissionId: string
  ): Promise<MarketplaceSubmissionCurrentCheckReportV1 | null>
  submissionReviewerHistory(
    submissionId: string,
    query: MarketplaceSubmissionReviewerHistoryQuery
  ): Promise<MarketplaceSubmissionReviewerHistoryV1 | null>
  resolveActivePublisherKey(
    publisherId: string,
    keyId: string,
    verifiedAt?: number
  ): Promise<CryptoKey | null>
  resolvePublisherKey(publisherId: string, keyId: string): Promise<CryptoKey | null>
  artifact(digest: string): Promise<MarketplaceArtifact | null>
  publicArtifact(digest: string): Promise<MarketplaceArtifact | null>
  latestSnapshotArtifact(): Promise<MarketplaceArtifact | null>
  latestSnapshot(): Promise<SignedMarketplaceSnapshotV1 | null>
  latestVerifiedSnapshot(): Promise<VerifiedMarketplaceSnapshot | null>
  latestCatalog(channel: MarketplaceReleaseChannel): Promise<MarketplaceArtifact | null>
  latestRuntimeIndex(): Promise<MarketplaceArtifact | null>
  search(options?: MarketplaceListingSearchOptions): Promise<readonly MarketplacePluginListingV1[]>
  listing(pluginId: string): Promise<MarketplacePluginListingV1 | null>
  publicAuditPage(query?: MarketplacePublicAuditPageQuery): Promise<MarketplacePublicAuditPage>
}
