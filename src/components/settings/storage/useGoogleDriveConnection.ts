import * as nativePluginDialogModule from '@tauri-apps/plugin-dialog'
import * as nativePluginFsModule from '@tauri-apps/plugin-fs'

import { useI18n } from '@open-pencil/vue'

import {
  activeStorageProfileID,
  readStoragePreferences,
  type StorageDocumentAuthority,
  writeStoragePreference
} from '@/app/integrations/storage'
import {
  GOOGLE_DRIVE_CLIENT_ID_FIELD,
  GOOGLE_DRIVE_STORAGE_PROVIDER_ID
} from '@/app/integrations/storage/google-drive/config'
import {
  GoogleDriveDesktopCredentialsError,
  MAX_GOOGLE_DRIVE_DESKTOP_CREDENTIALS_BYTES,
  parseGoogleDriveDesktopCredentialsJSON
} from '@/app/integrations/storage/google-drive/oauth/desktop-credentials'
import {
  GoogleDriveOAuthError,
  type GoogleDriveOAuthConnectClient,
  type GoogleDriveOAuthStatus
} from '@/app/integrations/storage/google-drive/oauth/session'
import { getGoogleDriveRuntimeServices } from '@/app/integrations/storage/google-drive/runtime'
import { appCredentialServices } from '@/app/settings/credentials/app'
import { credentialRef } from '@/app/settings/credentials/reference'
import { StorageDurabilityUnavailableError } from '@/app/storage/durability'
import {
  StorageProfileOpenDocumentsError,
  storageProfileHasOpenTabs
} from '@/app/storage/mutation-drain'
import {
  inspectStorageAuthorizationWork,
  listStorageProfileAuthorizationWork,
  type StorageAuthorizationWorkInspection
} from '@/app/storage/sync'
import { getTabsSnapshot } from '@/app/tabs'

export type ConnectionState = GoogleDriveOAuthStatus | { state: 'setup'; profileId: string }

export type ConnectIntent = 'reuse' | 'publisher' | 'self-hosted'

export type PendingReconnect = {
  intent: ConnectIntent
  documentCount: number
  unfinishedDocumentCount: number
  jobCount: number
  authorities: readonly StorageDocumentAuthority[]
  snapshotFingerprint: string
}

type AuthorizationPreflight = {
  authorities: readonly StorageDocumentAuthority[]
  inspections: readonly StorageAuthorizationWorkInspection[]
  snapshotFingerprint: string
  pending: Omit<PendingReconnect, 'intent'> | null
}

class GoogleDriveMultipleAuthorizationAccountsError extends Error {
  constructor() {
    super('Google Drive profile contains work for multiple accounts')
    this.name = 'GoogleDriveMultipleAuthorizationAccountsError'
  }
}

export function maskClientId(clientId: string): string {
  const suffix = '.apps.googleusercontent.com'
  const identifier = clientId.endsWith(suffix) ? clientId.slice(0, -suffix.length) : clientId
  if (identifier.length <= 8) return `${identifier.slice(0, 2)}…${identifier.slice(-2)}${suffix}`
  return `${identifier.slice(0, 6)}…${identifier.slice(-4)}${suffix}`
}

export function authorityFromConnection(
  state: GoogleDriveOAuthStatus
): StorageDocumentAuthority | null {
  return state.state === 'connected'
    ? { accountId: state.subject, authorizationVersion: state.authorizationVersion }
    : null
}

export function authorityKey(authority: StorageDocumentAuthority): string {
  return JSON.stringify([authority.accountId, authority.authorizationVersion])
}

function authorizationCandidates(state: GoogleDriveOAuthStatus): StorageDocumentAuthority[] {
  if (state.state === 'connected') {
    return [{ accountId: state.subject, authorizationVersion: state.authorizationVersion }]
  }
  if (state.state !== 'invalid') return []
  return state.repairAuthorities.map((authority) => ({
    accountId: authority.subject,
    authorizationVersion: authority.authorizationVersion
  }))
}

export function authorizationScope(profileId: string, authority: StorageDocumentAuthority) {
  return { providerId: GOOGLE_DRIVE_STORAGE_PROVIDER_ID, profileId, authority }
}

export function profileHasOpenTabs(profileId: string, accountId?: string): boolean {
  return storageProfileHasOpenTabs(
    {
      providerId: GOOGLE_DRIVE_STORAGE_PROVIDER_ID,
      profileId,
      ...(accountId ? { accountId } : {})
    },
    getTabsSnapshot().map((tab) => tab.store)
  )
}

function authorizationSnapshotFingerprint(
  inspections: readonly StorageAuthorizationWorkInspection[]
): string {
  return JSON.stringify(
    inspections
      .map((inspection) => [
        authorityKey(inspection.scope.authority),
        inspection.documentCount,
        inspection.unfinishedDocumentCount,
        inspection.jobCount
      ])
      .sort(([left], [right]) => String(left).localeCompare(String(right)))
  )
}

