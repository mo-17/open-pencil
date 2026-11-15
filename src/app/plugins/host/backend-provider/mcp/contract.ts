import { BACKEND_PROVIDER_OUTPUT_KINDS } from '@open-pencil/compiler/backend'
import { BACKEND_CAPABILITIES } from '@open-pencil/lowcode/backend'
import {
  type DeclarativeCommandContributionV2,
  type PluginContributionDataContractV2
} from '@open-pencil/plugin-contracts'

import { SUPABASE_BACKEND_PROVIDER_ADAPTER_ID } from '@/app/plugins/host/backend-provider/bundled'

export const APP_BACKEND_PROVIDER_MCP_OPERATIONS = Object.freeze(['audit', 'plan'] as const)

export type AppBackendProviderMCPOperation = (typeof APP_BACKEND_PROVIDER_MCP_OPERATIONS)[number]

export const APP_BACKEND_PROVIDER_MCP_TARGETS = Object.freeze([
  'react',
  'vue',
  'expo',
  'flutter',
  'wechat-miniprogram',
  'taro',
  'uni-app',
  'mpx'
] as const)

export const APP_BACKEND_PROVIDER_MCP_MODES = Object.freeze([
  'preview',
  'source-only-prototype',
  'production'
] as const)

export const APP_BACKEND_PROVIDER_MCP_RESULT_FORMAT =
  'openpencil.backend-provider-mcp-result.v1' as const

const BACKEND_PROVIDER_MCP_PARAMETERS = Object.freeze({
  schema: Object.freeze({
    type: 'object' as const,
    properties: Object.freeze({
      target: Object.freeze({
        type: 'string' as const,
        enum: APP_BACKEND_PROVIDER_MCP_TARGETS
      }),
      mode: Object.freeze({
        type: 'string' as const,
        enum: APP_BACKEND_PROVIDER_MCP_MODES
      })
    }),
    required: Object.freeze(['target', 'mode']),
    additionalProperties: false as const,
    minProperties: 2,
    maxProperties: 2
  }),
  maxBytes: 256
}) satisfies PluginContributionDataContractV2

const BACKEND_PROVIDER_MCP_NON_NEGATIVE_INTEGER = Object.freeze({
  type: 'integer' as const,
  minimum: 0
})

const BACKEND_PROVIDER_MCP_DIGEST = Object.freeze({
  type: 'string' as const,
  minLength: 43,
  maxLength: 128
})

const BACKEND_PROVIDER_MCP_IDENTITY = Object.freeze({
  type: 'string' as const,
  minLength: 1,
  maxLength: 128
})

const BACKEND_PROVIDER_MCP_CAPABILITY_DECISION = Object.freeze({
  type: 'object' as const,
  properties: Object.freeze({
    capability: Object.freeze({ type: 'string' as const, enum: BACKEND_CAPABILITIES }),
    required: Object.freeze({ type: 'boolean' as const }),
    providerSupported: Object.freeze({ type: 'boolean' as const }),
    targetStatus: Object.freeze({
      type: 'string' as const,
      enum: Object.freeze([
        'supported',
        'source-only',
        'unsupported',
        'requires-server-bridge'
      ] as const)
    }),
    resolution: Object.freeze({
      type: 'string' as const,
      enum: Object.freeze([
        'supported',
        'source-only',
        'unsupported',
        'requires-server-bridge'
      ] as const)
    }),
    included: Object.freeze({ type: 'boolean' as const })
  }),
  required: Object.freeze([
    'capability',
    'required',
    'providerSupported',
    'targetStatus',
    'resolution',
    'included'
  ]),
  additionalProperties: false as const,
  minProperties: 6,
  maxProperties: 6
})

const BACKEND_PROVIDER_MCP_DIAGNOSTICS = Object.freeze({
  type: 'object' as const,
  properties: Object.freeze({
    errorCount: BACKEND_PROVIDER_MCP_NON_NEGATIVE_INTEGER,
    warningCount: BACKEND_PROVIDER_MCP_NON_NEGATIVE_INTEGER,
    infoCount: BACKEND_PROVIDER_MCP_NON_NEGATIVE_INTEGER
  }),
  required: Object.freeze(['errorCount', 'warningCount', 'infoCount']),
  additionalProperties: false as const,
  minProperties: 3,
  maxProperties: 3
})

const BACKEND_PROVIDER_MCP_SAFETY = Object.freeze({
  type: 'object' as const,
  properties: Object.freeze({
    credentialResolution: Object.freeze({
      type: 'string' as const,
      enum: Object.freeze(['forbidden'] as const)
    }),
    sideEffects: Object.freeze({
      type: 'string' as const,
      enum: Object.freeze(['none'] as const)
    }),
    applyAvailable: Object.freeze({
      type: 'boolean' as const,
      enum: Object.freeze([false] as const)
    })
  }),
  required: Object.freeze(['credentialResolution', 'sideEffects', 'applyAvailable']),
  additionalProperties: false as const,
  minProperties: 3,
  maxProperties: 3
})

