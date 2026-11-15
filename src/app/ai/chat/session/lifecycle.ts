import type { Chat } from '@ai-sdk/vue'
import { type ChatTransport, type FinishReason, type UIMessage } from 'ai'

import { hasPendingToolApproval } from '@/app/ai/chat/approval'
import { classifyAIChatFinish } from '@/app/ai/chat/failure'
import { finalizeInterruptedToolParts } from '@/app/ai/chat/interruption'
import type { ACPSessionSetupEvent } from '@/app/ai/transports/acp'
import { recordChatCompleted } from '@/app/diagnostics/events'
import type { AIDiagnosticContext } from '@/app/diagnostics/events/ai'

import { errorMessage, settleWithin, isSourceChangeObservable } from './connection'
import { idleACPSessionHistory, idleACPSessionStatus } from './history/state'
import { trimChatHistory } from './messages'
import type { ACPSessionStatus, EditorStore } from './options'
import type { ChatSessionState, ActiveChatOptions, ModelRuntimeHandle } from './state'

export function createChatLifecycle(
  state: ChatSessionState,
  { forceCloseTimeoutMs, getActiveEditorStore, isACPProvider, providerID }: ActiveChatOptions
) {
  function resetACPSessionHistory() {
    state.acpSessionHistoryGeneration++
    state.readyACPSessionHistory = undefined
    state.acpSessionHistory.value = idleACPSessionHistory()
  }

  // What an agent answered, for diagnostics only: the chat shows the agent's text, which can
  // quote the conversation, while a raw agent error keeps just its code.

  function captureAgentError(error: unknown): void {
    state.activeAgentError ??= error
  }

  function handleChatFinish(
    context: AIDiagnosticContext,
    {
      finishReason,
      isAbort,
      isDisconnect,
      isError
    }: {
      finishReason?: FinishReason
      isAbort: boolean
      isDisconnect: boolean
      isError: boolean
    }
  ): void {
    if (!isAbort && !isDisconnect && !isError) {
      state.failure.value = classifyAIChatFinish(finishReason)
      recordChatCompleted({ finishReason: finishReason ?? null }, context)
    }
  }

  function clearFailure(): void {
    state.activeProviderError = null
    state.activeAgentError = null
    state.failure.value = null
  }

  function resetACPSessionState() {
    state.manualRestoreGeneration++
    state.manualRestoreInProgress = false
    state.acpSessionStatus.value = idleACPSessionStatus()
    resetACPSessionHistory()
  }

  function sessionStatusFromSetup(
    event: ACPSessionSetupEvent,
    requestedSessionId: string | null,
    source: ACPSessionStatus['source']
  ): ACPSessionStatus {
    let state: ACPSessionStatus['state'] = event.method === 'resume' ? 'resumed' : 'new'
    if (event.restoreError || (requestedSessionId && event.method === 'new')) state = 'fallback'
    return {
      state,
      sessionId: event.sessionId,
      requestedSessionId,
      source,
      error: event.restoreError ?? null,
      persistenceError: null,
      capabilities: { ...event.capabilities }
    }
  }

  function observeACPSessionDurability(
    durability: Promise<void>,
    sessionId: string,
    isCurrent: () => boolean
  ): void {
    void durability.catch((error) => {
      if (!isCurrent() || state.acpSessionStatus.value.sessionId !== sessionId) return
      state.acpSessionStatus.value = {
        ...state.acpSessionStatus.value,
        persistenceError: errorMessage(error)
      }
    })
  }

  async function stopAndFinalizeChat(target: Chat<UIMessage>): Promise<void> {
    try {
      await target.stop()
    } finally {
      target.messages = finalizeInterruptedToolParts(target.messages)
    }
  }

  function stopChatInstance(target: Chat<UIMessage> | null): Promise<void> {
    if (!target) return state.chatStopPromise
    state.chatStopPromise = state.chatStopPromise
      .then(() => stopAndFinalizeChat(target))
      .catch(() => undefined)
    return state.chatStopPromise
  }

  function detachACPTransport(): Promise<void> {
    const transport = state.acpTransportInstance
    state.acpTransportInstance = null
    if (!transport) {
      return Promise.all([state.chatStopPromise, state.acpTransportClosePromise]).then(
        () => undefined
      )
    }

    state.closingACPTransports.add(transport)
    const close = state.chatStopPromise
      .then(() => transport.destroy())
      .catch(() => undefined)
      .finally(() => state.closingACPTransports.delete(transport))
    state.acpTransportClosePromise = Promise.all([state.acpTransportClosePromise, close]).then(
      () => undefined
    )
    return state.acpTransportClosePromise
  }

  function closeModelRuntime(handle: ModelRuntimeHandle): Promise<void> {
    if (state.modelRuntimeHandle === handle) state.modelRuntimeHandle = null
    state.closingModelRuntimes.add(handle)
    const close = state.chatStopPromise
      .then(() => handle.dispose())
      .catch(() => undefined)
      .finally(() => state.closingModelRuntimes.delete(handle))
    state.modelRuntimeClosePromise = Promise.all([state.modelRuntimeClosePromise, close]).then(
      () => undefined
    )
    return state.modelRuntimeClosePromise
  }

  function detachModelRuntime(): Promise<void> {
    const handle = state.modelRuntimeHandle
    return handle
      ? closeModelRuntime(handle)
      : Promise.all([state.chatStopPromise, state.modelRuntimeClosePromise]).then(() => undefined)
  }

  function forceDetachACPTransport(): Promise<void> {
    const transports = new Set(state.closingACPTransports)
    if (state.acpTransportInstance) transports.add(state.acpTransportInstance)
    state.acpTransportInstance = null

    const destroy = Promise.all(
      [...transports].map((transport) =>
        transport
          .destroy()
          .catch(() => undefined)
          .finally(() => state.closingACPTransports.delete(transport))
      )
    ).then(() => undefined)
    const close = settleWithin(destroy, forceCloseTimeoutMs)
    // A graceful close can be permanently blocked behind Chat.stop(). Force stop
    // deliberately abandons that barrier so a replacement session can start.
    state.acpTransportClosePromise = close
    return close
  }

  function forceDetachModelRuntime(): Promise<void> {
    const runtimes = new Set(state.closingModelRuntimes)
    if (state.modelRuntimeHandle) runtimes.add(state.modelRuntimeHandle)
    state.modelRuntimeHandle = null
    state.closingModelRuntimes.clear()

    const destroy = Promise.all(
      [...runtimes].map((handle) =>
        Promise.resolve()
          .then(() => handle.dispose())
          .catch(() => undefined)
      )
    ).then(() => undefined)
    const close = settleWithin(destroy, forceCloseTimeoutMs)
    // As with ACP, force stop deliberately abandons any graceful close that is
    // still queued behind a provider's hung Chat.stop(). The runtime disposer
    // is idempotent, so a released graceful chain can safely converge later.
    state.modelRuntimeClosePromise = close
    return close
  }

  function invalidateTransport(clearMessagesFor: EditorStore | 'all') {
    state.transportDirty = true
    const discardedChat = state.chat
    void stopChatInstance(discardedChat)
    state.chat = null
    state.currentChatStore = null
    if (clearMessagesFor === 'all') state.currentChatMessages = new WeakMap()
    else state.currentChatMessages.delete(clearMessagesFor)
    state.chatInitializationGeneration++
    state.pendingChatInitialization = null
    state.acpTransportGeneration++
    state.acpConfigUpdateGeneration++
    state.activeACPSessionBinding = null
    state.acpSessionRestoreNotice.value = null
    resetACPSessionState()
    void detachACPTransport()
    void detachModelRuntime()
    state.acpConfigOptions.value = []
    state.acpConfigUpdating.value = false
    state.sessionRevision.value++
  }

  function markTransportDirty() {
    invalidateTransport('all')
  }

  function observeDocumentSource(store: EditorStore) {
    if (state.observedSourceStore === store) return
    state.unbindSourceChanged?.()
    state.observedSourceStore = store
    const observable: object = store
    state.unbindSourceChanged = isSourceChangeObservable(observable)
      ? observable.onSourceChanged(() => {
          if (
            store !== getActiveEditorStore() ||
            !isACPProvider.value ||
            !state.acpSessionPersistence
          ) {
            return
          }
          const binding = state.activeACPSessionBinding
          if (!binding || binding.store !== store) {
            invalidateTransport(store)
            return
          }
          const transition = state.acpSessionPersistence.reconcileDocumentIdentity(binding)
          if (transition === 'new-document') invalidateTransport(store)
        })
      : null
  }

  async function respondToToolApproval(
    target: Chat<UIMessage>,
    messageId: string,
    approvalId: string,
    approved: boolean
  ): Promise<boolean> {
    const activeStore = getActiveEditorStore()
    if (
      target !== state.chat ||
      state.transportDirty ||
      state.currentChatStore !== activeStore ||
      !hasPendingToolApproval(target.messages, messageId, approvalId)
    ) {
      return false
    }

    await target.addToolApprovalResponse({ id: approvalId, approved })
    return true
  }

  async function resetChat(options: { preserveACPSession?: boolean } = {}): Promise<void> {
    state.failure.value = null
    const resetStore = getActiveEditorStore()
    const expectedProviderID = providerID.value
    const knownBinding =
      state.activeACPSessionBinding?.store === resetStore &&
      state.activeACPSessionBinding.scope.providerId === expectedProviderID
        ? state.activeACPSessionBinding
        : null
    if (state.chat && state.currentChatStore && state.currentChatStore !== resetStore) {
      state.chat.messages = finalizeInterruptedToolParts(state.chat.messages)
      state.currentChatMessages.set(state.currentChatStore, trimChatHistory(state.chat.messages))
    }
    void stopChatInstance(state.chat)
    state.currentChatMessages.delete(resetStore)
    state.chatInitializationGeneration++
    state.pendingChatInitialization = null
    state.acpTransportGeneration++
    state.acpConfigUpdateGeneration++
    state.activeACPSessionBinding = null
    state.acpSessionRestoreNotice.value = null
    resetACPSessionState()
    state.chat = null
    state.currentChatStore = null
    state.transportDirty = false
    state.acpConfigOptions.value = []
    state.acpConfigUpdating.value = false
    const bindingPromise =
      !knownBinding && isACPProvider.value && state.acpSessionPersistence
        ? state.acpSessionPersistence.resolve(resetStore, expectedProviderID)
        : Promise.resolve(knownBinding)
    const [discardedACPSessionBinding] = await Promise.all([
      bindingPromise,
      detachACPTransport(),
      detachModelRuntime()
    ] as const)
    if (!options.preserveACPSession) {
      await (state.acpSessionPersistence?.forget(discardedACPSessionBinding) ?? Promise.resolve())
    }
    state.sessionRevision.value++
  }

  async function forceStopChat(): Promise<void> {
    state.failure.value = null
    const resumableACPSessionBinding = state.activeACPSessionBinding
    const discardedChat = state.chat
    if (discardedChat) {
      discardedChat.messages = finalizeInterruptedToolParts(discardedChat.messages)
    }
    const canPreserveMessages =
      !isACPProvider.value || Boolean(resumableACPSessionBinding?.sessionId)
    if (state.currentChatStore && discardedChat && canPreserveMessages) {
      state.currentChatMessages.set(state.currentChatStore, trimChatHistory(discardedChat.messages))
    } else if (state.currentChatStore) {
      state.currentChatMessages.delete(state.currentChatStore)
    }
    // Keep aborting the SDK chat as a best effort, but never let a provider's
    // hung stop promise poison future chat initialization.
    state.chatStopPromise = Promise.resolve()
    if (discardedChat) {
      void Promise.resolve()
        .then(() => discardedChat.stop())
        .catch(() => undefined)
    }
    state.chatInitializationGeneration++
    state.pendingChatInitialization = null
    state.acpTransportGeneration++
    state.acpConfigUpdateGeneration++
    state.activeACPSessionBinding = null
    state.acpSessionRestoreNotice.value = null
    resetACPSessionState()
    state.chat = null
    state.currentChatStore = null
    state.transportDirty = false
    state.acpConfigOptions.value = []
    state.acpConfigUpdating.value = false
    await Promise.all([forceDetachACPTransport(), forceDetachModelRuntime()])
    state.sessionRevision.value++
  }

  function setOverrideTransport(factory: (() => ChatTransport<UIMessage>) | null) {
    state.overrideTransport = factory
    markTransportDirty()
  }

  function isChatBusy(target: Chat<UIMessage>): boolean {
    return target.status === 'submitted' || target.status === 'streaming'
  }

  async function compactAgent(instructions?: string): Promise<boolean> {
    return (await state.harnessTransportInstance?.compact(instructions)) ?? false
  }

  return {
    resetACPSessionHistory,
    detachACPTransport,
    captureAgentError,
    sessionStatusFromSetup,
    observeACPSessionDurability,
    invalidateTransport,
    handleChatFinish,
    detachModelRuntime,
    observeDocumentSource,
    stopChatInstance,
    isChatBusy,
    respondToToolApproval,
    resetChat,
    forceStopChat,
    markTransportDirty,
    setOverrideTransport,
    compactAgent,
    clearFailure
  }
}