export async function inspectAuthorizationPreflight(
  profileId: string
): Promise<AuthorizationPreflight> {
  const [status, profileWork] = await Promise.all([
    services(profileId).oauth.status(),
    listStorageProfileAuthorizationWork({
      providerId: GOOGLE_DRIVE_STORAGE_PROVIDER_ID,
      profileId
    })
  ])
  const seeds = authorizationCandidates(status)
  const inspections = new Map<string, StorageAuthorizationWorkInspection>()
  for (const inspection of profileWork) {
    inspections.set(authorityKey(inspection.scope.authority), inspection)
  }
  for (const authority of seeds) {
    if (inspections.has(authorityKey(authority))) continue
    const inspection = await inspectStorageAuthorizationWork(
      authorizationScope(profileId, authority)
    )
    inspections.set(authorityKey(inspection.scope.authority), inspection)
  }
  const values = [...inspections.values()]
  const authorities = values.map((inspection) => inspection.scope.authority)
  const snapshotFingerprint = authorizationSnapshotFingerprint(values)
  const pending = values.filter((inspection) => inspection.requiresConfirmation)
  return {
    authorities,
    inspections: values,
    snapshotFingerprint,
    pending:
      pending.length === 0
        ? null
        : {
            documentCount: pending.reduce(
              (count, inspection) => count + inspection.documentCount,
              0
            ),
            unfinishedDocumentCount: pending.reduce(
              (count, inspection) => count + inspection.unfinishedDocumentCount,
              0
            ),
            jobCount: pending.reduce((count, inspection) => count + inspection.jobCount, 0),
            authorities,
            snapshotFingerprint
          }
  }
}

export function expectedAuthorizationSubject(
  authorities: readonly StorageDocumentAuthority[]
): string | undefined {
  const accountIds = new Set(authorities.map((authority) => authority.accountId))
  if (accountIds.size > 1) throw new GoogleDriveMultipleAuthorizationAccountsError()
  return accountIds.values().next().value
}

export function clearLegacyClientIdOverride(profileId = activeStorageProfileID.value): void {
  writeStoragePreference(
    GOOGLE_DRIVE_STORAGE_PROVIDER_ID,
    GOOGLE_DRIVE_CLIENT_ID_FIELD,
    '',
    profileId
  )
}

export function services(profileId = activeStorageProfileID.value) {
  const preferences = readStoragePreferences(GOOGLE_DRIVE_STORAGE_PROVIDER_ID, profileId)
  return getGoogleDriveRuntimeServices({
    preferences,
    profileId,
    credentialManager: appCredentialServices.manager,
    credentialResolver: appCredentialServices.resolver,
    resolveCredential(field) {
      return appCredentialServices.resolver.resolve(
        credentialRef(GOOGLE_DRIVE_STORAGE_PROVIDER_ID, field, profileId)
      )
    }
  })
}

