import { ref } from 'vue'
import type { Ref } from 'vue'
import type { Router } from 'vue-router'

import { useMessages } from '@open-pencil/vue/i18n'

import {
  createActiveStorageAdapter,
  storageDocumentAuthorityMatches,
  type storageProviderRegistry,
  type StorageDocument,
  type StorageDocumentBinding
} from '@/app/integrations/storage'
import { createCanvasId } from '@/app/storage/id'
import type { LocalCanvasMeta } from '@/app/storage/local-store'
import { withStorageProfileMutationLease } from '@/app/storage/mutation-drain'
import { nextUniqueStorageName } from '@/app/storage/unique-name'
import {
  StorageDocumentCopyError,
  queueStorageDocumentCopy
} from '@/app/storage/workspace/create/copy'
import { prepareStorageFigImport } from '@/app/storage/workspace/import-fig'
import { activeTab, createTab, openStorageDocumentInNewTab } from '@/app/tabs'
import { isTauri } from '@/app/tauri/env'

import { aborted, useWorkspaceErrors } from './useWorkspaceErrors'
import type { WorkspaceIdentity } from './workspace-types'

interface WorkspaceActionsOptions {
  router: Router
  uploadInput: Ref<HTMLInputElement | null>
  configured: Readonly<Ref<boolean>>
  provider: Readonly<Ref<ReturnType<typeof storageProviderRegistry.get>>>
  durabilityAvailable: Readonly<Ref<boolean | null>>
  deletingDocumentId: Readonly<Ref<string | null>>
  documents: Readonly<Ref<StorageDocument[]>>
  error: Ref<string | null>
  operationNotice: Ref<string | null>
  currentWorkspaceIdentity: () => WorkspaceIdentity
  providerRequiresAuthority: (providerId: string) => boolean
  bindingFor: (identity: WorkspaceIdentity, documentId: string) => StorageDocumentBinding
  identityIsCurrent: (identity: WorkspaceIdentity) => boolean
  requireCurrent: (operationIsCurrent: () => boolean) => void
  requireCloudStorageDurability: () => Promise<void>
  paintLocalDocuments: (
    identity: WorkspaceIdentity,
    operationIsCurrent: () => boolean
  ) => Promise<LocalCanvasMeta[]>
}

