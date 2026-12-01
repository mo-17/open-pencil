<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { defineAsyncComponent, onMounted, onUnmounted, watch } from 'vue'
import { useRouter } from 'vue-router'

import { useMessages } from '@open-pencil/vue/i18n'

import { watchCloudAISetup } from '@/app/ai/providers/openpencil/setup'
import { makeFigmaFromStore } from '@/app/automation/bridge/figma-factory'
import { createAutomationCommandHandlers } from '@/app/automation/bridge/handlers'
import { startCloud } from '@/app/cloud/integration'
import { useAutosaveFeedback } from '@/app/document/autosave/feedback'
import { useDocumentCloseProtection } from '@/app/document/close/use'
import { endRecoverySession, startRecoverySession } from '@/app/document/recovery/session'
import { provideEditorStore, useFollowingEditorStore } from '@/app/editor/active-store'
import { applicationRuntimeGuideOpen } from '@/app/help/application-runtime-guide'
import {
  GOOGLE_DRIVE_STORAGE_PROVIDER_ID,
  ONEDRIVE_STORAGE_PROVIDER_ID,
  storageProviderPluginState
} from '@/app/integrations/storage'
import { ALIYUN_DRIVE_STORAGE_PROVIDER_ID } from '@/app/integrations/storage/aliyun-drive/config'
import { BAIDU_NETDISK_STORAGE_PROVIDER_ID } from '@/app/integrations/storage/baidu-netdisk/config'
import { offerCrashReports } from '@/app/reports/crash'
import { useApplicationRuntimeGuideMenu } from '@/app/shell/menu/help/actions'
import { commitFocusedField } from '@/app/shell/menu/save-actions'
import { useAppTheme } from '@/app/shell/theme'
import { toast } from '@/app/shell/ui'
import { useRestartApprovals } from '@/app/shell/updater/approvals'
import { scheduleStartupUpdateCheck } from '@/app/shell/updater/check'
import { useWebUpdates } from '@/app/shell/updater/web'
import { openSaveTo } from '@/app/storage/save-to/session'
import { kickSyncEngine, resumeStorageSync } from '@/app/storage/sync'
import { prepareForReload } from '@/app/tabs'
import CampaignPromptHost from '@/components/campaigns/CampaignPromptHost.vue'
import { CloudHosts } from '@/components/cloud/integration'
import OpenURLDialog from '@/components/document/open-url/OpenURLDialog.vue'
import UnsavedChangesDialog from '@/components/document/UnsavedChangesDialog.vue'
import PublishLibraryDialog from '@/components/libraries/PublishLibraryDialog.vue'
import LibraryUpdateReviewDialog from '@/components/libraries/review/LibraryUpdateReviewDialog.vue'
import ReportDialogHost from '@/components/reports/ReportDialogHost.vue'
import SaveToHost from '@/components/save-to/SaveToHost.vue'
import AISetupDialog from '@/components/settings/ai-setup/AISetupDialog.vue'
import SettingsDialog from '@/components/settings/SettingsDialog.vue'
import UsageStatsPrompt from '@/components/sharing/UsageStatsPrompt.vue'
import AppShell from '@/components/shell/AppShell.vue'
import AppToaster from '@/components/shell/AppToaster.vue'
import VoiceCallAudio from '@/components/voice-call/VoiceCallAudio.vue'

/**
 * The editor app around its workspace: the services that run while it is open, such as Cloud
 * sessions, autosave, recovery, updates, and sync, and the dialogs any of its views can open.
 */
const updates = useMessages('updates')
const router = useRouter()
const ApplicationRuntimeGuideDialog = defineAsyncComponent(
  () => import('@/components/help/ApplicationRuntimeGuideDialog.vue')
)
useApplicationRuntimeGuideMenu()

watch(
  () =>
    [
      storageProviderPluginState(GOOGLE_DRIVE_STORAGE_PROVIDER_ID),
      storageProviderPluginState(ONEDRIVE_STORAGE_PROVIDER_ID),
      storageProviderPluginState(ALIYUN_DRIVE_STORAGE_PROVIDER_ID),
      storageProviderPluginState(BAIDU_NETDISK_STORAGE_PROVIDER_ID)
    ] as const,
  (states, previousStates) => {
    if (
      states.some((state, index) => state === 'enabled' && previousStates?.[index] !== 'enabled')
    ) {
      void resumeStorageSync()
    }
  },
  { immediate: true }
)

provideEditorStore(useFollowingEditorStore())
useAppTheme()
useDocumentCloseProtection()
useAutosaveFeedback()
useRestartApprovals()
useWebUpdates()
startRecoverySession()
useEventListener(window, 'pagehide', () => {
  // A field still being typed in, such as a slide's notes, writes what it shows first.
  commitFocusedField()
  void prepareForReload()
  endRecoverySession()
})
// A page restored from the back/forward cache runs on in the session it had.
useEventListener(window, 'pageshow', (event) => {
  if (event.persisted) startRecoverySession()
})

onMounted(() => {
  toast.setupGlobalErrorHandler()
  void offerCrashReports()
  void scheduleStartupUpdateCheck(updates)
  void kickSyncEngine()
  onUnmounted(
    startCloud({
      leaveLinkAddress: () => router.isReady().then(() => router.replace('/')),
      saveTo: (store, serverId) => openSaveTo(store, { profileId: serverId }),
      handleAutomationRequest: createAutomationCommandHandlers(makeFigmaFromStore).handleRequest
    })
  )
  // Signing in to a Cloud plan with AI sets the models up, so nobody has to choose one.
  onUnmounted(watchCloudAISetup())
})
</script>

<template>
  <AppShell>
    <RouterView />
  </AppShell>
  <SettingsDialog />
  <ApplicationRuntimeGuideDialog v-if="applicationRuntimeGuideOpen" />
  <AISetupDialog />
  <SaveToHost />
  <CloudHosts />
  <UnsavedChangesDialog />
  <OpenURLDialog />
  <PublishLibraryDialog />
  <LibraryUpdateReviewDialog />
  <UsageStatsPrompt />
  <CampaignPromptHost />
  <ReportDialogHost />
  <AppToaster />
  <VoiceCallAudio />
</template>
