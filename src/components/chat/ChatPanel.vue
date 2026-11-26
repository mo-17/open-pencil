<script setup lang="ts">
import { computed, onScopeDispose, useTemplateRef, watch } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useACPContextUsage } from '@/app/ai/agents/acp/context-usage'
import { MAX_VISUAL_ATTACHMENTS } from '@/app/ai/chat/attachments'
import { useChatContext } from '@/app/ai/chat/compaction/limits'
import { compactionOf } from '@/app/ai/chat/compaction/marker'
import { chatDocumentId } from '@/app/ai/chat/history/document'
import { useChatRunLocation } from '@/app/ai/chat/run-location'
import { saveChatTrace } from '@/app/ai/chat/trace/export'
import { useAIChat } from '@/app/ai/chat/use'
import { chatPanelController } from '@/app/ai/popout/chat-host-controller'
import { cloudBillingURL } from '@/app/cloud/integration'
import { getActiveEditorStore } from '@/app/editor/active-store'
import { useDateFormat } from '@/app/i18n/date'
import { openSettingsDialog } from '@/app/settings/dialog'
import { openExternalLink, toast } from '@/app/shell/ui'
import { activeTab } from '@/app/tabs'
import ACPContextUsage from '@/components/chat/AcpContextUsage.vue'
import ACPSessionControl from '@/components/chat/AcpSessionControl.vue'
import ChatContextMeter from '@/components/chat/ChatContextMeter.vue'
import ChatContextWarning from '@/components/chat/ChatContextWarning.vue'
import ChatCreditBalance from '@/components/chat/ChatCreditBalance.vue'
import ChatFollowAgentsToggle from '@/components/chat/ChatFollowAgentsToggle.vue'
import ChatHistory from '@/components/chat/ChatHistory.vue'
import ChatInput from '@/components/chat/ChatInput.vue'
import ChatPermissionDialog from '@/components/chat/ChatPermissionDialog.vue'
import ChatProviderSetup from '@/components/chat/ChatProviderSetup.vue'
import ChatRunLocation from '@/components/chat/ChatRunLocation.vue'
import ChatTranscript from '@/components/chat/ChatTranscript.vue'
import CodePenAIReview from '@/components/chat/CodePenAIReview.vue'
import ChatSubagentHeader from '@/components/chat/subagent/ChatSubagentHeader.vue'
import ChatSubagentThread from '@/components/chat/subagent/ChatSubagentThread.vue'
import { useSubagentThread } from '@/components/chat/subagent/useSubagentThread'
import AppButton from '@/components/ui/button/AppButton.vue'
import { useImageDrop } from '@/components/ui/drop/useImageDrop'
import PanelDrillIn from '@/components/ui/panel/PanelDrillIn.vue'

