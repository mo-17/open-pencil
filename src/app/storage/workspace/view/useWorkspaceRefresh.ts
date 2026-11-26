import { ref } from 'vue'
import type { Ref } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import {
  activeStorageProfileID,
  activeStorageProviderID,
  createActiveStorageAdapter,
  ONEDRIVE_STORAGE_PROVIDER_ID,
  readStoredStorageAuthority,
  storageCredentialStatuses,
  storageProviderPluginEnabled,
  type storageProviderPluginState,
  storagePreferencesComplete,
  storageProviderRegistry,
  type StorageAdapter,
  type StorageDocument,
  type StorageDocumentAuthority
} from '@/app/integrations/storage'
import { ALIYUN_DRIVE_STORAGE_PROVIDER_ID } from '@/app/integrations/storage/aliyun-drive/config'
import { BAIDU_NETDISK_STORAGE_PROVIDER_ID } from '@/app/integrations/storage/baidu-netdisk/config'
import type { GoogleDriveStorageAdapter } from '@/app/integrations/storage/google-drive/adapter'
import {
  clearGoogleDriveChangeCursor,
  readGoogleDriveChangeCursor,
  writeGoogleDriveChangeCursor
} from '@/app/integrations/storage/google-drive/change-cursor'
import { isOpenPencilFile } from '@/app/integrations/storage/google-drive/client'
import { GoogleDriveError } from '@/app/integrations/storage/google-drive/errors'
import type { CredentialStatus } from '@/app/settings/credentials/types'
import { getLocalCanvasStore, type LocalCanvasMeta } from '@/app/storage/local-store'
import { reconcileStorageDocuments } from '@/app/storage/reconcile'

import { aborted, isOAuthConnectionFailure, useWorkspaceErrors } from './useWorkspaceErrors'
import type { WorkspaceIdentity } from './workspace-types'

const GOOGLE_DRIVE_PROVIDER_ID = 'google-drive'
const WHOLE_DOCUMENT_REFRESH_INTERVAL_MS = 5 * 60_000
const WHOLE_DOCUMENT_WAKE_REFRESH_COOLDOWN_MS = 30_000
const WHOLE_DOCUMENT_REFRESH_PROVIDERS = new Set([
  ONEDRIVE_STORAGE_PROVIDER_ID,
  ALIYUN_DRIVE_STORAGE_PROVIDER_ID,
  BAIDU_NETDISK_STORAGE_PROVIDER_ID
])

interface WorkspaceRefreshOptions {
  configured: Readonly<Ref<boolean>>
  providerPluginState: Readonly<Ref<ReturnType<typeof storageProviderPluginState>>>
  activeAuthority: Ref<StorageDocumentAuthority | null>
  connectionReady: Ref<boolean>
  durabilityAvailable: Ref<boolean | null>
  credentialStatuses: Ref<Record<string, CredentialStatus>>
  documents: Ref<StorageDocument[]>
  error: Ref<string | null>
  currentWorkspaceIdentity: () => WorkspaceIdentity
  providerRequiresAuthority: (providerId: string) => boolean
  scopeIsCurrent: (identity: Pick<WorkspaceIdentity, 'providerId' | 'profileId'>) => boolean
  identityIsCurrent: (identity: WorkspaceIdentity) => boolean
  requireCurrent: (operationIsCurrent: () => boolean) => void
  requireCloudStorageDurability: () => Promise<void>
  updateActiveAuthority: (authority: StorageDocumentAuthority | null) => void
  storageAccountFilter: (identity: WorkspaceIdentity) => (metadata: LocalCanvasMeta) => boolean
  paintLocalDocuments: (
    identity: WorkspaceIdentity,
    operationIsCurrent: () => boolean
  ) => Promise<LocalCanvasMeta[]>
  updateStatuses: (local: readonly LocalCanvasMeta[]) => void
}

type RefreshContext = Readonly<{
  providerId: string
  profileId: string
  controller: AbortController
}>

