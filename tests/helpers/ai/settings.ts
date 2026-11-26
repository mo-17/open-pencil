import type { AIModelSettings } from '@/app/ai/models/types'

/**
 * A fresh install's model settings: the one Design model on an OpenAI-compatible server with no
 * address, which nothing can have used yet.
 */
export function freshInstallModelSettings(): AIModelSettings {
  return {
    version: 2,
    connections: [
      {
        id: 'connection-default',
        providerID: 'openai-compatible',
        customBaseURL: '',
        customAPIType: 'completions',
        credentialProfileId: 'default'
      }
    ],
    models: [
      {
        id: 'model-default',
        name: 'Design model',
        connectionId: 'connection-default',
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
      }
    ],
    assignments: { design: 'model-default', review: 'design', fast: 'design', vision: null }
  }
}

export function twoProviderModelSettings(): AIModelSettings {
  return {
    version: 2,
    connections: [
      {
        id: 'connection-anthropic',
        providerID: 'anthropic',
        customBaseURL: '',
        customAPIType: 'completions',
        credentialProfileId: 'anthropic-main'
      },
      {
        id: 'connection-google',
        providerID: 'google',
        customBaseURL: '',
        customAPIType: 'completions',
        credentialProfileId: 'google-main'
      }
    ],
    models: [
      {
        id: 'model-design',
        name: 'Design model',
        connectionId: 'connection-anthropic',
        modelID: 'claude-sonnet-4-6-20260301',
        customModelID: '',
        maxOutputTokens: 16_384,
        thinkingLevel: 'default',
        capabilities: ['tools', 'vision'],
        featurePolicy: {
          webSearch: { enabled: false },
          codeExecution: { enabled: false },
          mcpServerIds: []
        }
      },
      {
        id: 'model-fast',
        name: 'Fast model',
        connectionId: 'connection-google',
        modelID: 'gemini-3-flash-preview',
        customModelID: '',
        maxOutputTokens: 8192,
        thinkingLevel: 'default',
        capabilities: ['tools'],
        featurePolicy: {
          webSearch: { enabled: false },
          codeExecution: { enabled: false },
          mcpServerIds: []
        }
      }
    ],
    assignments: {
      design: 'model-design',
      review: 'design',
      fast: 'model-fast',
      vision: 'design'
    }
  }
}
