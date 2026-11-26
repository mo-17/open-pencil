import { Chat } from '@ai-sdk/vue'
import {
  type ChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type UIMessage
} from 'ai'

import { AI_PROVIDERS, providerKind } from '@open-pencil/core/constants'

import { resetACPDiagnostics } from '@/app/ai/agents/acp/diagnostics'
import { classifyAIChatError } from '@/app/ai/chat/failure'
import {
  finalizeInterruptedToolParts,
  finalizeUnfinishedToolParts
} from '@/app/ai/chat/interruption'
import { notifyReplyEnded } from '@/app/ai/chat/notifications'
import { cloudCreditRefusal } from '@/app/ai/providers/openpencil/failure'
import { OPENPENCIL_AI_PROVIDER } from '@/app/ai/providers/openpencil/provider'
import { restAgents } from '@/app/automation/agents'
import { recordChatFailed } from '@/app/diagnostics/events'
import type { AIDiagnosticContext } from '@/app/diagnostics/events/ai'

import type { AgentSessionLink } from '../history/types'
import { settleEndedReply, providerName } from './connection'
import type { createChatLifecycle } from './lifecycle'
import { trimChatHistory } from './messages'
import type { EditorStore } from './options'
import type { ChatSessionState, ActiveChatOptions } from './state'
import type { createChatTransportOperations } from './transport'