export function useWorkspaceRefresh({
  configured,
  providerPluginState,
  activeAuthority,
  connectionReady,
  durabilityAvailable,
  credentialStatuses,
  documents,
  error,
  currentWorkspaceIdentity,
  providerRequiresAuthority,
  scopeIsCurrent,
  identityIsCurrent,
  requireCurrent,
  requireCloudStorageDurability,
  updateActiveAuthority,
  storageAccountFilter,
  paintLocalDocuments,
  updateStatuses
}: WorkspaceRefreshOptions) {
  const dialogs = useMessages('dialogs')
  const { friendlyError } = useWorkspaceErrors()
  const loading = ref(false)
  const checkingChanges = ref(false)
  let refreshController: AbortController | null = null
  let changeController: AbortController | null = null
  let lastWholeDocumentRefreshAt = 0

  function refreshIsCurrent(context: RefreshContext): boolean {
    return (
      refreshController === context.controller &&
      !context.controller.signal.aborted &&
      scopeIsCurrent(context) &&
      storageProviderPluginEnabled(context.providerId)
    )
  }

  function isGoogleDriveAdapter(adapter: StorageAdapter): adapter is GoogleDriveStorageAdapter {
    return 'getStartPageToken' in adapter && 'listChanges' in adapter
  }

  async function reconcileRemoteDocuments(
    adapter: StorageAdapter,
    identity: WorkspaceIdentity,
    context: RefreshContext
  ): Promise<void> {
    const { signal } = context.controller
    const operationIsCurrent = () => refreshIsCurrent(context) && identityIsCurrent(identity)
    const nextCursor =
      isGoogleDriveAdapter(adapter) && identity.authority
        ? await adapter.getStartPageToken({ signal })
        : null
    requireCurrent(operationIsCurrent)
    const remote = await adapter.listDocuments({ signal })
    requireCurrent(operationIsCurrent)
    const localStore = getLocalCanvasStore()
    const local = (await localStore.listMetas(true)).filter(storageAccountFilter(identity))
    requireCurrent(operationIsCurrent)
    const reconciliation = reconcileStorageDocuments(local, remote)

    for (const binding of reconciliation.localBindingsToPurge) {
      requireCurrent(operationIsCurrent)
      await localStore.remove(binding)
    }
    for (const document of reconciliation.remoteDocumentsToSeed) {
      requireCurrent(operationIsCurrent)
      await localStore.upsertIndexMeta({
        id: document.id,
        providerId: identity.providerId,
        profileId: identity.profileId,
        authority: identity.authority ?? null,
        name: document.name,
        updatedAt: document.updatedAt,
        syncStatus: 'synced',
        lastSyncedAt: document.updatedAt,
        lastSyncError: null,
        remoteRevision: document.remoteRevision ?? null
      })
    }
    const refreshedLocal = (await localStore.listMetas(true)).filter(storageAccountFilter(identity))
    requireCurrent(operationIsCurrent)
    documents.value = reconciliation.documents
    updateStatuses(refreshedLocal)
    if (nextCursor && identity.authority) {
      writeGoogleDriveChangeCursor(
        { profileId: identity.profileId, authority: identity.authority },
        nextCursor
      )
    }
  }

  function configurationReadyFor(
    providerId: string,
    profileId: string,
    statuses: Readonly<Record<string, CredentialStatus>>
  ): boolean {
    const registration = storageProviderRegistry.get(providerId)
    return (
      storageProviderPluginEnabled(providerId) &&
      storagePreferencesComplete(providerId, profileId) &&
      registration.credentialFields.every(
        (field) => !field.required || statuses[field.id] === 'configured'
      )
    )
  }

  async function refresh(): Promise<boolean> {
    refreshController?.abort()
    changeController?.abort()
    const controller = new AbortController()
    refreshController = controller
    const context: RefreshContext = Object.freeze({
      providerId: activeStorageProviderID.value,
      profileId: activeStorageProfileID.value,
      controller
    })
    loading.value = true
    error.value = null
    try {
      if (providerPluginState.value === 'loading') return false
      if (!storageProviderPluginEnabled(context.providerId)) {
        connectionReady.value = false
        return false
      }

      const statuses = await storageCredentialStatuses(context.providerId, context.profileId)
      requireCurrent(() => refreshIsCurrent(context))
      credentialStatuses.value = statuses
      if (!configurationReadyFor(context.providerId, context.profileId, statuses)) {
        connectionReady.value = false
        durabilityAvailable.value = null
        return false
      }
      await requireCloudStorageDurability()
      requireCurrent(() => refreshIsCurrent(context))

      let identity: WorkspaceIdentity = {
        providerId: context.providerId,
        profileId: context.profileId
      }
      if (providerRequiresAuthority(context.providerId)) {
        const storedAuthority = await readStoredStorageAuthority(
          context.providerId,
          context.profileId
        )
        requireCurrent(() => refreshIsCurrent(context))
        if (storedAuthority) {
          identity = { ...identity, authority: storedAuthority }
          updateActiveAuthority(storedAuthority)
          await paintLocalDocuments(identity, () => refreshIsCurrent(context))
        } else {
          updateActiveAuthority(null)
        }
      } else {
        updateActiveAuthority(null)
        await paintLocalDocuments(identity, () => refreshIsCurrent(context))
      }

      const adapter = createActiveStorageAdapter(context.providerId, context.profileId)
      const remoteAuthority = (await adapter.getAuthority?.({ signal: controller.signal })) ?? null
      requireCurrent(() => refreshIsCurrent(context))
      if (providerRequiresAuthority(context.providerId) && remoteAuthority === null) {
        connectionReady.value = false
        error.value = dialogs.value.storageNotConfigured
        return false
      }
      identity = {
        providerId: context.providerId,
        profileId: context.profileId,
        ...(remoteAuthority ? { authority: remoteAuthority } : {})
      }
      updateActiveAuthority(remoteAuthority)
      connectionReady.value = true
      await paintLocalDocuments(identity, () => refreshIsCurrent(context))
      await reconcileRemoteDocuments(adapter, identity, context)
      if (WHOLE_DOCUMENT_REFRESH_PROVIDERS.has(context.providerId)) {
        lastWholeDocumentRefreshAt = Date.now()
      }
      return true
    } catch (reason) {
      if (aborted(reason, controller.signal)) return false
      if (isOAuthConnectionFailure(context.providerId, reason)) connectionReady.value = false
      if (scopeIsCurrent(context)) error.value = friendlyError(reason)
      return false
    } finally {
      if (refreshController === controller) {
        refreshController = null
        loading.value = false
      }
    }
  }

  async function checkForWholeDocumentRemoteChanges(force: boolean): Promise<void> {
    if (
      loading.value ||
      !configured.value ||
      durabilityAvailable.value !== true ||
      !WHOLE_DOCUMENT_REFRESH_PROVIDERS.has(activeStorageProviderID.value) ||
      !activeAuthority.value
    ) {
      return
    }
    const now = Date.now()
    const minimumInterval = force
      ? WHOLE_DOCUMENT_WAKE_REFRESH_COOLDOWN_MS
      : WHOLE_DOCUMENT_REFRESH_INTERVAL_MS
    if (now - lastWholeDocumentRefreshAt < minimumInterval) return
    lastWholeDocumentRefreshAt = now
    await refresh()
  }

  async function checkForRemoteChanges(forceWholeDocumentRefresh = false): Promise<void> {
    if (WHOLE_DOCUMENT_REFRESH_PROVIDERS.has(activeStorageProviderID.value)) {
      await checkForWholeDocumentRemoteChanges(forceWholeDocumentRefresh)
      return
    }
    if (
      loading.value ||
      checkingChanges.value ||
      !configured.value ||
      durabilityAvailable.value !== true ||
      activeStorageProviderID.value !== GOOGLE_DRIVE_PROVIDER_ID ||
      !activeAuthority.value
    ) {
      return
    }
    const workspaceIdentity = currentWorkspaceIdentity()
    if (!workspaceIdentity.authority) return
    const adapter = createActiveStorageAdapter(
      workspaceIdentity.providerId,
      workspaceIdentity.profileId
    )
    if (!isGoogleDriveAdapter(adapter)) return
    const cursorIdentity = {
      profileId: workspaceIdentity.profileId,
      authority: workspaceIdentity.authority
    }
    const cursor = readGoogleDriveChangeCursor(cursorIdentity)
    if (!cursor) {
      await refresh()
      return
    }
    const controller = new AbortController()
    changeController?.abort()
    changeController = controller
    const operationIsCurrent = () =>
      changeController === controller &&
      !controller.signal.aborted &&
      identityIsCurrent(workspaceIdentity)
    checkingChanges.value = true
    try {
      const result = await adapter.listChanges(cursor, { signal: controller.signal })
      requireCurrent(operationIsCurrent)
      const visibleIds = new Set(documents.value.map((document) => document.id))
      const relevant = result.changes.some(
        (change) => visibleIds.has(change.fileId) || (change.file && isOpenPencilFile(change.file))
      )
      if (relevant) {
        await refresh()
        return
      }
      requireCurrent(operationIsCurrent)
      writeGoogleDriveChangeCursor(cursorIdentity, result.newStartPageToken)
    } catch (reason) {
      if (aborted(reason, controller.signal) || !identityIsCurrent(workspaceIdentity)) return
      if (reason instanceof GoogleDriveError && reason.status === 410) {
        clearGoogleDriveChangeCursor(cursorIdentity)
        await refresh()
        return
      }
      error.value = friendlyError(reason)
    } finally {
      if (changeController === controller) {
        changeController = null
        checkingChanges.value = false
      }
    }
  }

  function abortRefreshOperations(resetInterval = false): void {
    refreshController?.abort()
    changeController?.abort()
    if (resetInterval) lastWholeDocumentRefreshAt = 0
  }

  return { loading, refresh, checkForRemoteChanges, abortRefreshOperations }
}