export function useWorkspaceActions({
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
}: WorkspaceActionsOptions) {
  const dialogs = useMessages('dialogs')
  const { friendlyError } = useWorkspaceErrors()
  const creating = ref(false)
  const uploading = ref(false)
  const openingDocumentId = ref<string | null>(null)
  let openController: AbortController | null = null
  let editorOpenController: AbortController | null = null
  let createController: AbortController | null = null
  let uploadController: AbortController | null = null
  const desktopApp = isTauri()

  async function openDocument(document: StorageDocument): Promise<void> {
    if (
      openingDocumentId.value ||
      deletingDocumentId.value === document.id ||
      durabilityAvailable.value !== true
    ) {
      return
    }
    const identity = currentWorkspaceIdentity()
    if (providerRequiresAuthority(identity.providerId) && !identity.authority) return
    const binding = bindingFor(identity, document.id)
    openController?.abort()
    const controller = new AbortController()
    openController = controller
    openingDocumentId.value = document.id
    error.value = null
    try {
      await requireCloudStorageDurability()
      await openStorageDocumentInNewTab(document, binding, {
        signal: controller.signal,
        reuseCurrentTab: false,
        onTabActivated: async () => {
          requireCurrent(
            () =>
              openController === controller &&
              !controller.signal.aborted &&
              identityIsCurrent(identity)
          )
          // The active tab now owns loading and cancellation. Mount its canvas before
          // waiting for presentation; this navigation must not abort the open on unmount.
          editorOpenController = controller
          try {
            const failure = await router.push('/')
            if (failure || router.currentRoute.value.path !== '/') {
              throw new DOMException('Storage document navigation was cancelled', 'AbortError')
            }
            controller.signal.throwIfAborted()
          } catch (reason) {
            editorOpenController = null
            controller.abort()
            throw reason
          }
        }
      })
    } catch (reason) {
      if (!aborted(reason, controller.signal) && identityIsCurrent(identity)) {
        error.value = friendlyError(reason)
      }
    } finally {
      if (openController === controller) {
        openController = null
        openingDocumentId.value = null
      }
      if (editorOpenController === controller) editorOpenController = null
    }
  }

  async function createDocument(): Promise<void> {
    if (
      !configured.value ||
      creating.value ||
      uploading.value ||
      durabilityAvailable.value !== true
    ) {
      return
    }
    const identity = currentWorkspaceIdentity()
    if (providerRequiresAuthority(identity.providerId) && !identity.authority) return
    createController?.abort()
    const controller = new AbortController()
    createController = controller
    creating.value = true
    error.value = null
    try {
      await requireCloudStorageDurability()
      await withStorageProfileMutationLease(identity, async (lease) => {
        const adapter = createActiveStorageAdapter(identity.providerId, identity.profileId)
        const currentAuthority =
          (await adapter.getAuthority?.({ signal: controller.signal })) ?? null
        requireCurrent(
          () =>
            createController === controller &&
            !controller.signal.aborted &&
            identityIsCurrent(identity)
        )
        if (!storageDocumentAuthorityMatches(identity.authority, currentAuthority)) {
          throw new Error('Storage authorization changed while creating the document')
        }
        const documentId =
          (await adapter.reserveDocumentId?.({
            signal: controller.signal,
            ...(identity.authority ? { expectedAuthority: identity.authority } : {})
          })) ?? createCanvasId()
        requireCurrent(
          () =>
            createController === controller &&
            !controller.signal.aborted &&
            identityIsCurrent(identity)
        )
        const current = activeTab.value
        const store =
          current?.store.state.documentName === 'Untitled' && !current.store.undo.canUndo
            ? current.store
            : createTab().store
        store.setStorageDocumentSource(bindingFor(identity, documentId), 'Untitled')
        await store.saveFigFile({ storageMutationLease: lease })
      })
      requireCurrent(
        () =>
          createController === controller &&
          !controller.signal.aborted &&
          identityIsCurrent(identity)
      )
      await router.push('/')
    } catch (reason) {
      if (!aborted(reason, controller.signal) && identityIsCurrent(identity)) {
        error.value = friendlyError(reason)
      }
    } finally {
      if (createController === controller) {
        createController = null
        creating.value = false
      }
    }
  }

  function chooseLocalFig(): void {
    if (!desktopApp || uploading.value) return
    if (uploadInput.value) {
      uploadInput.value.value = ''
      uploadInput.value.click()
    }
  }

  function onUploadInputChange(event: Event): void {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (file) void uploadLocalFig(file)
  }

  type UploadStage = 'durability' | 'validation' | 'queue'

  function canUploadLocalFig(): boolean {
    return (
      desktopApp &&
      provider.value.supportsLocalFigImport === true &&
      configured.value &&
      !creating.value &&
      !uploading.value &&
      durabilityAvailable.value === true
    )
  }

  function uploadOperationIsCurrent(
    identity: WorkspaceIdentity,
    controller: AbortController
  ): boolean {
    return (
      uploadController === controller && !controller.signal.aborted && identityIsCurrent(identity)
    )
  }

  function uploadFailureMessage(stage: UploadStage, reason: unknown): string {
    if (stage === 'durability') return friendlyError(reason)
    if (stage === 'validation') return dialogs.value.storageInvalidFigUpload
    if (reason instanceof StorageDocumentCopyError && reason.code === 'authorization-changed') {
      return dialogs.value.storageWorkspaceLoadFailed
    }
    return dialogs.value.storageFigUploadFailed
  }

  async function repaintQueuedUpload(
    identity: WorkspaceIdentity,
    controller: AbortController
  ): Promise<void> {
    try {
      await paintLocalDocuments(identity, () => identityIsCurrent(identity))
    } catch (reason) {
      if (!aborted(reason, controller.signal) && identityIsCurrent(identity)) {
        console.warn('[Storage] Queued FIG upload could not repaint the workspace:', reason)
      }
    }
  }

  async function uploadLocalFig(file: File): Promise<void> {
    if (!canUploadLocalFig()) return
    const identity = currentWorkspaceIdentity()
    if (!identity.authority) return
    uploadController?.abort()
    const controller = new AbortController()
    uploadController = controller
    uploading.value = true
    error.value = null
    operationNotice.value = null
    let stage: UploadStage = 'durability'
    try {
      await requireCloudStorageDurability()
      requireCurrent(() => uploadOperationIsCurrent(identity, controller))
      stage = 'validation'
      const prepared = await prepareStorageFigImport(file, controller.signal)
      requireCurrent(() => uploadOperationIsCurrent(identity, controller))
      stage = 'queue'
      const name = nextUniqueStorageName(
        prepared.name,
        documents.value.map((document) => document.name)
      )
      const result = await queueStorageDocumentCopy({
        providerId: identity.providerId,
        profileId: identity.profileId,
        authority: identity.authority,
        name,
        figBytes: prepared.figBytes,
        signal: controller.signal
      })
      if (!identityIsCurrent(identity)) return
      operationNotice.value =
        result.queueState === 'queued'
          ? dialogs.value.storageFigUploadQueued({ name })
          : dialogs.value.storageFigUploadRecoveryPending({ name })
      await repaintQueuedUpload(identity, controller)
    } catch (reason) {
      if (aborted(reason, controller.signal) || !identityIsCurrent(identity)) return
      error.value = uploadFailureMessage(stage, reason)
    } finally {
      if (uploadController === controller) {
        uploadController = null
        uploading.value = false
      }
    }
  }

  function abortDocumentActions(preserveEditorOpen = false): void {
    if (!preserveEditorOpen || openController !== editorOpenController) openController?.abort()
    createController?.abort()
    uploadController?.abort()
  }

  return {
    creating,
    uploading,
    openingDocumentId,
    desktopApp,
    openDocument,
    createDocument,
    chooseLocalFig,
    onUploadInputChange,
    abortDocumentActions
  }
}