function backendProviderMCPResultContract(
  operation: AppBackendProviderMCPOperation
): PluginContributionDataContractV2 {
  const planProperties =
    operation === 'plan'
      ? {
          plannedAdapterCount: BACKEND_PROVIDER_MCP_NON_NEGATIVE_INTEGER,
          outputKinds: Object.freeze({
            type: 'array' as const,
            items: Object.freeze({
              type: 'string' as const,
              enum: BACKEND_PROVIDER_OUTPUT_KINDS
            }),
            maxItems: BACKEND_PROVIDER_OUTPUT_KINDS.length
          }),
          externalRequirementCount: BACKEND_PROVIDER_MCP_NON_NEGATIVE_INTEGER
        }
      : {}
  const required = [
    'format',
    'operation',
    'status',
    'pluginId',
    'contributionId',
    'providerId',
    'adapterId',
    'adapterVersion',
    'packageDigest',
    'target',
    'mode',
    'applicationDigest',
    'planDigest',
    'capabilities',
    'diagnostics',
    'safety',
    ...(operation === 'plan'
      ? ['plannedAdapterCount', 'outputKinds', 'externalRequirementCount']
      : [])
  ]
  return Object.freeze({
    schema: Object.freeze({
      type: 'object' as const,
      properties: Object.freeze({
        format: Object.freeze({
          type: 'string' as const,
          enum: Object.freeze([APP_BACKEND_PROVIDER_MCP_RESULT_FORMAT] as const)
        }),
        operation: Object.freeze({
          type: 'string' as const,
          enum: Object.freeze([operation])
        }),
        status: Object.freeze({
          type: 'string' as const,
          enum: Object.freeze(['ready'] as const)
        }),
        pluginId: BACKEND_PROVIDER_MCP_IDENTITY,
        contributionId: BACKEND_PROVIDER_MCP_IDENTITY,
        providerId: BACKEND_PROVIDER_MCP_IDENTITY,
        adapterId: BACKEND_PROVIDER_MCP_IDENTITY,
        adapterVersion: Object.freeze({ type: 'string' as const, minLength: 5, maxLength: 64 }),
        packageDigest: BACKEND_PROVIDER_MCP_DIGEST,
        target: Object.freeze({ type: 'string' as const, enum: APP_BACKEND_PROVIDER_MCP_TARGETS }),
        mode: Object.freeze({ type: 'string' as const, enum: APP_BACKEND_PROVIDER_MCP_MODES }),
        applicationDigest: BACKEND_PROVIDER_MCP_DIGEST,
        planDigest: BACKEND_PROVIDER_MCP_DIGEST,
        capabilities: Object.freeze({
          type: 'array' as const,
          items: BACKEND_PROVIDER_MCP_CAPABILITY_DECISION,
          maxItems: BACKEND_CAPABILITIES.length
        }),
        diagnostics: BACKEND_PROVIDER_MCP_DIAGNOSTICS,
        safety: BACKEND_PROVIDER_MCP_SAFETY,
        ...planProperties
      }),
      required: Object.freeze(required),
      additionalProperties: false as const,
      minProperties: required.length,
      maxProperties: required.length
    }),
    maxBytes: 32 * 1024
  }) as PluginContributionDataContractV2
}

function backendProviderMCPCommand(
  operation: AppBackendProviderMCPOperation
): DeclarativeCommandContributionV2 {
  const capitalized = operation === 'audit' ? 'Audit' : 'Plan'
  return Object.freeze({
    commandId: `${operation}-backend-provider`,
    adapterId: `${SUPABASE_BACKEND_PROVIDER_ADAPTER_ID}.${operation}`,
    name: `${capitalized} Supabase Backend Provider`,
    description:
      operation === 'audit'
        ? 'Run a bounded local Backend Provider audit without credentials or remote side effects; return only authority, digest, capability, and diagnostic summary data.'
        : 'Create a bounded local Backend Provider plan without credentials or remote side effects; return only plan metadata and emit no backend artifacts.',
    parameters: BACKEND_PROVIDER_MCP_PARAMETERS,
    result: backendProviderMCPResultContract(operation),
    permissions: Object.freeze(['document.read'] as const)
  })
}

export const APP_BACKEND_PROVIDER_MCP_COMMANDS = Object.freeze({
  audit: backendProviderMCPCommand('audit'),
  plan: backendProviderMCPCommand('plan')
})
