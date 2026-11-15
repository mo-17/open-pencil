import { readonly } from 'vue'

import { createAIModelRuntime } from '@/app/ai/models'

import { createACPTransport } from './session/connection'
import { createChatHistoryOperations } from './session/history/index'
import { createChatInstanceOperations } from './session/instance'
import { createChatLifecycle } from './session/lifecycle'
import type { ChatSessionOptions } from './session/options'
import { createChatSessionState } from './session/state'
import { createChatTransportOperations } from './session/transport'
export {
  type CreateACPTransportOptions,
  type ManagedACPTransport,
  type CreateACPTransportFactory,
  type ACPSessionStatus,
  type ACPSessionHistoryMatch,
  type ACPSessionHistoryItem,
  type ACPSessionHistoryState
} from './session/options'
export { trimChatHistory } from './session/messages'
export { createACPTransport } from './session/connection'

export { createToolLoopTransport, mergeAIToolSets } from '@/app/ai/transports/tool-loop'

const FORCE_CLOSE_TIMEOUT_MS = 1_000

export { ACP_CHAT_CONTEXT_VERSION } from '@/app/ai/chat/acp-session-persistence'

export function createChatSessionManager(options: ChatSessionOptions) {
  const runtime = {
    ...options,
    forceCloseTimeoutMs: options.forceCloseTimeoutMs ?? FORCE_CLOSE_TIMEOUT_MS,
    createModelRuntime: options.createModelRuntime ?? createAIModelRuntime,
    createACPTransportFactory: options.createACPTransportFactory ?? createACPTransport
  }
  const state = createChatSessionState(runtime)
  const lifecycle = createChatLifecycle(state, runtime)
  const transport = createChatTransportOperations(state, runtime, lifecycle)
  const instance = createChatInstanceOperations(state, runtime, lifecycle, transport)
  const history = createChatHistoryOperations(state, runtime, lifecycle, instance)

  return {
    ensureChat: instance.ensureChat,
    respondToToolApproval: lifecycle.respondToToolApproval,
    resetChat: lifecycle.resetChat,
    forceStopChat: lifecycle.forceStopChat,
    markTransportDirty: lifecycle.markTransportDirty,
    sessionRevision: readonly(state.sessionRevision),
    setOverrideTransport: lifecycle.setOverrideTransport,
    acpConfigOptions: state.acpConfigOptions,
    acpConfigUpdating: state.acpConfigUpdating,
    acpSessionStatus: state.acpSessionStatus,
    acpSessionHistory: state.acpSessionHistory,
    acpSessionRestoreNotice: state.acpSessionRestoreNotice,
    refreshACPSessionHistory: history.refreshACPSessionHistory,
    restoreACPSession: history.restoreACPSession,
    setACPConfigOption: history.setACPConfigOption,
    compactAgent: lifecycle.compactAgent,
    failure: state.failure,
    clearFailure: lifecycle.clearFailure
  }
}
