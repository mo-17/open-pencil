import { useEventListener } from '@vueuse/core'

import { IS_BROWSER } from '@open-pencil/core/constants'

import { resumingAgent } from '@/app/ai/agents/acp/session'
import { createConversationHistory } from '@/app/ai/chat/history/controller'
import { conversationTitle } from '@/app/ai/chat/history/title'
import { propertiesTab } from '@/app/ai/chat/panel'
import { createChatSessionManager } from '@/app/ai/chat/session'
import {
  apiKeyStatus,
  browserCredentialsRemembered,
  credentialsReady,
  customAPIType,
  customBaseURL,
  customModelID,
  isACPProvider,
  isConfigured,
  isHarnessProvider,
  maxOutputTokens,
  modelID,
  providerDef,
  providerID,
  registerAIChatEffects,
  resolveAPIKey,
  setAPIKey
} from '@/app/ai/chat/storage'
import { remoteMCPSettingsSnapshot } from '@/app/ai/mcp'
import { designModelProfile, resolveAIModelRole } from '@/app/ai/models'
import { getAISessionStore } from '@/app/ai/sessions'
import { exposeChatTransportOverride } from '@/app/browser-bridge'
import { getActiveEditorStore } from '@/app/editor/active-store'
import {
  pexelsKeyStatus,
  setPexelsKey,
  setRememberCredentials,
  setUnsplashKey,
  unsplashKeyStatus
} from '@/app/settings/credentials/media'
import { onBeforeReload } from '@/app/shell/reload'

export type PropertiesTab = 'design' | 'code' | 'ai' | 'lint'

function resolveACPConfigurationContext(role: NonNullable<ReturnType<typeof resolveAIModelRole>>) {
  const selected = new Set(role.profile.featurePolicy.mcpServerIds)
  return remoteMCPSettingsSnapshot()
    .servers.filter((server) => selected.has(server.id))
    .sort((first, second) => first.id.localeCompare(second.id))
    .map((server) => ({
      id: server.id,
      url: server.transport.url,
      authType: server.auth.type,
      credentialProfileId: server.auth.type === 'bearer' ? server.auth.credentialProfileId : null
    }))
}

const chatSession = createChatSessionManager({
  isConfigured,
  isACPProvider,
  isHarnessProvider,
  providerID,
  credentialsReady,
  getActiveEditorStore,
  acpSessionStore: getAISessionStore(),
  resolveACPModelRole: () => resolveAIModelRole('design'),
  resolveACPConfigurationContext
})

const history = createConversationHistory({
  profileId: () => designModelProfile.value?.id ?? null,
  getEditor: getActiveEditorStore,
  ensureChat: chatSession.ensureChat,
  resetChat: () => chatSession.resetChat({ preserveACPSession: true }),
  backend: () => {
    if (isACPProvider.value) return 'acp'
    return isHarnessProvider.value ? 'harness' : 'direct'
  },
  resumingAgent: () => resumingAgent(providerID.value),
  title: conversationTitle
})
registerAIChatEffects(chatSession.markTransportDirty)

// Stop the reply and save the conversation before the page goes. An announced reload waits for
// it; `pagehide` cannot, so other reloads save what they can.
onBeforeReload(({ asks }) =>
  // When leaving asks first, the conversation is saved before the question and the chat keeps
  // running for a user who stays; leaving stops the reply from `pagehide`.
  asks ? history.flush() : history.dispose()
)
if (IS_BROWSER) {
  useEventListener(window, 'pagehide', (event) => {
    // A page kept for back navigation comes back with its chat.
    if (!event.persisted) void history.dispose()
  })
}

if (IS_BROWSER) {
  exposeChatTransportOverride((factory) => {
    chatSession.setOverrideTransport(factory)
  })
}

export function useAIChat() {
  return {
    providerID,
    providerDef,
    apiKeyStatus,
    browserCredentialsRemembered,
    setAPIKey,
    resolveAPIKey,
    modelID,
    customBaseURL,
    customModelID,
    customAPIType,
    maxOutputTokens,
    acpConfigOptions: chatSession.acpConfigOptions,
    acpConfigUpdating: chatSession.acpConfigUpdating,
    acpSessionStatus: chatSession.acpSessionStatus,
    acpSessionHistory: chatSession.acpSessionHistory,
    acpSessionRestoreNotice: chatSession.acpSessionRestoreNotice,
    refreshACPSessionHistory: chatSession.refreshACPSessionHistory,
    restoreACPSession: chatSession.restoreACPSession,
    setACPConfigOption: chatSession.setACPConfigOption,
    pexelsKeyStatus,
    setPexelsKey,
    setRememberCredentials,
    unsplashKeyStatus,
    setUnsplashKey,
    activeTab: propertiesTab,
    isConfigured,
    history,
    ensureChat: history.ensureChat,
    resetChat: history.newChat,
    compactAgent: chatSession.compactAgent,
    respondToToolApproval: chatSession.respondToToolApproval,
    sessionRevision: chatSession.sessionRevision,
    forceStopChat: chatSession.forceStopChat,
    chatFailure: chatSession.failure,
    clearChatFailure: chatSession.clearFailure
  }
}
