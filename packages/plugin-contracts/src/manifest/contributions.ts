import {
  parseBoundedManifestArray as array,
  parseExactManifestRecord as record
} from '@open-pencil/scene-graph/signed-manifest'

import {
  parsePluginBackendProviderContribution,
  type PluginBackendProviderContributionV1
} from '../backend/contract'
import { parsePluginConnectorContract, type PluginConnectorContractV1 } from '../connector-contract'
import type {
  PluginHostPermissionV2,
  PluginStorageProviderCapabilityV2,
  DeclarativeCommandContributionV1,
  DeclarativeExporterContributionV1,
  DeclarativeCommandContributionV2,
  PluginExporterOutputV2,
  DeclarativeExporterContributionV2,
  PluginStorageProviderContributionV2,
  DeclarativeModuleContributionV1
} from '../manifest'
import {
  parsePluginObjectParameterSchema,
  type PluginContributionDataContractV2
} from '../parameter-schema'
import { moduleContribution } from './modules'
import {
  identity,
  contributionMetadata,
  text,
  PLUGIN_MANIFEST_LIMITS,
  positiveInteger
} from './value'

export const PLUGIN_STORAGE_PROVIDER_CAPABILITIES = Object.freeze([
  'documents.read',
  'documents.write',
  'documents.delete',
  'changes.read',
  'uploads.resumable'
] as const)

const CONTRIBUTIONS_KEYS = new Set(['modules', 'commands', 'exporters'])

const CONTRIBUTIONS_KEYS_V2 = new Set([
  'modules',
  'commands',
  'exporters',
  'connectors',
  'storageProviders',
  'backendProviders'
])

const REQUIRED_CONTRIBUTIONS_KEYS = new Set(['modules'])

const COMMAND_KEYS = new Set(['commandId', 'name', 'description', 'adapterId'])

const EXPORTER_KEYS = new Set(['exporterId', 'name', 'description', 'adapterId', 'fileExtension'])

const COMMAND_KEYS_V2 = new Set([
  'commandId',
  'name',
  'description',
  'adapterId',
  'parameters',
  'result',
  'permissions'
])

const EXPORTER_KEYS_V2 = new Set([
  'exporterId',
  'name',
  'description',
  'adapterId',
  'parameters',
  'result',
  'permissions',
  'outputs'
])

const DATA_CONTRACT_KEYS = new Set(['schema', 'maxBytes'])

const OUTPUT_KEYS = new Set(['extension', 'mimeType'])

const STORAGE_PROVIDER_KEYS = new Set([
  'providerId',
  'name',
  'description',
  'adapterId',
  'configVersion',
  'capabilities'
])

const HOST_PERMISSIONS_V2 = new Set<PluginHostPermissionV2>([
  'document.read',
  'document.selection.read',
  'document.variables.read',
  'file.save'
])

const STORAGE_PROVIDER_CAPABILITIES_V2 = new Set<PluginStorageProviderCapabilityV2>(
  PLUGIN_STORAGE_PROVIDER_CAPABILITIES
)

export function commandContribution(
  value: unknown,
  index: number
): DeclarativeCommandContributionV1 {
  const path = `manifest.contributions.commands[${index}]`
  const source = record(value, path, COMMAND_KEYS)
  return {
    commandId: identity(source.commandId, `${path}.commandId`),
    ...contributionMetadata(source, path)
  }
}

