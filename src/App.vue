<script setup lang="ts">
import { useHead } from '@unhead/vue'
import { useEventListener } from '@vueuse/core'
import { MotionConfig } from 'motion-v'
import { ConfigProvider, TooltipProvider } from 'reka-ui'
import { computed, defineAsyncComponent, onMounted, onUnmounted, watch } from 'vue'
import { useRouter } from 'vue-router'

import { provideEditor } from '@open-pencil/vue'
import { useI18n } from '@open-pencil/vue/i18n'

import { startCloud } from '@/app/cloud/integration'
import { useDocumentCloseProtection } from '@/app/document/close/use'
import { endRecoverySession, startRecoverySession } from '@/app/document/recovery/session'
import { useFollowingEditorStore } from '@/app/editor/active-store'
import { applicationRuntimeGuideOpen } from '@/app/help/application-runtime-guide'
import {
  GOOGLE_DRIVE_STORAGE_PROVIDER_ID,
  ONEDRIVE_STORAGE_PROVIDER_ID,
  storageProviderPluginState
} from '@/app/integrations/storage'
import { ALIYUN_DRIVE_STORAGE_PROVIDER_ID } from '@/app/integrations/storage/aliyun-drive/config'
import { BAIDU_NETDISK_STORAGE_PROVIDER_ID } from '@/app/integrations/storage/baidu-netdisk/config'
import { useInterfaceDirection } from '@/app/i18n/direction'
import { offerCrashReports } from '@/app/reports/crash'
import { interfaceScalePreference } from '@/app/shell/interface-scale'
import { useApplicationRuntimeGuideMenu } from '@/app/shell/menu/help/actions'
import { animationsEnabled } from '@/app/shell/motion'
import { useAppTheme } from '@/app/shell/theme'
import { toast } from '@/app/shell/ui'
import { useRestartApprovals } from '@/app/shell/updater/approvals'
import { scheduleStartupUpdateCheck } from '@/app/shell/updater/check'
import { useWebUpdates } from '@/app/shell/updater/web'
import { openSaveTo } from '@/app/storage/save-to/session'
import { kickSyncEngine, resumeStorageSync } from '@/app/storage/sync'
import { prepareForReload } from '@/app/tabs'
import { CloudHosts } from '@/components/cloud/integration'
import UnsavedChangesDialog from '@/components/document/UnsavedChangesDialog.vue'
import DonationPrompt from '@/components/donation/DonationPrompt.vue'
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

const { updates, locale } = useI18n()
const ApplicationRuntimeGuideDialog = defineAsyncComponent(
  () => import('@/components/help/ApplicationRuntimeGuideDialog.vue')
)
const router = useRouter()
const dir = useInterfaceDirection()

useHead({
  titleTemplate: (title) => (title ? `${title} — OpenPencil` : 'OpenPencil'),
  htmlAttrs: {
    lang: locale,
    dir,
    'data-interface-scale': interfaceScalePreference,
    'data-motion': computed(() => (animationsEnabled.value ? 'full' : 'off'))
  }
})

provideEditor(useFollowingEditorStore())
useAppTheme()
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

useDocumentCloseProtection()
useRestartApprovals()
useWebUpdates()
startRecoverySession()
useEventListener(window, 'pagehide', () => {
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
      saveTo: (store, serverId) => openSaveTo(store, { profileId: serverId })
    })
  )
})
</script>

<template>
  <MotionConfig :reduced-motion="animationsEnabled ? 'never' : 'always'">
    <ConfigProvider :dir="dir">
      <TooltipProvider :delay-duration="400">
        <AppShell>
          <RouterView />
        </AppShell>
        <SettingsDialog />
        <ApplicationRuntimeGuideDialog v-if="applicationRuntimeGuideOpen" />
        <AISetupDialog />
        <SaveToHost />
        <CloudHosts />
        <UnsavedChangesDialog />
        <PublishLibraryDialog />
        <LibraryUpdateReviewDialog />
        <UsageStatsPrompt />
        <DonationPrompt />
        <ReportDialogHost />
        <AppToaster />
        <VoiceCallAudio />
      </TooltipProvider>
    </ConfigProvider>
  </MotionConfig>
</template>
