import { describe, expect, test } from 'bun:test'

import {
  parseGoogleDriveRefreshTokenEnvelope,
  parseGoogleDriveOAuthPublicMetadata,
  parseGoogleDriveRefreshTokenEnvelopeJSON,
  serializeGoogleDriveRefreshTokenEnvelope
} from '@/app/integrations/storage/google-drive/oauth/envelope'
import { MemoryGoogleDriveOAuthMetadataStore } from '@/app/integrations/storage/google-drive/oauth/metadata'
import {
  createGoogleDriveOAuthSession,
  GOOGLE_DRIVE_OAUTH_SCOPES,
  googleDriveRefreshTokenCredentialRef,
  type GoogleDriveOAuthError
} from '@/app/integrations/storage/google-drive/oauth/session'
import { GoogleDriveNativeError } from '@/app/tauri/google-drive'

import {
  NATIVE_OAUTH_ERROR_CASES,
  nativeBridge,
  testSession,
  VERSION_A,
  authorizationResult,
  VERSION_B,
  PUBLISHER_CLIENT,
  SELF_HOSTED_CLIENT,
  CLIENT_ID
} from '#tests/helpers/integrations/storage/google-drive/oauth/fixture'

describe('Google Drive OAuth session', () => {
  for (const [nativeCode, expectedCode] of NATIVE_OAUTH_ERROR_CASES) {
    test(`preserves native ${nativeCode} authorization failures`, async () => {
      const native = nativeBridge()
      const nativeError = new GoogleDriveNativeError(nativeCode, `Native ${nativeCode}`)
      native.bridge.authorize = async () => {
        throw nativeError
      }
      const { session } = testSession({ native })

      await expect(session.connect()).rejects.toMatchObject({
        code: expectedCode,
        message: nativeError.message,
        cause: nativeError
      } satisfies Partial<GoogleDriveOAuthError>)
    })
  }

  test('preserves the Broker retry delay without exposing a response body', async () => {
    const native = nativeBridge()
    const nativeError = new GoogleDriveNativeError(
      'oauth-broker-rate-limited',
      'OpenPencil OAuth Broker rate limit was reached',
      { retryAfterMs: 60_000 }
    )
    native.bridge.authorize = async () => {
      throw nativeError
    }
    const { session } = testSession({ native })

    await expect(session.connect()).rejects.toMatchObject({
      code: 'oauth-broker-rate-limited',
      retryAfterMs: 60_000,
      cause: nativeError
    } satisfies Partial<GoogleDriveOAuthError>)
  })

  test('retains the schema v1 storage bound for safe legacy reconnect identity', () => {
    const base = {
      schemaVersion: 1,
      authorizationVersion: VERSION_A,
      subject: 'google-subject-a'
    } as const
    expect(
      parseGoogleDriveRefreshTokenEnvelope({ ...base, refreshToken: 'r'.repeat(12 * 1024) })
        .refreshToken
    ).toHaveLength(12 * 1024)
    expect(() =>
      parseGoogleDriveRefreshTokenEnvelope({ ...base, refreshToken: 'r'.repeat(12 * 1024 + 1) })
    ).toThrow('Stored Google Drive authorization is invalid')
    expect(() =>
      parseGoogleDriveRefreshTokenEnvelope({ ...base, refreshToken: 'refresh token' })
    ).toThrow('Stored Google Drive authorization is invalid')
  })

  test('rejects a new refresh token beyond the Broker v1 request bound', async () => {
    const oversized = 'r'.repeat(8 * 1024 + 1)
    const native = nativeBridge(authorizationResult('google-subject-a', oversized))
    const { session } = testSession({ native })

    await expect(session.connect()).rejects.toMatchObject({
      code: 'token-response-invalid'
    } satisfies Partial<GoogleDriveOAuthError>)
    expect(native.revoked).toEqual([oversized])
  })

  test('keeps a legacy oversized credential reconnectable without using it', async () => {
    const native = nativeBridge()
    const { session, credentials } = testSession({ native, versions: [VERSION_A, VERSION_B] })
    await session.connect()
    const legacyCredential = serializeGoogleDriveRefreshTokenEnvelope({
      schemaVersion: 1,
      refreshToken: 'r'.repeat(8 * 1024 + 1),
      authorizationVersion: VERSION_A,
      subject: 'google-subject-a'
    })
    await credentials.manager.set(googleDriveRefreshTokenCredentialRef('default'), legacyCredential)
    session.dispose()

    await expect(session.status()).resolves.toMatchObject({
      state: 'invalid',
      reason: 'credential-invalid',
      repairable: true,
      repairAuthorities: [{ subject: 'google-subject-a', authorizationVersion: VERSION_A }]
    })
    await expect(session.getAccessToken()).rejects.toMatchObject({
      code: 'credential-invalid'
    } satisfies Partial<GoogleDriveOAuthError>)
    await expect(session.connect()).resolves.toMatchObject({
      authorizationVersion: VERSION_B,
      replacedAuthorities: [{ subject: 'google-subject-a', authorizationVersion: VERSION_A }]
    })
  })

  test('preserves semantic native failures while refreshing access tokens', async () => {
    let now = 0
    const native = nativeBridge()
    const { session } = testSession({ native, now: () => now })
    await session.connect()
    now = 3_600_000
    const nativeError = new GoogleDriveNativeError('userinfo-failed', 'Userinfo request failed')
    native.bridge.refresh = async () => {
      throw nativeError
    }

    await expect(session.getAccessToken()).rejects.toMatchObject({
      code: 'userinfo-failed',
      message: nativeError.message,
      cause: nativeError
    } satisfies Partial<GoogleDriveOAuthError>)
  })

  test('keeps native cancellation distinct from generic native failures', async () => {
    const native = nativeBridge()
    native.bridge.authorize = async () => {
      throw new GoogleDriveNativeError('cancelled', 'Native authorization cancelled')
    }
    const { session } = testSession({ native })

    await expect(session.connect()).rejects.toMatchObject({
      code: 'cancelled'
    } satisfies Partial<GoogleDriveOAuthError>)
  })

  test('stores refresh tokens separately from independently readable public metadata', async () => {
    const { session, credentials, metadata, native } = testSession()

    const connected = await session.connect()

    expect(connected).toEqual({
      profileId: 'default',
      subject: 'google-subject-a',
      email: 'google-subject-a@example.com',
      accountLabel: 'google-subject-a@example.com',
      authorizationVersion: VERSION_A,
      grantedScopes: GOOGLE_DRIVE_OAUTH_SCOPES,
      oauthClient: PUBLISHER_CLIENT,
      replacedAuthorities: []
    })
    const publicMetadata = await metadata.read('default')
    expect(JSON.stringify(publicMetadata)).not.toContain('refresh-token')
    expect(JSON.stringify(publicMetadata)).not.toContain('access-')
    expect(JSON.stringify(publicMetadata)).not.toContain('clientSecret')
    const rawCredential = await credentials.resolver.resolve({
      integrationId: 'google-drive',
      profileId: 'default',
      field: 'refresh-token'
    })
    expect(parseGoogleDriveRefreshTokenEnvelopeJSON(rawCredential as string)).toEqual({
      schemaVersion: 2,
      refreshToken: 'refresh-token-a',
      authorizationVersion: VERSION_A,
      subject: 'google-subject-a',
      oauthClient: PUBLISHER_CLIENT
    })
    expect(native.authorizeRequests).toEqual([{ oauthClient: { mode: 'publisher-broker' } }])
  })

  test('reuses an encrypted self-hosted client after restart without a publisher client', async () => {
    let now = 0
    const native = nativeBridge()
    const { session, credentials, metadata } = testSession({ native, now: () => now })

    const connected = await session.connect({ oauthClient: SELF_HOSTED_CLIENT })
    expect(connected.oauthClient).toEqual({
      mode: 'self-hosted-desktop',
      clientId: SELF_HOSTED_CLIENT.clientId
    })
    expect(native.authorizeRequests).toEqual([{ oauthClient: SELF_HOSTED_CLIENT }])
    expect(JSON.stringify(await metadata.read('default'))).not.toContain(
      SELF_HOSTED_CLIENT.clientSecret
    )
    const rawCredential = await credentials.resolver.resolve(
      googleDriveRefreshTokenCredentialRef('default')
    )
    expect(parseGoogleDriveRefreshTokenEnvelopeJSON(rawCredential as string)).toMatchObject({
      schemaVersion: 2,
      oauthClient: SELF_HOSTED_CLIENT
    })

    session.dispose()
    const restarted = createGoogleDriveOAuthSession({
      clientId: null,
      profileId: 'default',
      ...credentials,
      metadataStore: metadata,
      native: native.bridge,
      now: () => now
    })
    await expect(restarted.status()).resolves.toMatchObject({
      state: 'connected',
      oauthClient: {
        mode: 'self-hosted-desktop',
        clientId: SELF_HOSTED_CLIENT.clientId
      }
    })
    now = 3_600_000
    await restarted.getAccessToken()
    expect(native.refreshRequests.at(-1)).toMatchObject({
      oauthClient: SELF_HOSTED_CLIENT,
      refreshToken: 'refresh-token-a',
      expectedSubject: 'google-subject-a'
    })
  })

  test('uses durable work identity to reject a different account before persistence', async () => {
    const native = nativeBridge(authorizationResult('google-subject-b', 'unexpected-grant'))
    const { session } = testSession({ native })

    await expect(
      session.connect({
        oauthClient: SELF_HOSTED_CLIENT,
        expectedSubject: 'google-subject-a'
      })
    ).rejects.toMatchObject({ code: 'profile-account-mismatch' })
    expect(native.revoked).toEqual(['unexpected-grant'])
    expect(await session.status()).toEqual({ state: 'missing', profileId: 'default' })
  })

  test('repairs corrupt OAuth records when durable work supplies the trusted subject', async () => {
    const native = nativeBridge()
    const { session, credentials } = testSession({ native })
    await credentials.manager.set(googleDriveRefreshTokenCredentialRef('default'), '{corrupt')

    await expect(
      session.connect({
        oauthClient: SELF_HOSTED_CLIENT,
        expectedSubject: 'google-subject-a'
      })
    ).resolves.toMatchObject({
      subject: 'google-subject-a',
      oauthClient: {
        mode: 'self-hosted-desktop',
        clientId: SELF_HOSTED_CLIENT.clientId
      }
    })
    const stored = await credentials.resolver.resolve(
      googleDriveRefreshTokenCredentialRef('default')
    )
    expect(parseGoogleDriveRefreshTokenEnvelopeJSON(stored as string)).toMatchObject({
      schemaVersion: 2,
      subject: 'google-subject-a',
      oauthClient: SELF_HOSTED_CLIENT
    })
  })

  test('status validates the exact credential identity without exposing its token', async () => {
    const metadata = new MemoryGoogleDriveOAuthMetadataStore()
    await metadata.write(
      parseGoogleDriveOAuthPublicMetadata({
        schemaVersion: 1,
        profileId: 'work',
        subject: 'stable-subject',
        email: 'verified@example.com',
        authorizationVersion: VERSION_A,
        grantedScopes: GOOGLE_DRIVE_OAUTH_SCOPES
      })
    )
    let resolutionCount = 0
    const session = createGoogleDriveOAuthSession({
      clientId: CLIENT_ID,
      profileId: 'work',
      manager: {
        backend: 'native',
        availability: () => Promise.resolve('available'),
        status: () => Promise.resolve('configured'),
        set: () => Promise.resolve(),
        clear: () => Promise.resolve()
      },
      resolver: {
        resolve: () => {
          resolutionCount++
          return Promise.resolve(
            serializeGoogleDriveRefreshTokenEnvelope(
              parseGoogleDriveRefreshTokenEnvelope({
                schemaVersion: 1,
                refreshToken: 'status-only-refresh-token',
                subject: 'stable-subject',
                authorizationVersion: VERSION_A
              })
            )
          )
        }
      },
      metadataStore: metadata,
      native: nativeBridge().bridge
    })

    expect(await session.status()).toEqual({
      state: 'connected',
      profileId: 'work',
      subject: 'stable-subject',
      email: 'verified@example.com',
      accountLabel: 'verified@example.com',
      authorizationVersion: VERSION_A,
      grantedScopes: GOOGLE_DRIVE_OAUTH_SCOPES,
      oauthClient: PUBLISHER_CLIENT
    })
    expect(resolutionCount).toBe(1)
    expect(JSON.stringify(await session.status())).not.toContain('status-only-refresh-token')
  })

  test('rejects broadened scopes and unknown public metadata fields', async () => {
    const native = nativeBridge({
      ...authorizationResult(),
      grantedScopes: [...GOOGLE_DRIVE_OAUTH_SCOPES, 'https://www.googleapis.com/auth/drive']
    })
    const { session } = testSession({ native })

    await expect(session.connect()).rejects.toMatchObject({ code: 'scope-mismatch' })
    expect(() =>
      parseGoogleDriveOAuthPublicMetadata({
        schemaVersion: 1,
        profileId: 'default',
        subject: 'subject',
        authorizationVersion: VERSION_A,
        grantedScopes: GOOGLE_DRIVE_OAUTH_SCOPES,
        refreshToken: 'must-not-appear'
      })
    ).toThrow('Stored Google Drive account metadata is invalid')
  })
})
