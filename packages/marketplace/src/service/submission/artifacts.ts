import {
  artifactDigestFromURL,
  inspectMarketplaceArtifact,
  type MarketplaceArtifactStore
} from '#marketplace/artifacts'
import { findActiveMarketplacePublisherKey } from '#marketplace/publisher/trust'
import {
  activePublisherKey,
  publicListing,
  encoder,
  artifactURL
} from '#marketplace/service/common'
import type {
  MarketplaceSubmissionValidationV1,
  CreateMarketplaceServiceOptions,
  SubmitMarketplacePluginInput
} from '#marketplace/service/contracts'
import {
  MARKETPLACE_RELEASE_CHANNELS,
  parseMarketplaceSubmission,
  parseMarketplaceIdentity,
  marketplaceListingDigest,
  parseMarketplaceReleaseCoordinate,
  parseMarketplaceTimestamp,
  type MarketplaceListingMetadataV1,
  type MarketplaceStateV1,
  type MarketplaceSubmissionV1
} from '#marketplace/types'

import {
  parsePluginRuntimePackageBytes,
  parseVersionedPluginManifest,
  parseVersionedPluginPackageBytes,
  parsePluginRuntimePackage,
  pluginRuntimePackageCanonicalByteLength,
  serializeVersionedPluginManifest,
  serializePluginRuntimePackage,
  verifyVersionedPluginPackage,
  verifyPluginRuntimePackage,
  type PluginManifest,
  type SignedPluginRuntimePackageV1,
  type VerifiedPluginRuntimePackage
} from '@open-pencil/plugin-contracts'
import { importEd25519PublicKeyPem } from '@open-pencil/scene-graph/signed-manifest'

export interface PreparedMarketplaceSubmission {
  readonly validation: MarketplaceSubmissionValidationV1
  readonly manifestBytes: Uint8Array
  readonly runtimeBytes: Uint8Array | null
  readonly listing: MarketplaceListingMetadataV1
  readonly runtimeCoordinate: MarketplaceSubmissionV1['runtimeCoordinate']
  readonly signingPublicKeyPem: string
}

export function preparedSubmissionRecord(
  prepared: PreparedMarketplaceSubmission,
  publicBaseURL: string,
  id: string,
  publisherId = prepared.validation.publisherId
) {
  const { validation } = prepared
  return {
    id,
    publisherId,
    coordinate: validation.coordinate,
    manifestDigest: validation.manifestDigest,
    artifactDigest: validation.artifactDigest,
    manifestUrl: artifactURL(publicBaseURL, validation.artifactDigest),
    listing: prepared.listing,
    listingDigest: validation.listingDigest,
    runtimeCoordinate: prepared.runtimeCoordinate,
    signingKeyId: validation.signingKeyId,
    authenticatedRequestKeyId: validation.authenticatedRequestKeyId
  }
}

