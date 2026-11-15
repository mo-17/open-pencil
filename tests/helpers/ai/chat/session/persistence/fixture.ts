import type { ChatTransport, UIMessage, UIMessageChunk } from 'ai'
import { computed, ref } from 'vue'

import type { AIProviderID } from '@open-pencil/core/constants'

import { createACPModelConfigurationId } from '@/app/ai/chat/acp-session-persistence'
import {
  ACP_CHAT_CONTEXT_VERSION,
  createChatSessionManager,
  type CreateACPTransportFactory,
  type CreateACPTransportOptions,
  type ManagedACPTransport
} from '@/app/ai/chat/session'
import type { ResolvedAIModelRole } from '@/app/ai/models'
import {
  type ACPSessionScope,
  type AIDocumentScopeId,
  type AISessionStore
} from '@/app/ai/sessions'
import type {
  ACPSessionCapabilities,
  ACPSessionListItem,
  ACPSessionOpenedEvent,
  ACPSessionSetupEvent
} from '@/app/ai/transports/acp'
import type { getActiveEditorStore } from '@/app/editor/active-store'

type EditorStore = ReturnType<typeof getActiveEditorStore>

export type TransportStart = {
  providerId: AIProviderID
  initialSessionId: string | null
  opened: ACPSessionOpenedEvent
}

export const SESSION_CAPABILITIES: ACPSessionCapabilities = {
  list: true,
  resume: true,
  load: true
}

export function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

export function resolvedRole(
  providerId: AIProviderID = 'acp:codex',
  profileId: `model-${string}` = 'model-codex'
): ResolvedAIModelRole {
  return {
    requestedRole: 'design',
    profile: {
      id: profileId,
      name: profileId,
      connectionId: `connection-${providerId}`,
      modelID: '',
      customModelID: '',
      maxOutputTokens: 16_384,
      thinkingLevel: 'default',
      capabilities: ['tools'],
      featurePolicy: {
        webSearch: { enabled: false },
        codeExecution: { enabled: false },
        mcpServerIds: []
      }
    },
    connection: {
      id: `connection-${providerId}`,
      providerID: providerId,
      customBaseURL: '',
      customAPIType: 'responses',
      credentialProfileId: `credential-${providerId}`
    }
  }
}

export function editorStore(path: string): EditorStore {
  return {
    getStorageBinding: () => null,
    getSourceIdentity: () => ({ handle: null, path })
  } as EditorStore
}

export function mutableEditorStore(initialPath: string | null) {
  let path = initialPath
  const listeners = new Set<() => void>()
  const store = {
    getStorageBinding: () => null,
    getSourceIdentity: () => ({ handle: null, path }),
    onSourceChanged(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  } as EditorStore
  return {
    store,
    setPath(nextPath: string | null) {
      path = nextPath
      for (const listener of listeners) listener()
    }
  }
}

export function fakeACPTransportFactory(
  starts: TransportStart[],
  options: { resumePersisted?: boolean } = {}
): CreateACPTransportFactory {
  let nextSessionId = 0
  return async (providerId, optionsOrCallback) => {
    const transportOptions: CreateACPTransportOptions =
      typeof optionsOrCallback === 'function'
        ? { onConfigOptionsChange: optionsOrCallback }
        : (optionsOrCallback ?? {})
    const initialSessionId = transportOptions.initialSessionId ?? null
    const resume = initialSessionId !== null && options.resumePersisted !== false
    const opened: ACPSessionOpenedEvent = {
      sessionId: resume ? initialSessionId : `new-session-${++nextSessionId}`,
      method: resume ? 'resume' : 'new',
      ...(!resume && initialSessionId ? { restoreError: 'test restore failure' } : {})
    }
    let openedPublished = false
    const transport: ChatTransport<UIMessage> & {
      connect(): Promise<void>
      destroy(): Promise<void>
      setSessionConfigOption(configId: string, value: string): Promise<void>
    } = {
      async connect() {
        starts.push({ providerId, initialSessionId, opened })
        transportOptions.onSessionSetup?.({
          ...opened,
          capabilities: { ...SESSION_CAPABILITIES }
        })
      },
      async destroy() {
        return undefined
      },
      async setSessionConfigOption() {
        return undefined
      },
      async sendMessages() {
        if (!openedPublished) {
          openedPublished = true
          transportOptions.onSessionOpened?.(opened)
        }
        return new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start' })
            controller.enqueue({ type: 'start-step' })
            controller.enqueue({ type: 'finish-step' })
            controller.enqueue({ type: 'finish', finishReason: 'stop' })
            controller.close()
          }
        })
      },
      async reconnectToStream() {
        return null
      }
    }
    return transport
  }
}

type PlannedTransport = {
  setup?: ACPSessionSetupEvent
  connectGate?: Promise<void>
  connectError?: Error
  listSessions?: () => Promise<ACPSessionListItem[]>
}