function fileExtension(value: unknown, path: string): string {
  const extension = text(value, path, PLUGIN_MANIFEST_LIMITS.maxFileExtensionLength)
  if (!/^\.[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(extension)) {
    throw new TypeError(`${path} must be a safe file extension beginning with a dot`)
  }
  return extension
}

export function exporterContribution(
  value: unknown,
  index: number
): DeclarativeExporterContributionV1 {
  const path = `manifest.contributions.exporters[${index}]`
  const source = record(value, path, EXPORTER_KEYS)
  return {
    exporterId: identity(source.exporterId, `${path}.exporterId`),
    ...contributionMetadata(source, path),
    fileExtension: fileExtension(source.fileExtension, `${path}.fileExtension`)
  }
}

function contributionDataContract(
  value: unknown,
  path: string,
  maximumBytes: number,
  reserveAutomationTargets: boolean
): PluginContributionDataContractV2 {
  const source = record(value, path, DATA_CONTRACT_KEYS)
  const maxBytes = positiveInteger(source.maxBytes, `${path}.maxBytes`)
  if (maxBytes > maximumBytes) {
    throw new TypeError(`${path}.maxBytes may not exceed ${maximumBytes}`)
  }
  return {
    schema: parsePluginObjectParameterSchema(source.schema, `${path}.schema`, {
      reserveAutomationTargets
    }),
    maxBytes
  }
}

function contributionPermissions(value: unknown, path: string): readonly PluginHostPermissionV2[] {
  const permissions = array(value, path, PLUGIN_MANIFEST_LIMITS.maxPermissionsPerContribution).map(
    (permission, index) => {
      if (
        typeof permission !== 'string' ||
        !HOST_PERMISSIONS_V2.has(permission as PluginHostPermissionV2)
      ) {
        throw new TypeError(`${path}[${index}] is not a supported host permission`)
      }
      return permission as PluginHostPermissionV2
    }
  )
  if (new Set(permissions).size !== permissions.length) {
    throw new TypeError(`${path} must not contain duplicate permissions`)
  }
  return permissions
}

function contributionExecutionContract(source: Record<string, unknown>, path: string) {
  return {
    parameters: contributionDataContract(
      source.parameters,
      `${path}.parameters`,
      PLUGIN_MANIFEST_LIMITS.maxContributionInputBytes,
      true
    ),
    result: contributionDataContract(
      source.result,
      `${path}.result`,
      PLUGIN_MANIFEST_LIMITS.maxContributionResultBytes,
      false
    ),
    permissions: contributionPermissions(source.permissions, `${path}.permissions`)
  }
}

export function commandContributionV2(
  value: unknown,
  index: number
): DeclarativeCommandContributionV2 {
  const path = `manifest.contributions.commands[${index}]`
  const source = record(value, path, COMMAND_KEYS_V2)
  return {
    commandId: identity(source.commandId, `${path}.commandId`),
    ...contributionMetadata(source, path),
    ...contributionExecutionContract(source, path)
  }
}

function mimeType(value: unknown, path: string): string {
  const parsed = text(value, path, PLUGIN_MANIFEST_LIMITS.maxMimeTypeLength).toLowerCase()
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(parsed)) {
    throw new TypeError(`${path} must be a safe MIME type without parameters`)
  }
  return parsed
}

function exporterOutput(value: unknown, path: string): PluginExporterOutputV2 {
  const source = record(value, path, OUTPUT_KEYS)
  return {
    extension: fileExtension(source.extension, `${path}.extension`).toLowerCase(),
    mimeType: mimeType(source.mimeType, `${path}.mimeType`)
  }
}

export function exporterContributionV2(
  value: unknown,
  index: number
): DeclarativeExporterContributionV2 {
  const path = `manifest.contributions.exporters[${index}]`
  const source = record(value, path, EXPORTER_KEYS_V2)
  const outputs = array(
    source.outputs,
    `${path}.outputs`,
    PLUGIN_MANIFEST_LIMITS.maxOutputsPerExporter
  ).map((output, outputIndex) => exporterOutput(output, `${path}.outputs[${outputIndex}]`))
  if (outputs.length === 0) throw new TypeError(`${path}.outputs must not be empty`)
  if (new Set(outputs.map((output) => output.extension)).size !== outputs.length) {
    throw new TypeError(`${path}.outputs must use unique file extensions`)
  }
  return {
    exporterId: identity(source.exporterId, `${path}.exporterId`),
    ...contributionMetadata(source, path),
    ...contributionExecutionContract(source, path),
    outputs
  }
}

function storageProviderContribution(
  value: unknown,
  index: number
): PluginStorageProviderContributionV2 {
  const path = `manifest.contributions.storageProviders[${index}]`
  const source = record(value, path, STORAGE_PROVIDER_KEYS)
  const capabilities = array(
    source.capabilities,
    `${path}.capabilities`,
    PLUGIN_STORAGE_PROVIDER_CAPABILITIES.length
  ).map((capability, capabilityIndex) => {
    if (
      typeof capability !== 'string' ||
      !STORAGE_PROVIDER_CAPABILITIES_V2.has(capability as PluginStorageProviderCapabilityV2)
    ) {
      throw new TypeError(`${path}.capabilities[${capabilityIndex}] is not supported`)
    }
    return capability as PluginStorageProviderCapabilityV2
  })
  if (new Set(capabilities).size !== capabilities.length) {
    throw new TypeError(`${path}.capabilities must not contain duplicates`)
  }
  return {
    providerId: identity(source.providerId, `${path}.providerId`),
    ...contributionMetadata(source, path),
    configVersion: positiveInteger(source.configVersion, `${path}.configVersion`),
    capabilities
  }
}

function contributionRecord(value: unknown, includeConnectors: boolean): Record<string, unknown> {
  return record(
    value,
    'manifest.contributions',
    includeConnectors ? CONTRIBUTIONS_KEYS_V2 : CONTRIBUTIONS_KEYS,
    REQUIRED_CONTRIBUTIONS_KEYS
  )
}

