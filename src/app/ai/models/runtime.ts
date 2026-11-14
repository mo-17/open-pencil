import { type LanguageModel, type ToolLoopAgentSettings, type ToolSet } from 'ai'
import { readonly, ref } from 'vue'

import type { ReasoningEffort } from '@open-pencil/core/constants'

import {
  createRemoteMCPRuntime,
  MAX_REMOTE_MCP_TOOL_PAGES,
  MAX_REMOTE_MCP_TRANSPORT_RESPONSE_BYTES,
  mergeRemoteMCPTools,
  REMOTE_MCP_DISCOVERY_TIMEOUT_MS,
  REMOTE_MCP_INITIALIZATION_TIMEOUT_MS,
  type RemoteMCPRuntime
} from '@/app/ai/mcp'
import {
  createLanguageModel,
  createProviderModelRuntime,
  resolveLanguageModelID
} from '@/app/ai/models/language-model'
import { resolveProviderModel } from '@/app/ai/models/reasoning/floors'
import { modelConnection, resolveAIModelRole } from '@/app/ai/models/store'
import {
  type AIModelConnection,
  type AIModelRole,
  type ResolvedAIModelRole
} from '@/app/ai/models/types'
import { cloudModelConfig } from '@/app/ai/providers/openpencil/model'
import { OPENPENCIL_AI_PROVIDER } from '@/app/ai/providers/openpencil/provider'
import { directRuntime } from '@/app/ai/providers/runtime'
import { type ModelCredentialStore, type ProviderCapabilityReport } from '@/app/ai/providers/types'
import { settleRuntimeDisposals } from '@/app/ai/runtime-disposal'
import { cloudAIClient } from '@/app/cloud/integration'
import { appCredentialServices } from '@/app/settings/credentials/app'
import {
  initializeCredentialMigration,
  providerCredentialRef
} from '@/app/settings/credentials/migration'
import { type CredentialRef, type CredentialStatus } from '@/app/settings/credentials/types'

export type DirectAIModelRuntime = {
  kind: 'direct'
  role: ResolvedAIModelRole
  model: LanguageModel
  capabilities: ProviderCapabilityReport
  providerTools: ToolSet
  providerOptions?: ToolLoopAgentSettings['providerOptions']
  dispose?: () => Promise<void>
  minReasoningEffort?: ReasoningEffort
}

export type ACPModelRuntime = {
  kind: 'acp'
  role: ResolvedAIModelRole
}

export type HarnessModelRuntime = {
  kind: 'harness'
  role: ResolvedAIModelRole
}

export type AIModelRuntime = DirectAIModelRuntime | ACPModelRuntime | HarnessModelRuntime

const mutableModelCredentialRevision = ref(0)
export const modelCredentialRevision = readonly(mutableModelCredentialRevision)

function combineRuntimeDisposers(
  ...disposers: Array<(() => Promise<void>) | undefined>
): (() => Promise<void>) | undefined {
  const active = disposers.filter(
    (dispose): dispose is () => Promise<void> => dispose !== undefined
  )
  if (active.length === 0) return undefined
  let promise: Promise<void> | undefined
  return () => {
    promise ??= settleRuntimeDisposals(active, 'Failed to dispose AI model runtime')
    return promise
  }
}

export function modelConnectionCredentialRef(connection: AIModelConnection): CredentialRef {
  return providerCredentialRef(connection.providerID, connection.credentialProfileId)
}

function assertProviderFeatureSupport(
  enabled: boolean,
  state: string,
  feature: string,
  providerID: string
): void {
  if (enabled && state !== 'supported') {
    throw new Error(`${feature} is not supported by the ${providerID} provider adapter`)
  }
}

export async function modelConnectionCredentialStatus(
  connectionId: string
): Promise<CredentialStatus> {
  const connection = modelConnection(connectionId)
  if (!connection || connection.providerID.startsWith('acp:')) return 'missing'
  return appCredentialServices.manager.status(modelConnectionCredentialRef(connection))
}

export async function setModelConnectionAPIKey(connectionId: string, value: string): Promise<void> {
  const connection = modelConnection(connectionId)
  if (!connection || connection.providerID.startsWith('acp:')) return
  const reference = modelConnectionCredentialRef(connection)
  const key = value.trim()
  try {
    if (key) await appCredentialServices.manager.set(reference, key)
    else await appCredentialServices.manager.clear(reference)
  } finally {
    mutableModelCredentialRevision.value++
  }
}

export async function resolveModelConnectionAPIKey(connectionId: string): Promise<string | null> {
  await initializeCredentialMigration()
  const connection = modelConnection(connectionId)
  if (!connection || connection.providerID.startsWith('acp:')) return null
  return appCredentialServices.resolver.resolve(modelConnectionCredentialRef(connection))
}

/** The stored credential of a connection, for a model whose sign-in refreshes. */
export function modelConnectionCredentialStore(connectionId: string): ModelCredentialStore {
  return {
    load: () => resolveModelConnectionAPIKey(connectionId),
    // A refreshed sign-in is not a key change, so the open chat keeps its transport.
    save: async (value) => {
      const connection = modelConnection(connectionId)
      if (!connection) return
      await appCredentialServices.manager.set(modelConnectionCredentialRef(connection), value)
    }
  }
}