export type PlannedTransportRecord = {
  providerId: AIProviderID
  options: CreateACPTransportOptions
  transport: ManagedACPTransport
  destroyed: boolean
  sends: number
}

function plannedACPTransportFactory(
  plans: PlannedTransport[],
  records: PlannedTransportRecord[]
): CreateACPTransportFactory {
  return async (providerId, optionsOrCallback) => {
    const options: CreateACPTransportOptions =
      typeof optionsOrCallback === 'function'
        ? { onConfigOptionsChange: optionsOrCallback }
        : (optionsOrCallback ?? {})
    const plan = plans[records.length] ?? {}
    const initialSessionId = options.initialSessionId ?? null
    const setup: ACPSessionSetupEvent = plan.setup ?? {
      sessionId: initialSessionId ?? `planned-session-${records.length + 1}`,
      method: initialSessionId ? 'resume' : 'new',
      capabilities: { ...SESSION_CAPABILITIES }
    }
    let opened = false
    const record = {} as PlannedTransportRecord
    const transport: ManagedACPTransport = {
      async connect() {
        await plan.connectGate
        if (plan.connectError) throw plan.connectError
        options.onSessionSetup?.(setup)
      },
      async destroy() {
        record.destroyed = true
      },
      async setSessionConfigOption() {
        return undefined
      },
      async sendMessages() {
        record.sends += 1
        if (!opened) {
          opened = true
          options.onSessionOpened?.({
            sessionId: setup.sessionId,
            method: setup.method,
            ...(setup.restoreError ? { restoreError: setup.restoreError } : {})
          })
        }
        return new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start' })
            controller.enqueue({ type: 'start-step' })
            controller.enqueue({ type: 'finish-step' })
            controller.enqueue({ type: 'finish', finishReason: 'stop' })
            controller.close()
          }
        })
      },
      async reconnectToStream() {
        return null
      }
    }
    if (plan.listSessions) transport.listSessions = plan.listSessions
    Object.assign(record, {
      providerId,
      options,
      transport,
      destroyed: false,
      sends: 0
    })
    records.push(record)
    return transport
  }
}

export async function sessionScope(
  documentScopeId: AIDocumentScopeId,
  role: ResolvedAIModelRole,
  configurationContext: unknown = null
): Promise<ACPSessionScope> {
  const providerId = role.connection.providerID
  if (!providerId.startsWith('acp:')) throw new Error('Expected an ACP role')
  return {
    documentScopeId,
    role: 'design',
    providerId,
    agentId: providerId.slice(4) as ACPSessionScope['agentId'],
    connectionId: role.connection.id,
    modelProfileId: role.profile.id,
    modelConfigurationId: await createACPModelConfigurationId(role, configurationContext),
    credentialProfileId: role.connection.credentialProfileId,
    contextVersion: ACP_CHAT_CONTEXT_VERSION
  }
}

export async function waitForStoredSession(
  read: () => Promise<string | null>,
  expected: string | null
): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if ((await read()) === expected) return
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
  }
  throw new Error(`Timed out waiting for stored ACP session ${expected}`)
}

export async function waitForCondition(check: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (check()) return
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
  }
  throw new Error(message)
}

export function createPersistentManager(options: {
  store: EditorStore
  role: ResolvedAIModelRole
  sessionStore: AISessionStore
  starts: TransportStart[]
  resumePersisted?: boolean
  configurationContext?: unknown
}) {
  return createChatSessionManager({
    isConfigured: computed(() => true),
    isACPProvider: computed(() => true),
    providerID: ref(options.role.connection.providerID),
    credentialsReady: Promise.resolve(),
    getActiveEditorStore: () => options.store,
    createACPTransportFactory: fakeACPTransportFactory(options.starts, {
      resumePersisted: options.resumePersisted
    }),
    acpSessionStore: options.sessionStore,
    resolveACPModelRole: () => options.role,
    resolveACPConfigurationContext: () => options.configurationContext ?? null
  })
}

export function createPlannedManager(options: {
  getStore: () => EditorStore
  role: ResolvedAIModelRole
  plans: PlannedTransport[]
  records: PlannedTransportRecord[]
  sessionStore?: AISessionStore
}) {
  return createChatSessionManager({
    isConfigured: computed(() => true),
    isACPProvider: computed(() => true),
    providerID: ref(options.role.connection.providerID),
    credentialsReady: Promise.resolve(),
    getActiveEditorStore: options.getStore,
    createACPTransportFactory: plannedACPTransportFactory(options.plans, options.records),
    acpSessionStore: options.sessionStore,
    resolveACPModelRole: () => options.role
  })
}

export async function sendPrompt(
  manager: ReturnType<typeof createPersistentManager>,
  text = 'test'
) {
  const chat = await manager.ensureChat()
  if (!chat) throw new Error('Missing chat')
  await chat.sendMessage({ text })
  return chat
}
