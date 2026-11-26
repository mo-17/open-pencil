<script setup lang="ts">
import { useEventListener, useIntervalFn } from '@vueuse/core'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import { isAbortError } from '@open-pencil/std/errors'
import { useDocumentWorkspace } from '@open-pencil/vue'
import { useMessages } from '@open-pencil/vue/i18n'

import {
  activeStorageProfileID,
  activeStorageProviderID,
  createActiveStorageAdapter,
  resolveStorageDocumentBinding,
  storageDocumentAuthoritiesEqual,
  storageDocumentKey,
  storageDocumentAuthorityMatches,
  storageProviderPluginState,
  storagePreferencesComplete,
  storageProviderRegistry,
  type StorageDocument,
  type StorageDocumentAuthority,
  type StorageDocumentBinding
} from '@/app/integrations/storage'
import type { CredentialStatus } from '@/app/settings/credentials/types'
import { openSettingsDialog, settingsDialogOpen } from '@/app/settings/dialog'
import {
  assertCloudStorageDurability,
  StorageDurabilityUnavailableError
} from '@/app/storage/durability'
import {
  getLocalCanvasStore,
  type LocalCanvasMeta,
  type LocalSyncStatus
} from '@/app/storage/local-store'
import { pendingSyncCount, syncUIState, uploadProgressByCanvas } from '@/app/storage/sync'
import { queueStorageDocumentDeletion } from '@/app/storage/workspace/delete'
import { useWorkspaceActions } from '@/app/storage/workspace/view/useWorkspaceActions'
import { useWorkspaceErrors } from '@/app/storage/workspace/view/useWorkspaceErrors'
import { useWorkspaceRefresh } from '@/app/storage/workspace/view/useWorkspaceRefresh'
import type { WorkspaceIdentity } from '@/app/storage/workspace/view/workspace-types'
import { allTabs, isStorageDocumentOpen } from '@/app/tabs'
import StorageDeleteDocumentDialog from '@/components/storage/StorageDeleteDocumentDialog.vue'
import StorageWorkspaceDocumentCard from '@/components/storage/StorageWorkspaceDocumentCard.vue'
import AppPlaceholder from '@/components/ui/feedback/AppPlaceholder.vue'
import { useHeldContent } from '@/components/ui/overlay/held'

const CHANGE_POLL_INTERVAL_MS = 60_000
const dialogs = useMessages('dialogs')
const router = useRouter()
const { friendlyError } = useWorkspaceErrors()
const provider = computed(() => storageProviderRegistry.get(activeStorageProviderID.value))
const providerPluginState = computed(() => storageProviderPluginState(provider.value.id))
const documents = ref<StorageDocument[]>([])
const statusesByKey = ref<ReadonlyMap<string, LocalSyncStatus>>(new Map())
const preservedCopyIds = ref<ReadonlySet<string>>(new Set())
const credentialStatuses = ref<Record<string, CredentialStatus>>({})
const configurationComplete = computed(
  () =>
    providerPluginState.value === 'enabled' &&
    storagePreferencesComplete(provider.value.id, activeStorageProfileID.value) &&
    provider.value.credentialFields.every(
      (field) => !field.required || credentialStatuses.value[field.id] === 'configured'
    )
)
const connectionReady = ref(provider.value.authorityMode === undefined)
const configured = computed(() => configurationComplete.value && connectionReady.value)
const durabilityAvailable = ref<boolean | null>(null)
const deletingDocumentId = ref<string | null>(null)
const error = ref<string | null>(null)
const operationNotice = ref<string | null>(null)
const activeAuthority = ref<StorageDocumentAuthority | null>(null)

type DeleteCandidate = Readonly<{
  document: StorageDocument
  identity: WorkspaceIdentity
  binding: StorageDocumentBinding
}>

const deleteCandidate = ref<DeleteCandidate | null>(null)

function providerRequiresAuthority(providerId: string): boolean {
  return storageProviderRegistry.get(providerId).authorityMode !== undefined
}

const conflictCount = computed(
  () => [...statusesByKey.value.values()].filter((status) => status === 'conflict').length
)

const deleteBlockedByOpenTab = computed(() => {
  void allTabs.value.length
  const candidate = deleteCandidate.value
  return candidate ? isStorageDocumentOpen(candidate.binding) : false
})

