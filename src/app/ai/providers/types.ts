import type { LanguageModel, ToolLoopAgentSettings, ToolSet } from 'ai'

import type { AIProviderID } from '@open-pencil/core/constants'

import type { FetchFunction } from '@/app/http/types'

export type ModelConfig = {
  providerID: AIProviderID
  apiKey: string
  modelID: string
  customModelID: string
  customBaseURL: string
  customAPIType: 'completions' | 'responses'
}

/** The stored credential of the connection a model belongs to. */
export type ModelCredentialStore = {
  load: () => Promise<string | null>
  save: (value: string) => Promise<void>
}

export type ModelProviderAdapterContext = {
  fetch?: FetchFunction
  /** Lets a provider whose sign-in refreshes keep the new credential. */
  credentials?: ModelCredentialStore
}

export type ProviderFeaturePolicy = {
  webSearch?: {
    enabled: boolean
    engine?: 'auto' | 'native' | 'exa'
    maxResults?: number
  }
  codeExecution?: {
    enabled: boolean
  }
}

export type ProviderCapabilityOwner = 'application' | 'provider' | 'gateway' | 'acp-agent'
export type ProviderCapabilityEvidence = 'adapter' | 'catalog' | 'user' | 'probe'

export type ProviderCapabilitySupport =
  | {
      state: 'supported'
      owner: ProviderCapabilityOwner
      api?: 'chat' | 'responses' | 'messages' | 'generate-content'
      evidence: ProviderCapabilityEvidence
      constraints?: Record<string, unknown>
    }
  | { state: 'unsupported'; reason: string }
  | { state: 'unknown'; reason: string }

export type ProviderCapabilityReport = {
  functionTools: ProviderCapabilitySupport
  imageInput: ProviderCapabilitySupport
  webSearch: ProviderCapabilitySupport
  codeExecution: ProviderCapabilitySupport
  mcpTools: ProviderCapabilitySupport
}

export type ProviderModelRuntime = {
  model: LanguageModel
  capabilities: ProviderCapabilityReport
  providerTools: ToolSet
  providerOptions?: ToolLoopAgentSettings['providerOptions']
  dispose?: () => Promise<void>
}

export interface ModelProviderAdapter {
  /** The provider documents WebP image input. */
  webpImages?: boolean
  create(
    config: ModelConfig,
    context: ModelProviderAdapterContext,
    policy?: ProviderFeaturePolicy
  ): ProviderModelRuntime
}

/** Context supplied while constructing a provider model. */
export type ModelProviderRuntime = ModelProviderAdapterContext