const {
  compaction,
  queuedMessages,
  removeQueuedMessage,
  isConfigured,
  history,
  handleHistoryAction,
  historyReadOnly,
  messages,
  actionableApprovalMessageId,
  pendingApprovalIds,
  status,
  isACPProvider,
  activeDocumentName,
  acpSessionInteractionBusy,
  acpSessionStatus,
  acpSessionHistory,
  acpSessionRestoreNotice,
  refreshACPSessionHistory,
  canAttachSelection,
  acceptedImageTypes,
  attachmentTargetLabel,
  showContinue,
  submissionPending,
  attachments,
  attachmentBusy,
  stopRequested,
  stopRetryAvailable,
  handleSubmit: submitChatMessage,
  addVisualAttachments,
  handleAttachSelection,
  handleRemoveAttachment,
  handleStop,
  handleRestoreACPSession,
  handleToolApproval
} = chatPanelController
const { chatFailure, clearChatFailure, providerID, sessionRevision } = useAIChat()
const ai = useMessages('ai')
const common = useMessages('common')
const dialogs = useMessages('dialogs')
const dates = useDateFormat()
const subagentThread = useSubagentThread(messages, () => history.current.value?.id)
const subagentHeader = useTemplateRef<{ focus: () => void }>('subagentHeader')
const context = useChatContext(messages)
const contextPercent = computed(() =>
  context.ratio.value === null ? null : Math.round(Math.min(1, context.ratio.value) * 100)
)
function compactConversation() {
  if (submissionPending.value || history.busy.value || !['ready', 'error'].includes(status.value))
    return
  void compaction.compact({ trigger: 'manual' })
}
watch(compaction.failed, (failed) => {
  if (failed)
    toast.error(ai.value.compactionFailed, {
      label: ai.value.retryRequest,
      run: () => void compaction.retry()
    })
})
const acpUsage = useACPContextUsage(() => acpSessionStatus.value.sessionId)
const runLocation = useChatRunLocation()
const panel = useTemplateRef<HTMLElement>('panel')
const dropRefusal = computed(() => {
  if (
    submissionPending.value ||
    attachmentBusy.value ||
    history.busy.value ||
    compaction.compacting.value
  )
    return ai.value.dropImagesAfterReply
  if (attachments.value.length >= MAX_VISUAL_ATTACHMENTS)
    return ai.value.dropImagesLimit({ count: MAX_VISUAL_ATTACHMENTS })
  return null
})
const { dragging } = useImageDrop(panel, {
  enabled: () => !historyReadOnly.value && isConfigured.value,
  accepts: (file) => file.type.startsWith('image/'),
  onImages: (files) => {
    if (dropRefusal.value) {
      toast.error(dropRefusal.value)
      return
    }
    void addVisualAttachments(files)
  }
})
async function saveTrace(id: string) {
  const conversation = history.current.value
  if (!conversation || conversation.id !== id) return
  try {
    await saveChatTrace(conversation, messages.value)
  } catch {
    toast.error(ai.value.chatTraceFailed)
  }
}

const historyOptions = computed(() => {
  const current = history.current.value
  const rows = [...history.conversations.value]
  if (current && !rows.some((row) => row.id === current.id)) rows.unshift(current)
  return rows.map((conversation) => ({
    ...conversation,
    available: conversation.documentId === chatDocumentId(getActiveEditorStore())
  }))
})
const failureMessage = computed(() => {
  switch (chatFailure.value?.reason) {
    case 'cloud-credits-exhausted':
      if (cloudBillingURL.value) return ai.value.chatCloudCreditsExhausted
      return chatFailure.value.resetsAt
        ? ai.value.chatCloudAllowanceUsedUntil({
            date: dates.format(chatFailure.value.resetsAt, 'dayTime')
          })
        : ai.value.chatCloudAllowanceUsed
    case 'agent-not-installed':
      return ai.value.chatAgentNotInstalled
    case 'context-limit':
      return ai.value.chatContextLimit
    case 'insufficient-credit':
      return ai.value.chatInsufficientCredit
    case 'output-limit':
      return ai.value.chatOutputLimit
    case 'authentication':
      return ai.value.chatAuthenticationFailed
    case 'forbidden':
      return ai.value.chatForbidden
    case 'model-not-found':
      return ai.value.chatModelNotFound
    case 'network':
      return ai.value.chatNetworkFailed
    case 'rate-limit':
      return ai.value.chatRateLimited
    case 'request-failed':
      return ai.value.chatRequestFailed
    case 'sign-in-expired':
      return ai.value.chatSignInExpired
    case 'plan-forbidden':
      return ai.value.chatPlanForbidden
    default:
      return null
  }
})
watch(acpSessionRestoreNotice, (notice) => {
  if (notice) toast.warning(dialogs.value.aiSessionRestoreFailed)
})
const failureHasSettingsAction = computed(() =>
  ['authentication', 'forbidden', 'model-not-found', 'sign-in-expired', 'plan-forbidden'].includes(
    chatFailure.value?.reason ?? ''
  )
)