const syncSummary = computed(() => {
  if (syncUIState.value === 'offline') return dialogs.value.storageSyncOffline
  if (syncUIState.value === 'error') return dialogs.value.storageSyncNeedsAttention
  if (syncUIState.value === 'syncing' || pendingSyncCount.value > 0) {
    return dialogs.value.storageSyncingCount({ count: pendingSyncCount.value })
  }
  return null
})

function currentWorkspaceIdentity(): WorkspaceIdentity {
  return {
    providerId: activeStorageProviderID.value,
    profileId: activeStorageProfileID.value,
    ...(activeAuthority.value ? { authority: activeAuthority.value } : {})
  }
}

function bindingFor(identity: WorkspaceIdentity, documentId: string): StorageDocumentBinding {
  return resolveStorageDocumentBinding({
    providerId: identity.providerId,
    profileId: identity.profileId,
    documentId,
    ...(identity.authority ? { authority: identity.authority } : {})
  })
}

function activeBinding(documentId: string): StorageDocumentBinding {
  return bindingFor(currentWorkspaceIdentity(), documentId)
}

function matchesStorageAccount(
  metadata: {
    providerId: string
    profileId: string
    authority: StorageDocumentAuthority | null
  },
  identity: WorkspaceIdentity
): boolean {
  if (metadata.providerId !== identity.providerId || metadata.profileId !== identity.profileId) {
    return false
  }
  if (!identity.authority || !metadata.authority) {
    return identity.authority === undefined && metadata.authority === null
  }
  if (storageProviderRegistry.get(identity.providerId).authorityMode === 'account-grant') {
    return metadata.authority.accountId === identity.authority.accountId
  }
  return storageDocumentAuthoritiesEqual(metadata.authority, identity.authority)
}

function scopeIsCurrent(scope: Pick<WorkspaceIdentity, 'providerId' | 'profileId'>): boolean {
  return (
    activeStorageProviderID.value === scope.providerId &&
    activeStorageProfileID.value === scope.profileId
  )
}

function identityIsCurrent(identity: WorkspaceIdentity): boolean {
  return (
    scopeIsCurrent(identity) &&
    storageDocumentAuthorityMatches(identity.authority, activeAuthority.value)
  )
}

function requireCurrent(operationIsCurrent: () => boolean): void {
  if (!operationIsCurrent())
    throw new DOMException('Storage operation was superseded', 'AbortError')
}

function updateActiveAuthority(authority: StorageDocumentAuthority | null): void {
  activeAuthority.value = authority
}

function storageAccountFilter(identity: WorkspaceIdentity) {
  return (metadata: {
    providerId: string
    profileId: string
    authority: StorageDocumentAuthority | null
  }) => matchesStorageAccount(metadata, identity)
}

function updateStatuses(local: readonly LocalCanvasMeta[]): void {
  statusesByKey.value = new Map(local.map((metadata) => [metadata.key, metadata.syncStatus]))
  preservedCopyIds.value = new Set(
    local.filter((metadata) => metadata.conflictOfDocumentId).map((metadata) => metadata.id)
  )
}

async function paintLocalDocuments(
  identity: WorkspaceIdentity,
  operationIsCurrent: () => boolean
): Promise<LocalCanvasMeta[]> {
  const local = (await getLocalCanvasStore().listMetas()).filter(storageAccountFilter(identity))
  requireCurrent(operationIsCurrent)
  documents.value = local.map((metadata) => ({
    id: metadata.id,
    name: metadata.name,
    updatedAt: metadata.updatedAt,
    remoteRevision: metadata.remoteRevision,
    metadataAuthoritative: true
  }))
  updateStatuses(local)
  return local
}

function documentStatus(document: StorageDocument): LocalSyncStatus {
  return statusesByKey.value.get(storageDocumentKey(activeBinding(document.id))) ?? 'synced'
}

function documentProgress(document: StorageDocument): number | null {
  return uploadProgressByCanvas.value.get(storageDocumentKey(activeBinding(document.id))) ?? null
}

function requestDeleteDocument(document: StorageDocument): void {
  if (deletingDocumentId.value || durabilityAvailable.value !== true) return
  const identity = currentWorkspaceIdentity()
  if (providerRequiresAuthority(identity.providerId) && !identity.authority) return
  deleteCandidate.value = {
    document,
    identity,
    binding: bindingFor(identity, document.id)
  }
  operationNotice.value = null
  error.value = null
}

