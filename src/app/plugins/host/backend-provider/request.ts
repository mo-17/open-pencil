import { parseBackendProviderDescriptor } from '@open-pencil/compiler/backend'
import {
  BACKEND_LIMITS,
  containsBackendSecretLikeMaterial,
  parseBackendApplicationSpecV1
} from '@open-pencil/lowcode/backend'
import { parsePluginBackendProviderContribution } from '@open-pencil/plugin-contracts'
import { validateModuleIdentity } from '@open-pencil/scene-graph/module'
import {
  parseBoundedManifestArray,
  parseExactManifestRecord,
  parseSha256Base64URL,
  parseStableSemver
} from '@open-pencil/scene-graph/signed-manifest'

import type { JSONTraversalState } from '@/app/plugins/json-data'
import {
  parseAppPluginMarketplaceAuthority,
  type AppPluginMarketplaceAuthority
} from '@/app/plugins/types'

import {
  AppBackendProviderBuildError,
  type AppBackendProviderPackageAuthority,
  type AppBackendProviderMCPPolicy,
  type AppBackendProviderDescriptor,
  type AppBackendProviderBuildRequest,
  APP_BACKEND_PROVIDER_REQUEST_FORMAT,
  type AppBackendProviderDocumentGraph,
  APP_BACKEND_PROVIDER_DOCUMENT_PLUGIN_ID,
  APP_BACKEND_PROVIDER_DOCUMENT_KEY
} from './contracts'
import { APP_BACKEND_PROVIDER_MCP_OPERATIONS } from './mcp/contract'

type BackendProviderDataCloneState = JSONTraversalState

interface MutableBackendProviderDataRecord {
  [key: string]: unknown
}

const APP_BACKEND_PROVIDER_DESCRIPTOR_KEYS = new Set([
  'descriptorVersion',
  'packageAuthority',
  'pluginId',
  'contributionId',
  'providerId',
  'adapterId',
  'adapterVersion',
  'contractVersion',
  'supportedModelVersions',
  'capabilities',
  'configuration',
  'outputKinds',
  'permissions',
  'mcp'
])

const APP_BACKEND_PROVIDER_PACKAGE_AUTHORITY_KEYS = new Set([
  'trustSource',
  'publisherId',
  'publisherKeyId',
  'packageDigest',
  'pluginVersion',
  'pinnedDigest',
  'marketplaceAuthority'
])

const APP_BACKEND_PROVIDER_MARKETPLACE_AUTHORITY_KEYS = new Set([
  'sourceId',
  'trustDomainId',
  'sourceGeneration',
  'rootKeySpkiSha256'
])

const APP_BACKEND_PROVIDER_MCP_KEYS = new Set(['operations', 'credentials', 'sideEffects'])

const APP_BACKEND_PROVIDER_PACKAGE_DIGEST_PREFIXES = ['sha256:', 'app-bundle-sha256:'] as const

function invalidBackendProviderData(path: string): never {
  throw new TypeError(`${path} must contain only bounded plain data`)
}

function invalidBuildRequest(message: string): never {
  throw new AppBackendProviderBuildError('request-invalid', message)
}

function backendProviderDataField(value: object, key: string, path: string): unknown {
  const field = Object.getOwnPropertyDescriptor(value, key)
  if (!field?.enumerable || !Object.hasOwn(field, 'value')) {
    return invalidBackendProviderData(path)
  }
  return field.value
}

function cloneAndFreezeBackendProviderArray(
  value: readonly unknown[],
  path: string,
  state: BackendProviderDataCloneState
): readonly unknown[] {
  if (Object.getPrototypeOf(value) !== Array.prototype || value.length > 1_024) {
    return invalidBackendProviderData(path)
  }
  if (Reflect.ownKeys(value).length !== value.length + 1) {
    return invalidBackendProviderData(path)
  }
  const clone: unknown[] = []
  for (let index = 0; index < value.length; index += 1) {
    const itemPath = `${path}[${index}]`
    clone.push(
      cloneAndFreezeBackendProviderData(
        backendProviderDataField(value, String(index), itemPath),
        itemPath,
        state
      )
    )
  }
  return Object.freeze(clone)
}

