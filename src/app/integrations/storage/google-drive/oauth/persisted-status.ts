import { connection } from './authorization'
import {
  type GoogleDriveOAuthRepairAuthority,
  type PreviousAuthorization,
  type ReplacementAuthorization,
  GoogleDriveOAuthError,
  type GoogleDriveOAuthStatus,
  type MetadataObservation,
  type InvalidRefreshObservation,
  type RefreshObservation
} from './contracts'
import {
  googleDriveOAuthClientPublic,
  googleDriveOAuthPublicClientsEqual,
  isGoogleDriveOAuthPublicMetadataV1,
  isGoogleDriveOAuthPublicMetadataV2,
  isGoogleDriveRefreshTokenEnvelopeV1,
  isGoogleDriveRefreshTokenEnvelopeV2,
  type GoogleDriveOAuthClient,
  type GoogleDriveOAuthPublicMetadata,
  type GoogleDriveRefreshTokenEnvelope
} from './envelope'

export function storedOAuthClient(
  metadata: GoogleDriveOAuthPublicMetadata,
  refresh: GoogleDriveRefreshTokenEnvelope,
  publisher: GoogleDriveOAuthClient | null
): GoogleDriveOAuthClient | null {
  if (
    isGoogleDriveOAuthPublicMetadataV1(metadata) &&
    isGoogleDriveRefreshTokenEnvelopeV1(refresh)
  ) {
    return publisher
  }
  if (
    !isGoogleDriveOAuthPublicMetadataV2(metadata) ||
    !isGoogleDriveRefreshTokenEnvelopeV2(refresh)
  ) {
    return null
  }
  if (
    !googleDriveOAuthPublicClientsEqual(
      metadata.oauthClient,
      googleDriveOAuthClientPublic(refresh.oauthClient)
    )
  ) {
    return null
  }
  if (
    refresh.oauthClient.mode === 'publisher-broker' &&
    (!publisher || publisher.clientId !== refresh.oauthClient.clientId)
  ) {
    return null
  }
  return refresh.oauthClient
}

function repairAuthority(
  value: Pick<GoogleDriveOAuthPublicMetadata, 'subject' | 'authorizationVersion'>
): GoogleDriveOAuthRepairAuthority {
  return Object.freeze({
    subject: value.subject,
    authorizationVersion: value.authorizationVersion
  })
}

export function durableAuthorities(
  ...values: readonly (GoogleDriveOAuthPublicMetadata | GoogleDriveRefreshTokenEnvelope | null)[]
): readonly GoogleDriveOAuthRepairAuthority[] {
  const candidates = new Map<string, GoogleDriveOAuthRepairAuthority>()
  for (const value of values) {
    if (!value) continue
    const authority = repairAuthority(value)
    candidates.set(`${authority.subject}\u0000${authority.authorizationVersion}`, authority)
  }
  return Object.freeze([...candidates.values()])
}

export function stagedAuthorizationVersion(
  previous: PreviousAuthorization,
  replacement: ReplacementAuthorization
): string {
  const finalVersion = replacement.metadata.authorizationVersion
  const blocked = new Set([
    finalVersion,
    previous.metadata?.authorizationVersion,
    previous.refresh?.authorizationVersion
  ])
  for (const prefix of '0123456789abcdef') {
    const candidate = `${prefix}${finalVersion.slice(1)}`
    if (!blocked.has(candidate)) return candidate
  }
  throw new GoogleDriveOAuthError(
    'persistence-failed',
    'Google Drive authorization staging could not be created'
  )
}

export function invalidStatus(
  profileId: string,
  reason: Extract<GoogleDriveOAuthStatus, { state: 'invalid' }>['reason'],
  authorities: readonly GoogleDriveOAuthRepairAuthority[],
  repairable: boolean,
  primary?: GoogleDriveOAuthRepairAuthority
): GoogleDriveOAuthStatus {
  return {
    state: 'invalid',
    profileId,
    reason,
    repairable,
    repairAuthorities: authorities,
    ...(primary ? { repairAuthority: primary } : {})
  }
}

function statusForInvalidRefreshObservation(
  profileId: string,
  metadata: MetadataObservation,
  refresh: InvalidRefreshObservation
): GoogleDriveOAuthStatus {
  const authority = metadata.state === 'valid' ? repairAuthority(metadata.value) : undefined
  let reason: Extract<GoogleDriveOAuthStatus, { state: 'invalid' }>['reason'] = 'credential-invalid'
  if (metadata.state === 'invalid') reason = 'metadata-invalid'
  else if (refresh.state === 'missing') reason = 'credential-missing'
  return invalidStatus(
    profileId,
    reason,
    metadata.state === 'valid' ? durableAuthorities(metadata.value) : [],
    authority !== undefined,
    authority
  )
}

export function statusFromRecords(
  profileId: string,
  credentialStatus: 'configured' | 'missing' | 'locked' | 'unavailable',
  metadata: MetadataObservation,
  publisher: GoogleDriveOAuthClient | null,
  refresh?: RefreshObservation
): GoogleDriveOAuthStatus {
  if (credentialStatus === 'locked') return { state: 'locked', profileId }
  if (credentialStatus === 'unavailable') return { state: 'unavailable', profileId }
  if (credentialStatus === 'missing') {
    if (metadata.state === 'invalid') return invalidStatus(profileId, 'metadata-invalid', [], false)
    if (metadata.state === 'missing') return { state: 'missing', profileId }
    const authority = repairAuthority(metadata.value)
    return invalidStatus(
      profileId,
      'credential-missing',
      durableAuthorities(metadata.value),
      true,
      authority
    )
  }
  if (!refresh || refresh.state === 'locked') return { state: 'locked', profileId }
  if (refresh.state === 'unavailable') return { state: 'unavailable', profileId }
  if (refresh.state === 'missing' || refresh.state === 'invalid') {
    return statusForInvalidRefreshObservation(profileId, metadata, refresh)
  }
  const refreshAuthority = repairAuthority(refresh.value)
  if (metadata.state === 'invalid') {
    return invalidStatus(
      profileId,
      'metadata-invalid',
      durableAuthorities(refresh.value),
      true,
      refreshAuthority
    )
  }
  if (metadata.state === 'missing') {
    return invalidStatus(
      profileId,
      'metadata-missing',
      durableAuthorities(refresh.value),
      true,
      refreshAuthority
    )
  }
  if (
    refresh.value.subject !== metadata.value.subject ||
    refresh.value.authorizationVersion !== metadata.value.authorizationVersion
  ) {
    const sameSubject = refresh.value.subject === metadata.value.subject
    return invalidStatus(
      profileId,
      'authority-mismatch',
      durableAuthorities(refresh.value, metadata.value),
      sameSubject,
      sameSubject ? refreshAuthority : undefined
    )
  }
  const oauthClient = storedOAuthClient(metadata.value, refresh.value, publisher)
  if (!oauthClient) {
    return invalidStatus(
      profileId,
      'credential-invalid',
      durableAuthorities(refresh.value, metadata.value),
      true,
      refreshAuthority
    )
  }
  return { state: 'connected', ...connection(metadata.value, oauthClient) }
}
