import type { SessionConfigOption } from '@agentclientprotocol/sdk'
import type { Chat } from '@ai-sdk/vue'
import { type UIMessage } from 'ai'

import { type AIProviderID } from '@open-pencil/core/constants'
import { acpAgentFor, AI_PROVIDERS } from '@open-pencil/core/constants'

import { buildRemoteMCPACPServerConfigs } from '@/app/ai/mcp/acp'
import { designModelProfile } from '@/app/ai/models'
import { settleMessage } from '@/app/ai/reply/settle'
import { currentRun } from '@/app/ai/tools'

import { updateMessage } from '../metadata'
import type { CreateACPTransportOptions, EditorStore } from './options'

type SourceChangeObservable = {
  onSourceChanged(listener: () => void): () => void
}

export function isSourceChangeObservable(value: object): value is SourceChangeObservable {
  return 'onSourceChanged' in value && typeof value.onSourceChanged === 'function'
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) {
    const message = error.message
    if (typeof message === 'string') return message
  }
  return String(error)
}

export async function settleWithin(promise: Promise<void>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs)
  })
  await Promise.race([promise.catch(() => undefined), timeout])
  clearTimeout(timer)
}

export async function createACPTransport(
  providerID: AIProviderID,
  optionsOrConfigCallback?:
    | CreateACPTransportOptions
    | ((options: readonly SessionConfigOption[]) => void)
) {
  const agentDef = acpAgentFor(providerID)
  if (!agentDef) throw new Error(`Unknown ACP agent: ${providerID}`)

  const { ACPChatTransport } = await import('@/app/ai/transports/acp')
  const { agentWorkspace } = await import('@/app/ai/agents/setup/native')
  const mcpServers = await buildRemoteMCPACPServerConfigs(
    designModelProfile.value?.featurePolicy.mcpServerIds ?? []
  )
  const options =
    typeof optionsOrConfigCallback === 'function'
      ? { onConfigOptionsChange: optionsOrConfigCallback }
      : (optionsOrConfigCallback ?? {})
  return new ACPChatTransport({
    agentDef,
    cwd: await agentWorkspace(),
    mcpServers,
    ...options
  })
}

export async function settleEndedReply(
  chat: Chat<UIMessage>,
  store: EditorStore,
  messageId: string,
  stopped: boolean
): Promise<void> {
  const run = currentRun(store)
  await run.settled()
  updateMessage(chat, messageId, (message) =>
    settleMessage(message, { stopped, changed: (toolCallId) => run.changedCalls.has(toolCallId) })
  )
}

/** The agent or provider a chat runs on, as the composer names it. */
export function providerName(id: AIProviderID): string {
  return acpAgentFor(id)?.name ?? AI_PROVIDERS.find((provider) => provider.id === id)?.name ?? id
}
