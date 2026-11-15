import type { SessionConfigOption } from '@agentclientprotocol/sdk'
import type { Chat } from '@ai-sdk/vue'
import { type UIMessage } from 'ai'

import { type AIProviderID } from '@open-pencil/core/constants'

import { type ActiveACPSessionBinding } from '@/app/ai/chat/acp-session-persistence'
import { errorMessage } from '@/app/ai/chat/session/connection'
import type { createChatInstanceOperations } from '@/app/ai/chat/session/instance'
import type { createChatLifecycle } from '@/app/ai/chat/session/lifecycle'
import type { EditorStore, ACPSessionStatus } from '@/app/ai/chat/session/options'
import type { ChatSessionState, ActiveChatOptions, ACPTransport } from '@/app/ai/chat/session/state'
import type { ACPSessionSetupEvent, ACPSessionOpenedEvent } from '@/app/ai/transports/acp'

import { identifyACPSessionHistory } from './state'

export function createChatHistoryOperations(
  state: ChatSessionState,
  {
    getActiveEditorStore,
    providerID,
    isACPProvider,
    acpSessionStore,
    createACPTransportFactory
  }: ActiveChatOptions,
  lifecycle: ReturnType<typeof createChatLifecycle>,
  instance: ReturnType<typeof createChatInstanceOperations>
) {
  function historyRequestIsCurrent(
    requestGeneration: number,
    transportGeneration: number,
    transport: ACPTransport,
    store: EditorStore,
    expectedProviderID: AIProviderID
  ): boolean {
    return (
      requestGeneration === state.acpSessionHistoryGeneration &&
      transportGeneration === state.acpTransportGeneration &&
      transport === state.acpTransportInstance &&
      state.currentChatStore === store &&
      store === getActiveEditorStore() &&
      expectedProviderID === providerID.value &&
      isACPProvider.value &&
      !state.transportDirty
    )
  }

  function activeACPContextMatches(store: EditorStore, expectedProviderID: AIProviderID): boolean {
    return (
      isACPProvider.value &&
      store === getActiveEditorStore() &&
      expectedProviderID === providerID.value
    )
  }

  async function refreshACPSessionHistory(): Promise<void> {
    const store = getActiveEditorStore()
    const expectedProviderID = providerID.value
    if (!isACPProvider.value) {
      lifecycle.resetACPSessionHistory()
      state.acpSessionHistory.value = { state: 'unsupported', sessions: [], error: null }
      return
    }

    if (
      !state.acpTransportInstance ||
      state.currentChatStore !== store ||
      state.transportDirty ||
      state.pendingChatInitialization
    ) {
      try {
        await instance.ensureChat()
      } catch (error) {
        if (activeACPContextMatches(store, expectedProviderID)) {
          lifecycle.resetACPSessionHistory()
          state.acpSessionHistory.value = {
            state: 'error',
            sessions: [],
            error: errorMessage(error)
          }
        }
        return
      }
    }

    const transport = state.acpTransportInstance
    if (
      !transport ||
      state.currentChatStore !== store ||
      !activeACPContextMatches(store, expectedProviderID)
    ) {
      return
    }

    const capabilities = state.acpSessionStatus.value.capabilities
    if (!capabilities.list || !transport.listSessions) {
      lifecycle.resetACPSessionHistory()
      state.acpSessionHistory.value = { state: 'unsupported', sessions: [], error: null }
      return
    }

    const requestGeneration = ++state.acpSessionHistoryGeneration
    const transportGeneration = state.acpTransportGeneration
    state.readyACPSessionHistory = undefined
    state.acpSessionHistory.value = { state: 'loading', sessions: [], error: null }
    try {
      const sessions = await transport.listSessions()
      if (
        !historyRequestIsCurrent(
          requestGeneration,
          transportGeneration,
          transport,
          store,
          expectedProviderID
        )
      ) {
        return
      }
      const identifiedSessions = await identifyACPSessionHistory(
        sessions,
        state.activeACPSessionBinding,
        store,
        expectedProviderID,
        acpSessionStore
      )
      if (
        !historyRequestIsCurrent(
          requestGeneration,
          transportGeneration,
          transport,
          store,
          expectedProviderID
        )
      ) {
        return
      }
      state.acpSessionHistory.value = { state: 'ready', sessions: identifiedSessions, error: null }
      state.readyACPSessionHistory = {
        transport,
        transportGeneration,
        store,
        providerID: expectedProviderID
      }
    } catch (error) {
      if (
        !historyRequestIsCurrent(
          requestGeneration,
          transportGeneration,
          transport,
          store,
          expectedProviderID
        )
      ) {
        return
      }
      state.readyACPSessionHistory = undefined
      state.acpSessionHistory.value = {
        state: 'error',
        sessions: [],
        error: errorMessage(error)
      }
    }
  }

  function closeReplacedACPTransport(
    replacedChat: Chat<UIMessage>,
    replacedTransport: ACPTransport
  ): void {
    const stopped = lifecycle.stopChatInstance(replacedChat)
    state.closingACPTransports.add(replacedTransport)
    const close = stopped
      .then(() => replacedTransport.destroy())
      .catch(() => undefined)
      .finally(() => state.closingACPTransports.delete(replacedTransport))
    state.acpTransportClosePromise = Promise.all([state.acpTransportClosePromise, close]).then(
      () => undefined
    )
  }

  type ManualRestoreTarget = {
    historyContext: NonNullable<typeof state.readyACPSessionHistory>
    store: EditorStore
    expectedProviderID: AIProviderID
    replacedTransport: ACPTransport
    replacedChat: Chat<UIMessage>
    previousStatus: ACPSessionStatus
  }

  function manualRestoreHistoryIsCurrent(
    historyContext: NonNullable<typeof state.readyACPSessionHistory>,
    store: EditorStore,
    expectedProviderID: AIProviderID,
    transport: ACPTransport
  ): boolean {
    return (
      isACPProvider.value &&
      state.currentChatStore === store &&
      !state.transportDirty &&
      historyContext.transport === transport &&
      historyContext.transportGeneration === state.acpTransportGeneration &&
      historyContext.store === store &&
      historyContext.providerID === expectedProviderID
    )
  }

  function requireManualRestoreTarget(sessionId: string): ManualRestoreTarget {
    const history = state.acpSessionHistory.value
    const historyContext = state.readyACPSessionHistory
    if (history.state !== 'ready' || !historyContext) {
      throw new Error('Choose a session from the latest loaded ACP session history.')
    }
    if (!history.sessions.some((session) => session.sessionId === sessionId)) {
      throw new Error('Choose a session from the latest loaded ACP session history.')
    }
    if (sessionId === state.acpSessionStatus.value.sessionId) {
      throw new Error('The requested ACP session is already active.')
    }
    if (state.manualRestoreInProgress) {
      throw new Error('Another ACP session is still being restored.')
    }

    const store = getActiveEditorStore()
    const expectedProviderID = providerID.value
    const replacedTransport = state.acpTransportInstance
    const replacedChat = state.chat
    if (!replacedTransport || !replacedChat) {
      throw new Error('The ACP session history is stale. Reload it and try again.')
    }
    if (
      !manualRestoreHistoryIsCurrent(historyContext, store, expectedProviderID, replacedTransport)
    ) {
      throw new Error('The ACP session history is stale. Reload it and try again.')
    }
    if (!state.acpSessionStatus.value.capabilities.resume) {
      throw new Error('The active ACP agent does not support session resume.')
    }
    if (lifecycle.isChatBusy(replacedChat)) {
      throw new Error('Wait for the current AI response to finish before restoring a session.')
    }
    return {
      historyContext,
      store,
      expectedProviderID,
      replacedTransport,
      replacedChat,
      previousStatus: state.acpSessionStatus.value
    }
  }

  async function restoreACPSession(sessionId: string): Promise<void> {
    const { store, expectedProviderID, replacedTransport, replacedChat, previousStatus } =
      requireManualRestoreTarget(sessionId)

    const restoreGeneration = ++state.manualRestoreGeneration
    state.manualRestoreInProgress = true
    state.acpSessionStatus.value = {
      state: 'connecting',
      sessionId: previousStatus.sessionId,
      requestedSessionId: sessionId,
      source: 'manual',
      error: null,
      persistenceError: previousStatus.persistenceError,
      capabilities: { ...previousStatus.capabilities }
    }

    let candidateTransport: ACPTransport | null = null
    let candidateBinding: ActiveACPSessionBinding | null = null
    let candidateSetup: ACPSessionSetupEvent | null = null
    let candidateConfigOptions: SessionConfigOption[] = []
    let candidateActive = false
    const contextIsCurrent = () =>
      restoreGeneration === state.manualRestoreGeneration &&
      replacedTransport === state.acpTransportInstance &&
      replacedChat === state.chat &&
      state.currentChatStore === store &&
      store === getActiveEditorStore() &&
      expectedProviderID === providerID.value &&
      isACPProvider.value &&
      !state.transportDirty

    try {
      const resolvedBinding =
        (await state.acpSessionPersistence?.resolve(store, expectedProviderID)) ?? null
      if (!contextIsCurrent()) {
        throw new Error('The active document or ACP provider changed while restoring the session.')
      }
      // Keep the previous persisted/live ID until the resumed session proves it
      // can complete a prompt. This also prevents a first Save of an unsaved
      // document from durably binding an unverified manual candidate.
      candidateBinding = resolvedBinding ? { ...resolvedBinding } : null

      candidateTransport = await createACPTransportFactory(expectedProviderID, {
        initialSessionId: sessionId,
        resumeFallback: 'error',
        onConfigOptionsChange: (options) => {
          candidateConfigOptions = [...options]
          if (candidateActive && candidateTransport === state.acpTransportInstance) {
            state.acpConfigOptions.value = [...options]
          }
        },
        onSessionSetup: (event) => {
          candidateSetup = event
        },
        onSessionOpened: (event: ACPSessionOpenedEvent) => {
          if (
            !candidateActive ||
            candidateTransport !== state.acpTransportInstance ||
            !state.acpSessionPersistence ||
            !candidateBinding ||
            state.activeACPSessionBinding !== candidateBinding ||
            store !== getActiveEditorStore() ||
            expectedProviderID !== providerID.value ||
            !isACPProvider.value
          ) {
            return
          }
          if (event.method !== 'resume' || event.sessionId !== sessionId) {
            state.acpSessionStatus.value = {
              state: 'failed',
              sessionId,
              requestedSessionId: sessionId,
              source: 'manual',
              error: 'The ACP agent opened a different session than the one requested.',
              persistenceError: null,
              capabilities: { ...state.acpSessionStatus.value.capabilities }
            }
            return
          }
          const remembered = state.acpSessionPersistence.remember(candidateBinding, event)
          lifecycle.observeACPSessionDurability(remembered.durability, event.sessionId, () =>
            Boolean(
              candidateActive &&
              candidateTransport === state.acpTransportInstance &&
              state.activeACPSessionBinding === candidateBinding &&
              store === getActiveEditorStore() &&
              expectedProviderID === providerID.value &&
              isACPProvider.value
            )
          )
          if (remembered.documentChanged) lifecycle.invalidateTransport(store)
        }
      })
      if (!contextIsCurrent()) {
        throw new Error('The active document or ACP provider changed while restoring the session.')
      }
      await candidateTransport.connect()
      if (!contextIsCurrent()) {
        throw new Error('The active document or ACP provider changed while restoring the session.')
      }
      if (lifecycle.isChatBusy(replacedChat)) {
        throw new Error('The current AI response started while the session was being restored.')
      }
      const setup = candidateSetup as ACPSessionSetupEvent | null
      if (setup?.method !== 'resume' || setup.sessionId !== sessionId || setup.restoreError) {
        throw new Error('The ACP agent did not resume the requested session.')
      }

      const replacementGeneration = ++state.chatInitializationGeneration
      state.pendingChatInitialization = null
      state.acpTransportGeneration++
      state.acpConfigUpdateGeneration++
      const replacementChat = instance.createManagedChat(
        candidateTransport,
        store,
        replacementGeneration
      )

      candidateActive = true
      state.acpTransportInstance = candidateTransport
      state.activeACPSessionBinding = candidateBinding
      state.chat = replacementChat
      state.currentChatStore = store
      state.currentChatMessages.delete(store)
      state.transportDirty = false
      state.acpConfigOptions.value = [...candidateConfigOptions]
      state.acpConfigUpdating.value = false
      state.acpSessionRestoreNotice.value = null
      state.acpSessionStatus.value = lifecycle.sessionStatusFromSetup(setup, sessionId, 'manual')
      lifecycle.resetACPSessionHistory()
      state.manualRestoreInProgress = false
      state.sessionRevision.value++
      closeReplacedACPTransport(replacedChat, replacedTransport)
    } catch (error) {
      if (!candidateActive) await candidateTransport?.destroy().catch(() => undefined)
      if (restoreGeneration === state.manualRestoreGeneration) {
        state.manualRestoreInProgress = false
        state.acpSessionStatus.value = {
          ...previousStatus,
          requestedSessionId: sessionId,
          source: 'manual',
          error: errorMessage(error)
        }
      }
      throw error
    }
  }

  async function setACPConfigOption(configId: string, value: string): Promise<void> {
    const transport = state.acpTransportInstance
    if (!transport) throw new Error('ACP session is not ready yet.')
    if (state.acpConfigUpdating.value) throw new Error('Another ACP setting is still updating.')

    const updateGeneration = ++state.acpConfigUpdateGeneration
    state.acpConfigUpdating.value = true
    try {
      await transport.setSessionConfigOption(configId, value)
    } finally {
      if (updateGeneration === state.acpConfigUpdateGeneration)
        state.acpConfigUpdating.value = false
    }
  }

  return { refreshACPSessionHistory, restoreACPSession, setACPConfigOption }
}