function cloneAndFreezeBackendProviderRecord(
  value: object,
  path: string,
  state: BackendProviderDataCloneState
): Readonly<MutableBackendProviderDataRecord> {
  const prototype = Object.getPrototypeOf(value)
  const keys = Reflect.ownKeys(value)
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.length > 1_024 ||
    keys.some((key) => typeof key !== 'string')
  ) {
    return invalidBackendProviderData(path)
  }
  const clone = Object.create(null) as MutableBackendProviderDataRecord
  for (const key of keys as string[]) {
    const fieldPath = `${path}.${key}`
    clone[key] = cloneAndFreezeBackendProviderData(
      backendProviderDataField(value, key, fieldPath),
      fieldPath,
      state
    )
  }
  return Object.freeze(clone)
}

/** Clone through own data descriptors only, then recursively freeze the detached snapshot. */
export function cloneAndFreezeBackendProviderData<T>(
  value: T,
  path = '$',
  state: BackendProviderDataCloneState = { nodes: 0, ancestors: new WeakSet() }
): T {
  state.nodes += 1
  if (state.nodes > 4_096) return invalidBackendProviderData(path)
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : invalidBackendProviderData(path)
  }
  if (typeof value !== 'object' || state.ancestors.has(value)) {
    return invalidBackendProviderData(path)
  }

  state.ancestors.add(value)
  try {
    return (
      Array.isArray(value)
        ? cloneAndFreezeBackendProviderArray(value, path, state)
        : cloneAndFreezeBackendProviderRecord(value, path, state)
    ) as T
  } finally {
    state.ancestors.delete(value)
  }
}

export function containsSecretLikeBackendProviderData(value: unknown): boolean {
  if (typeof value === 'string') return containsBackendSecretLikeMaterial(value)
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) {
    return value.some((entry) => containsSecretLikeBackendProviderData(entry))
  }
  return Object.entries(value).some(
    ([key, entry]) =>
      containsBackendSecretLikeMaterial(key) || containsSecretLikeBackendProviderData(entry)
  )
}

function appBackendProviderAuthorityIdentity(value: unknown, path: string): string {
  const reason = validateModuleIdentity(value, path)
  if (reason) throw new TypeError(reason)
  return value as string
}

function appBackendProviderPackageDigest(value: unknown, path: string): string {
  if (typeof value !== 'string') throw new TypeError(`${path} must be a package digest`)
  const prefix = APP_BACKEND_PROVIDER_PACKAGE_DIGEST_PREFIXES.find((candidate) =>
    value.startsWith(candidate)
  )
  if (!prefix) throw new TypeError(`${path} must be a package digest`)
  parseSha256Base64URL(value.slice(prefix.length), path)
  return value
}

function appBackendProviderMarketplaceAuthority(
  value: unknown
): AppPluginMarketplaceAuthority | null {
  if (value === null) return null
  const source = parseExactManifestRecord(
    value,
    '$.selection.packageAuthority.marketplaceAuthority',
    APP_BACKEND_PROVIDER_MARKETPLACE_AUTHORITY_KEYS
  )
  return parseAppPluginMarketplaceAuthority({
    sourceId: source.sourceId,
    trustDomainId: source.trustDomainId,
    sourceGeneration: source.sourceGeneration,
    rootKeySpkiSha256: source.rootKeySpkiSha256
  })
}

