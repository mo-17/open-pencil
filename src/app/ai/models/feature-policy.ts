import { uniq } from 'es-toolkit'
import * as v from 'valibot'

import { isRemoteMCPServerId, MAX_REMOTE_MCP_SERVERS_PER_MODEL } from '@/app/ai/mcp/types'

import type { AIModelFeaturePolicy } from './types'

export function createDefaultAIModelFeaturePolicy(): AIModelFeaturePolicy {
  return {
    webSearch: { enabled: false },
    codeExecution: { enabled: false },
    mcpServerIds: []
  }
}

function parseFeatureEnabled(value: unknown): boolean {
  return v.is(v.record(v.string(), v.unknown()), value) && value.enabled === true
}

export function parseFeaturePolicy(value: unknown): AIModelFeaturePolicy {
  if (!v.is(v.record(v.string(), v.unknown()), value)) return createDefaultAIModelFeaturePolicy()
  const mcpServerIds = Array.isArray(value.mcpServerIds)
    ? uniq(value.mcpServerIds.filter(isRemoteMCPServerId)).slice(
        0,
        MAX_REMOTE_MCP_SERVERS_PER_MODEL
      )
    : []
  return {
    webSearch: { enabled: parseFeatureEnabled(value.webSearch) },
    codeExecution: { enabled: parseFeatureEnabled(value.codeExecution) },
    mcpServerIds
  }
}

export function cloneFeaturePolicy(policy: AIModelFeaturePolicy): AIModelFeaturePolicy {
  return {
    webSearch: { ...policy.webSearch },
    codeExecution: { ...policy.codeExecution },
    mcpServerIds: [...policy.mcpServerIds]
  }
}