function closeDeleteDialog(open: boolean): void {
  if (!open && !deletingDocumentId.value) deleteCandidate.value = null
}

async function confirmDeleteDocument(): Promise<void> {
  const candidate = deleteCandidate.value
  if (!candidate || deletingDocumentId.value || isStorageDocumentOpen(candidate.binding)) return
  deletingDocumentId.value = candidate.document.id
  operationNotice.value = null
  error.value = null
  try {
    await requireCloudStorageDurability()
    if (!identityIsCurrent(candidate.identity) || isStorageDocumentOpen(candidate.binding)) return
    const result = await queueStorageDocumentDeletion(candidate.binding)
    if (!identityIsCurrent(candidate.identity)) return
    await paintLocalDocuments(candidate.identity, () => identityIsCurrent(candidate.identity))
    operationNotice.value =
      result.queueState === 'queued'
        ? dialogs.value.storageDeleteDocumentQueued
        : dialogs.value.storageDeleteDocumentRecoveryPending
    if (deleteCandidate.value === candidate) deleteCandidate.value = null
  } catch (reason) {
    const superseded = reason instanceof DOMException && isAbortError(reason)
    if (!superseded && identityIsCurrent(candidate.identity)) {
      error.value =
        reason instanceof StorageDurabilityUnavailableError
          ? friendlyError(reason)
          : dialogs.value.storageDeleteDocumentFailed
    }
  } finally {
    if (deletingDocumentId.value === candidate.document.id) deletingDocumentId.value = null
  }
}

async function requireCloudStorageDurability(): Promise<void> {
  try {
    await assertCloudStorageDurability()
    durabilityAvailable.value = true
  } catch (reason) {
    if (reason instanceof StorageDurabilityUnavailableError) {
      durabilityAvailable.value = false
    }
    throw reason
  }
}

const { loading, refresh, checkForRemoteChanges, abortRefreshOperations } = useWorkspaceRefresh({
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
})
const uploadInput = ref<HTMLInputElement | null>(null)
const {
  creating,
  uploading,
  openingDocumentId,
  desktopApp,
  openDocument,
  createDocument,
  chooseLocalFig,
  onUploadInputChange,
  abortDocumentActions
} = useWorkspaceActions({
  router,
  uploadInput,
  configured,
  provider,
  durabilityAvailable,
  deletingDocumentId,
  documents,
  error,
  operationNotice,
  currentWorkspaceIdentity,
  providerRequiresAuthority,
  bindingFor,
  identityIsCurrent,
  requireCurrent,
  requireCloudStorageDurability,
  paintLocalDocuments
})

async function loadWorkspacePreview(documentId: string): Promise<Uint8Array | null> {
  const identity = currentWorkspaceIdentity()
  if (providerRequiresAuthority(identity.providerId) && !identity.authority) return null
  const binding = bindingFor(identity, documentId)
  const localStore = getLocalCanvasStore()
  const local = await localStore.readThumb(binding)
  if (local?.byteLength) return local
  const adapter = createActiveStorageAdapter(identity.providerId, identity.profileId)
  if (!adapter.getThumbnail) return null
  const remote = await adapter.getThumbnail(
    documentId,
    identity.authority ? { expectedAuthority: identity.authority } : undefined
  )
  if (!remote?.byteLength) return null
  if (identityIsCurrent(identity)) await localStore.writeThumb(binding, remote)
  return remote
}

const previewWorkspace = useDocumentWorkspace<StorageDocument>({
  source: {
    async refresh() {
      return documents.value
    },
    loadPreview: loadWorkspacePreview
  },
  refreshOnFocus: false,
  refreshOnReconnect: false,
  previewConcurrency: 6
})
const previewURL = previewWorkspace.previewURL
const vWorkspacePreview = previewWorkspace.previewDirective

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') void checkForRemoteChanges(true)
}

async function repaintCurrentLocalDocuments(): Promise<void> {
  if (durabilityAvailable.value !== true) return
  const identity = currentWorkspaceIdentity()
  if (providerRequiresAuthority(identity.providerId) && !identity.authority) return
  try {
    await paintLocalDocuments(identity, () => identityIsCurrent(identity))
  } catch (reason) {
    const superseded = reason instanceof DOMException && isAbortError(reason)
    if (!superseded && identityIsCurrent(identity)) {
      error.value = friendlyError(reason)
    }
  }
}