export async function chooseSelfHostedOAuthClient(
  signal: AbortSignal
): Promise<GoogleDriveOAuthConnectClient | null> {
  signal.throwIfAborted()
  const [{ open }, { readTextFile, stat }] = await Promise.all([
    Promise.resolve(nativePluginDialogModule),
    Promise.resolve(nativePluginFsModule)
  ])
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'Google Desktop OAuth credentials', extensions: ['json'] }]
  })
  signal.throwIfAborted()
  if (typeof path !== 'string') return null
  const size = (await stat(path)).size
  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_GOOGLE_DRIVE_DESKTOP_CREDENTIALS_BYTES
  ) {
    throw new GoogleDriveDesktopCredentialsError('credentials-too-large')
  }
  const raw = await readTextFile(path)
  signal.throwIfAborted()
  return parseGoogleDriveDesktopCredentialsJSON(raw)
}
export function useGoogleDriveConnectionCopy() {
  const { dialogs } = useI18n()

  function statusTitle(state: ConnectionState): string {
    if (state.state === 'connected') {
      return dialogs.value.storageGoogleDriveConnectedAs({ account: state.accountLabel })
    }
    if (state.state === 'unsupported') return dialogs.value.storageGoogleDriveDesktopOnly
    if (state.state === 'locked') return dialogs.value.storageGoogleDriveCredentialLocked
    if (state.state === 'unavailable') return dialogs.value.storageGoogleDriveCredentialUnavailable
    if (state.state === 'invalid') return dialogs.value.storageGoogleDriveConnectionNeedsRepair
    if (state.state === 'missing') return dialogs.value.storageGoogleDriveNotConnected
    return dialogs.value.storageGoogleDriveSetupRequired
  }

  function statusDetail(state: ConnectionState, buildClientId: string | null): string {
    if (state.state === 'connected') return dialogs.value.storageGoogleDriveConnectedDetail
    if (state.state === 'unsupported') return dialogs.value.storageGoogleDriveDesktopOnlyDetail
    if (state.state === 'locked') return dialogs.value.storageGoogleDriveCredentialLockedDetail
    if (state.state === 'unavailable')
      return dialogs.value.storageGoogleDriveCredentialUnavailableDetail
    if (state.state === 'invalid')
      return dialogs.value.storageGoogleDriveConnectionNeedsRepairDetail
    if (state.state === 'setup') return dialogs.value.storageGoogleDriveBuildConfigurationMissing
    if (!buildClientId) {
      return dialogs.value.storageGoogleDriveBuildConfigurationMissing
    }
    return dialogs.value.storageGoogleDriveConnectDescription
  }

  function operationError(error: unknown, signal: AbortSignal): string {
    if (
      error instanceof GoogleDriveOAuthError &&
      (error.code === 'persistence-failed' || error.code === 'inconsistent-state')
    ) {
      return dialogs.value.storageGoogleDriveOperationFailed
    }
    if (signal.aborted) return dialogs.value.storageGoogleDriveCancelled
    if (error instanceof GoogleDriveDesktopCredentialsError) {
      return dialogs.value.storageGoogleDriveCredentialsInvalid
    }
    if (error instanceof GoogleDriveMultipleAuthorizationAccountsError) {
      return dialogs.value.storageGoogleDriveMultipleAccounts
    }
    if (error instanceof StorageDurabilityUnavailableError) {
      return dialogs.value.storageDurabilityUnavailable
    }
    if (error instanceof StorageProfileOpenDocumentsError) {
      return dialogs.value.storageGoogleDriveAuthorizationBlockedByOpenDocuments
    }
    if (error instanceof GoogleDriveOAuthError) {
      const messageByCode: Partial<Record<GoogleDriveOAuthError['code'], string>> = {
        'profile-account-mismatch': dialogs.value.storageGoogleDriveDifferentAccount,
        'authorization-denied': dialogs.value.storageGoogleDriveAuthorizationDenied,
        'authorization-timeout': dialogs.value.storageGoogleDriveAuthorizationTimedOut,
        'browser-open-failed': dialogs.value.storageGoogleDriveBrowserOpenFailed,
        'scope-mismatch': dialogs.value.storageGoogleDriveScopeMismatch,
        'network-failed': dialogs.value.storageGoogleDriveNetworkFailed,
        'invalid-client-id': dialogs.value.storageGoogleDriveDesktopClientRequired,
        'oauth-client-invalid': dialogs.value.storageGoogleDriveDesktopClientRequired,
        'redirect-uri-mismatch': dialogs.value.storageGoogleDriveRedirectUriMismatch,
        'token-request-invalid': dialogs.value.storageGoogleDriveTokenRequestInvalid,
        'authorization-grant-invalid': dialogs.value.storageGoogleDriveAuthorizationCodeRejected,
        'token-exchange-failed': dialogs.value.storageGoogleDriveTokenExchangeFailed,
        'token-response-invalid': dialogs.value.storageGoogleDriveTokenExchangeFailed,
        'oauth-broker-rate-limited': dialogs.value.storageGoogleDriveRateLimited,
        'oauth-broker-unavailable': dialogs.value.storageTemporaryNetworkError,
        'oauth-broker-misconfigured': dialogs.value.storageGoogleDriveBrokerConfigurationFailed,
        'oauth-broker-protocol-invalid': dialogs.value.storageGoogleDriveBrokerConfigurationFailed,
        'userinfo-failed': dialogs.value.storageGoogleDriveAccountVerificationFailed,
        'subject-mismatch': dialogs.value.storageGoogleDriveAccountVerificationFailed,
        'credential-locked': dialogs.value.storageGoogleDriveCredentialLocked,
        'credential-unavailable': dialogs.value.storageGoogleDriveCredentialUnavailable,
        'self-hosted-credentials-required': dialogs.value.storageGoogleDriveCredentialsInvalid
      }
      const message = messageByCode[error.code]
      if (message) return message
      if (/cancelled/i.test(error.message)) return dialogs.value.storageGoogleDriveCancelled
    }
    return dialogs.value.storageGoogleDriveOperationFailed
  }

  function repairOperationError(error: unknown): string {
    if (error instanceof StorageDurabilityUnavailableError) {
      return dialogs.value.storageDurabilityUnavailable
    }
    if (error instanceof StorageProfileOpenDocumentsError) {
      return dialogs.value.storageGoogleDriveAuthorizationBlockedByOpenDocuments
    }
    return dialogs.value.storageGoogleDriveAuthorizationWorkRepairFailed
  }

  return { statusTitle, statusDetail, operationError, repairOperationError }
}