export async function prepareSubmission(
  _options: CreateMarketplaceServiceOptions,
  publicBaseURL: string,
  state: MarketplaceStateV1,
  input: SubmitMarketplacePluginInput,
  at: string,
  allowedSubmissionId?: string,
  skipAvailability = false
): Promise<PreparedMarketplaceSubmission> {
  const submissionId = parseMarketplaceIdentity(input.id, 'submission id')
  const publisherId = parseMarketplaceIdentity(input.publisherId, 'publisher id')
  if (!MARKETPLACE_RELEASE_CHANNELS.includes(input.channel)) {
    throw new TypeError('Marketplace submission channel must be stable or beta')
  }
  const atMilliseconds = Date.parse(parseMarketplaceTimestamp(at, 'submission time'))
  const manifest = parseVersionedPluginManifest(input.manifest)
  const trust = activePublisherKey(state, publisherId, manifest.publisher.keyId, atMilliseconds)
  const authenticatedRequestKeyId = parseMarketplaceIdentity(
    input.authenticatedRequestKeyId ?? manifest.publisher.keyId,
    'authenticated request key id'
  )
  if (
    !findActiveMarketplacePublisherKey(
      state,
      publisherId,
      authenticatedRequestKeyId,
      atMilliseconds
    )
  ) {
    throw new Error(
      `Authenticated request key ${authenticatedRequestKeyId} is not active at the submission time`
    )
  }
  const publicKey = await importEd25519PublicKeyPem(trust.key.publicKeyPem)
  const verified = await verifyVersionedPluginPackage(manifest, publicKey, {
    expectedKeyId: trust.key.keyId
  })
  if (verified.manifest.publisher.id !== publisherId) {
    throw new Error('Plugin manifest publisher does not match the authenticated publisher')
  }
  if (!trust.ownership(verified.manifest.plugin.id)) {
    throw new Error('Publisher does not own the submitted plugin id')
  }
  const coordinate = parseMarketplaceReleaseCoordinate({
    pluginId: verified.manifest.plugin.id,
    version: verified.manifest.plugin.version,
    channel: input.channel
  })
  const coordinateKey = `${coordinate.pluginId}@${coordinate.version}#${coordinate.channel}`
  if (
    !skipAvailability &&
    state.submissions.some(
      (submission) => submission.id === submissionId && submission.id !== allowedSubmissionId
    )
  ) {
    throw new Error(`Submission ${submissionId} already exists`)
  }
  if (
    !skipAvailability &&
    state.submissions.some(
      (submission) =>
        `${submission.coordinate.pluginId}@${submission.coordinate.version}#${submission.coordinate.channel}` ===
          coordinateKey && submission.id !== allowedSubmissionId
    )
  ) {
    throw new Error(`Release coordinate ${coordinateKey} already has a submission`)
  }
  const listing = publicListing(input.listing)
  const listingDigest = marketplaceListingDigest(listing)
  const manifestBytes = encoder.encode(serializeVersionedPluginManifest(verified.manifest))
  const manifestArtifact = inspectMarketplaceArtifact(manifestBytes)
  let runtimeBytes: Uint8Array | null = null
  let runtimeCoordinate: MarketplaceSubmissionV1['runtimeCoordinate'] = null
  let runtimePackageDigest: string | null = null
  let runtimeArtifactDigest: string | null = null
  let runtimeByteLength: number | null = null
  if (input.runtimePackage !== undefined) {
    const runtimePackage = parsePluginRuntimePackage(input.runtimePackage)
    const verifiedRuntime = await verifyPluginRuntimePackage(runtimePackage, publicKey, {
      expectedPluginId: coordinate.pluginId,
      expectedPluginVersion: coordinate.version,
      expectedPublisherId: publisherId,
      expectedKeyId: trust.key.keyId,
      expectedDeclarativeManifestDigest: verified.verifiedDigest
    })
    runtimeBytes = encoder.encode(serializePluginRuntimePackage(runtimePackage))
    const runtimeArtifact = inspectMarketplaceArtifact(runtimeBytes)
    runtimePackageDigest = verifiedRuntime.verifiedDigest
    runtimeArtifactDigest = runtimeArtifact.digest
    runtimeByteLength = pluginRuntimePackageCanonicalByteLength(runtimePackage)
    runtimeCoordinate = {
      packageDigest: verifiedRuntime.verifiedDigest,
      packageUrl: artifactURL(publicBaseURL, runtimeArtifact.digest),
      byteLength: runtimeByteLength,
      kind: runtimePackage.runtime.kind
    }
  }
  return Object.freeze({
    validation: Object.freeze({
      valid: true,
      publisherId,
      coordinate,
      signingKeyId: trust.key.keyId,
      authenticatedRequestKeyId,
      manifestDigest: verified.verifiedDigest,
      artifactDigest: manifestArtifact.digest,
      listingDigest,
      runtimePackageDigest,
      runtimeArtifactDigest,
      manifestByteLength: manifestArtifact.byteLength,
      runtimeByteLength
    }),
    manifestBytes,
    runtimeBytes,
    listing,
    runtimeCoordinate,
    signingPublicKeyPem: trust.key.publicKeyPem
  })
}

export async function persistPreparedSubmissionArtifacts(
  artifacts: MarketplaceArtifactStore,
  prepared: PreparedMarketplaceSubmission
): Promise<void> {
  const manifestArtifact = await artifacts.put(prepared.manifestBytes)
  if (manifestArtifact.digest !== prepared.validation.artifactDigest) {
    throw new Error('Marketplace artifact store changed the validated manifest digest')
  }
  if (prepared.runtimeBytes) {
    const runtimeArtifact = await artifacts.put(prepared.runtimeBytes)
    if (runtimeArtifact.digest !== prepared.validation.runtimeArtifactDigest) {
      throw new Error('Marketplace artifact store changed the validated runtime digest')
    }
  }
}

interface VerifiedMarketplaceSubmissionManifestArtifact {
  readonly signingKeyId: string
  readonly manifest: PluginManifest
  readonly publicKey: CryptoKey
}