function appBackendProviderPackageAuthority(value: unknown): AppBackendProviderPackageAuthority {
  const source = parseExactManifestRecord(
    value,
    '$.selection.packageAuthority',
    APP_BACKEND_PROVIDER_PACKAGE_AUTHORITY_KEYS
  )
  if (source.trustSource !== 'app-bundle' && source.trustSource !== 'publisher-signature') {
    throw new TypeError('Backend Provider package trust source is invalid')
  }
  return Object.freeze({
    trustSource: source.trustSource,
    publisherId: appBackendProviderAuthorityIdentity(
      source.publisherId,
      '$.selection.packageAuthority.publisherId'
    ),
    publisherKeyId: appBackendProviderAuthorityIdentity(
      source.publisherKeyId,
      '$.selection.packageAuthority.publisherKeyId'
    ),
    packageDigest: appBackendProviderPackageDigest(
      source.packageDigest,
      '$.selection.packageAuthority.packageDigest'
    ),
    pluginVersion: parseStableSemver(
      source.pluginVersion,
      '$.selection.packageAuthority.pluginVersion'
    ),
    pinnedDigest:
      source.pinnedDigest === null
        ? null
        : appBackendProviderPackageDigest(
            source.pinnedDigest,
            '$.selection.packageAuthority.pinnedDigest'
          ),
    marketplaceAuthority: appBackendProviderMarketplaceAuthority(source.marketplaceAuthority)
  })
}

function appBackendProviderMCPPolicy(value: unknown): AppBackendProviderMCPPolicy {
  const source = parseExactManifestRecord(value, '$.selection.mcp', APP_BACKEND_PROVIDER_MCP_KEYS)
  const operations = parseBoundedManifestArray(source.operations, '$.selection.mcp.operations', 2)
  if (
    operations.length !== APP_BACKEND_PROVIDER_MCP_OPERATIONS.length ||
    operations.some(
      (operation, index) => operation !== APP_BACKEND_PROVIDER_MCP_OPERATIONS[index]
    ) ||
    source.credentials !== 'forbidden' ||
    source.sideEffects !== 'none'
  ) {
    throw new TypeError('Backend Provider MCP policy is invalid')
  }
  return Object.freeze({
    operations: APP_BACKEND_PROVIDER_MCP_OPERATIONS,
    credentials: 'forbidden',
    sideEffects: 'none'
  })
}

function appBackendProviderDescriptor(value: unknown): AppBackendProviderDescriptor {
  if (containsSecretLikeBackendProviderData(value)) {
    throw new TypeError('Backend Provider selection contains forbidden material')
  }
  const source = parseExactManifestRecord(
    value,
    '$.selection',
    APP_BACKEND_PROVIDER_DESCRIPTOR_KEYS
  )
  if (source.descriptorVersion !== 1) {
    throw new TypeError('Backend Provider descriptor version is invalid')
  }
  const compilerDescriptor = parseBackendProviderDescriptor({
    pluginId: source.pluginId,
    contributionId: source.contributionId,
    providerId: source.providerId,
    adapterId: source.adapterId,
    adapterVersion: source.adapterVersion,
    contractVersion: source.contractVersion,
    supportedModelVersions: source.supportedModelVersions,
    capabilities: source.capabilities,
    outputs: source.outputKinds
  })
  if (!compilerDescriptor.ok) throw new TypeError('Backend Provider descriptor is invalid')
  const contribution = parsePluginBackendProviderContribution(
    {
      providerId: source.providerId,
      contributionId: source.contributionId,
      name: 'Backend Provider',
      description: 'Host-validated Backend Provider selection.',
      adapterId: source.adapterId,
      contractVersion: source.contractVersion,
      supportedModelVersions: source.supportedModelVersions,
      capabilities: source.capabilities,
      configuration: source.configuration,
      outputKinds: source.outputKinds,
      permissions: source.permissions
    },
    '$.selection'
  )
  return cloneAndFreezeBackendProviderData({
    descriptorVersion: 1,
    packageAuthority: appBackendProviderPackageAuthority(source.packageAuthority),
    pluginId: compilerDescriptor.value.pluginId,
    contributionId: contribution.contributionId,
    providerId: contribution.providerId,
    adapterId: contribution.adapterId,
    adapterVersion: compilerDescriptor.value.adapterVersion,
    contractVersion: contribution.contractVersion,
    supportedModelVersions: contribution.supportedModelVersions,
    capabilities: contribution.capabilities,
    configuration: contribution.configuration,
    outputKinds: contribution.outputKinds,
    permissions: contribution.permissions,
    mcp: appBackendProviderMCPPolicy(source.mcp)
  })
}