/** Cloud's AI service is unavailable: signed out, no service, or no workspace chosen. */
export class CloudAIUnavailableError extends Error {
  override readonly name = 'CloudAIUnavailableError'

  constructor() {
    super('OpenPencil Cloud AI is unavailable')
  }
}

async function openPencilLanguageModel(resolved: ResolvedAIModelRole): Promise<LanguageModel> {
  const client = cloudAIClient(resolved.connection.cloudWorkspaceId ?? '')
  if (!client) throw new CloudAIUnavailableError()
  const { config, runtime } = cloudModelConfig(client, resolved.profile.modelID)
  return createLanguageModel(config, runtime)
}

export async function createAIModelRuntime(role: AIModelRole): Promise<AIModelRuntime | null> {
  const resolved = resolveAIModelRole(role)
  if (!resolved) return null
  if (role === 'design' && !resolved.profile.capabilities.includes('tools')) {
    throw new Error('The Design model must support tools')
  }
  if (role === 'vision' && !resolved.profile.capabilities.includes('vision')) {
    throw new Error('The Vision model must support image input')
  }
  if (resolved.connection.providerID === 'harness:pi') {
    if (role !== 'design') {
      throw new Error('Harness agents can only be assigned to the Design agent role')
    }
    return { kind: 'harness', role: resolved }
  }
  if (resolved.connection.providerID.startsWith('acp:')) {
    if (role !== 'design') {
      throw new Error('ACP agents can only be assigned to the Design agent role')
    }
    return { kind: 'acp', role: resolved }
  }

  if (resolved.connection.providerID === OPENPENCIL_AI_PROVIDER) {
    return { kind: 'direct', role: resolved, ...directRuntime(await openPencilLanguageModel(resolved)) }
  }

  const apiKey = await resolveModelConnectionAPIKey(resolved.connection.id)
  if (!apiKey) throw new Error(`Credential is unavailable for the ${role} model role`)
  const { providerID } = resolved.connection
  const known = await resolveProviderModel(
    providerID,
    resolveLanguageModelID({ providerID, ...resolved.profile })
  )
  const providerRuntime = await createProviderModelRuntime(
    {
      providerID: resolved.connection.providerID,
      apiKey,
      modelID: resolved.profile.modelID,
      customModelID: resolved.profile.customModelID,
      customBaseURL: resolved.connection.customBaseURL,
      customAPIType: resolved.connection.customAPIType
    },
    {
      webSearch: resolved.profile.featurePolicy.webSearch,
      codeExecution: resolved.profile.featurePolicy.codeExecution
    },
    modelConnectionCredentialStore(resolved.connection.id)
  )
  let remoteMCPRuntime: RemoteMCPRuntime | undefined
  let providerTools = providerRuntime.providerTools
  try {
    assertProviderFeatureSupport(
      resolved.profile.featurePolicy.webSearch.enabled,
      providerRuntime.capabilities.webSearch.state,
      'Web search',
      resolved.connection.providerID
    )
    assertProviderFeatureSupport(
      resolved.profile.featurePolicy.codeExecution.enabled,
      providerRuntime.capabilities.codeExecution.state,
      'Code execution',
      resolved.connection.providerID
    )
    if (role === 'design' && resolved.profile.featurePolicy.mcpServerIds.length > 0) {
      remoteMCPRuntime = await createRemoteMCPRuntime(resolved.profile.featurePolicy.mcpServerIds)
      providerTools = mergeRemoteMCPTools(providerTools, remoteMCPRuntime.tools)
    }
  } catch (error) {
    await Promise.allSettled([
      Promise.resolve().then(() => providerRuntime.dispose?.()),
      Promise.resolve().then(() => remoteMCPRuntime?.dispose())
    ])
    throw error
  }

  const providerDispose = providerRuntime.dispose
  const dispose = combineRuntimeDisposers(
    providerDispose ? () => providerDispose() : undefined,
    remoteMCPRuntime ? () => remoteMCPRuntime.dispose() : undefined
  )
  const capabilities = remoteMCPRuntime
    ? {
        ...providerRuntime.capabilities,
        mcpTools: {
          state: 'supported' as const,
          owner: 'application' as const,
          evidence: 'user' as const,
          constraints: {
            transport: 'streamable-http',
            directFetch: 'webview',
            requiresCors: true,
            serverCount: resolved.profile.featurePolicy.mcpServerIds.length,
            maxToolPagesPerServer: MAX_REMOTE_MCP_TOOL_PAGES,
            maxTransportResponseBytes: MAX_REMOTE_MCP_TRANSPORT_RESPONSE_BYTES,
            discoveryTimeoutMs: REMOTE_MCP_DISCOVERY_TIMEOUT_MS,
            initializationTimeoutMs: REMOTE_MCP_INITIALIZATION_TIMEOUT_MS
          }
        }
      }
    : providerRuntime.capabilities
  return {
    kind: 'direct',
    role: resolved,
    model: providerRuntime.model,
    minReasoningEffort: known?.minReasoningEffort,
    capabilities,
    providerTools,
    providerOptions: providerRuntime.providerOptions,
    dispose
  }
}