interface VerifiedMarketplaceSubmissionRuntimeArtifact {
  readonly artifactDigest: string
  readonly byteLength: number
  readonly runtimePackage: SignedPluginRuntimePackageV1
  readonly verification: VerifiedPluginRuntimePackage
}

interface VerifiedMarketplaceSubmissionArtifacts {
  readonly signingKeyId: string
  readonly manifest: PluginManifest
  readonly runtime: Readonly<{
    artifactDigest: string
    byteLength: number
    runtimePackage: SignedPluginRuntimePackageV1
    verification: VerifiedPluginRuntimePackage
  }> | null
}

async function verifySubmissionManifestArtifact(
  options: CreateMarketplaceServiceOptions,
  publicBaseURL: string,
  state: MarketplaceStateV1,
  submission: MarketplaceSubmissionV1,
  at: string,
  requireActiveKey: boolean
): Promise<VerifiedMarketplaceSubmissionManifestArtifact> {
  if (submission.manifestUrl !== artifactURL(publicBaseURL, submission.artifactDigest)) {
    throw new Error('Submission manifest URL is not its immutable artifact URL')
  }
  const artifact = await options.artifacts.get(submission.artifactDigest)
  if (!artifact) throw new Error('Submission manifest artifact is unavailable')
  const verifiedArtifact = inspectMarketplaceArtifact(artifact.bytes, submission.artifactDigest)
  const manifest = parseVersionedPluginPackageBytes(verifiedArtifact.bytes)
  const signingKeyId = manifest.publisher.keyId
  if (submission.signingKeyId !== null && submission.signingKeyId !== signingKeyId) {
    throw new Error('Submission signing key does not match its signed manifest')
  }
  const key = requireActiveKey
    ? findActiveMarketplacePublisherKey(state, submission.publisherId, signingKeyId, Date.parse(at))
    : state.publisherKeys.find(
        (candidate) =>
          candidate.publisherId === submission.publisherId && candidate.keyId === signingKeyId
      )
  if (!key) {
    throw new Error(
      requireActiveKey
        ? 'Submission signing key is not active at publication time'
        : 'Submission signing key is unavailable'
    )
  }
  const publicKey = await importEd25519PublicKeyPem(key.publicKeyPem)
  const verified = await verifyVersionedPluginPackage(manifest, publicKey, {
    expectedKeyId: signingKeyId
  })
  if (
    verified.verifiedDigest !== submission.manifestDigest ||
    verified.manifest.plugin.id !== submission.coordinate.pluginId ||
    verified.manifest.plugin.version !== submission.coordinate.version ||
    verified.manifest.publisher.id !== submission.publisherId
  ) {
    throw new Error('Submission identity does not match its signed manifest artifact')
  }
  return Object.freeze({
    signingKeyId,
    manifest: verified.manifest,
    publicKey
  })
}

async function verifySubmissionRuntimeArtifact(
  options: CreateMarketplaceServiceOptions,
  publicBaseURL: string,
  submission: MarketplaceSubmissionV1,
  verifiedManifest: VerifiedMarketplaceSubmissionManifestArtifact
): Promise<VerifiedMarketplaceSubmissionRuntimeArtifact> {
  const coordinate = submission.runtimeCoordinate
  if (!coordinate) throw new Error('Submission has no runtime artifact')
  const runtimeArtifactDigest = artifactDigestFromURL(coordinate.packageUrl, publicBaseURL)
  const runtimeArtifact = await options.artifacts.get(runtimeArtifactDigest)
  if (!runtimeArtifact) throw new Error('Submission runtime artifact is unavailable')
  const runtimeBytes = inspectMarketplaceArtifact(
    runtimeArtifact.bytes,
    runtimeArtifactDigest
  ).bytes
  const runtimePackage = parsePluginRuntimePackageBytes(runtimeBytes)
  const verifiedRuntime = await verifyPluginRuntimePackage(
    runtimePackage,
    verifiedManifest.publicKey,
    {
      expectedPluginId: submission.coordinate.pluginId,
      expectedPluginVersion: submission.coordinate.version,
      expectedPublisherId: submission.publisherId,
      expectedKeyId: verifiedManifest.signingKeyId,
      expectedDeclarativeManifestDigest: submission.manifestDigest
    }
  )
  if (
    verifiedRuntime.verifiedDigest !== coordinate.packageDigest ||
    pluginRuntimePackageCanonicalByteLength(runtimePackage) !== coordinate.byteLength ||
    runtimePackage.runtime.kind !== coordinate.kind
  ) {
    throw new Error('Submission runtime identity does not match its signed artifact')
  }
  return Object.freeze({
    artifactDigest: runtimeArtifactDigest,
    byteLength: coordinate.byteLength,
    runtimePackage,
    verification: verifiedRuntime
  })
}

