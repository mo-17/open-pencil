import type { SessionConfigOption } from '@agentclientprotocol/sdk'
import type { Chat } from '@ai-sdk/vue'
import { type ChatTransport, type UIMessage } from 'ai'
import { ref, shallowRef } from 'vue'

import { type AIProviderID } from '@open-pencil/core/constants'

import {
  type ActiveACPSessionBinding,
  createACPSessionPersistence
} from '@/app/ai/chat/acp-session-persistence'
import { type AIChatFailure } from '@/app/ai/chat/failure'
import type { HarnessChatTransport } from '@/app/ai/transports/pi'

import { createTraceStore } from '../history/idb'
import { createRunRecorder } from '../trace/recorder'
import { idleACPSessionStatus, idleACPSessionHistory } from './history/state'
import type {
  CreateACPTransportFactory,
  ChatSessionOptions,
  EditorStore,
  ACPSessionStatus,
  ACPSessionHistoryState
} from './options'

export type ACPTransport = Awaited<ReturnType<CreateACPTransportFactory>>

export type ModelRuntimeHandle = { dispose: () => Promise<void> }

export type ActiveChatOptions = ChatSessionOptions &
  Required<
    Pick<
      ChatSessionOptions,
      'forceCloseTimeoutMs' | 'createModelRuntime' | 'createACPTransportFactory'
    >
  >

export function createChatSessionState({
  acpSessionStore,
  resolveACPModelRole,
  resolveACPConfigurationContext
}: ActiveChatOptions) {
  return {
    failure: ref<AIChatFailure | null>(null),
    activeProviderError: null as unknown,
    runRecorder: createRunRecorder(createTraceStore()),
    currentConversationId: undefined as string | undefined,
    transportDirty: false,
    currentChatStore: null as EditorStore | null,
    currentChatMessages: new WeakMap<EditorStore, UIMessage[]>(),
    chat: null as Chat<UIMessage> | null,
    acpTransportInstance: null as ACPTransport | null,
    harnessTransportInstance: null as Pick<HarnessChatTransport, 'stop' | 'compact'> | null,
    closingACPTransports: new Set<ACPTransport>(),
    acpTransportClosePromise: Promise.resolve(),
    modelRuntimeHandle: null as ModelRuntimeHandle | null,
    closingModelRuntimes: new Set<ModelRuntimeHandle>(),
    modelRuntimeClosePromise: Promise.resolve(),
    chatStopPromise: Promise.resolve(),
    acpTransportGeneration: 0,
    chatInitializationGeneration: 0,
    sessionRevision: ref(0),
    pendingChatInitialization: null as {
      generation: number
      conversationId?: string
      store: EditorStore
      promise: Promise<Chat<UIMessage> | null>
    } | null,
    acpConfigUpdateGeneration: 0,
    acpConfigOptions: shallowRef<SessionConfigOption[]>([]),
    acpConfigUpdating: ref(false),
    acpSessionStatus: shallowRef<ACPSessionStatus>(idleACPSessionStatus()),
    acpSessionHistory: shallowRef<ACPSessionHistoryState>(idleACPSessionHistory()),
    acpSessionHistoryGeneration: 0,
    manualRestoreGeneration: 0,
    manualRestoreInProgress: false,
    readyACPSessionHistory: undefined as
      | {
          transport: ACPTransport
          transportGeneration: number
          store: EditorStore
          providerID: AIProviderID
        }
      | undefined,
    acpSessionRestoreNotice: shallowRef<{ id: number } | null>(null),
    acpSessionRestoreNoticeId: 0,
    acpSessionPersistence:
      acpSessionStore && resolveACPModelRole
        ? createACPSessionPersistence({
            sessionStore: acpSessionStore,
            resolveModelRole: resolveACPModelRole,
            resolveConfigurationContext: resolveACPConfigurationContext
          })
        : null,
    activeACPSessionBinding: null as ActiveACPSessionBinding | null,
    observedSourceStore: null as EditorStore | null,
    unbindSourceChanged: null as (() => void) | null,
    overrideTransport: null as (() => ChatTransport<UIMessage>) | null,
    activeAgentError: null as unknown
  }
}

export type ChatSessionState = ReturnType<typeof createChatSessionState>
