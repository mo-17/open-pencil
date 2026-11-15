import type { JSONObject } from '@open-pencil/scene-graph/primitives'
import {
  canonicalManifestValue,
  normalizeStableEngineRange,
  parseBoundedManifestArray as array,
  parseExactManifestRecord as record,
  parseSignedManifestIntegrity,
  parseStableSemver
} from '@open-pencil/scene-graph/signed-manifest'

import { type PluginBackendProviderContributionV1 } from './backend/contract'
import { type PluginConnectorContractV1 } from './connector-contract'
import {
  type PLUGIN_STORAGE_PROVIDER_CAPABILITIES,
  parsedContributions,
  commandContribution,
  exporterContribution,
  commandContributionV2,
  exporterContributionV2
} from './manifest/contributions'
import { identity, text, PLUGIN_MANIFEST_LIMITS } from './manifest/value'
import { type PluginContributionDataContractV2 } from './parameter-schema'
export { PLUGIN_MANIFEST_LIMITS } from './manifest/value'
export { PLUGIN_STORAGE_PROVIDER_CAPABILITIES } from './manifest/contributions'

export {
  PLUGIN_PARAMETER_SCHEMA_LIMITS,
  PLUGIN_PARAMETER_VALUE_LIMITS,
  parsePluginObjectParameterSchema,
  parsePluginObjectParameterValue,
  parsePluginParameterSchema,
  parsePluginParameterValue,
  type ParsePluginParameterSchemaOptions,
  type PluginArrayParameterSchemaV2,
  type PluginBooleanParameterSchemaV2,
  type PluginContributionDataContractV2,
  type PluginNumberParameterSchemaV2,
  type PluginObjectParameterSchemaV2,
  type PluginParameterSchemaPrimitive,
  type PluginParameterSchemaType,
  type PluginParameterSchemaV2,
  type PluginParameterValue,
  type PluginParameterValuePrimitive,
  type PluginStringParameterSchemaV2
} from './parameter-schema'

export const PLUGIN_MANIFEST_FORMAT = 'openpencil-plugin' as const

export const PLUGIN_MANIFEST_SCHEMA_VERSION = 1 as const

export const PLUGIN_MANIFEST_SCHEMA_VERSION_V2 = 2 as const

export const PLUGIN_MANIFEST_LATEST_SCHEMA_VERSION = PLUGIN_MANIFEST_SCHEMA_VERSION_V2

export type ModulePropertyFieldKind = 'number' | 'boolean' | 'select' | 'json' | 'text' | 'color'

export interface PluginManifestPublisherV1 {
  id: string
  name: string
  keyId: string
}

export interface DeclarativeModuleFieldV1 {
  path: readonly (string | number)[]
  kind: ModulePropertyFieldKind
  label: string
  min?: number
  max?: number
  step?: number
  options?: readonly string[]
}

export interface DeclarativeModuleContributionV1 {
  moduleType: string
  name: string
  description: string
  adapterId: string
  configVersion: number
  defaultSize: { width: number; height: number }
  defaultConfig: JSONObject
  fields: readonly DeclarativeModuleFieldV1[]
}

export interface DeclarativeCommandContributionV1 {
  commandId: string
  name: string
  description: string
  adapterId: string
}

export interface DeclarativeExporterContributionV1 {
  exporterId: string
  name: string
  description: string
  adapterId: string
  fileExtension: string
}

export interface PluginManifestPayloadV1 {
  format: typeof PLUGIN_MANIFEST_FORMAT
  schemaVersion: typeof PLUGIN_MANIFEST_SCHEMA_VERSION
  plugin: { id: string; name: string; version: string }
  publisher: PluginManifestPublisherV1
  engineRange: string
  capabilities: readonly []
  contributions: {
    modules: readonly DeclarativeModuleContributionV1[]
    commands?: readonly DeclarativeCommandContributionV1[]
    exporters?: readonly DeclarativeExporterContributionV1[]
  }
}

export interface PluginManifestSignatureV1 {
  algorithm: 'Ed25519'
  keyId: string
  value: string
}

export interface PluginManifestIntegrityV1 {
  algorithm: 'SHA-256'
  digest: string
  signature: PluginManifestSignatureV1
}

export interface PluginManifestV1 extends PluginManifestPayloadV1 {
  integrity: PluginManifestIntegrityV1
}

export type PluginHostPermissionV2 =
  | 'document.read'
  | 'document.selection.read'
  | 'document.variables.read'
  | 'file.save'