export async function verifySubmissionArtifacts(
  options: CreateMarketplaceServiceOptions,
  publicBaseURL: string,
  state: MarketplaceStateV1,
  submission: MarketplaceSubmissionV1,
  at: string,
  requireActiveKey: boolean
): Promise<VerifiedMarketplaceSubmissionArtifacts> {
  const verifiedManifest = await verifySubmissionManifestArtifact(
    options,
    publicBaseURL,
    state,
    submission,
    at,
    requireActiveKey
  )
  const runtime = submission.runtimeCoordinate
    ? await verifySubmissionRuntimeArtifact(options, publicBaseURL, submission, verifiedManifest)
    : null
  return Object.freeze({
    signingKeyId: verifiedManifest.signingKeyId,
    manifest: verifiedManifest.manifest,
    runtime
  })
}

interface MarketplaceSubmissionAssuranceInspection {
  readonly verifiedManifest: VerifiedMarketplaceSubmissionManifestArtifact | null
  readonly verifiedRuntime: VerifiedMarketplaceSubmissionRuntimeArtifact | null
  readonly runtimeArtifactDigest: string | null
}

export async function inspectMarketplaceSubmissionAssurance(
  options: CreateMarketplaceServiceOptions,
  publicBaseURL: string,
  state: MarketplaceStateV1,
  submission: MarketplaceSubmissionV1,
  evaluatedAt: string
): Promise<MarketplaceSubmissionAssuranceInspection> {
  let verifiedManifest: VerifiedMarketplaceSubmissionManifestArtifact | null
  try {
    verifiedManifest = await verifySubmissionManifestArtifact(
      options,
      publicBaseURL,
      state,
      submission,
      evaluatedAt,
      false
    )
  } catch {
    verifiedManifest = null
  }
  let verifiedRuntime: VerifiedMarketplaceSubmissionRuntimeArtifact | null = null
  if (submission.runtimeCoordinate && verifiedManifest) {
    try {
      verifiedRuntime = await verifySubmissionRuntimeArtifact(
        options,
        publicBaseURL,
        submission,
        verifiedManifest
      )
    } catch {
      verifiedRuntime = null
    }
  }
  let runtimeArtifactDigest: string | null = null
  if (submission.runtimeCoordinate) {
    try {
      runtimeArtifactDigest = artifactDigestFromURL(
        submission.runtimeCoordinate.packageUrl,
        publicBaseURL
      )
    } catch {
      runtimeArtifactDigest = null
    }
  }
  return Object.freeze({ verifiedManifest, verifiedRuntime, runtimeArtifactDigest })
}

export function submissionAtRevision(
  submission: MarketplaceSubmissionV1,
  revisionValue: number
): MarketplaceSubmissionV1 {
  if (!Number.isSafeInteger(revisionValue) || revisionValue < 1) {
    throw new TypeError('Submission revision must be a positive safe integer')
  }
  if (revisionValue === submission.revision) return submission
  if (revisionValue > submission.revision) {
    throw new TypeError('Submission revision is unavailable')
  }
  const historical = submission.revisionHistory[revisionValue - 1]
  if (historical.revision !== revisionValue) {
    throw new TypeError('Submission revision is unavailable')
  }
  return parseMarketplaceSubmission({
    ...submission,
    signingKeyId: historical.signingKeyId,
    authenticatedRequestKeyId: historical.authenticatedRequestKeyId,
    manifestDigest: historical.manifestDigest,
    artifactDigest: historical.artifactDigest,
    manifestUrl: historical.manifestUrl,
    listing: historical.listing,
    listingDigest: historical.listingDigest,
    runtimeCoordinate: historical.runtimeCoordinate,
    revision: historical.revision,
    revisionCreatedAt: historical.createdAt,
    revisionHistory: submission.revisionHistory.slice(0, historical.revision - 1),
    status: historical.supersededFromStatus,
    updatedAt: historical.supersededAt,
    statusReason: historical.supersededReason
  })
}