useEventListener(window, 'online', () => void checkForRemoteChanges(true))
useEventListener(document, 'visibilitychange', onVisibilityChange)
useIntervalFn(() => void checkForRemoteChanges(), CHANGE_POLL_INTERVAL_MS)

watch([activeStorageProviderID, activeStorageProfileID], () => {
  previewWorkspace.clearPreviews()
  abortRefreshOperations(true)
  abortDocumentActions()
  updateActiveAuthority(null)
  durabilityAvailable.value = null
  connectionReady.value = provider.value.authorityMode === undefined
  credentialStatuses.value = {}
  documents.value = []
  statusesByKey.value = new Map()
  preservedCopyIds.value = new Set()
  deleteCandidate.value = null
  operationNotice.value = null
  void refresh()
})

watch(providerPluginState, (state, previous) => {
  if (state === 'enabled') {
    if (previous !== 'enabled') void refresh()
    return
  }
  abortRefreshOperations()
  abortDocumentActions()
  connectionReady.value = false
  durabilityAvailable.value = null
  if (state === 'disabled') {
    previewWorkspace.clearPreviews()
    updateActiveAuthority(null)
    documents.value = []
    statusesByKey.value = new Map()
    preservedCopyIds.value = new Set()
    deleteCandidate.value = null
    error.value = null
  }
})

watch([syncUIState, pendingSyncCount], ([state, count], [previousState, previousCount]) => {
  const jobSettled = count < previousCount || (previousState === 'syncing' && state !== 'syncing')
  if (jobSettled) void repaintCurrentLocalDocuments()
})

watch(documents, () => {
  void previewWorkspace.invalidate()
})

watch(settingsDialogOpen, (open, wasOpen) => {
  if (wasOpen && !open) void refresh()
})

onMounted(() => {
  void refresh()
})

onBeforeUnmount(() => {
  abortRefreshOperations()
  abortDocumentActions(true)
})
const heldDeleteCandidate = useHeldContent(deleteCandidate)
</script>

