import type { LanguageModel } from 'ai'

import { modelProviderAdapter } from '@/app/ai/providers/registry'
import type {
  ModelConfig,
  ModelCredentialStore,
  ProviderFeaturePolicy,
  ProviderModelRuntime
} from '@/app/ai/providers/types'
import type { FetchFunction } from '@/app/http/types'
import { isTauri } from '@/app/tauri/env'
import { tauriFetch } from '@/app/tauri/http'

export type { ModelConfig } from '@/app/ai/providers/types'

export function resolveLanguageModelID(
  config: Pick<ModelConfig, 'providerID' | 'modelID' | 'customModelID'>
): string {
  if (
    config.providerID === 'openrouter' ||
    config.providerID === 'openai-compatible' ||
    config.providerID === 'anthropic-compatible'
  ) {
    return config.customModelID.trim() || config.modelID
  }
  return config.modelID
}

function desktopFetch(): FetchFunction | undefined {
  return isTauri() ? tauriFetch : undefined
}

export function createLanguageModel(
  config: ModelConfig,
  credentials?: ModelCredentialStore
): LanguageModel {
  return createProviderModelRuntime(config, undefined, credentials).model
}

export function createProviderModelRuntime(
  config: ModelConfig,
  policy?: ProviderFeaturePolicy,
  credentials?: ModelCredentialStore
): ProviderModelRuntime {
  return modelProviderAdapter(config.providerID).create(
    config,
    { fetch: desktopFetch(), credentials },
    policy
  )
}