let failureToast: number | null = null
function clearFailureToast(): void {
  if (failureToast !== null) toast.remove(failureToast)
  failureToast = null
}
onScopeDispose(clearFailureToast)
watch(
  [
    () => activeTab.value?.id,
    () => activeTab.value?.store,
    () => history.current.value?.id,
    providerID,
    sessionRevision
  ],
  clearFailureToast,
  { flush: 'sync' }
)
watch(
  chatFailure,
  (failure) => {
    clearFailureToast()
    if (!failure) return
    const failedId = messages.value.at(-1)?.id
    const conversationId = history.current.value?.id
    const tabId = activeTab.value?.id
    const failedProvider = providerID.value
    const failedRevision = sessionRevision.value
    failureToast = toast.error(
      failureMessage.value ?? ai.value.chatRequestFailed,
      failureHasSettingsAction.value
        ? { label: ai.value.openProviderSettingsAction, run: () => openSettingsDialog('ai') }
        : {
            label: ai.value.retryRequest,
            run: () => {
              if (
                failedId &&
                messages.value.at(-1)?.id === failedId &&
                history.current.value?.id === conversationId &&
                activeTab.value?.id === tabId &&
                providerID.value === failedProvider &&
                sessionRevision.value === failedRevision
              )
                void retryFailure(failedId)
            }
          }
    )
  },
  { flush: 'sync' }
)

async function retryFailure(failedId: string): Promise<void> {
  if (chatFailure.value?.reason === 'cloud-credits-exhausted' && cloudBillingURL.value) {
    await openExternalLink(cloudBillingURL.value)
    return
  }
  if (chatFailure.value?.reason === 'context-limit') {
    const request = messages.value.findLast(
      (message) => message.role === 'user' && compactionOf(message) === null
    )
    if (!request || !(await compaction.compact({ trigger: 'manual', before: request.id }))) return
  }
  await chatPanelController.handleRegenerate(failedId)
}
async function handleSubmit(
  text: string,
  restoreInput: () => void = () => undefined,
  afterWork = false
) {
  clearChatFailure()
  return submitChatMessage(text, restoreInput, afterWork)
}

async function handleClearChat(): Promise<void> {
  clearChatFailure()
  if (await chatPanelController.handleClearChat()) return
  toast.error(dialogs.value.aiSessionClearFailed)
}
</script>

