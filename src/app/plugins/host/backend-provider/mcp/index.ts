import { type BackendDiagnostic } from '@open-pencil/lowcode/backend'
import { parsePluginObjectParameterValue } from '@open-pencil/plugin-contracts'

import { prepareAppBackendProviderDocumentPlan } from '@/app/plugins/host/backend-provider/build'
import {
  type AppBackendProviderDocumentGraph,
  type AppBackendProviderBuildOptions,
  type AppBackendProviderHostStore,
  AppBackendProviderBuildError
} from '@/app/plugins/host/backend-provider/contracts'
import {
  containsSecretLikeBackendProviderData,
  cloneAndFreezeBackendProviderData
} from '@/app/plugins/host/backend-provider/request'
import { type InstalledPluginBackendProvider } from '@/app/plugins/types'

import {
  type AppBackendProviderMCPOperation,
  APP_BACKEND_PROVIDER_MCP_COMMANDS,
  APP_BACKEND_PROVIDER_MCP_RESULT_FORMAT
} from './contract'

function installedBackendProvidersForCommand(
  plugin: InstalledPluginBackendProvider['plugin']
): readonly InstalledPluginBackendProvider[] {
  if (!plugin.enabled || plugin.blockedReason || plugin.package.manifest.schemaVersion !== 2) {
    return []
  }
  return Object.freeze(
    (plugin.package.manifest.contributions.backendProviders ?? []).map((contribution) =>
      Object.freeze({
        plugin: structuredClone(plugin),
        contribution: structuredClone(contribution)
      })
    )
  )
}

function backendProviderMCPDiagnosticCounts(
  diagnostics: readonly BackendDiagnostic[]
): Readonly<{ errorCount: number; warningCount: number; infoCount: number }> {
  return Object.freeze({
    errorCount: diagnostics.filter(({ severity }) => severity === 'error').length,
    warningCount: diagnostics.filter(({ severity }) => severity === 'warning').length,
    infoCount: diagnostics.filter(({ severity }) => severity === 'info').length
  })
}

/**
 * Executes the host-owned review projection for one exact installed Provider package. It performs
 * only live authority resolution and deterministic planning; no credential, emit, filesystem,
 * network, migration, Apply, release, or deployment handle is present.
 */
export function runAppBackendProviderMCPCommand(
  plugin: InstalledPluginBackendProvider['plugin'],
  graph: AppBackendProviderDocumentGraph,
  operation: AppBackendProviderMCPOperation,
  value: unknown
): Readonly<Record<string, unknown>> {
  const command = APP_BACKEND_PROVIDER_MCP_COMMANDS[operation]
  const args = parsePluginObjectParameterValue(
    value,
    command.parameters.schema,
    command.parameters.maxBytes,
    'Backend Provider MCP arguments'
  ) as {
    target: AppBackendProviderBuildOptions['target']
    mode: AppBackendProviderBuildOptions['mode']
  }
  const store: AppBackendProviderHostStore = {
    installedBackendProviders: () => installedBackendProvidersForCommand(plugin)
  }
  const prepared = prepareAppBackendProviderDocumentPlan(store, graph, args)
  if (!prepared) {
    throw new AppBackendProviderBuildError(
      'request-invalid',
      'The current document does not declare a Backend Provider request.'
    )
  }
  const common = {
    format: APP_BACKEND_PROVIDER_MCP_RESULT_FORMAT,
    operation,
    status: 'ready',
    pluginId: prepared.descriptor.pluginId,
    contributionId: prepared.descriptor.contributionId,
    providerId: prepared.descriptor.providerId,
    adapterId: prepared.descriptor.adapterId,
    adapterVersion: prepared.descriptor.adapterVersion,
    packageDigest: prepared.descriptor.packageAuthority.packageDigest,
    target: prepared.plan.target,
    mode: prepared.plan.mode,
    applicationDigest: prepared.plan.applicationDigest,
    planDigest: prepared.plan.planDigest,
    capabilities: prepared.plan.capabilities.map((decision) => ({ ...decision })),
    diagnostics: backendProviderMCPDiagnosticCounts(prepared.diagnostics),
    safety: {
      credentialResolution: 'forbidden',
      sideEffects: 'none',
      applyAvailable: false
    }
  }
  const result =
    operation === 'plan'
      ? {
          ...common,
          plannedAdapterCount: Object.keys(prepared.plan.adapterPlans).length,
          outputKinds: [...prepared.descriptor.outputKinds],
          externalRequirementCount: prepared.plan.application.secrets.length
        }
      : common
  const validated = parsePluginObjectParameterValue(
    result,
    command.result.schema,
    command.result.maxBytes,
    'Backend Provider MCP result'
  ) as Readonly<Record<string, unknown>>
  if (containsSecretLikeBackendProviderData(validated)) {
    throw new Error('Backend Provider MCP result contains forbidden material')
  }
  return cloneAndFreezeBackendProviderData(validated, '$.backendProviderMCPResult')
}

export function isAppBackendProviderMCPOperation(
  value: unknown
): value is AppBackendProviderMCPOperation {
  return value === 'audit' || value === 'plan'
}
