import { describe, expect, test } from 'bun:test'

import { parseGoogleDriveRefreshTokenEnvelopeJSON } from '@/app/integrations/storage/google-drive/oauth/envelope'
import {
  createGoogleDriveOAuthSession,
  googleDriveRefreshTokenCredentialRef,
  type GoogleDriveOAuthError
} from '@/app/integrations/storage/google-drive/oauth/session'

import {
  nativeBridge,
  testSession,
  VERSION_A,
  VERSION_B,
  authorizationResult,
  CLIENT_ID,
  VERSION_C
} from '#tests/helpers/integrations/storage/google-drive/oauth/fixture'

describe('Google Drive OAuth durable commit', () => {
  for (const boundary of ['staging-metadata', 'credential'] as const) {
    test(`rolls back a replacement when cancellation wins after the ${boundary} write`, async () => {
      const native = nativeBridge()
      const { session, credentials, metadata } = testSession({
        native,
        versions: [VERSION_A, VERSION_B]
      })
      await session.connect()
      const controller = new AbortController()
      const setCredential = credentials.manager.set.bind(credentials.manager)
      const writeMetadata = metadata.write.bind(metadata)
      credentials.manager.set = async (reference, value) => {
        await setCredential(reference, value)
        const envelope = parseGoogleDriveRefreshTokenEnvelopeJSON(value)
        if (boundary === 'credential' && envelope.authorizationVersion === VERSION_B) {
          controller.abort(new DOMException('cancelled after credential write', 'AbortError'))
        }
      }
      metadata.write = async (value) => {
        await writeMetadata(value)
        if (
          boundary === 'staging-metadata' &&
          value.authorizationVersion !== VERSION_A &&
          value.authorizationVersion !== VERSION_B
        ) {
          controller.abort(new DOMException('cancelled after staged metadata write', 'AbortError'))
        }
      }
      native.setAuthorization(
        authorizationResult('google-subject-a', `${boundary}-boundary-refresh-token`)
      )

      await expect(session.connect({ signal: controller.signal })).rejects.toMatchObject({
        code: 'cancelled'
      } satisfies Partial<GoogleDriveOAuthError>)

      expect(native.revoked).toContain(`${boundary}-boundary-refresh-token`)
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
  }

  test('stages a restart-safe mismatch before the synchronous final commit callback', async () => {
    const native = nativeBridge()
    const { session, credentials, metadata } = testSession({
      native,
      versions: [VERSION_A, VERSION_B]
    })
    await session.connect()
    const events: string[] = []
    let stagingVersion = ''
    const setCredential = credentials.manager.set.bind(credentials.manager)
    const writeMetadata = metadata.write.bind(metadata)
    credentials.manager.set = async (reference, value) => {
      const envelope = parseGoogleDriveRefreshTokenEnvelopeJSON(value)
      if (envelope.authorizationVersion === VERSION_B) events.push('credential')
      await setCredential(reference, value)
    }
    metadata.write = async (value) => {
      if (value.authorizationVersion === VERSION_B) events.push('final-metadata')
      else if (value.authorizationVersion !== VERSION_A) {
        stagingVersion = value.authorizationVersion
        events.push('staged-metadata')
      }
      await writeMetadata(value)
    }
    native.setAuthorization(authorizationResult('google-subject-a', 'committed-refresh-token'))

    await expect(
      session.connect({
        onCommitStart() {
          events.push('commit-start')
        }
      })
    ).resolves.toMatchObject({ authorizationVersion: VERSION_B })

    expect(stagingVersion).toMatch(/^[a-f0-9]{32}$/)
    expect(stagingVersion).not.toBe(VERSION_A)
    expect(stagingVersion).not.toBe(VERSION_B)
    expect(events).toEqual(['staged-metadata', 'credential', 'commit-start', 'final-metadata'])
  })

  test('commits when the caller aborts synchronously at the final commit point', async () => {
    const native = nativeBridge()
    const { session, credentials, metadata } = testSession({
      native,
      versions: [VERSION_A, VERSION_B]
    })
    await session.connect()
    const controller = new AbortController()
    native.setAuthorization(authorizationResult('google-subject-a', 'commit-point-refresh-token'))

    await expect(
      session.connect({
        signal: controller.signal,
        onCommitStart() {
          controller.abort(new DOMException('cancelled at commit point', 'AbortError'))
        }
      })
    ).resolves.toMatchObject({ authorizationVersion: VERSION_B })

    expect(controller.signal.aborted).toBe(true)
    expect((await metadata.read('default'))?.authorizationVersion).toBe(VERSION_B)
    const stored = await credentials.resolver.resolve(
      googleDriveRefreshTokenCredentialRef('default')
    )
    expect(parseGoogleDriveRefreshTokenEnvelopeJSON(stored as string)).toMatchObject({
      authorizationVersion: VERSION_B,
      refreshToken: 'commit-point-refresh-token'
    })
    await expect(session.status()).resolves.toMatchObject({
      state: 'connected',
      authorizationVersion: VERSION_B
    })
    expect(native.revoked).not.toContain('commit-point-refresh-token')
  })

  test('accepts a final metadata write error only after exact durable readback', async () => {
    const native = nativeBridge()
    const { session, metadata } = testSession({
      native,
      versions: [VERSION_A, VERSION_B]
    })
    await session.connect()
    const finalWriteFailure = new Error('final metadata acknowledgement failed')
    const writeMetadata = metadata.write.bind(metadata)
    metadata.write = async (value) => {
      await writeMetadata(value)
      if (value.authorizationVersion === VERSION_B) throw finalWriteFailure
    }
    native.setAuthorization(authorizationResult('google-subject-a', 'read-back-refresh-token'))

    await expect(session.connect()).resolves.toMatchObject({
      authorizationVersion: VERSION_B
    })
    await expect(session.status()).resolves.toMatchObject({
      state: 'connected',
      authorizationVersion: VERSION_B
    })
    expect(native.revoked).not.toContain('read-back-refresh-token')
  })

  test('preserves a real final commit when durable readback is unavailable', async () => {
    const native = nativeBridge()
    const { session, credentials, metadata } = testSession({
      native,
      versions: [VERSION_A, VERSION_B]
    })
    await session.connect()
    const finalWriteFailure = new Error('final metadata acknowledgement failed')
    const readbackFailure = new Error('metadata readback unavailable')
    const readMetadata = metadata.read.bind(metadata)
    const writeMetadata = metadata.write.bind(metadata)
    let readbackUnavailable = false
    metadata.read = async (profileId) => {
      if (readbackUnavailable) throw readbackFailure
      return readMetadata(profileId)
    }
    metadata.write = async (value) => {
      await writeMetadata(value)
      if (value.authorizationVersion === VERSION_B) {
        readbackUnavailable = true
        throw finalWriteFailure
      }
    }
    native.setAuthorization(
      authorizationResult('google-subject-a', 'unverified-committed-refresh-token')
    )

    const failure = await session.connect().catch((error: unknown) => error)

    expect(failure).toMatchObject({
      code: 'persistence-failed',
      message: 'Google Drive authorization storage outcome could not be verified'
    })
    expect((failure as Error).cause).toBeInstanceOf(AggregateError)
    expect(((failure as Error).cause as AggregateError).errors).toEqual([
      finalWriteFailure,
      readbackFailure
    ])
    expect(native.revoked).not.toContain('unverified-committed-refresh-token')
    await expect(session.status()).resolves.toMatchObject({
      state: 'invalid',
      reason: 'credential-invalid'
    })

    metadata.read = readMetadata
    metadata.write = writeMetadata
    const restarted = createGoogleDriveOAuthSession({
      clientId: CLIENT_ID,
      profileId: 'default',
      ...credentials,
      metadataStore: metadata,
      native: native.bridge
    })
    await expect(restarted.status()).resolves.toMatchObject({
      state: 'connected',
      authorizationVersion: VERSION_B
    })
  })

  test('preserves a restart-invalid staging mismatch when final write readback is unavailable', async () => {
    const native = nativeBridge()
    const { session, credentials, metadata } = testSession({
      native,
      versions: [VERSION_A, VERSION_B]
    })
    await session.connect()
    const finalWriteFailure = new Error('final metadata write failed')
    const readbackFailure = new Error('metadata readback unavailable')
    const readMetadata = metadata.read.bind(metadata)
    const writeMetadata = metadata.write.bind(metadata)
    let readbackUnavailable = false
    metadata.read = async (profileId) => {
      if (readbackUnavailable) throw readbackFailure
      return readMetadata(profileId)
    }
    metadata.write = async (value) => {
      if (value.authorizationVersion === VERSION_B) {
        readbackUnavailable = true
        throw finalWriteFailure
      }
      await writeMetadata(value)
    }
    native.setAuthorization(
      authorizationResult('google-subject-a', 'unverified-staged-refresh-token')
    )

    const failure = await session.connect().catch((error: unknown) => error)

    expect(failure).toMatchObject({
      code: 'persistence-failed',
      message: 'Google Drive authorization storage outcome could not be verified'
    })
    expect((failure as Error).cause).toBeInstanceOf(AggregateError)
    expect(((failure as Error).cause as AggregateError).errors).toEqual([
      finalWriteFailure,
      readbackFailure
    ])
    expect(native.revoked).not.toContain('unverified-staged-refresh-token')
    await expect(session.status()).resolves.toMatchObject({
      state: 'invalid',
      reason: 'credential-invalid'
    })

    metadata.read = readMetadata
    metadata.write = writeMetadata
    const persistedMetadata = await metadata.read('default')
    expect(persistedMetadata?.authorizationVersion).not.toBe(VERSION_A)
    expect(persistedMetadata?.authorizationVersion).not.toBe(VERSION_B)
    const restarted = createGoogleDriveOAuthSession({
      clientId: CLIENT_ID,
      profileId: 'default',
      ...credentials,
      metadataStore: metadata,
      native: native.bridge
    })
    await expect(restarted.status()).resolves.toMatchObject({
      state: 'invalid',
      reason: 'authority-mismatch'
    })
    await expect(restarted.getAccessToken()).rejects.toMatchObject({
      code: 'inconsistent-state'
    } satisfies Partial<GoogleDriveOAuthError>)
  })

  test('surfaces rollback failures and keeps restart state invalid through staging', async () => {
    const native = nativeBridge()
    const { session, credentials, metadata } = testSession({
      native,
      versions: [VERSION_A, VERSION_B, VERSION_C]
    })
    await session.connect()
    const persistenceFailure = new Error('credential replacement failed after write')
    const credentialRollbackFailure = new Error('credential rollback failed')
    const metadataRollbackFailure = new Error('metadata rollback failed')
    const setCredential = credentials.manager.set.bind(credentials.manager)
    const writeMetadata = metadata.write.bind(metadata)
    credentials.manager.set = async (reference, value) => {
      const envelope = parseGoogleDriveRefreshTokenEnvelopeJSON(value)
      if (envelope.authorizationVersion === VERSION_A) throw credentialRollbackFailure
      await setCredential(reference, value)
      if (envelope.authorizationVersion === VERSION_B) throw persistenceFailure
    }
    metadata.write = async (value) => {
      if (value.authorizationVersion === VERSION_A) throw metadataRollbackFailure
      await writeMetadata(value)
    }
    native.setRevokeError(new Error('replacement revoke failed'))
    native.setAuthorization(
      authorizationResult('google-subject-a', 'rollback-failure-refresh-token')
    )

    const failure = await session.connect().catch((error: unknown) => error)

    expect(failure).toMatchObject({ code: 'persistence-failed' })
    expect((failure as Error).cause).toBeInstanceOf(AggregateError)
    expect(((failure as Error).cause as AggregateError).errors).toEqual([
      persistenceFailure,
      credentialRollbackFailure,
      metadataRollbackFailure
    ])
    expect(native.revoked).not.toContain('rollback-failure-refresh-token')
    await expect(session.status()).resolves.toEqual({
      state: 'invalid',
      profileId: 'default',
      reason: 'credential-invalid',
      repairable: false,
      repairAuthorities: []
    })
    await expect(session.getAccessToken()).rejects.toMatchObject({
      code: 'persistence-failed'
    } satisfies Partial<GoogleDriveOAuthError>)

    const restarted = createGoogleDriveOAuthSession({
      clientId: CLIENT_ID,
      profileId: 'default',
      ...credentials,
      metadataStore: metadata,
      native: native.bridge
    })
    await expect(restarted.status()).resolves.toMatchObject({
      state: 'invalid',
      reason: 'authority-mismatch'
    })
    await expect(restarted.getAccessToken()).rejects.toMatchObject({
      code: 'inconsistent-state'
    } satisfies Partial<GoogleDriveOAuthError>)

    credentials.manager.set = setCredential
    metadata.write = writeMetadata
    native.setRevokeError(null)
    native.setAuthorization(authorizationResult('google-subject-a', 'recovered-refresh-token'))
    await expect(session.connect()).resolves.toMatchObject({
      authorizationVersion: VERSION_C
    })
    await expect(session.status()).resolves.toMatchObject({
      state: 'connected',
      authorizationVersion: VERSION_C
    })
  })
})
