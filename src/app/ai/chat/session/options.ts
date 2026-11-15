import type { SessionConfigOption } from '@agentclientprotocol/sdk'
import { type ChatTransport, type UIMessage } from 'ai'
import { type ComputedRef, type Ref } from 'vue'

import { type AIProviderID } from '@open-pencil/core/constants'

import { type createAIModelRuntime, type ResolvedAIModelRole } from '@/app/ai/models'
import type { AISessionStore } from '@/app/ai/sessions'
import type {
  ACPChatTransportOptions,
  ACPSessionCapabilities,
  ACPSessionListItem
} from '@/app/ai/transports/acp'
import type { getActiveEditorStore } from '@/app/editor/active-store'

export type EditorStore = ReturnType<typeof getActiveEditorStore>

export type CreateACPTransportOptions = Pick<
  ACPChatTransportOptions,
  | 'store'
  | 'onUsage'
  | 'onAgentError'
  | 'onSession'
  | 'initialSessionId'
  | 'resumeFallback'
  | 'onSessionSetup'
  | 'onSessionOpened'
  | 'onConfigOptionsChange'
>

export type ManagedACPTransport = ChatTransport<UIMessage> & {
  readonly agentChat?: string
  connect(): Promise<void>
  destroy(): Promise<void>
  setSessionConfigOption(configId: string, value: string): Promise<void>
  listSessions?(): Promise<ACPSessionListItem[]>
}

export type CreateACPTransportFactory = (
  providerID: AIProviderID,
  optionsOrConfigCallback?:
    | CreateACPTransportOptions
    | ((options: readonly SessionConfigOption[]) => void)
) => Promise<ManagedACPTransport>

export type ChatSessionOptions = {
  isConfigured: ComputedRef<boolean>
  isACPProvider: ComputedRef<boolean>
  isHarnessProvider?: ComputedRef<boolean>
  providerID: Ref<AIProviderID>
  credentialsReady: Promise<void>
  getActiveEditorStore: () => EditorStore
  forceCloseTimeoutMs?: number
  createModelRuntime?: typeof createAIModelRuntime
  createACPTransportFactory?: CreateACPTransportFactory
  acpSessionStore?: AISessionStore
  resolveACPModelRole?: () => ResolvedAIModelRole | null
  resolveACPConfigurationContext?: (role: ResolvedAIModelRole) => unknown
  /** @deprecated Direct providers are resolved through the Design model profile. */
  resolveAPIKey?: (providerID: AIProviderID) => Promise<string | null>
  /** @deprecated Direct providers are resolved through the Design model profile. */
  modelID?: Ref<string>
  /** @deprecated Direct providers are resolved through the Design model profile. */
  customModelID?: Ref<string>
  /** @deprecated Direct providers are resolved through the Design model profile. */
  customBaseURL?: Ref<string>
  /** @deprecated Direct providers are resolved through the Design model profile. */
  customAPIType?: Ref<'completions' | 'responses'>
  /** @deprecated Direct providers are resolved through the Design model profile. */
  maxOutputTokens?: Ref<number>
}

export interface ACPSessionStatus {
  state: 'idle' | 'connecting' | 'resumed' | 'new' | 'fallback' | 'failed'
  sessionId: string | null
  requestedSessionId: string | null
  source: 'automatic' | 'manual'
  error: string | null
  persistenceError: string | null
  capabilities: ACPSessionCapabilities
}

export type ACPSessionHistoryMatch = 'exact' | 'same-document' | 'unverified'

export type ACPSessionHistoryItem = ACPSessionListItem & {
  /**
   * `exact` means the remote session ID matches OpenPencil's local binding for
   * this document and the complete active ACP configuration. Agent-provided
   * titles, timestamps, and working directories are never treated as identity.
   */
  match: ACPSessionHistoryMatch
}

export interface ACPSessionHistoryState {
  state: 'idle' | 'loading' | 'ready' | 'unsupported' | 'error'
  sessions: ACPSessionHistoryItem[]
  error: string | null
}
