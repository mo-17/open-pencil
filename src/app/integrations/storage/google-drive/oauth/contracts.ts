import type { StorageRetryErrorOptions } from '@/app/integrations/storage/types'
import { type CredentialManager, type CredentialResolver } from '@/app/settings/credentials/types'
import {
  type GoogleDriveNativeAuthorizeResult,
  type GoogleDriveNativeBridge
} from '@/app/tauri/google-drive'

import {
  type GOOGLE_DRIVE_OAUTH_SCOPES,
  type GoogleDriveOAuthClient,
  type GoogleDriveOAuthPublicMetadata,
  type GoogleDriveOAuthPublicClient,
  type GoogleDriveSelfHostedDesktopOAuthClient,
  type GoogleDriveRefreshTokenEnvelope
} from './envelope'
import { type GoogleDriveOAuthMetadataStore } from './metadata'

export type GoogleDriveOAuthErrorCode =
  | 'unsupported'
  | 'cancelled'
  | 'invalid-client-id'
  | 'self-hosted-credentials-required'
  | 'invalid-profile'
  | 'busy'
  | 'credential-locked'
  | 'credential-unavailable'
  | 'credential-missing'
  | 'credential-invalid'
  | 'metadata-invalid'
  | 'inconsistent-state'
  | 'profile-account-mismatch'
  | 'authorization-denied'
  | 'authorization-timeout'
  | 'oauth-client-invalid'
  | 'authorization-grant-invalid'
  | 'redirect-uri-mismatch'
  | 'token-request-invalid'
  | 'browser-open-failed'
  | 'network-failed'
  | 'token-exchange-failed'
  | 'token-response-invalid'
  | 'oauth-broker-rate-limited'
  | 'oauth-broker-unavailable'
  | 'oauth-broker-misconfigured'
  | 'oauth-broker-protocol-invalid'
  | 'userinfo-failed'
  | 'scope-mismatch'
  | 'subject-mismatch'
  | 'persistence-failed'
  | 'native-failed'

type GoogleDriveOAuthErrorOptions = StorageRetryErrorOptions

export class GoogleDriveOAuthError extends Error {
  readonly retryAfterMs: number | undefined

  constructor(
    readonly code: GoogleDriveOAuthErrorCode,
    message: string,
    options?: GoogleDriveOAuthErrorOptions
  ) {
    super(message, options)
    this.name = 'GoogleDriveOAuthError'
    const retryAfterMs = options?.retryAfterMs
    this.retryAfterMs =
      Number.isSafeInteger(retryAfterMs) &&
      (retryAfterMs as number) > 0 &&
      (retryAfterMs as number) <= 300_000
        ? retryAfterMs
        : undefined
  }
}

export class GoogleDriveOAuthCommitOutcomeUnverifiedError extends Error {
  constructor(readonly failure: GoogleDriveOAuthError) {
    super(failure.message)
    this.name = 'GoogleDriveOAuthCommitOutcomeUnverifiedError'
  }
}

export type GoogleDriveOAuthConnection = {
  profileId: string
  subject: string
  email?: string
  accountLabel: string
  authorizationVersion: string
  grantedScopes: typeof GOOGLE_DRIVE_OAUTH_SCOPES
  oauthClient: GoogleDriveOAuthPublicClient
}

export type GoogleDriveOAuthRepairAuthority = Readonly<{
  subject: string
  authorizationVersion: string
}>

export type GoogleDriveOAuthConnectResult = GoogleDriveOAuthConnection & {
  /** Non-secret durable authorities that the completed grant safely replaces. */
  replacedAuthorities: readonly GoogleDriveOAuthRepairAuthority[]
}

export type GoogleDriveOAuthStatus =
  | { state: 'unsupported'; profileId: string }
  | { state: 'missing'; profileId: string }
  | { state: 'locked'; profileId: string }
  | { state: 'unavailable'; profileId: string }
  | {
      state: 'invalid'
      profileId: string
      reason:
        | 'metadata-invalid'
        | 'metadata-missing'
        | 'credential-missing'
        | 'credential-invalid'
        | 'authority-mismatch'
      repairable: boolean
      /** Bounded non-secret authorities observed across credential and public metadata records. */
      repairAuthorities: readonly GoogleDriveOAuthRepairAuthority[]
      /** Credential authority first when it is trustworthy; retained for narrow callers. */
      repairAuthority?: GoogleDriveOAuthRepairAuthority
    }
  | ({ state: 'connected' } & GoogleDriveOAuthConnection)

export type GoogleDriveAccessToken = {
  accessToken: string
  expiresAt: number
  authorizationVersion: string
  subject: string
}

export type GoogleDriveDisconnectResult =
  | { outcome: 'disconnected'; localOnly: boolean }
  | {
      outcome: 'revoke-failed'
      reason:
        | 'credential-locked'
        | 'credential-unavailable'
        | 'credential-invalid'
        | 'native-failed'
    }

export type GoogleDriveDisconnectOptions = {
  mode?: 'revoke' | 'local-only'
}

export type CreateGoogleDriveOAuthSessionOptions = {
  /** Publisher-managed build client ID. May be absent for self-hosted-only builds. */
  clientId: string | null
  profileId: string
  manager: CredentialManager
  resolver: CredentialResolver
  metadataStore?: GoogleDriveOAuthMetadataStore
  native?: GoogleDriveNativeBridge
  now?: () => number
  randomAuthorizationVersion?: () => string
}

export type StoredAuthority = {
  metadata: GoogleDriveOAuthPublicMetadata
  refresh: GoogleDriveRefreshTokenEnvelope
  oauthClient: GoogleDriveOAuthClient
}

export type GoogleDriveOAuthConnectClient =
  | Readonly<{ mode: 'publisher-broker' }>
  | GoogleDriveSelfHostedDesktopOAuthClient

export type GoogleDriveOAuthConnectOptions = Readonly<{
  signal?: AbortSignal
  oauthClient?: GoogleDriveOAuthConnectClient
  /** Durable profile work can constrain replacement even if OAuth records were lost. */
  expectedSubject?: string
  /** Synchronously marks the final metadata write as an irreversible local commit. */
  onCommitStart?: () => void
}>

export type MetadataObservation =
  | { state: 'valid'; value: GoogleDriveOAuthPublicMetadata }
  | { state: 'missing' }
  | { state: 'invalid' }

export type RefreshObservation =
  | { state: 'valid'; value: GoogleDriveRefreshTokenEnvelope }
  | { state: 'missing' }
  | { state: 'invalid' }
  | { state: 'locked' }
  | { state: 'unavailable' }

export type InvalidRefreshObservation = Extract<
  RefreshObservation,
  { state: 'missing' } | { state: 'invalid' }
>

export type PreviousAuthorization = {
  metadata: GoogleDriveOAuthPublicMetadata | null
  credential: string | null
  refresh: GoogleDriveRefreshTokenEnvelope | null
}

export type ReplacementAuthorization = {
  result: GoogleDriveNativeAuthorizeResult
  metadata: GoogleDriveOAuthPublicMetadata
  refresh: GoogleDriveRefreshTokenEnvelope
}

export type ReplacementPersistenceObservation =
  | { state: 'committed' }
  | { state: 'not-committed' }
  | { state: 'unavailable'; cause: unknown }
