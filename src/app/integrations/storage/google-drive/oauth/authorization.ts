import { isAbortError } from '@open-pencil/std/errors'
import { randomHex } from '@open-pencil/std/random'

import { credentialRef } from '@/app/settings/credentials/reference'
import {
  GoogleDriveNativeError,
  type GoogleDriveNativeAuthorizeResult,
  type GoogleDriveNativeOAuthClient,
  type GoogleDriveNativeRefreshResult
} from '@/app/tauri/google-drive'

import {
  type GoogleDriveOAuthErrorCode,
  GoogleDriveOAuthError,
  type GoogleDriveOAuthConnection,
  type GoogleDriveAccessToken
} from './contracts'
import {
  googleDriveAccountLabel,
  googleDriveOAuthClientPublic,
  GOOGLE_DRIVE_OAUTH_SCOPES,
  parseGoogleDriveOAuthClient,
  parseGoogleDriveOAuthPublicMetadata,
  parseGoogleDriveRefreshTokenEnvelope,
  parseGoogleDriveRefreshTokenEnvelopeJSON,
  type GoogleDriveOAuthClient,
  type GoogleDriveOAuthPublicMetadata,
  type GoogleDriveOAuthPublicClient,
  type GoogleDriveRefreshTokenEnvelope
} from './envelope'

const GOOGLE_DRIVE_INTEGRATION_ID = 'google-drive'

const GOOGLE_DRIVE_REFRESH_TOKEN_FIELD = 'refresh-token'

const GOOGLE_OAUTH_CLIENT_ID_PATTERN = /^[a-zA-Z0-9_-]{10,200}\.apps\.googleusercontent\.com$/

const MAX_OAUTH_TOKEN_LENGTH = 8 * 1024

export const ACCESS_TOKEN_EXPIRY_SKEW_MS = 60_000

const SEMANTIC_NATIVE_ERROR_CODES: Readonly<
  Partial<Record<GoogleDriveNativeError['code'], GoogleDriveOAuthErrorCode>>
> = {
  'oauth-denied': 'authorization-denied',
  timeout: 'authorization-timeout',
  'oauth-client-invalid': 'oauth-client-invalid',
  'authorization-grant-invalid': 'authorization-grant-invalid',
  'redirect-uri-mismatch': 'redirect-uri-mismatch',
  'token-request-invalid': 'token-request-invalid',
  'browser-open-failed': 'browser-open-failed',
  'network-failed': 'network-failed',
  'token-exchange-failed': 'token-exchange-failed',
  'token-response-invalid': 'token-response-invalid',
  'oauth-broker-rate-limited': 'oauth-broker-rate-limited',
  'oauth-broker-unavailable': 'oauth-broker-unavailable',
  'oauth-broker-misconfigured': 'oauth-broker-misconfigured',
  'oauth-broker-protocol-invalid': 'oauth-broker-protocol-invalid',
  'userinfo-failed': 'userinfo-failed',
  'scope-mismatch': 'scope-mismatch',
  'subject-mismatch': 'subject-mismatch'
}

function validatedClientId(value: string): string {
  if (value.length < 20 || value.length > 256 || !GOOGLE_OAUTH_CLIENT_ID_PATTERN.test(value)) {
    throw new GoogleDriveOAuthError('invalid-client-id', 'Google OAuth client ID is invalid')
  }
  return value
}

export function publisherOAuthClient(clientId: string | null): GoogleDriveOAuthClient | null {
  if (!clientId) return null
  try {
    return parseGoogleDriveOAuthClient({
      mode: 'publisher-broker',
      clientId: validatedClientId(clientId)
    })
  } catch (cause) {
    throw new GoogleDriveOAuthError('invalid-client-id', 'Google OAuth client ID is invalid', {
      cause
    })
  }
}

export function nativeOAuthClient(client: GoogleDriveOAuthClient): GoogleDriveNativeOAuthClient {
  return client.mode === 'publisher-broker'
    ? Object.freeze({ mode: 'publisher-broker' })
    : Object.freeze({
        mode: 'self-hosted-desktop',
        clientId: client.clientId,
        clientSecret: client.clientSecret
      })
}

export function randomAuthorizationVersion(): string {
  return randomHex(16)
}

export function validToken(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_OAUTH_TOKEN_LENGTH &&
    value.trim() === value &&
    !/\s/u.test(value) &&
    !/\p{Cc}/u.test(value)
  )
}

function validExpiry(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= 86_400
}

export function parsePreviousRefreshCredential(
  credential: string,
  hasTrustworthySubject: boolean
): GoogleDriveRefreshTokenEnvelope | null {
  try {
    return parseGoogleDriveRefreshTokenEnvelopeJSON(credential)
  } catch (cause) {
    if (hasTrustworthySubject) return null
    throw new GoogleDriveOAuthError(
      'inconsistent-state',
      'Google Drive authorization has no trustworthy account identity',
      { cause }
    )
  }
}

