import { MemoryGoogleDriveOAuthMetadataStore } from '@/app/integrations/storage/google-drive/oauth/metadata'
import {
  createGoogleDriveOAuthSession,
  GOOGLE_DRIVE_OAUTH_SCOPES,
  type GoogleDriveOAuthErrorCode
} from '@/app/integrations/storage/google-drive/oauth/session'
import { MemoryCredentialStore } from '@/app/settings/credentials/memory'
import { createCredentialServices } from '@/app/settings/credentials/services'
import {
  type GoogleDriveNativeAuthorizeRequest,
  type GoogleDriveNativeAuthorizeResult,
  type GoogleDriveNativeBridge,
  type GoogleDriveNativeErrorCode,
  type GoogleDriveNativeRefreshRequest,
  type GoogleDriveNativeRefreshResult
} from '@/app/tauri/google-drive'

export const CLIENT_ID = '1234567890-test.apps.googleusercontent.com'

export const VERSION_A = 'a'.repeat(32)

export const VERSION_B = 'b'.repeat(32)

export const VERSION_C = 'c'.repeat(32)

export const PUBLISHER_CLIENT = { mode: 'publisher-broker', clientId: CLIENT_ID } as const

export const SELF_HOSTED_CLIENT = {
  mode: 'self-hosted-desktop',
  clientId: '1234567890-self-hosted.apps.googleusercontent.com',
  clientSecret: 'self-hosted-client-secret'
} as const

export const NATIVE_OAUTH_ERROR_CASES = [
  ['scope-mismatch', 'scope-mismatch'],
  ['subject-mismatch', 'subject-mismatch'],
  ['network-failed', 'network-failed'],
  ['timeout', 'authorization-timeout'],
  ['browser-open-failed', 'browser-open-failed'],
  ['oauth-denied', 'authorization-denied'],
  ['oauth-client-invalid', 'oauth-client-invalid'],
  ['authorization-grant-invalid', 'authorization-grant-invalid'],
  ['redirect-uri-mismatch', 'redirect-uri-mismatch'],
  ['token-request-invalid', 'token-request-invalid'],
  ['token-exchange-failed', 'token-exchange-failed'],
  ['token-response-invalid', 'token-response-invalid'],
  ['oauth-broker-rate-limited', 'oauth-broker-rate-limited'],
  ['oauth-broker-unavailable', 'oauth-broker-unavailable'],
  ['oauth-broker-misconfigured', 'oauth-broker-misconfigured'],
  ['oauth-broker-protocol-invalid', 'oauth-broker-protocol-invalid'],
  ['userinfo-failed', 'userinfo-failed']
] as const satisfies readonly (readonly [GoogleDriveNativeErrorCode, GoogleDriveOAuthErrorCode])[]

export function authorizationResult(
  subject = 'google-subject-a',
  refreshToken = 'refresh-token-a'
): GoogleDriveNativeAuthorizeResult {
  return {
    accessToken: `access-${subject}`,
    refreshToken,
    expiresIn: 3_600,
    grantedScopes: [...GOOGLE_DRIVE_OAUTH_SCOPES],
    subject,
    email: `${subject}@example.com`
  }
}

export function nativeBridge(initial = authorizationResult()) {
  let nextAuthorization = initial
  let refreshResult: GoogleDriveNativeRefreshResult = {
    accessToken: 'refreshed-access-token',
    expiresIn: 3_600,
    subject: initial.subject,
    email: initial.email
  }
  let refreshCalls = 0
  const authorizeRequests: GoogleDriveNativeAuthorizeRequest[] = []
  const refreshRequests: GoogleDriveNativeRefreshRequest[] = []
  const revoked: string[] = []
  let revokeError: Error | null = null
  const bridge: GoogleDriveNativeBridge = {
    authorize: (request) => {
      authorizeRequests.push(request)
      return Promise.resolve(nextAuthorization)
    },
    refresh: (request) => {
      refreshRequests.push(request)
      refreshCalls++
      return Promise.resolve(refreshResult)
    },
    revoke: async ({ token }) => {
      if (revokeError !== null) throw revokeError
      revoked.push(token)
    }
  }
  return {
    bridge,
    revoked,
    authorizeRequests,
    refreshRequests,
    refreshCalls: () => refreshCalls,
    setAuthorization(result: GoogleDriveNativeAuthorizeResult) {
      nextAuthorization = result
    },
    setRefresh(result: GoogleDriveNativeRefreshResult) {
      refreshResult = result
    },
    setRevokeError(error: Error | null) {
      revokeError = error
    }
  }
}

export function testSession(options?: {
  native?: ReturnType<typeof nativeBridge>
  profileId?: string
  now?: () => number
  versions?: string[]
}) {
  const store = new MemoryCredentialStore()
  const credentials = createCredentialServices(store)
  const metadata = new MemoryGoogleDriveOAuthMetadataStore()
  const native = options?.native ?? nativeBridge()
  const versions = options?.versions ?? [VERSION_A]
  let versionIndex = 0
  const session = createGoogleDriveOAuthSession({
    clientId: CLIENT_ID,
    profileId: options?.profileId ?? 'default',
    ...credentials,
    metadataStore: metadata,
    native: native.bridge,
    now: options?.now,
    randomAuthorizationVersion: () => versions[versionIndex++] ?? VERSION_B
  })
  return { session, store, credentials, metadata, native }
}