export function createChatInstanceOperations(
  state: ChatSessionState,
  {
    providerID,
    getActiveEditorStore,
    credentialsReady,
    isConfigured,
    isACPProvider
  }: ActiveChatOptions,
  lifecycle: ReturnType<typeof createChatLifecycle>,
  transportOperations: ReturnType<typeof createChatTransportOperations>
) {
  function createManagedChat(
    transport: ChatTransport<UIMessage>,
    store: EditorStore,
    generation: number,
    messages?: UIMessage[],
    diagnosticContext: AIDiagnosticContext = {}
  ): Chat<UIMessage> {
    const chatProviderID = providerID.value
    const createdChat = new Chat<UIMessage>({
      transport: {
        sendMessages: (options) => {
          diagnosticContext.runId = crypto.randomUUID()
          return transport.sendMessages(options)
        },
        reconnectToStream: (options) => transport.reconnectToStream(options)
      },
      messages: messages ? trimChatHistory(messages) : undefined,
      sendAutomaticallyWhen: (options) =>
        generation === state.chatInitializationGeneration &&
        !state.transportDirty &&
        state.currentChatStore === store &&
        getActiveEditorStore() === store &&
        lastAssistantMessageIsCompleteWithApprovalResponses(options),
      onError: (error) => {
        const reportedError = state.activeProviderError ?? error
        const diagnosedError = state.activeAgentError ?? reportedError
        state.activeAgentError = null
        state.activeProviderError = null
        const classified = classifyAIChatError(reportedError, {
          signInOnly: AI_PROVIDERS.some(
            (provider) => provider.id === chatProviderID && provider.signInOnly
          )
        })
        const refusal =
          chatProviderID === OPENPENCIL_AI_PROVIDER ? cloudCreditRefusal(reportedError) : null
        state.failure.value = refusal
          ? {
              ...classified,
              reason: 'cloud-credits-exhausted',
              resetsAt: refusal.resetsAt ?? undefined
            }
          : classified
        recordChatFailed(
          {
            errorName: diagnosedError instanceof Error ? diagnosedError.name : 'unknown'
          },
          diagnosticContext
        )
        // Preserve the original detail in the bounded/redacted debug failure,
        // but never expose provider text through Chat.error consumers.
        try {
          error.message = 'AI request failed'
        } catch (redactionError) {
          // Some provider error objects expose a read-only message.
          void redactionError
        }
      },
      onFinish: ({
        message,
        messages: finishedMessages,
        finishReason,
        isAbort,
        isDisconnect,
        isError
      }) => {
        lifecycle.handleChatFinish(diagnosticContext, {
          finishReason,
          isAbort,
          isDisconnect,
          isError
        })
        let settledMessages = finishedMessages
        if (isAbort) {
          settledMessages = finalizeInterruptedToolParts(finishedMessages)
        } else if (isError) {
          settledMessages = finalizeUnfinishedToolParts(
            finishedMessages,
            state.failure.value?.detail || createdChat.error?.message || 'AI request failed'
          )
        }
        createdChat.messages = trimChatHistory(settledMessages)
        if (providerKind(chatProviderID) === 'acp') {
          const chatId = state.acpTransportInstance?.agentChat
          if (chatId) restAgents('acp', chatId)
        } else if (providerKind(chatProviderID) === 'harness') {
          restAgents('harness')
        }
        if (isAbort || isDisconnect || isError)
          void settleEndedReply(createdChat, store, message.id, isAbort)
        if (!isAbort && !isDisconnect)
          void notifyReplyEnded(store, providerName(chatProviderID), isError ? null : message)
      }
    })
    return createdChat
  }

  async function initializeChat(
    store: EditorStore,
    generation: number,
    initialMessages?: UIMessage[],
    sessionId?: string,
    agentSession?: AgentSessionLink
  ): Promise<Chat<UIMessage> | null> {
    await state.chatStopPromise
    await credentialsReady
    if (generation !== state.chatInitializationGeneration || store !== getActiveEditorStore()) {
      return ensureChat()
    }
    if (!isConfigured.value) return null

    const messages = initialMessages ?? state.currentChatMessages.get(store)
    resetACPDiagnostics()
    const diagnosticContext: AIDiagnosticContext = { sessionId, runId: crypto.randomUUID() }

    let transport: ChatTransport<UIMessage>
    let pendingModelRuntime: Awaited<
      ReturnType<typeof transportOperations.createTransport>
    > | null = null
    if (isACPProvider.value) {
      await lifecycle.detachModelRuntime()
      transport = await transportOperations.createActiveACPTransport(
        store,
        diagnosticContext,
        agentSession
      )
    } else {
      await lifecycle.detachACPTransport()
      await lifecycle.detachModelRuntime()
      pendingModelRuntime = await transportOperations.createTransport(
        store,
        sessionId,
        diagnosticContext
      )
      transport = pendingModelRuntime.transport
    }

    if (generation !== state.chatInitializationGeneration || store !== getActiveEditorStore()) {
      if (transport === state.acpTransportInstance) await lifecycle.detachACPTransport()
      if (pendingModelRuntime?.dispose) await pendingModelRuntime.dispose().catch(() => undefined)
      return ensureChat()
    }
    if (pendingModelRuntime?.dispose) {
      let disposePromise: Promise<void> | null = null
      state.modelRuntimeHandle = {
        dispose: () => {
          disposePromise ??= pendingModelRuntime.dispose?.() ?? Promise.resolve()
          return disposePromise
        }
      }
    }

    const createdChat = createManagedChat(transport, store, generation, messages, diagnosticContext)
    state.chat = createdChat
    state.currentChatStore = store
    state.currentConversationId = sessionId
    state.transportDirty = false
    return state.chat
  }

  function ensureChat(
    initialMessages?: UIMessage[],
    sessionId?: string,
    agentSession?: AgentSessionLink
  ): Promise<Chat<UIMessage> | null> {
    const store = getActiveEditorStore()
    lifecycle.observeDocumentSource(store)
    if (
      state.currentChatStore === store &&
      state.chat &&
      !state.transportDirty &&
      (!sessionId || state.currentConversationId === sessionId)
    )
      return Promise.resolve(state.chat)

    const pending = state.pendingChatInitialization
    if (
      pending?.generation === state.chatInitializationGeneration &&
      pending.store === store &&
      pending.conversationId === sessionId
    ) {
      return pending.promise
    }

    if (state.currentChatStore && state.chat) {
      state.chat.messages = finalizeInterruptedToolParts(state.chat.messages)
      state.currentChatMessages.set(state.currentChatStore, trimChatHistory(state.chat.messages))
    }
    void lifecycle.stopChatInstance(state.chat)
    state.chat = null
    state.currentChatStore = null

    const generation = ++state.chatInitializationGeneration
    const promise = initializeChat(store, generation, initialMessages, sessionId, agentSession)
      .catch((error: unknown) => {
        if (generation !== state.chatInitializationGeneration) return ensureChat()
        throw error
      })
      .finally(() => {
        if (state.pendingChatInitialization?.promise === promise)
          state.pendingChatInitialization = null
      })
    state.pendingChatInitialization = { generation, store, conversationId: sessionId, promise }
    return promise
  }

  return { ensureChat, createManagedChat }
}
