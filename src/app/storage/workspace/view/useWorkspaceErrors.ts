import { isAbortError } from '@open-pencil/std/errors'
import { useMessages } from '@open-pencil/vue/i18n'

import { ONEDRIVE_STORAGE_PROVIDER_ID } from '@/app/integrations/storage'
import { ALIYUN_DRIVE_STORAGE_PROVIDER_ID } from '@/app/integrations/storage/aliyun-drive/config'
import { AliyunDriveError } from '@/app/integrations/storage/aliyun-drive/errors'
import { AliyunDriveOAuthError } from '@/app/integrations/storage/aliyun-drive/oauth/errors'
import { BAIDU_NETDISK_STORAGE_PROVIDER_ID } from '@/app/integrations/storage/baidu-netdisk/config'
import { BaiduNetdiskError } from '@/app/integrations/storage/baidu-netdisk/errors'
import { BaiduNetdiskOAuthError } from '@/app/integrations/storage/baidu-netdisk/oauth/session'
import { GoogleDriveError } from '@/app/integrations/storage/google-drive/errors'
import { GoogleDriveOAuthError } from '@/app/integrations/storage/google-drive/oauth/session'
import { OneDriveError } from '@/app/integrations/storage/onedrive/errors'
import { OneDriveOAuthError } from '@/app/integrations/storage/onedrive/oauth/session'
import { StorageDurabilityUnavailableError } from '@/app/storage/durability'
import { StorageDocumentCopyError } from '@/app/storage/workspace/create/copy'

export function aborted(reason: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (reason instanceof DOMException && isAbortError(reason))
}

const GOOGLE_DRIVE_PROVIDER_ID = 'google-drive'

export function isOAuthConnectionFailure(providerId: string, reason: unknown): boolean {
  if (providerId === GOOGLE_DRIVE_PROVIDER_ID) return reason instanceof GoogleDriveOAuthError
  if (providerId === ONEDRIVE_STORAGE_PROVIDER_ID) return reason instanceof OneDriveOAuthError
  if (providerId === ALIYUN_DRIVE_STORAGE_PROVIDER_ID) {
    return reason instanceof AliyunDriveOAuthError
  }
  if (providerId === BAIDU_NETDISK_STORAGE_PROVIDER_ID) {
    return reason instanceof BaiduNetdiskOAuthError
  }
  return false
}

