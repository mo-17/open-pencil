import type { LanguageModel } from 'ai'

import { modelProviderAdapter } from '@/app/ai/providers/registry'
import {
  type ModelCredentialStore,
  type ModelConfig,
  type ModelProviderRuntime,
  type ProviderFeaturePolicy,
  type ProviderModelRuntime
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

/**
 * `runtime.credentials` is the connection's store, for providers whose sign-in refreshes; a
 * `runtime.fetch`, such as Cloud's AI service's, replaces the desktop fetch.
 */
export function createLanguageModel(
  config: ModelConfig,
  runtime: ModelProviderRuntime = {}
): LanguageModel {
  return createProviderModelRuntime(config, undefined, runtime).model
}

export function createProviderModelRuntime(
  config: ModelConfig,
  policy?: ProviderFeaturePolicy,
  runtime: ModelProviderRuntime | ModelCredentialStore = {}
): ProviderModelRuntime {
  return modelProviderAdapter(config.providerID).create(
    config,
    {
      ...('load' in runtime ? { credentials: runtime } : runtime),
      fetch: ('fetch' in runtime ? runtime.fetch : undefined) ?? desktopFetch()
    },
    policy
  )
}
