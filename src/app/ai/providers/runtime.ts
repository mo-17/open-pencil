import type { ProviderCapabilityReport, ProviderModelRuntime } from './types'

export const DIRECT_CAPABILITIES: ProviderCapabilityReport = {
  functionTools: {
    state: 'supported',
    owner: 'application',
    evidence: 'adapter'
  },
  imageInput: { state: 'unknown', reason: 'Image input support depends on the selected model' },
  webSearch: { state: 'unsupported', reason: 'The provider adapter does not expose web search' },
  codeExecution: {
    state: 'unsupported',
    reason: 'The provider adapter does not expose code execution'
  },
  mcpTools: { state: 'unsupported', reason: 'The provider adapter does not expose MCP tools' }
}

export function directRuntime(model: ProviderModelRuntime['model']): ProviderModelRuntime {
  return {
    model,
    capabilities: DIRECT_CAPABILITIES,
    providerTools: {}
  }
}