export function useWorkspaceErrors() {
  const dialogs = useMessages('dialogs')

  function friendlyOAuthError(reason: GoogleDriveOAuthError): string | null {
    if (
      reason.code === 'credential-missing' ||
      reason.code === 'credential-invalid' ||
      reason.code === 'inconsistent-state'
    ) {
      return dialogs.value.storageGoogleDriveNotConnected
    }
    if (reason.code === 'credential-locked') return dialogs.value.storageGoogleDriveCredentialLocked
    if (reason.code === 'credential-unavailable') {
      return dialogs.value.storageGoogleDriveCredentialUnavailable
    }
    if (reason.code === 'oauth-broker-rate-limited') {
      return dialogs.value.storageGoogleDriveRateLimited
    }
    if (reason.code === 'oauth-broker-unavailable') {
      return dialogs.value.storageTemporaryNetworkError
    }
    if (
      reason.code === 'oauth-broker-misconfigured' ||
      reason.code === 'oauth-broker-protocol-invalid'
    ) {
      return dialogs.value.storageGoogleDriveBrokerConfigurationFailed
    }
    return null
  }

  function friendlyDriveError(reason: GoogleDriveError): string | null {
    if (reason.code === 'auth' || reason.code === 'authorization-changed') {
      return dialogs.value.storageGoogleDriveReconnectRequired
    }
    if (reason.code === 'permission') return dialogs.value.storageGoogleDrivePermissionDenied
    if (reason.code === 'rate-limited') return dialogs.value.storageGoogleDriveRateLimited
    if (reason.code === 'network' || reason.code === 'server') {
      return dialogs.value.storageTemporaryNetworkError
    }
    if (reason.code === 'resource-limit') return dialogs.value.storageDocumentTooLarge
    return null
  }

  function friendlyOneDriveError(reason: OneDriveError): string | null {
    if (reason.code === 'auth' || reason.code === 'authorization-changed') {
      return dialogs.value.storageProviderNotConnected({ provider: 'OneDrive' })
    }
    if (reason.code === 'network' || reason.code === 'server' || reason.code === 'rate-limited') {
      return dialogs.value.storageTemporaryNetworkError
    }
    if (reason.code === 'resource-limit') return dialogs.value.storageDocumentTooLarge
    return null
  }

  function friendlyAliyunDriveOAuthError(reason: AliyunDriveOAuthError): string {
    if (
      reason.code === 'network-failed' ||
      reason.code === 'rate-limited' ||
      reason.code === 'oauth-broker-unavailable'
    ) {
      return dialogs.value.storageTemporaryNetworkError
    }
    return dialogs.value.storageProviderNotConnected({ provider: 'Aliyun Drive' })
  }

  function friendlyBaiduNetdiskOAuthError(reason: BaiduNetdiskOAuthError): string {
    if (
      reason.code === 'network-failed' ||
      reason.code === 'rate-limited' ||
      reason.code === 'oauth-broker-unavailable'
    ) {
      return dialogs.value.storageTemporaryNetworkError
    }
    return dialogs.value.storageProviderNotConnected({ provider: 'Baidu Netdisk' })
  }

  function friendlyWholeDocumentProviderError(
    reason: AliyunDriveError | BaiduNetdiskError,
    providerName: string
  ): string | null {
    if (reason.code === 'auth' || reason.code === 'authorization-changed') {
      return dialogs.value.storageProviderNotConnected({ provider: providerName })
    }
    if (reason.code === 'permission') {
      return dialogs.value.storageProviderPermissionDenied({ provider: providerName })
    }
    if (reason.code === 'network' || reason.code === 'server' || reason.code === 'rate-limited') {
      return dialogs.value.storageTemporaryNetworkError
    }
    if (reason.code === 'resource-limit') return dialogs.value.storageDocumentTooLarge
    if (reason.code === 'quota') {
      return dialogs.value.storageProviderQuotaExceeded({ provider: providerName })
    }
    return null
  }

  function friendlyError(reason: unknown): string {
    if (reason instanceof StorageDurabilityUnavailableError) {
      return dialogs.value.storageDurabilityUnavailable
    }
    if (reason instanceof GoogleDriveOAuthError) {
      return friendlyOAuthError(reason) ?? dialogs.value.storageWorkspaceLoadFailed
    }
    if (reason instanceof GoogleDriveError)
      return friendlyDriveError(reason) ?? dialogs.value.storageWorkspaceLoadFailed
    if (reason instanceof OneDriveOAuthError) {
      return reason.code === 'credential-locked' || reason.code === 'credential-unavailable'
        ? dialogs.value.storageWorkspaceLoadFailed
        : dialogs.value.storageProviderNotConnected({ provider: 'OneDrive' })
    }
    if (reason instanceof OneDriveError) {
      return friendlyOneDriveError(reason) ?? dialogs.value.storageWorkspaceLoadFailed
    }
    if (reason instanceof AliyunDriveOAuthError) return friendlyAliyunDriveOAuthError(reason)
    if (reason instanceof AliyunDriveError) {
      return (
        friendlyWholeDocumentProviderError(reason, 'Aliyun Drive') ??
        dialogs.value.storageWorkspaceLoadFailed
      )
    }
    if (reason instanceof BaiduNetdiskOAuthError) return friendlyBaiduNetdiskOAuthError(reason)
    if (reason instanceof BaiduNetdiskError) {
      return (
        friendlyWholeDocumentProviderError(reason, 'Baidu Netdisk') ??
        dialogs.value.storageWorkspaceLoadFailed
      )
    }
    if (reason instanceof StorageDocumentCopyError && reason.code === 'authorization-changed') {
      return dialogs.value.storageWorkspaceLoadFailed
    }
    return dialogs.value.storageWorkspaceLoadFailed
  }

  return { friendlyError }
}