function backendProviderBuildRequestRecord(value: unknown): Readonly<{
  format: unknown
  selection: unknown
  application: unknown
}> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return invalidBuildRequest('Backend Provider request must be a plain object.')
  }
  const keys = Reflect.ownKeys(value)
  if (
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) ||
    keys.length !== 3 ||
    keys.some(
      (key) =>
        typeof key !== 'string' ||
        (key !== 'format' && key !== 'selection' && key !== 'application')
    )
  ) {
    return invalidBuildRequest(
      'Backend Provider request must contain exactly format, selection, and application.'
    )
  }
  for (const key of ['format', 'selection', 'application'] as const) {
    if (!keys.includes(key)) {
      return invalidBuildRequest(
        'Backend Provider request must contain exactly format, selection, and application.'
      )
    }
  }
  return Object.freeze({
    format: backendProviderDataField(value, 'format', '$.format'),
    selection: backendProviderDataField(value, 'selection', '$.selection'),
    application: backendProviderDataField(value, 'application', '$.application')
  })
}

export function parseAppBackendProviderBuildRequest(
  value: unknown
): AppBackendProviderBuildRequest {
  let source: ReturnType<typeof backendProviderBuildRequestRecord>
  try {
    source = backendProviderBuildRequestRecord(value)
  } catch (cause) {
    if (cause instanceof AppBackendProviderBuildError) throw cause
    return invalidBuildRequest('Backend Provider request must contain only data properties.')
  }
  if (source.format !== APP_BACKEND_PROVIDER_REQUEST_FORMAT) {
    return invalidBuildRequest('Backend Provider request format is not supported.')
  }
  let selection: AppBackendProviderDescriptor
  try {
    const detachedSelection = cloneAndFreezeBackendProviderData(source.selection, '$.selection')
    selection = appBackendProviderDescriptor(detachedSelection)
  } catch {
    return invalidBuildRequest('Backend Provider selection is invalid.')
  }
  const application = parseBackendApplicationSpecV1(source.application)
  if (!application.ok) {
    throw new AppBackendProviderBuildError(
      'request-invalid',
      `Backend application is invalid: ${application.diagnostics
        .map((entry) => entry.code)
        .join(', ')}.`,
      application.diagnostics
    )
  }
  return Object.freeze({
    format: APP_BACKEND_PROVIDER_REQUEST_FORMAT,
    selection,
    application: application.value
  })
}

export function appBackendProviderDocumentValue(value: unknown): string {
  const request = parseAppBackendProviderBuildRequest(value)
  const serialized = JSON.stringify(request)
  if (
    new TextEncoder().encode(serialized).byteLength >
    BACKEND_LIMITS.maxCanonicalBytes + 256 * 1024
  ) {
    return invalidBuildRequest('Backend Provider document request is too large.')
  }
  return serialized
}

export function readAppBackendProviderDocumentRequest(
  graph: AppBackendProviderDocumentGraph
): AppBackendProviderBuildRequest | null {
  const root = graph.getNode(graph.rootId)
  const matches = (root?.pluginData ?? []).filter(
    (entry) =>
      entry.pluginId === APP_BACKEND_PROVIDER_DOCUMENT_PLUGIN_ID &&
      entry.key === APP_BACKEND_PROVIDER_DOCUMENT_KEY
  )
  if (matches.length === 0) return null
  if (matches.length !== 1) {
    return invalidBuildRequest('Backend Provider document request must be declared exactly once.')
  }
  const serialized = matches[0].value
  if (
    new TextEncoder().encode(serialized).byteLength >
    BACKEND_LIMITS.maxCanonicalBytes + 256 * 1024
  ) {
    return invalidBuildRequest('Backend Provider document request is too large.')
  }
  let value: unknown
  try {
    value = JSON.parse(serialized)
  } catch {
    return invalidBuildRequest('Backend Provider document request is not valid JSON.')
  }
  return parseAppBackendProviderBuildRequest(value)
}
