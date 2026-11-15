import { IS_TAURI } from '@open-pencil/core/constants'

import { CredentialStoreError } from '@/app/settings/credentials/types'
import {
  googleDriveNativeBridge,
  type GoogleDriveNativeAuthorizeResult,
  type GoogleDriveNativeRefreshResult
} from '@/app/tauri/google-drive'

import {
  publisherOAuthClient,
  googleDriveRefreshTokenCredentialRef,
  randomAuthorizationVersion,
  parsePreviousRefreshCredential,
  nativeOAuthClient,
  nativeFailure,
  throwIfGoogleDriveOAuthAborted,
  metadataFromAuthorization,
  envelopeFromAuthorization,
  accessToken,
  connection,
  ACCESS_TOKEN_EXPIRY_SKEW_MS
} from './authorization'
import {
  type CreateGoogleDriveOAuthSessionOptions,
  type GoogleDriveAccessToken,
  GoogleDriveOAuthError,
  type GoogleDriveOAuthStatus,
  type PreviousAuthorization,
  type GoogleDriveOAuthConnectClient,
  type ReplacementAuthorization,
  type ReplacementPersistenceObservation,
  GoogleDriveOAuthCommitOutcomeUnverifiedError,
  type GoogleDriveOAuthConnectOptions,
  type GoogleDriveOAuthConnectResult,
  type GoogleDriveDisconnectOptions,
  type GoogleDriveDisconnectResult,
  type StoredAuthority
} from './contracts'
import {
  isGoogleDriveOAuthPublicMetadataV2,
  isGoogleDriveRefreshTokenEnvelopeV2,
  parseGoogleDriveOAuthClient,
  parseGoogleDriveOAuthPublicMetadata,
  serializeGoogleDriveRefreshTokenEnvelope,
  type GoogleDriveOAuthClient,
  type GoogleDriveOAuthPublicMetadata,
  type GoogleDriveRefreshTokenEnvelope
} from './envelope'
import { LocalGoogleDriveOAuthMetadataStore } from './metadata'
import {
  invalidStatus,
  statusFromRecords,
  stagedAuthorizationVersion,
  durableAuthorities
} from './persisted-status'
import { createAuthorizationReader } from './reader'
import { bestEffortGoogleDriveRevoke, waitForGoogleDriveOAuth } from './runtime'
export {
  type GoogleDriveOAuthErrorCode,
  GoogleDriveOAuthError,
  type GoogleDriveOAuthConnection,
  type GoogleDriveOAuthRepairAuthority,
  type GoogleDriveOAuthConnectResult,
  type GoogleDriveOAuthStatus,
  type GoogleDriveAccessToken,
  type GoogleDriveDisconnectResult,
  type GoogleDriveDisconnectOptions,
  type CreateGoogleDriveOAuthSessionOptions,
  type GoogleDriveOAuthConnectClient,
  type GoogleDriveOAuthConnectOptions
} from './contracts'
export { googleDriveRefreshTokenCredentialRef } from './authorization'