<template>
  <main class="flex min-h-screen flex-col bg-canvas text-surface" data-test-id="storage-workspace">
    <header class="flex h-14 items-center border-b border-border px-6">
      <div>
        <div class="flex items-center gap-2">
          <h1 class="text-sm font-semibold">{{ dialogs.storageWorkspace }}</h1>
          <span
            v-if="syncSummary"
            class="inline-flex items-center gap-1 rounded-full bg-hover px-1.5 py-0.5 text-[0.5625rem] text-muted"
            :data-state="syncUIState"
            role="status"
            aria-live="polite"
          >
            <icon-lucide-cloud-off v-if="syncUIState === 'offline'" class="size-2.5" />
            <icon-lucide-triangle-alert v-else-if="syncUIState === 'error'" class="size-2.5" />
            <icon-lucide-loader-circle v-else class="size-2.5 animate-spin" />
            {{ syncSummary }}
          </span>
        </div>
        <p class="mt-0.5 text-[0.625rem] text-muted">
          {{ provider.label }} · {{ activeStorageProfileID }}
        </p>
      </div>
      <div class="ms-auto flex gap-2">
        <input
          v-if="desktopApp && provider.supportsLocalFigImport"
          ref="uploadInput"
          class="hidden"
          type="file"
          accept=".fig"
          data-test-id="storage-upload-fig-input"
          @change="onUploadInputChange"
        />
        <button
          type="button"
          class="rounded px-3 py-1.5 text-xs text-muted hover:bg-hover hover:text-surface"
          @click="openSettingsDialog('storage')"
        >
          {{ dialogs.settings }}
        </button>
        <button
          v-if="desktopApp && provider.supportsLocalFigImport"
          type="button"
          class="rounded px-3 py-1.5 text-xs text-muted hover:bg-hover hover:text-surface disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!configured || creating || uploading || durabilityAvailable !== true"
          data-test-id="storage-upload-fig"
          @click="chooseLocalFig"
        >
          {{ uploading ? dialogs.storagePreparingFigUpload : dialogs.storageUploadLocalFig }}
        </button>
        <button
          type="button"
          class="rounded bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!configured || creating || uploading || durabilityAvailable !== true"
          data-test-id="storage-new-document"
          @click="createDocument"
        >
          {{ creating ? dialogs.storageCreatingDocument : dialogs.newStoredDocument }}
        </button>
      </div>
    </header>

    <section class="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col p-6">
      <div class="mb-4 flex shrink-0 items-center justify-between gap-3">
        <div class="min-w-0 flex-1">
          <p v-if="error" class="text-xs text-error" role="alert">{{ error }}</p>
          <p v-else-if="operationNotice" class="text-xs text-success" role="status">
            {{ operationNotice }}
          </p>
          <p v-else-if="conflictCount" class="text-[0.625rem] text-warning" role="status">
            {{ dialogs.storageConflictCount({ count: conflictCount }) }}
          </p>
          <p v-else-if="durabilityAvailable === false" class="text-[0.625rem] text-error">
            {{ dialogs.storageDurabilityUnavailable }}
          </p>
          <p v-else class="text-[0.625rem] text-muted">
            {{ dialogs.storageLocalFirstHint }}
          </p>
        </div>
        <button
          v-if="configurationComplete"
          type="button"
          class="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted hover:bg-hover hover:text-surface disabled:opacity-50"
          :disabled="loading"
          @click="refresh"
        >
          <icon-lucide-refresh-cw class="size-3" :class="loading ? 'animate-spin' : ''" />
          {{ dialogs.refresh }}
        </button>
      </div>

      <div
        v-if="documents.length"
        class="grid grid-cols-[repeat(auto-fill,minmax(11.875rem,1fr))] gap-4"
      >
        <StorageWorkspaceDocumentCard
          v-for="document in documents"
          :key="document.id"
          v-workspace-preview="document.id"
          :document="document"
          :sync-status="documentStatus(document)"
          :progress="documentProgress(document)"
          :preserved-copy="preservedCopyIds.has(document.id)"
          :busy="openingDocumentId === document.id || deletingDocumentId === document.id"
          :disabled="durabilityAvailable !== true"
          :preview-image="previewURL(document.id)"
          @open="openDocument(document)"
          @delete="requestDeleteDocument(document)"
        />
      </div>

      <div
        v-else-if="loading"
        class="grid grid-cols-[repeat(auto-fill,minmax(11.875rem,1fr))] gap-4"
        :aria-label="dialogs.loadingDocuments"
        aria-busy="true"
        role="status"
      >
        <div
          v-for="index in 6"
          :key="index"
          class="overflow-hidden rounded-xl border border-border bg-panel"
        >
          <div class="aspect-[4/3] animate-pulse bg-panel-field" />
          <div class="space-y-2 border-t border-border p-3">
            <div class="h-3 w-2/3 animate-pulse rounded bg-hover" />
            <div class="h-2 w-1/2 animate-pulse rounded bg-hover" />
          </div>
        </div>
      </div>

      <AppPlaceholder
        v-else-if="durabilityAvailable === false"
        :label="dialogs.storageDurabilityUnavailable"
        size="page"
      >
        <template #icon>
          <icon-lucide-hard-drive-download class="size-5" />
        </template>
        <template #action>
          <button
            type="button"
            class="rounded bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent/90"
            @click="router.push('/')"
          >
            {{ dialogs.storageContinueLocally }}
          </button>
        </template>
      </AppPlaceholder>

      <AppPlaceholder v-else-if="configured" :label="dialogs.emptyStorageWorkspace" size="page">
        <template #icon>
          <icon-lucide-files class="size-5" />
        </template>
        <template #action>
          <button
            type="button"
            class="rounded bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent/90"
            @click="createDocument"
          >
            {{ dialogs.newStoredDocument }}
          </button>
        </template>
      </AppPlaceholder>

      <AppPlaceholder v-else :label="dialogs.storageNotConfigured" size="page">
        <template #icon>
          <icon-lucide-cloud class="size-5" />
        </template>
        <template #action>
          <button
            type="button"
            class="rounded bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent/90"
            @click="openSettingsDialog('storage')"
          >
            {{ dialogs.settings }}
          </button>
        </template>
      </AppPlaceholder>
    </section>
  </main>

  <StorageDeleteDocumentDialog
    :open="deleteCandidate !== null"
    :document-name="heldDeleteCandidate?.document.name ?? ''"
    :provider-label="provider.label"
    :moves-to-trash="provider.deletionMode === 'trash'"
    :busy="deletingDocumentId !== null"
    :blocked="deleteBlockedByOpenTab"
    @update:open="closeDeleteDialog"
    @confirm="confirmDeleteDocument"
  />
</template>
