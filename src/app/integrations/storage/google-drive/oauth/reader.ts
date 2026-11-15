import { CredentialStoreError } from '@/app/settings/credentials/types'

import { type googleDriveRefreshTokenCredentialRef, validToken } from './authorization'
import {
  type CreateGoogleDriveOAuthSessionOptions,
  GoogleDriveOAuthError,
  type StoredAuthority,
  type MetadataObservation,
  type RefreshObservation
} from './contracts'
import {
  parseGoogleDriveRefreshTokenEnvelopeJSON,
  type GoogleDriveOAuthClient,
  type GoogleDriveOAuthPublicMetadata,
  type GoogleDriveRefreshTokenEnvelope
} from './envelope'
import { type GoogleDriveOAuthMetadataStore } from './metadata'
import { storedOAuthClient } from './persisted-status'

export function createAuthorizationReader(
  options: CreateGoogleDriveOAuthSessionOptions,
  metadataStore: GoogleDriveOAuthMetadataStore,
  reference: ReturnType<typeof googleDriveRefreshTokenCredentialRef>,
  publisher: GoogleDriveOAuthClient | null
) {
  async function readMetadata(): Promise<GoogleDriveOAuthPublicMetadata | null> {
    try {
      return await metadataStore.read(options.profileId)
    } catch (cause) {
      throw new GoogleDriveOAuthError(
        'metadata-invalid',
        'Stored Google Drive account metadata is invalid',
        { cause }
      )
    }
  }

  async function readStoredAuthority(): Promise<StoredAuthority> {
    const metadata = await readMetadata()
    if (!metadata) {
      throw new GoogleDriveOAuthError(
        'inconsistent-state',
        'Google Drive credential is missing account metadata'
      )
    }
    const raw = await options.resolver.resolve(reference)
    if (!raw) {
      throw new GoogleDriveOAuthError('credential-missing', 'Google Drive credential is missing')
    }
    let refresh: GoogleDriveRefreshTokenEnvelope
    try {
      refresh = parseGoogleDriveRefreshTokenEnvelopeJSON(raw)
    } catch (cause) {
      throw new GoogleDriveOAuthError(
        'credential-invalid',
        'Stored Google Drive credential is invalid',
        { cause }
      )
    }
    if (!validToken(refresh.refreshToken)) {
      throw new GoogleDriveOAuthError(
        'credential-invalid',
        'Stored Google Drive credential must be reconnected for this build'
      )
    }
    if (
      refresh.subject !== metadata.subject ||
      refresh.authorizationVersion !== metadata.authorizationVersion
    ) {
      throw new GoogleDriveOAuthError(
        'inconsistent-state',
        'Google Drive credential does not match its account binding'
      )
    }
    const oauthClient = storedOAuthClient(metadata, refresh, publisher)
    if (!oauthClient) {
      throw new GoogleDriveOAuthError(
        'credential-invalid',
        'Stored Google Drive credential must be reconnected for this build'
      )
    }
    return { metadata, refresh, oauthClient }
  }

  async function observeCredentialStatus(): Promise<
    'configured' | 'missing' | 'locked' | 'unavailable'
  > {
    try {
      return await options.manager.status(reference)
    } catch (cause) {
      return cause instanceof CredentialStoreError && cause.code === 'locked'
        ? 'locked'
        : 'unavailable'
    }
  }

  async function observeMetadata(): Promise<MetadataObservation> {
    try {
      const value = await metadataStore.read(options.profileId)
      return value ? { state: 'valid', value } : { state: 'missing' }
    } catch {
      return { state: 'invalid' }
    }
  }

  async function observeRefresh(): Promise<RefreshObservation> {
    let raw: string | null
    try {
      raw = await options.resolver.resolve(reference)
    } catch (cause) {
      if (cause instanceof CredentialStoreError && cause.code === 'locked') {
        return { state: 'locked' }
      }
      if (cause instanceof CredentialStoreError && cause.code === 'unavailable') {
        return { state: 'unavailable' }
      }
      return { state: 'invalid' }
    }
    if (!raw) return { state: 'missing' }
    try {
      const value = parseGoogleDriveRefreshTokenEnvelopeJSON(raw)
      return validToken(value.refreshToken) ? { state: 'valid', value } : { state: 'invalid' }
    } catch {
      return { state: 'invalid' }
    }
  }

  return { readStoredAuthority, observeCredentialStatus, observeMetadata, observeRefresh }
}
