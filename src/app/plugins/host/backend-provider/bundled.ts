import {
  PLUGIN_BACKEND_PROVIDER_CONTRACT_VERSION,
  PLUGIN_BACKEND_PROVIDER_MODEL_VERSION,
  parsePluginBackendProviderContribution,
  type PluginBackendProviderCapabilityV1,
  type PluginBackendProviderContributionV1
} from '@open-pencil/plugin-contracts'

import {
  NESTJS_PRISMA_CRM_BACKEND_PROVIDER_ADAPTER_ID,
  NESTJS_PRISMA_CRM_BACKEND_PROVIDER_ADAPTER_VERSION,
  NESTJS_PRISMA_CRM_BACKEND_PROVIDER_CONTRIBUTION,
  NESTJS_PRISMA_CRM_BACKEND_PROVIDER_PACKAGE_DIGEST,
  NESTJS_PRISMA_CRM_BACKEND_PROVIDER_PLUGIN_ID
} from '../nestjs-prisma-crm/backend-provider'
import {
  NESTJS_BACKEND_PROVIDER_ADAPTER_ID,
  NESTJS_BACKEND_PROVIDER_ADAPTER_VERSION,
  NESTJS_BACKEND_PROVIDER_CONTRIBUTION,
  NESTJS_BACKEND_PROVIDER_PACKAGE_DIGEST,
  NESTJS_BACKEND_PROVIDER_PLUGIN_ID
} from '../nestjs/backend-provider'

export const SUPABASE_BACKEND_PROVIDER_PLUGIN_ID = 'open-pencil.supabase-backend'

export const SUPABASE_BACKEND_PROVIDER_CONTRIBUTION_ID = 'supabase.backend'

export const SUPABASE_BACKEND_PROVIDER_ID = 'supabase'

export const SUPABASE_BACKEND_PROVIDER_ADAPTER_ID = 'open-pencil.backend.supabase'

export const SUPABASE_BACKEND_PROVIDER_ADAPTER_VERSION = '1.0.0'

/** Exact digest of the App catalog Manifest v2 package; it is not CLI Provider authority. */
export const SUPABASE_BACKEND_PROVIDER_PACKAGE_DIGEST =
  'app-bundle-sha256:oxf6nxbfP0XtWueDMqehuuGEjh5x16kycW886fkEfgs'

export const SUPABASE_BACKEND_PROVIDER_CAPABILITIES = Object.freeze([
  'auth.identity',
  'auth.roles',
  'data.read',
  'data.write',
  'migrations.schema',
  'policy.row-level',
  'server.functions',
  'server.http',
  'storage.objects'
] as const satisfies readonly PluginBackendProviderCapabilityV1[])

export const SUPABASE_BACKEND_PROVIDER_CONTRIBUTION = parsePluginBackendProviderContribution({
  providerId: SUPABASE_BACKEND_PROVIDER_ID,
  contributionId: SUPABASE_BACKEND_PROVIDER_CONTRIBUTION_ID,
  name: 'Supabase Backend',
  description:
    'Emits deterministic Supabase backend artifacts through the host-reviewed compiler adapter.',
  adapterId: SUPABASE_BACKEND_PROVIDER_ADAPTER_ID,
  contractVersion: PLUGIN_BACKEND_PROVIDER_CONTRACT_VERSION,
  supportedModelVersions: [PLUGIN_BACKEND_PROVIDER_MODEL_VERSION],
  capabilities: SUPABASE_BACKEND_PROVIDER_CAPABILITIES,
  configuration: {
    schema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
      maxProperties: 0
    },
    maxBytes: 2
  },
  outputKinds: [
    'client-config',
    'database-schema',
    'deployment-manifest',
    'migration-plan',
    'security-policy',
    'server-runtime'
  ],
  permissions: []
})

export interface ReviewedBackendProviderAdapter {
  readonly trustSource: 'app-bundle'
  readonly publisherId: string
  readonly publisherKeyId: string
  readonly pluginId: string
  readonly pluginVersion: string
  readonly adapterVersion: string
  readonly packageDigest: string
  readonly contribution: PluginBackendProviderContributionV1
}

export const REVIEWED_BACKEND_PROVIDER_ADAPTERS = new Map<string, ReviewedBackendProviderAdapter>([
  [
    SUPABASE_BACKEND_PROVIDER_ADAPTER_ID,
    Object.freeze({
      trustSource: 'app-bundle',
      publisherId: 'open-pencil',
      publisherKeyId: 'app-bundle-v1',
      pluginId: SUPABASE_BACKEND_PROVIDER_PLUGIN_ID,
      pluginVersion: '1.0.0',
      adapterVersion: SUPABASE_BACKEND_PROVIDER_ADAPTER_VERSION,
      packageDigest: SUPABASE_BACKEND_PROVIDER_PACKAGE_DIGEST,
      contribution: SUPABASE_BACKEND_PROVIDER_CONTRIBUTION
    })
  ],
  [
    NESTJS_BACKEND_PROVIDER_ADAPTER_ID,
    Object.freeze({
      trustSource: 'app-bundle',
      publisherId: 'open-pencil',
      publisherKeyId: 'app-bundle-v1',
      pluginId: NESTJS_BACKEND_PROVIDER_PLUGIN_ID,
      pluginVersion: '1.0.0',
      adapterVersion: NESTJS_BACKEND_PROVIDER_ADAPTER_VERSION,
      packageDigest: NESTJS_BACKEND_PROVIDER_PACKAGE_DIGEST,
      contribution: NESTJS_BACKEND_PROVIDER_CONTRIBUTION
    })
  ],
  [
    NESTJS_PRISMA_CRM_BACKEND_PROVIDER_ADAPTER_ID,
    Object.freeze({
      trustSource: 'app-bundle',
      publisherId: 'open-pencil',
      publisherKeyId: 'app-bundle-v1',
      pluginId: NESTJS_PRISMA_CRM_BACKEND_PROVIDER_PLUGIN_ID,
      pluginVersion: '1.0.0',
      adapterVersion: NESTJS_PRISMA_CRM_BACKEND_PROVIDER_ADAPTER_VERSION,
      packageDigest: NESTJS_PRISMA_CRM_BACKEND_PROVIDER_PACKAGE_DIGEST,
      contribution: NESTJS_PRISMA_CRM_BACKEND_PROVIDER_CONTRIBUTION
    })
  ]
])