export interface DeclarativeCommandContributionV2 {
  commandId: string
  name: string
  description: string
  adapterId: string
  parameters: PluginContributionDataContractV2
  result: PluginContributionDataContractV2
  permissions: readonly PluginHostPermissionV2[]
}

export interface PluginExporterOutputV2 {
  extension: string
  mimeType: string
}

export interface DeclarativeExporterContributionV2 {
  exporterId: string
  name: string
  description: string
  adapterId: string
  parameters: PluginContributionDataContractV2
  result: PluginContributionDataContractV2
  permissions: readonly PluginHostPermissionV2[]
  outputs: readonly PluginExporterOutputV2[]
}

export type PluginStorageProviderCapabilityV2 =
  (typeof PLUGIN_STORAGE_PROVIDER_CAPABILITIES)[number]

/** Declarative binding to an app-owned storage adapter; never executable publisher code. */
export interface PluginStorageProviderContributionV2 {
  providerId: string
  name: string
  description: string
  adapterId: string
  configVersion: number
  capabilities: readonly PluginStorageProviderCapabilityV2[]
}

export interface PluginManifestPayloadV2 extends Omit<
  PluginManifestPayloadV1,
  'schemaVersion' | 'contributions'
> {
  schemaVersion: typeof PLUGIN_MANIFEST_SCHEMA_VERSION_V2
  contributions: {
    modules: readonly DeclarativeModuleContributionV1[]
    commands?: readonly DeclarativeCommandContributionV2[]
    exporters?: readonly DeclarativeExporterContributionV2[]
    connectors?: readonly PluginConnectorContractV1[]
    storageProviders?: readonly PluginStorageProviderContributionV2[]
    backendProviders?: readonly PluginBackendProviderContributionV1[]
  }
}

export interface PluginManifestV2 extends PluginManifestPayloadV2 {
  integrity: PluginManifestIntegrityV1
}

export type PluginManifestPayload = PluginManifestPayloadV1 | PluginManifestPayloadV2

export type PluginManifest = PluginManifestV1 | PluginManifestV2

export type PluginManifestValidationResult =
  | { ok: true; value: PluginManifestV1 }
  | { ok: false; reason: string }

export type VersionedPluginManifestValidationResult =
  | { ok: true; value: PluginManifest }
  | { ok: false; reason: string }

const PAYLOAD_KEYS = new Set([
  'format',
  'schemaVersion',
  'plugin',
  'publisher',
  'engineRange',
  'capabilities',
  'contributions'
])

const MANIFEST_KEYS = new Set([...PAYLOAD_KEYS, 'integrity'])

const PLUGIN_KEYS = new Set(['id', 'name', 'version'])

const PUBLISHER_KEYS = new Set(['id', 'name', 'keyId'])

function publisher(value: unknown): PluginManifestPublisherV1 {
  const source = record(value, 'manifest.publisher', PUBLISHER_KEYS)
  return {
    id: identity(source.id, 'manifest.publisher.id'),
    name: text(source.name, 'manifest.publisher.name', PLUGIN_MANIFEST_LIMITS.maxNameLength),
    keyId: identity(source.keyId, 'manifest.publisher.keyId')
  }
}

function pluginIdentity(value: unknown): { id: string; name: string; version: string } {
  const source = record(value, 'manifest.plugin', PLUGIN_KEYS)
  return {
    id: identity(source.id, 'manifest.plugin.id'),
    name: text(source.name, 'manifest.plugin.name', PLUGIN_MANIFEST_LIMITS.maxNameLength),
    version: parseStableSemver(source.version, 'manifest.plugin.version')
  }
}

function emptyCapabilities(value: unknown, schemaVersion: 1 | 2): readonly [] {
  const capabilities = array(value, 'manifest.capabilities', 0)
  if (capabilities.length !== 0) {
    throw new TypeError(`manifest.capabilities must be empty for schema version ${schemaVersion}`)
  }
  return []
}

function payloadIdentity<TSchemaVersion extends 1 | 2>(
  source: Record<string, unknown>,
  schemaVersion: TSchemaVersion
) {
  if (source.format !== PLUGIN_MANIFEST_FORMAT) {
    throw new TypeError('manifest.format is not a supported plugin manifest format')
  }
  if (source.schemaVersion !== schemaVersion) {
    throw new TypeError('manifest.schemaVersion is not supported')
  }
  emptyCapabilities(source.capabilities, schemaVersion)
  return {
    format: PLUGIN_MANIFEST_FORMAT,
    schemaVersion,
    plugin: pluginIdentity(source.plugin),
    publisher: publisher(source.publisher),
    engineRange: normalizeStableEngineRange(source.engineRange, 'manifest.engineRange', {
      maxLength: PLUGIN_MANIFEST_LIMITS.maxEngineRangeLength
    }),
    capabilities: [] as readonly []
  }
}