export function createGoogleDriveOAuthSession(options: CreateGoogleDriveOAuthSessionOptions) {
  const publisher = publisherOAuthClient(options.clientId)
  const reference = googleDriveRefreshTokenCredentialRef(options.profileId)
  const metadataStore = options.metadataStore ?? new LocalGoogleDriveOAuthMetadataStore()
  const native = options.native ?? googleDriveNativeBridge
  const supported = options.native !== undefined || IS_TAURI
  const now = options.now ?? Date.now
  const createVersion = options.randomAuthorizationVersion ?? randomAuthorizationVersion
  let cachedAccessToken: GoogleDriveAccessToken | null = null
  let refreshPromise: Promise<GoogleDriveAccessToken> | null = null
  let refreshController: AbortController | null = null
  let generation = 0
  let mutationInProgress = false
  let persistenceFailure: GoogleDriveOAuthError | null = null

  function requireSupported(): void {
    if (!supported) {
      throw new GoogleDriveOAuthError(
        'unsupported',
        'Google Drive authorization is available only in the desktop app'
      )
    }
  }

  const { readStoredAuthority, observeCredentialStatus, observeMetadata, observeRefresh } =
    createAuthorizationReader(options, metadataStore, reference, publisher)

  async function status(): Promise<GoogleDriveOAuthStatus> {
    if (!supported) return { state: 'unsupported', profileId: options.profileId }
    if (persistenceFailure) {
      return invalidStatus(options.profileId, 'credential-invalid', [], false)
    }
    const [credentialStatus, metadata] = await Promise.all([
      observeCredentialStatus(),
      observeMetadata()
    ])
    const refresh = credentialStatus === 'configured' ? await observeRefresh() : undefined
    return statusFromRecords(options.profileId, credentialStatus, metadata, publisher, refresh)
  }

  async function previousAuthorization(
    durableExpectedSubject: string | null = null
  ): Promise<PreviousAuthorization> {
    const credentialStatus = await observeCredentialStatus()
    if (credentialStatus === 'locked') {
      throw new GoogleDriveOAuthError('credential-locked', 'The credential store is locked')
    }
    if (credentialStatus === 'unavailable') {
      throw new GoogleDriveOAuthError(
        'credential-unavailable',
        'The encrypted credential store is unavailable'
      )
    }
    const metadataObservation = await observeMetadata()
    const metadata = metadataObservation.state === 'valid' ? metadataObservation.value : null
    const trustworthySubject = metadata?.subject ?? durableExpectedSubject
    let credential: string | null = null
    let refresh: GoogleDriveRefreshTokenEnvelope | null = null
    if (credentialStatus === 'configured') {
      try {
        credential = await options.resolver.resolve(reference)
      } catch (cause) {
        if (cause instanceof CredentialStoreError && cause.code === 'locked') {
          throw new GoogleDriveOAuthError('credential-locked', 'The credential store is locked', {
            cause
          })
        }
        throw new GoogleDriveOAuthError(
          'credential-unavailable',
          'The encrypted credential store is unavailable',
          { cause }
        )
      }
      if (credential) {
        refresh = parsePreviousRefreshCredential(credential, trustworthySubject !== null)
      } else if (trustworthySubject === null) {
        throw new GoogleDriveOAuthError(
          'inconsistent-state',
          'Google Drive authorization has no trustworthy account identity'
        )
      }
    }
    if (metadataObservation.state === 'invalid' && !refresh && trustworthySubject === null) {
      throw new GoogleDriveOAuthError(
        'inconsistent-state',
        'Google Drive authorization has no trustworthy account identity'
      )
    }
    if (refresh && metadata && refresh.subject !== metadata.subject) {
      throw new GoogleDriveOAuthError(
        'inconsistent-state',
        'Google Drive credential belongs to a different account than its public binding'
      )
    }
    return { metadata, credential, refresh }
  }

  function replacementOAuthClient(
    previous: PreviousAuthorization,
    requested?: GoogleDriveOAuthConnectClient
  ): GoogleDriveOAuthClient {
    if (requested?.mode === 'self-hosted-desktop') {
      try {
        return parseGoogleDriveOAuthClient(requested)
      } catch (cause) {
        throw new GoogleDriveOAuthError(
          'invalid-client-id',
          'Google Desktop OAuth credentials are invalid',
          { cause }
        )
      }
    }
    if (requested?.mode === 'publisher-broker') {
      if (publisher) return publisher
      throw new GoogleDriveOAuthError(
        'invalid-client-id',
        'This build does not provide a publisher-managed Google OAuth client'
      )
    }
    if (
      previous.refresh &&
      isGoogleDriveRefreshTokenEnvelopeV2(previous.refresh) &&
      previous.refresh.oauthClient.mode === 'self-hosted-desktop'
    ) {
      return previous.refresh.oauthClient
    }
    if (
      previous.metadata &&
      isGoogleDriveOAuthPublicMetadataV2(previous.metadata) &&
      previous.metadata.oauthClient.mode === 'self-hosted-desktop'
    ) {
      throw new GoogleDriveOAuthError(
        'self-hosted-credentials-required',
        'Reimport the Google Desktop OAuth credentials for this profile'
      )
    }
    if (publisher) return publisher
    throw new GoogleDriveOAuthError(
      'invalid-client-id',
      'This build does not provide a publisher-managed Google OAuth client'
    )
  }

  async function authorizeReplacement(
    previousSubject: string | null,
    expectedSubject: string | null,
    oauthClient: GoogleDriveOAuthClient,
    signal?: AbortSignal
  ): Promise<ReplacementAuthorization> {
    if (previousSubject && expectedSubject && previousSubject !== expectedSubject) {
      throw new GoogleDriveOAuthError(
        'inconsistent-state',
        'Google Drive profile work belongs to a different account than its saved authorization'
      )
    }
    let result: GoogleDriveNativeAuthorizeResult
    try {
      result = await native.authorize({ oauthClient: nativeOAuthClient(oauthClient) }, signal)
    } catch (cause) {
      throw nativeFailure(cause)
    }
    const authorizationVersion = createVersion()
    let metadata: GoogleDriveOAuthPublicMetadata
    let refresh: GoogleDriveRefreshTokenEnvelope
    try {
      throwIfGoogleDriveOAuthAborted(signal)
      metadata = metadataFromAuthorization(
        options.profileId,
        authorizationVersion,
        result,
        oauthClient
      )
      refresh = envelopeFromAuthorization(authorizationVersion, result, oauthClient)
      accessToken(result, metadata, now())
    } catch (cause) {
      await bestEffortGoogleDriveRevoke(native, result.refreshToken)
      throw cause
    }
    const requiredSubject = previousSubject ?? expectedSubject
    if (requiredSubject && requiredSubject !== metadata.subject) {
      await bestEffortGoogleDriveRevoke(native, result.refreshToken)
      throw new GoogleDriveOAuthError(
        'profile-account-mismatch',
        'Use a new Google Drive profile for a different Google account'
      )
    }
    return { result, metadata, refresh }
  }

  async function observeReplacementPersistence(
    replacement: ReplacementAuthorization,
    serializedRefresh: string
  ): Promise<ReplacementPersistenceObservation> {
    try {
      const [metadata, refresh] = await Promise.all([
        metadataStore.read(options.profileId),
        options.resolver.resolve(reference)
      ])
      const committed =
        refresh === serializedRefresh &&
        metadata !== null &&
        JSON.stringify(metadata) === JSON.stringify(replacement.metadata)
      return { state: committed ? 'committed' : 'not-committed' }
    } catch (cause) {
      return { state: 'unavailable', cause }
    }
  }

  async function persistReplacement(
    previous: PreviousAuthorization,
    replacement: ReplacementAuthorization,
    signal?: AbortSignal,
    onCommitStart?: () => void
  ): Promise<void> {
    const serializedReplacement = serializeGoogleDriveRefreshTokenEnvelope(replacement.refresh)
    const stagedMetadata = parseGoogleDriveOAuthPublicMetadata({
      ...replacement.metadata,
      authorizationVersion: stagedAuthorizationVersion(previous, replacement)
    })
    let persistenceStarted = false
    try {
      throwIfGoogleDriveOAuthAborted(signal)
      persistenceStarted = true
      // The staged metadata intentionally matches neither the old nor the new
      // credential. Any crash or failed rollback before the final write is
      // therefore invalid after restart instead of silently selecting a grant.
      await metadataStore.write(stagedMetadata)
      throwIfGoogleDriveOAuthAborted(signal)
      await options.manager.set(reference, serializedReplacement)
      throwIfGoogleDriveOAuthAborted(signal)
      onCommitStart?.()
      try {
        // This is the single local commit point. The callback has already made
        // it non-cancellable to the caller, so an abort after this write starts
        // cannot turn a completed replacement into a reported cancellation.
        await metadataStore.write(replacement.metadata)
      } catch (commitCause) {
        const observation = await observeReplacementPersistence(replacement, serializedReplacement)
        if (observation.state === 'not-committed') throw commitCause
        if (observation.state === 'unavailable') {
          const failure = new GoogleDriveOAuthError(
            'persistence-failed',
            'Google Drive authorization storage outcome could not be verified',
            {
              cause: new AggregateError(
                [commitCause, observation.cause],
                'Google Drive authorization commit and durable readback failed'
              )
            }
          )
          throw new GoogleDriveOAuthCommitOutcomeUnverifiedError(failure)
        }
      }
    } catch (cause) {
      // Once the final write has an unobservable result, rollback or revoke could
      // destroy a real commit. Preserve either the exact committed pair or the
      // restart-invalid staged mismatch and require a fresh session to decide.
      if (cause instanceof GoogleDriveOAuthCommitOutcomeUnverifiedError) {
        persistenceFailure = cause.failure
        throw cause.failure
      }
      if (!persistenceStarted) {
        await bestEffortGoogleDriveRevoke(native, replacement.result.refreshToken)
        throw cause
      }
      const rollbackErrors: unknown[] = []
      try {
        if (previous.credential) await options.manager.set(reference, previous.credential)
        else await options.manager.clear(reference)
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError)
      }
      try {
        if (previous.metadata) await metadataStore.write(previous.metadata)
        else await metadataStore.remove(options.profileId)
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError)
      }
      await bestEffortGoogleDriveRevoke(native, replacement.result.refreshToken)
      if (
        rollbackErrors.length === 0 &&
        cause instanceof GoogleDriveOAuthError &&
        cause.code === 'cancelled'
      ) {
        throw cause
      }
      const failure = new GoogleDriveOAuthError(
        'persistence-failed',
        rollbackErrors.length === 0
          ? 'Google Drive authorization could not be stored'
          : 'Google Drive authorization could not be stored or safely rolled back',
        {
          cause:
            rollbackErrors.length === 0
              ? cause
              : new AggregateError(
                  [cause, ...rollbackErrors],
                  'Google Drive authorization persistence and rollback failed'
                )
        }
      )
      if (rollbackErrors.length > 0) persistenceFailure = failure
      throw failure
    }
    persistenceFailure = null
  }

  async function connect(
    connectOptions: GoogleDriveOAuthConnectOptions = {}
  ): Promise<GoogleDriveOAuthConnectResult> {
    requireSupported()
    beginMutation()
    try {
      const expectedSubject = connectOptions.expectedSubject ?? null
      if (
        expectedSubject !== null &&
        (expectedSubject.length === 0 ||
          expectedSubject.length > 256 ||
          /\p{Cc}/u.test(expectedSubject))
      ) {
        throw new GoogleDriveOAuthError(
          'inconsistent-state',
          'Google Drive profile work has an invalid account identity'
        )
      }
      const previous = await previousAuthorization(expectedSubject)
      const previousSubject = previous.metadata?.subject ?? previous.refresh?.subject ?? null
      const oauthClient = replacementOAuthClient(previous, connectOptions.oauthClient)
      const replacement = await authorizeReplacement(
        previousSubject,
        expectedSubject,
        oauthClient,
        connectOptions.signal
      )
      await persistReplacement(
        previous,
        replacement,
        connectOptions.signal,
        connectOptions.onCommitStart
      )
      cachedAccessToken = accessToken(replacement.result, replacement.metadata, now())
      return {
        ...connection(replacement.metadata, oauthClient),
        replacedAuthorities: durableAuthorities(previous.refresh, previous.metadata)
      }
    } finally {
      mutationInProgress = false
    }
  }

  function beginMutation(): void {
    if (mutationInProgress) {
      throw new GoogleDriveOAuthError('busy', 'Google Drive authorization is already changing')
    }
    mutationInProgress = true
    generation++
    refreshController?.abort()
    cachedAccessToken = null
  }

  async function refreshAccessToken(): Promise<GoogleDriveAccessToken> {
    const refreshGeneration = generation
    const authority = await readStoredAuthority()
    const controller = new AbortController()
    refreshController = controller
    let result: GoogleDriveNativeRefreshResult
    try {
      result = await native.refresh(
        {
          oauthClient: nativeOAuthClient(authority.oauthClient),
          refreshToken: authority.refresh.refreshToken,
          expectedSubject: authority.metadata.subject
        },
        controller.signal
      )
    } catch (cause) {
      throw nativeFailure(cause)
    } finally {
      if (refreshController === controller) refreshController = null
    }
    if (refreshGeneration !== generation) {
      throw new GoogleDriveOAuthError('busy', 'Google Drive authorization changed during refresh')
    }
    const value = accessToken(result, authority.metadata, now())
    cachedAccessToken = value
    return value
  }

  async function getAccessToken(signal?: AbortSignal): Promise<GoogleDriveAccessToken> {
    requireSupported()
    if (persistenceFailure) throw persistenceFailure
    if (mutationInProgress) {
      throw new GoogleDriveOAuthError('busy', 'Google Drive authorization is changing')
    }
    if (cachedAccessToken && cachedAccessToken.expiresAt > now() + ACCESS_TOKEN_EXPIRY_SKEW_MS) {
      return waitForGoogleDriveOAuth(Promise.resolve(cachedAccessToken), signal)
    }
    if (!refreshPromise) {
      const pending = refreshAccessToken()
      refreshPromise = pending
      void pending.then(
        () => {
          if (refreshPromise === pending) refreshPromise = null
          return undefined
        },
        () => {
          if (refreshPromise === pending) refreshPromise = null
          return undefined
        }
      )
    }
    return waitForGoogleDriveOAuth(refreshPromise, signal)
  }

  async function disconnect(
    disconnectOptions: GoogleDriveDisconnectOptions = {},
    signal?: AbortSignal
  ): Promise<GoogleDriveDisconnectResult> {
    const localOnly = disconnectOptions.mode === 'local-only'
    if (!localOnly) requireSupported()
    beginMutation()
    try {
      const credentialStatus = await options.manager.status(reference)
      if (credentialStatus === 'locked') {
        return { outcome: 'revoke-failed', reason: 'credential-locked' }
      }
      if (credentialStatus === 'unavailable') {
        return { outcome: 'revoke-failed', reason: 'credential-unavailable' }
      }
      if (credentialStatus === 'configured' && !localOnly) {
        let authority: StoredAuthority
        try {
          authority = await readStoredAuthority()
        } catch {
          return { outcome: 'revoke-failed', reason: 'credential-invalid' }
        }
        try {
          await native.revoke({ token: authority.refresh.refreshToken }, signal)
        } catch {
          return { outcome: 'revoke-failed', reason: 'native-failed' }
        }
      }
      try {
        await options.manager.clear(reference)
        await metadataStore.remove(options.profileId)
      } catch (cause) {
        throw new GoogleDriveOAuthError(
          'persistence-failed',
          'Google Drive authorization could not be cleared',
          { cause }
        )
      }
      persistenceFailure = null
      return { outcome: 'disconnected', localOnly }
    } finally {
      mutationInProgress = false
    }
  }

  function dispose(): void {
    generation++
    refreshController?.abort()
    refreshController = null
    cachedAccessToken = null
  }

  return Object.freeze({ status, connect, disconnect, getAccessToken, dispose })
}

export { GOOGLE_DRIVE_OAUTH_SCOPES } from './envelope'

export type { GoogleDriveOAuthPublicMetadata } from './envelope'
export type { GoogleDriveOAuthMetadataStore } from './metadata'
