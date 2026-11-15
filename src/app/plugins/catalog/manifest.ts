import {
  SLIDE_MENU_MODULE_DEFINITION,
  type ModuleDefinition,
  type PluginDefinition
} from '@open-pencil/core/plugins'
import {
  type DeclarativeCommandContributionV1,
  type DeclarativeCommandContributionV2,
  type DeclarativeExporterContributionV1,
  type DeclarativeExporterContributionV2,
  type PluginBackendProviderContributionV1,
  type PluginConnectorContractV1,
  type PluginManifestPayloadV1,
  type PluginManifestPayloadV2,
  type PluginObjectParameterSchemaV2,
  type PluginStorageProviderContributionV2
} from '@open-pencil/plugin-contracts'

const APP_BUNDLE_PUBLISHER = Object.freeze({
  id: 'open-pencil',
  name: 'OpenPencil',
  keyId: 'app-bundle-v1'
})

export type BundledPluginIdentity = Readonly<{ id: string; name: string; version: string }>

function bundledManifestHeader<SchemaVersion extends 1 | 2>(
  plugin: BundledPluginIdentity,
  schemaVersion: SchemaVersion
) {
  return {
    format: 'openpencil-plugin' as const,
    schemaVersion,
    plugin: { id: plugin.id, name: plugin.name, version: plugin.version },
    publisher: { ...APP_BUNDLE_PUBLISHER },
    engineRange: '*' as const,
    capabilities: [] as const
  }
}

function declarativeModule(definition: ModuleDefinition, adapterId: string) {
  return {
    moduleType: definition.moduleType,
    name: definition.name,
    description: definition.description,
    adapterId,
    configVersion: definition.configVersion,
    defaultSize: structuredClone(definition.defaultSize),
    defaultConfig: structuredClone(definition.defaultConfig),
    // Manifest v1 fields require a default value. The host editor owns this optional
    // Slide Menu mapping; omitting its portable field preserves legacy trigger children.
    fields: definition.fields
      .filter(
        (field) =>
          definition !== SLIDE_MENU_MODULE_DEFINITION ||
          field.path.length !== 1 ||
          field.path[0] !== 'contentChildName'
      )
      .map((field) => ({
        path: [...field.path],
        kind: field.kind,
        label: field.label,
        ...(field.min === undefined ? {} : { min: field.min }),
        ...(field.max === undefined ? {} : { max: field.max }),
        ...(field.step === undefined ? {} : { step: field.step }),
        ...(field.options === undefined ? {} : { options: [...field.options] })
      }))
  }
}

export function bundledModuleManifest(
  plugin: PluginDefinition,
  definition: ModuleDefinition,
  adapterId: string
): PluginManifestPayloadV1 {
  return {
    ...bundledManifestHeader(plugin, 1),
    contributions: { modules: [declarativeModule(definition, adapterId)] }
  }
}

export function bundledUtilityManifest(
  plugin: BundledPluginIdentity,
  contributions: Readonly<{
    commands?: readonly DeclarativeCommandContributionV1[]
    exporters?: readonly DeclarativeExporterContributionV1[]
  }>
): PluginManifestPayloadV1 {
  return {
    ...bundledManifestHeader(plugin, 1),
    contributions: {
      modules: [],
      ...(contributions.commands
        ? { commands: contributions.commands.map((value) => ({ ...value })) }
        : {}),
      ...(contributions.exporters
        ? { exporters: contributions.exporters.map((value) => ({ ...value })) }
        : {})
    }
  }
}

export function bundledUtilityManifestV2(
  plugin: BundledPluginIdentity,
  contributions: Readonly<{
    commands?: readonly DeclarativeCommandContributionV2[]
    exporters?: readonly DeclarativeExporterContributionV2[]
    connectors?: readonly PluginConnectorContractV1[]
    storageProviders?: readonly PluginStorageProviderContributionV2[]
    backendProviders?: readonly PluginBackendProviderContributionV1[]
  }>
): PluginManifestPayloadV2 {
  return {
    ...bundledManifestHeader(plugin, 2),
    contributions: {
      modules: [],
      ...(contributions.commands
        ? { commands: contributions.commands.map((value) => structuredClone(value)) }
        : {}),
      ...(contributions.exporters
        ? { exporters: contributions.exporters.map((value) => structuredClone(value)) }
        : {}),
      ...(contributions.connectors
        ? { connectors: contributions.connectors.map((value) => structuredClone(value)) }
        : {}),
      ...(contributions.storageProviders
        ? {
            storageProviders: contributions.storageProviders.map((value) => structuredClone(value))
          }
        : {}),
      ...(contributions.backendProviders
        ? {
            backendProviders: contributions.backendProviders.map((value) => structuredClone(value))
          }
        : {})
    }
  }
}

export const EMPTY_OBJECT_SCHEMA: PluginObjectParameterSchemaV2 = Object.freeze({
  type: 'object',
  properties: Object.freeze({}),
  additionalProperties: false,
  maxProperties: 0
})