function parsePayloadRecord(source: Record<string, unknown>): PluginManifestPayloadV1 {
  return {
    ...payloadIdentity(source, PLUGIN_MANIFEST_SCHEMA_VERSION),
    contributions: parsedContributions(
      source.contributions,
      commandContribution,
      exporterContribution,
      (command) => command.commandId,
      (exporter) => exporter.exporterId
    )
  }
}

function parsePayloadRecordV2(source: Record<string, unknown>): PluginManifestPayloadV2 {
  const header = payloadIdentity(source, PLUGIN_MANIFEST_SCHEMA_VERSION_V2)
  return {
    ...header,
    contributions: parsedContributions(
      source.contributions,
      commandContributionV2,
      exporterContributionV2,
      (command) => command.commandId,
      (exporter) => exporter.exporterId,
      header.plugin.id
    )
  }
}

function parseVersionedPayloadRecord(source: Record<string, unknown>): PluginManifestPayload {
  if (source.schemaVersion === PLUGIN_MANIFEST_SCHEMA_VERSION) return parsePayloadRecord(source)
  if (source.schemaVersion === PLUGIN_MANIFEST_SCHEMA_VERSION_V2)
    return parsePayloadRecordV2(source)
  throw new TypeError('manifest.schemaVersion is not supported')
}

function assertManifestSize(value: unknown): void {
  const size = new TextEncoder().encode(JSON.stringify(canonicalManifestValue(value))).byteLength
  if (size > PLUGIN_MANIFEST_LIMITS.maxJsonBytes) {
    throw new TypeError(`manifest may not exceed ${PLUGIN_MANIFEST_LIMITS.maxJsonBytes} bytes`)
  }
}

function integrity(value: unknown, publisherKeyId: string): PluginManifestIntegrityV1 {
  return parseSignedManifestIntegrity(value, 'manifest.integrity', publisherKeyId)
}

export function parsePluginManifestPayload(value: unknown): PluginManifestPayloadV1 {
  const payload = parsePayloadRecord(record(value, 'manifest', PAYLOAD_KEYS))
  assertManifestSize(payload)
  return payload
}

export function parsePluginManifest(value: unknown): PluginManifestV1 {
  const source = record(value, 'manifest', MANIFEST_KEYS)
  const payloadSource = { ...source }
  Reflect.deleteProperty(payloadSource, 'integrity')
  const payload = parsePayloadRecord(payloadSource)
  const manifest = { ...payload, integrity: integrity(source.integrity, payload.publisher.keyId) }
  assertManifestSize(manifest)
  return manifest
}

export function parseVersionedPluginManifestPayload(value: unknown): PluginManifestPayload {
  const payload = parseVersionedPayloadRecord(record(value, 'manifest', PAYLOAD_KEYS))
  assertManifestSize(payload)
  return payload
}

export function parseVersionedPluginManifest(value: unknown): PluginManifest {
  const source = record(value, 'manifest', MANIFEST_KEYS)
  const payloadSource = { ...source }
  Reflect.deleteProperty(payloadSource, 'integrity')
  const payload = parseVersionedPayloadRecord(payloadSource)
  const manifest = { ...payload, integrity: integrity(source.integrity, payload.publisher.keyId) }
  assertManifestSize(manifest)
  return manifest
}

export function validatePluginManifest(value: unknown): PluginManifestValidationResult {
  try {
    return { ok: true, value: parsePluginManifest(value) }
  } catch (error) {
    if (error instanceof TypeError) return { ok: false, reason: error.message }
    throw error
  }
}

export function validateVersionedPluginManifest(
  value: unknown
): VersionedPluginManifestValidationResult {
  try {
    return { ok: true, value: parseVersionedPluginManifest(value) }
  } catch (error) {
    if (error instanceof TypeError) return { ok: false, reason: error.message }
    throw error
  }
}

export function serializePluginManifest(value: unknown): string {
  return `${JSON.stringify(canonicalManifestValue(parsePluginManifest(value)), null, 2)}\n`
}

export function serializeVersionedPluginManifest(value: unknown): string {
  return `${JSON.stringify(canonicalManifestValue(parseVersionedPluginManifest(value)), null, 2)}\n`
}