function moduleContributions(value: unknown): readonly DeclarativeModuleContributionV1[] {
  const modules = array(
    value,
    'manifest.contributions.modules',
    PLUGIN_MANIFEST_LIMITS.maxModules
  ).map(moduleContribution)
  if (new Set(modules.map((entry) => entry.moduleType)).size !== modules.length) {
    throw new TypeError('manifest.contributions.modules contains duplicate module types')
  }
  return modules
}

type ContributionParser<TContribution> = (value: unknown, index: number) => TContribution

function optionalContributions<TContribution>(
  source: Record<string, unknown>,
  key: 'commands' | 'exporters' | 'storageProviders' | 'backendProviders',
  maximum: number,
  parser: ContributionParser<TContribution>,
  identityOf: (contribution: TContribution) => string,
  duplicateLabel: string
): readonly TContribution[] | undefined {
  if (!Object.hasOwn(source, key)) return undefined
  const path = `manifest.contributions.${key}`
  const contributions = array(source[key], path, maximum).map(parser)
  if (new Set(contributions.map(identityOf)).size !== contributions.length) {
    throw new TypeError(`${path} contains duplicate ${duplicateLabel}`)
  }
  return contributions
}

function backendProviderContributions(
  source: Record<string, unknown>
): readonly PluginBackendProviderContributionV1[] | undefined {
  const providers = optionalContributions(
    source,
    'backendProviders',
    PLUGIN_MANIFEST_LIMITS.maxBackendProviders,
    (value, index) =>
      parsePluginBackendProviderContribution(
        value,
        `manifest.contributions.backendProviders[${index}]`
      ),
    (provider) => provider.providerId,
    'provider IDs'
  )
  if (
    providers &&
    new Set(providers.map(({ contributionId }) => contributionId)).size !== providers.length
  ) {
    throw new TypeError(
      'manifest.contributions.backendProviders contains duplicate contribution IDs'
    )
  }
  return providers
}

function connectorContributions(
  source: Record<string, unknown>,
  pluginId: string
): readonly PluginConnectorContractV1[] | undefined {
  if (!Object.hasOwn(source, 'connectors')) return undefined
  const path = 'manifest.contributions.connectors'
  const connectors = array(source.connectors, path, PLUGIN_MANIFEST_LIMITS.maxConnectors).map(
    (value, index) => {
      const contract = parsePluginConnectorContract(value)
      if (contract.pluginId !== pluginId) {
        throw new TypeError(`${path}[${index}].pluginId must match manifest.plugin.id`)
      }
      return contract
    }
  )
  if (new Set(connectors.map((entry) => entry.connectorId)).size !== connectors.length) {
    throw new TypeError(`${path} contains duplicate connector IDs`)
  }
  return connectors
}

export function parsedContributions<TCommand, TExporter>(
  value: unknown,
  commandParser: ContributionParser<TCommand>,
  exporterParser: ContributionParser<TExporter>,
  commandIdentity: (command: TCommand) => string,
  exporterIdentity: (exporter: TExporter) => string,
  connectorPluginId?: string
) {
  const source = contributionRecord(value, connectorPluginId !== undefined)
  const modules = moduleContributions(source.modules)
  const commands = optionalContributions(
    source,
    'commands',
    PLUGIN_MANIFEST_LIMITS.maxCommands,
    commandParser,
    commandIdentity,
    'command IDs'
  )
  const exporters = optionalContributions(
    source,
    'exporters',
    PLUGIN_MANIFEST_LIMITS.maxExporters,
    exporterParser,
    exporterIdentity,
    'exporter IDs'
  )
  const connectors =
    connectorPluginId === undefined ? undefined : connectorContributions(source, connectorPluginId)
  const storageProviders =
    connectorPluginId === undefined
      ? undefined
      : optionalContributions(
          source,
          'storageProviders',
          PLUGIN_MANIFEST_LIMITS.maxStorageProviders,
          storageProviderContribution,
          (provider) => provider.providerId,
          'provider IDs'
        )
  const backendProviders =
    connectorPluginId === undefined ? undefined : backendProviderContributions(source)
  if (
    modules.length +
      (commands?.length ?? 0) +
      (exporters?.length ?? 0) +
      (connectors?.length ?? 0) +
      (storageProviders?.length ?? 0) +
      (backendProviders?.length ?? 0) ===
    0
  ) {
    throw new TypeError('manifest must declare at least one contribution')
  }
  return {
    modules,
    ...(commands ? { commands } : {}),
    ...(exporters ? { exporters } : {}),
    ...(connectors ? { connectors } : {}),
    ...(storageProviders ? { storageProviders } : {}),
    ...(backendProviders ? { backendProviders } : {})
  }
}