<template>
  <div
    ref="panel"
    data-test-id="chat-panel"
    class="flex min-w-0 flex-1 flex-col overflow-hidden select-text"
  >
    <!-- An open subagent thread names itself in the header's place, with the way back. -->
    <ChatSubagentHeader
      v-if="subagentThread.open.value && subagentThread.transcript.value"
      ref="subagentHeader"
      :transcript="subagentThread.transcript.value"
      @back="subagentThread.close"
    />
    <ChatHistory
      v-else-if="!isACPProvider"
      :conversations="historyOptions"
      :selected-id="history.current.value?.id"
      :saved="history.conversations.value.some((row) => row.id === history.current.value?.id)"
      :disabled="history.busy.value || acpSessionInteractionBusy"
      @select="(id) => handleHistoryAction(() => history.open(id))"
      @create="handleHistoryAction(() => history.newChat())"
      @rename="(id, title) => handleHistoryAction(() => history.rename(id, title))"
      @delete="(id) => handleHistoryAction(() => history.remove(id))"
      @save-trace="saveTrace"
    >
      <template #actions>
        <ChatContextMeter
          v-if="context.limits.value && context.used.value !== null && context.compactsAt.value"
          :used="context.used.value"
          :context-window="context.limits.value.contextWindow"
          :compacts-at="context.compactsAt.value"
          :replying="status === 'streaming' || status === 'submitted'"
        />
        <ChatCreditBalance v-else :replying="status === 'streaming' || status === 'submitted'" />
        <ChatFollowAgentsToggle />
      </template>
    </ChatHistory>
    <p v-if="history.storageError.value" role="alert" class="px-3 py-2 text-xs text-error">
      {{ ai.chatStorageFailed }}
    </p>
    <p v-if="historyReadOnly" role="status" class="px-3 py-2 text-xs text-muted">
      {{ ai.chatReadOnly }}
    </p>
    <ChatProviderSetup v-if="!isConfigured && !messages.length" />

    <template v-else>
      <p
        v-if="history.current.value?.interrupted && status === 'ready'"
        role="status"
        class="px-3 py-2 text-xs text-muted"
      >
        {{ ai.chatInterrupted }}
      </p>
      <!-- The thread's way back is in the header, which takes focus as the thread opens. -->
      <PanelDrillIn
        :open="subagentThread.open.value"
        @open-auto-focus="
          (event) => {
            event.preventDefault()
            subagentHeader?.focus()
          }
        "
      >
        <template #detail>
          <ChatSubagentThread
            v-if="subagentThread.transcript.value"
            :transcript="subagentThread.transcript.value"
          />
        </template>
        <ChatTranscript
          :messages="messages"
          :status="status"
          :show-continue="showContinue"
          :queued="queuedMessages"
          :steers="!isACPProvider && providerID !== 'harness:pi'"
          :compacting="compaction.compacting.value"
          @remove-queued="removeQueuedMessage"
          :nodes-live="!historyReadOnly"
          :interactive="!historyReadOnly && !submissionPending && !stopRequested"
          @regenerate="chatPanelController.handleRegenerate()"
          @revert="chatPanelController.handleRevert"
          @restore="chatPanelController.handleRestore"
          @edit="chatPanelController.handleEdit"
          :pending-approval-ids="pendingApprovalIds"
          :actionable-approval-message-id="actionableApprovalMessageId"
          @tool-approval="handleToolApproval"
          @continue="handleSubmit('Continue where you left off')"
        />
      </PanelDrillIn>

      <div
        v-if="messages.length > 0"
        class="flex shrink-0 items-center gap-1 border-t border-border px-3 py-1"
      >
        <AppButton
          v-if="!isACPProvider"
          color="error"
          variant="ghost"
          size="xs"
          @click="handleClearChat"
        >
          <icon-lucide-trash-2 class="size-3" />
          {{ common.clear }}
        </AppButton>
      </div>

      <div
        v-if="isACPProvider"
        class="flex shrink-0 items-center gap-1 border-t border-border px-3 py-1.5"
      >
        <ACPSessionControl
          :status="acpSessionStatus"
          :history="acpSessionHistory"
          :document-name="activeDocumentName"
          :disabled="acpSessionInteractionBusy"
          @refresh="refreshACPSessionHistory"
          @resume="handleRestoreACPSession"
        />
        <AppButton
          color="error"
          variant="ghost"
          size="xs"
          :ui="{ base: 'ms-auto shrink-0' }"
          :disabled="acpSessionInteractionBusy"
          @click="handleClearChat"
        >
          <icon-lucide-trash-2 class="size-3" />
          {{ common.clear }}
        </AppButton>
      </div>

      <ACPContextUsage v-if="isACPProvider" :usage="acpUsage" />

      <ChatRunLocation
        v-if="runLocation"
        :agent="runLocation.agent"
        :page="runLocation.page"
        @open="runLocation.open"
      />
      <ChatContextWarning
        v-if="isConfigured && contextPercent !== null && contextPercent >= 70 && !historyReadOnly"
        :percent="contextPercent"
        :compacting="compaction.compacting.value"
        @compact="compactConversation"
      />
      <ChatInput
        v-if="!historyReadOnly && isConfigured"
        :status="status"
        :dragging="dragging"
        :drop-refusal="dropRefusal"
        :initializing="submissionPending || history.busy.value || compaction.compacting.value"
        :stopping="stopRequested"
        :stop-retry-available="stopRetryAvailable"
        visual-attachments-enabled
        :attachments="attachments"
        :can-attach-selection="canAttachSelection"
        :attachments-disabled="attachmentBusy"
        :accepted-image-types="acceptedImageTypes"
        allow-multiple-attachments
        :attachment-target-label="attachmentTargetLabel"
        @submit="handleSubmit"
        @stop="handleStop"
        @select-files="addVisualAttachments"
        @attach-selection="handleAttachSelection"
        @remove-attachment="handleRemoveAttachment"
      />

      <div class="flex shrink-0 justify-end border-t border-border px-3 py-1">
        <CodePenAIReview @rebuild="handleSubmit" />
      </div>

      <ChatPermissionDialog />
    </template>
  </div>
</template>
