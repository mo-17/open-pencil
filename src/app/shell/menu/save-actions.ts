import { isCanvasTextInput } from '@open-pencil/vue/canvas/text-edit'
import { useMessages } from '@open-pencil/vue/i18n'

import { openVersionDialog, openVersionHistory, saveDocument } from '@/app/cloud/integration'
import { downloadBlob } from '@/app/document/io/browser'
import { browserExportDownload } from '@/app/document/io/export-delivery'
import { saveWithFeedback } from '@/app/document/io/save/feedback'
import { getActiveEditorStore, type EditorStore } from '@/app/editor/active-store'
import {
  activeStorageProviderID,
  GOOGLE_DRIVE_STORAGE_PROVIDER_ID,
  ONEDRIVE_STORAGE_PROVIDER_ID
} from '@/app/integrations/storage'
import { ALIYUN_DRIVE_STORAGE_PROVIDER_ID } from '@/app/integrations/storage/aliyun-drive/config'
import { BAIDU_NETDISK_STORAGE_PROVIDER_ID } from '@/app/integrations/storage/baidu-netdisk/config'
import { openSettingsDialog } from '@/app/settings/dialog'
import { toast } from '@/app/shell/ui'
import { openSaveTo } from '@/app/storage/save-to/session'
import {
  queueEditorDocumentCopyToStorage,
  StorageEditorCopyError
} from '@/app/storage/workspace/editor-copy'
import { saveDocumentToStorage } from '@/app/storage/workspace/save'
import { getTabForStore, showsDocument } from '@/app/tabs'

/**
 * Commits the field being typed in, such as a layer name or a number, which commit on blur, so a
 * save writes what the field shows rather than its previous value. Text edited on the canvas is
 * written to the document as it is typed and keeps its focus.
 */
export function commitFocusedField(): void {
  if (typeof document === 'undefined') return
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || isCanvasTextInput(active)) return
  const typing =
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active.isContentEditable
  if (typing) active.blur()
}

/**
 * Runs a save only while a document is in front: Home and a New file tab have none. A field still
 * being typed in commits first, whether the save came from a menu or a key.
 */
function onDocument(run: (store: EditorStore) => void): () => void {
  return () => {
    if (!showsDocument()) return
    commitFocusedField()
    run(getActiveEditorStore())
  }
}

export function createSaveMenuActions() {
  const dialogs = useMessages('dialogs')

  async function saveCopyToStorage(providerId: string, providerLabel: string): Promise<void> {
    const source = getActiveEditorStore()
    const name = source.state.documentName
    try {
      const result = await queueEditorDocumentCopyToStorage(source, providerId)
      toast.info(
        result.queueState === 'queued'
          ? dialogs.value.storageProviderCopyQueued({ name, provider: providerLabel })
          : dialogs.value.storageProviderCopyRecoveryPending({ name, provider: providerLabel })
      )
    } catch (reason) {
      if (reason instanceof StorageEditorCopyError && reason.code === 'in-progress') {
        toast.info(dialogs.value.storageProviderCopyInProgress({ provider: providerLabel }))
        return
      }
      if (reason instanceof StorageEditorCopyError && reason.code === 'not-connected') {
        activeStorageProviderID.value = providerId
        openSettingsDialog('storage')
        toast.error(dialogs.value.storageProviderNotConnected({ provider: providerLabel }))
        return
      }
      console.error(`[Storage] Failed to queue a ${providerLabel} document copy:`, reason)
      toast.error(dialogs.value.storageProviderCopyFailed({ provider: providerLabel }))
    }
  }

  return {
    'browser-export-download': () => {
      browserExportDownload.value = !browserExportDownload.value
    },
    'download-fig-copy': async () => {
      const source = getActiveEditorStore()
      const name = source.state.documentName || 'Untitled'
      const filename = name.endsWith('.fig') ? name : `${name}.fig`
      const built = await source.buildFigFileSnapshot()
      downloadBlob(new Uint8Array(built.data), filename, 'application/octet-stream')
    },
    'save-copy-google-drive': () =>
      void saveCopyToStorage(GOOGLE_DRIVE_STORAGE_PROVIDER_ID, 'Google Drive'),
    'save-copy-onedrive': () => void saveCopyToStorage(ONEDRIVE_STORAGE_PROVIDER_ID, 'OneDrive'),
    'save-copy-aliyun-drive': () =>
      void saveCopyToStorage(ALIYUN_DRIVE_STORAGE_PROVIDER_ID, 'Aliyun Drive'),
    'save-copy-baidu-netdisk': () =>
      void saveCopyToStorage(BAIDU_NETDISK_STORAGE_PROVIDER_ID, 'Baidu Netdisk'),
    'save-to-storage': onDocument((store) => void saveDocumentToStorage(store)),
    save: onDocument((store) => {
      void saveWithFeedback(() => saveDocument(store), {
        key: store,
        isOpen: () => getTabForStore(store) !== undefined,
        hasUnsavedChanges: () => store.hasUnsavedChanges()
      })
    }),
    'save-as': onDocument((store) => {
      void saveWithFeedback(() => store.saveFigFileAs(), {
        key: store,
        isOpen: () => getTabForStore(store) !== undefined,
        hasUnsavedChanges: () => store.hasUnsavedChanges()
      })
    }),
    'save-to': onDocument((store) => void openSaveTo(store)),
    'save-version': onDocument((store) => openVersionDialog(store)),
    'version-history': onDocument((store) => openVersionHistory(store))
  }
}
