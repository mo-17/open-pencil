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
import { MemoryCredentialStore } from '@/app/settings/credentials/memory'
import { createCredentialServices } from '@/app/settings/credentials/services'

import {
  nativeBridge,
  testSession,
  VERSION_A,
  VERSION_C,
  VERSION_B,
  authorizationResult,
  CLIENT_ID
} from '#tests/helpers/integrations/storage/google-drive/oauth/fixture'

describe('Google Drive OAuth grant repair and revocation', () => {
  test('repairs a credential-first crash only after exposing both same-account authorities', async () => {
    const native = nativeBridge()
    const { session, credentials, metadata } = testSession({
      native,
      versions: [VERSION_A, VERSION_C]
    })
    await session.connect()
    await credentials.manager.set(
      googleDriveRefreshTokenCredentialRef('default'),
      serializeGoogleDriveRefreshTokenEnvelope(
        parseGoogleDriveRefreshTokenEnvelope({
          schemaVersion: 1,
          refreshToken: 'credential-first-crash-token',
          subject: 'google-subject-a',
          authorizationVersion: VERSION_B
        })
      )
    )

    expect(await session.status()).toMatchObject({
      state: 'invalid',
      reason: 'authority-mismatch',
      repairable: true,
      repairAuthority: { subject: 'google-subject-a', authorizationVersion: VERSION_B },
      repairAuthorities: [
        { subject: 'google-subject-a', authorizationVersion: VERSION_B },
        { subject: 'google-subject-a', authorizationVersion: VERSION_A }
      ]
    })
    native.setAuthorization(authorizationResult('google-subject-a', 'replacement-after-crash'))
    const repaired = await session.connect()

    expect(repaired.authorizationVersion).toBe(VERSION_C)
    expect(repaired.replacedAuthorities).toEqual([
      { subject: 'google-subject-a', authorizationVersion: VERSION_B },
      { subject: 'google-subject-a', authorizationVersion: VERSION_A }
    ])
    expect((await metadata.read('default'))?.authorizationVersion).toBe(VERSION_C)
  })

  test('repairs a legacy metadata-first crash with credential authority as the primary preflight', async () => {
    const native = nativeBridge()
    const { session, metadata } = testSession({
      native,
      versions: [VERSION_A, VERSION_C]
    })
    await session.connect()
    await metadata.write(
      parseGoogleDriveOAuthPublicMetadata({
        schemaVersion: 1,
        profileId: 'default',
        subject: 'google-subject-a',
        email: 'google-subject-a@example.com',
        authorizationVersion: VERSION_B,
        grantedScopes: GOOGLE_DRIVE_OAUTH_SCOPES
      })
    )

    expect(await session.status()).toMatchObject({
      state: 'invalid',
      reason: 'authority-mismatch',
      repairable: true,
      repairAuthority: { subject: 'google-subject-a', authorizationVersion: VERSION_A },
      repairAuthorities: [
        { subject: 'google-subject-a', authorizationVersion: VERSION_A },
        { subject: 'google-subject-a', authorizationVersion: VERSION_B }
      ]
    })
    native.setAuthorization(authorizationResult('google-subject-a', 'replacement-after-crash'))
    const repaired = await session.connect()

    expect(repaired.authorizationVersion).toBe(VERSION_C)
    expect(repaired.replacedAuthorities).toEqual([
      { subject: 'google-subject-a', authorizationVersion: VERSION_A },
      { subject: 'google-subject-a', authorizationVersion: VERSION_B }
    ])
  })

  test('keeps authorizationVersion stable across a single-flight refresh', async () => {
    let now = 0
    const native = nativeBridge()
    const { session } = testSession({ native, now: () => now })
    await session.connect()
    now = 3_600_000

    const [first, second] = await Promise.all([session.getAccessToken(), session.getAccessToken()])

    expect(native.refreshCalls()).toBe(1)
    expect(first).toEqual(second)
    expect(first.authorizationVersion).toBe(VERSION_A)
    expect(first.subject).toBe('google-subject-a')
  })

  test('does not overwrite a profile when a new grant has a different subject', async () => {
    const native = nativeBridge()
    const { session, metadata, credentials } = testSession({
      native,
      versions: [VERSION_A, VERSION_B]
    })
    await session.connect()
    native.setAuthorization(authorizationResult('google-subject-b', 'refresh-token-b'))

    await expect(session.connect()).rejects.toMatchObject({
      code: 'profile-account-mismatch'
    } satisfies Partial<GoogleDriveOAuthError>)
    expect(native.revoked).toContain('refresh-token-b')
    expect((await metadata.read('default'))?.authorizationVersion).toBe(VERSION_A)
    const raw = await credentials.resolver.resolve({
      integrationId: 'google-drive',
      profileId: 'default',
      field: 'refresh-token'
    })
    expect(parseGoogleDriveRefreshTokenEnvelopeJSON(raw as string).subject).toBe('google-subject-a')
  })

  test('repairs missing credentials only after replacement OAuth proves the same subject', async () => {
    const native = nativeBridge()
    const { session, credentials, metadata } = testSession({
      native,
      versions: [VERSION_A, VERSION_B]
    })
    await session.connect()
    await credentials.manager.clear({
      integrationId: 'google-drive',
      profileId: 'default',
      field: 'refresh-token'
    })
    expect(await session.status()).toMatchObject({
      state: 'invalid',
      reason: 'credential-missing'
    })
    native.setAuthorization(authorizationResult('google-subject-a', 'replacement-refresh-token'))

    await expect(session.connect()).resolves.toMatchObject({
      subject: 'google-subject-a',
      authorizationVersion: VERSION_B
    })
    expect((await metadata.read('default'))?.authorizationVersion).toBe(VERSION_B)
    const raw = await credentials.resolver.resolve({
      integrationId: 'google-drive',
      profileId: 'default',
      field: 'refresh-token'
    })
    expect(parseGoogleDriveRefreshTokenEnvelopeJSON(raw as string)).toMatchObject({
      subject: 'google-subject-a',
      authorizationVersion: VERSION_B,
      refreshToken: 'replacement-refresh-token'
    })
  })

  test('does not repair missing credentials with a different subject', async () => {
    const native = nativeBridge()
    const { session, credentials, metadata } = testSession({
      native,
      versions: [VERSION_A, VERSION_B]
    })
    await session.connect()
    await credentials.manager.clear({
      integrationId: 'google-drive',
      profileId: 'default',
      field: 'refresh-token'
    })
    native.setAuthorization(authorizationResult('google-subject-b', 'replacement-refresh-token'))

    await expect(session.connect()).rejects.toMatchObject({ code: 'profile-account-mismatch' })
    expect(native.revoked).toContain('replacement-refresh-token')
    expect((await metadata.read('default'))?.authorizationVersion).toBe(VERSION_A)
    expect(await session.status()).toMatchObject({
      state: 'invalid',
      reason: 'credential-missing'
    })
  })

  test('keeps durable authorization when revoke fails until explicit local disconnect', async () => {
    const native = nativeBridge()
    const { session } = testSession({ native })
    await session.connect()
    native.setRevokeError(new Error('offline'))

    expect(await session.disconnect()).toEqual({
      outcome: 'revoke-failed',
      reason: 'native-failed'
    })
    expect((await session.status()).state).toBe('connected')
    expect(await session.disconnect({ mode: 'local-only' })).toEqual({
      outcome: 'disconnected',
      localOnly: true
    })
    expect(await session.status()).toEqual({ state: 'missing', profileId: 'default' })
  })

  test('fails closed outside Tauri when no native bridge is injected', async () => {
    const store = new MemoryCredentialStore()
    const credentials = createCredentialServices(store)
    const session = createGoogleDriveOAuthSession({
      clientId: CLIENT_ID,
      profileId: 'browser',
      ...credentials,
      metadataStore: new MemoryGoogleDriveOAuthMetadataStore()
    })

    expect(await session.status()).toEqual({ state: 'unsupported', profileId: 'browser' })
    await expect(session.connect()).rejects.toMatchObject({ code: 'unsupported' })
    await expect(session.getAccessToken()).rejects.toMatchObject({ code: 'unsupported' })
  })

  test('surfaces native authorization cancellation without persisting a grant', async () => {
    const native = nativeBridge()
    native.bridge.authorize = (_request, signal) => {
      signal?.throwIfAborted()
      return Promise.reject(new DOMException('cancelled', 'AbortError'))
    }
    const { session } = testSession({ native })

    await expect(session.connect()).rejects.toMatchObject({ code: 'cancelled' })
    expect(await session.status()).toEqual({ state: 'missing', profileId: 'default' })
  })

  test('revokes a completed native grant when cancellation wins before persistence', async () => {
    const native = nativeBridge()
    const { session, credentials, metadata } = testSession({
      native,
      versions: [VERSION_A, VERSION_B]
    })
    await session.connect()
    const controller = new AbortController()
    native.bridge.authorize = async () => {
      controller.abort(new DOMException('cancelled after native authorization', 'AbortError'))
      return authorizationResult('google-subject-a', 'late-cancel-refresh-token')
    }

    await expect(session.connect({ signal: controller.signal })).rejects.toMatchObject({
      code: 'cancelled'
    } satisfies Partial<GoogleDriveOAuthError>)

    expect(native.revoked).toContain('late-cancel-refresh-token')
    expect(await session.status()).toMatchObject({
      state: 'connected',
      authorizationVersion: VERSION_A
    })
    expect((await metadata.read('default'))?.authorizationVersion).toBe(VERSION_A)
    const stored = await credentials.resolver.resolve(
      googleDriveRefreshTokenCredentialRef('default')
    )
    expect(parseGoogleDriveRefreshTokenEnvelopeJSON(stored as string)).toMatchObject({
      authorizationVersion: VERSION_A,
      refreshToken: 'refresh-token-a'
    })
  })
})
