import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { wrapLanguageModel } from 'ai'

import { IS_TAURI } from '@open-pencil/core/constants'

import { profileModelID } from '@/app/ai/models/language-model'
import { toolImagesInUserMessage } from '@/app/ai/providers/tool-images'
import type {
  ModelConfig,
  ModelProviderAdapter,
  ProviderCapabilityReport,
  ProviderModelRuntime
} from '@/app/ai/providers/types'

// Anthropic omits CORS headers unless the caller opts in, so browser requests fail with an
// opaque "failed to fetch". The desktop build goes through tauriFetch and is not subject to CORS.
const BROWSER_ACCESS_HEADERS = { 'anthropic-dangerous-direct-browser-access': 'true' }

export type CompatibleEndpoint = string | ((config: ModelConfig) => string)

type OpenAICompatibleOptions = {
  baseURL?: CompatibleEndpoint
  mode?: 'default' | 'chat' | 'configurable'
  openAIResponsesTools?: boolean
  webpImages?: boolean
}

type AnthropicCompatibleOptions = {
  baseURL?: CompatibleEndpoint
  webpImages?: boolean
}

function resolveEndpoint(endpoint: CompatibleEndpoint | undefined, config: ModelConfig) {
  return typeof endpoint === 'function' ? endpoint(config) : endpoint
}

const COMPATIBLE_CAPABILITIES: ProviderCapabilityReport = {
  functionTools: {
    state: 'supported',
    owner: 'application',
    evidence: 'adapter'
  },
  imageInput: { state: 'unknown', reason: 'Image input support depends on the selected model' },
  webSearch: { state: 'unsupported', reason: 'The compatible adapter does not expose web search' },
  codeExecution: {
    state: 'unsupported',
    reason: 'The compatible adapter does not expose code execution'
  },
  mcpTools: { state: 'unsupported', reason: 'The compatible adapter does not expose MCP tools' }
}

const OPENAI_RESPONSES_CAPABILITIES: ProviderCapabilityReport = {
  ...COMPATIBLE_CAPABILITIES,
  codeExecution: {
    state: 'supported',
    owner: 'provider',
    api: 'responses',
    evidence: 'adapter',
    constraints: { runtime: 'provider-hosted-python', container: 'auto' }
  }
}

function compatibleRuntime(
  model: ProviderModelRuntime['model'],
  capabilities: ProviderCapabilityReport = COMPATIBLE_CAPABILITIES,
  providerTools: ProviderModelRuntime['providerTools'] = {}
): ProviderModelRuntime {
  return {
    model,
    capabilities,
    providerTools
  }
}

export function createOpenAICompatibleAdapter(
  options: OpenAICompatibleOptions = {}
): ModelProviderAdapter {
  return {
    create(config, runtime, policy) {
      const provider = createOpenAI({
        apiKey: config.apiKey,
        baseURL: resolveEndpoint(options.baseURL, config),
        fetch: runtime.fetch
      })
      const modelID = profileModelID(config)
      const chat = () =>
        wrapLanguageModel({ model: provider.chat(modelID), middleware: toolImagesInUserMessage })
      if (options.openAIResponsesTools) {
        const providerTools: ProviderModelRuntime['providerTools'] = policy?.codeExecution?.enabled
          ? { code_interpreter: provider.tools.codeInterpreter() }
          : {}
        return compatibleRuntime(
          provider.responses(modelID),
          OPENAI_RESPONSES_CAPABILITIES,
          providerTools
        )
      }
      if (options.mode === 'chat') return compatibleRuntime(chat())
      if (options.mode === 'configurable') {
        return compatibleRuntime(
          config.customAPIType === 'responses' ? provider.responses(modelID) : chat()
        )
      }
      return compatibleRuntime(provider(modelID))
    },
    webpImages: options.webpImages
  }
}

export function createAnthropicCompatibleAdapter(
  options: AnthropicCompatibleOptions = {}
): ModelProviderAdapter {
  return {
    create(config, runtime) {
      const provider = createAnthropic({
        apiKey: config.apiKey,
        baseURL: resolveEndpoint(options.baseURL, config),
        fetch: runtime.fetch,
        headers: IS_TAURI ? undefined : BROWSER_ACCESS_HEADERS
      })
      return compatibleRuntime(provider(profileModelID(config)))
    },
    webpImages: options.webpImages
  }
}