export function nativeFailure(error: unknown): GoogleDriveOAuthError {
  if (error instanceof GoogleDriveOAuthError) return error
  const cancelled =
    (error instanceof GoogleDriveNativeError && error.code === 'cancelled') || isAbortError(error)
  if (cancelled) {
    return new GoogleDriveOAuthError('cancelled', 'Google Drive authorization was cancelled', {
      cause: error
    })
  }
  if (error instanceof GoogleDriveNativeError) {
    const code = SEMANTIC_NATIVE_ERROR_CODES[error.code]
    if (code) {
      return new GoogleDriveOAuthError(code, error.message, {
        cause: error,
        ...(error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs })
      })
    }
  }
  return new GoogleDriveOAuthError('native-failed', 'Google Drive native authorization failed', {
    cause: error
  })
}

export function throwIfGoogleDriveOAuthAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  throw new GoogleDriveOAuthError('cancelled', 'Google Drive authorization was cancelled', {
    cause: signal.reason
  })
}

export function connection(
  metadata: GoogleDriveOAuthPublicMetadata,
  oauthClient: GoogleDriveOAuthClient | GoogleDriveOAuthPublicClient
): GoogleDriveOAuthConnection {
  return {
    profileId: metadata.profileId,
    subject: metadata.subject,
    ...(metadata.email ? { email: metadata.email } : {}),
    accountLabel: googleDriveAccountLabel(metadata),
    authorizationVersion: metadata.authorizationVersion,
    grantedScopes: GOOGLE_DRIVE_OAUTH_SCOPES,
    oauthClient: Object.freeze({ mode: oauthClient.mode, clientId: oauthClient.clientId })
  }
}

export function accessToken(
  result: GoogleDriveNativeAuthorizeResult | GoogleDriveNativeRefreshResult,
  authority: Pick<GoogleDriveOAuthPublicMetadata, 'authorizationVersion' | 'subject'>,
  now: number
): GoogleDriveAccessToken {
  if (!validToken(result.accessToken) || !validExpiry(result.expiresIn)) {
    throw new GoogleDriveOAuthError(
      'native-failed',
      'Google Drive returned an invalid access token'
    )
  }
  if (result.subject !== authority.subject) {
    throw new GoogleDriveOAuthError(
      'subject-mismatch',
      'Google Drive authorization belongs to a different account'
    )
  }
  return Object.freeze({
    accessToken: result.accessToken,
    expiresAt: now + result.expiresIn * 1000,
    authorizationVersion: authority.authorizationVersion,
    subject: authority.subject
  })
}

export function metadataFromAuthorization(
  profileId: string,
  authorizationVersion: string,
  result: GoogleDriveNativeAuthorizeResult,
  oauthClient: GoogleDriveOAuthClient
): GoogleDriveOAuthPublicMetadata {
  if (
    result.grantedScopes.length !== GOOGLE_DRIVE_OAUTH_SCOPES.length ||
    GOOGLE_DRIVE_OAUTH_SCOPES.some((scope, index) => result.grantedScopes[index] !== scope)
  ) {
    throw new GoogleDriveOAuthError(
      'scope-mismatch',
      'Google Drive did not grant the required scopes'
    )
  }
  return parseGoogleDriveOAuthPublicMetadata({
    schemaVersion: 2,
    profileId,
    subject: result.subject,
    ...(result.email ? { email: result.email } : {}),
    authorizationVersion,
    grantedScopes: result.grantedScopes,
    oauthClient: googleDriveOAuthClientPublic(oauthClient)
  })
}

export function envelopeFromAuthorization(
  authorizationVersion: string,
  result: GoogleDriveNativeAuthorizeResult,
  oauthClient: GoogleDriveOAuthClient
): GoogleDriveRefreshTokenEnvelope {
  if (!validToken(result.refreshToken)) {
    throw new GoogleDriveOAuthError(
      'token-response-invalid',
      'Google returned an invalid refresh token'
    )
  }
  return parseGoogleDriveRefreshTokenEnvelope({
    schemaVersion: 2,
    refreshToken: result.refreshToken,
    authorizationVersion,
    subject: result.subject,
    oauthClient
  })
}

export function googleDriveRefreshTokenCredentialRef(profileId: string) {
  try {
    return credentialRef(GOOGLE_DRIVE_INTEGRATION_ID, GOOGLE_DRIVE_REFRESH_TOKEN_FIELD, profileId)
  } catch (cause) {
    throw new GoogleDriveOAuthError('invalid-profile', 'Google Drive profile ID is invalid', {
      cause
    })
  }
}
