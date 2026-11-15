import type {
  PluginMCPToolAuthority,
  PluginMCPToolCallDescriptor,
  PluginMCPToolCallRequest
} from '@open-pencil/mcp/plugin-contract'
import {
  parsePluginObjectParameterValue,
  type DeclarativeCommandContributionV2,
  type DeclarativeExporterContributionV2
} from '@open-pencil/plugin-contracts'
import type { JSONObject, JSONValue } from '@open-pencil/scene-graph/primitives'
import { canonicalManifestValue } from '@open-pencil/scene-graph/signed-manifest'

import { isUnknownRecord } from '@/app/automation/bridge/target'
import { PLUGIN_MCP_LIMITS } from '@/app/plugins/mcp'
import type {
  AppPluginCommandContribution,
  AppPluginExporterContribution
} from '@/app/plugins/types'

const REQUEST_KEYS = new Set([
  'name',
  'pluginId',
  'expectedCatalogRevision',
  'expectedDescriptor',
  'args'
])

const EXPECTED_DESCRIPTOR_KEYS = new Set([
  'name',
  'title',
  'pluginId',
  'kind',
  'contributionId',
  'authority'
])

const EXPECTED_AUTHORITY_KEYS = new Set([
  'trustSource',
  'packageDigest',
  'pluginVersion',
  'publisherId',
  'publisherKeyId',
  'adapterId'
])

const MODULE_ARGUMENT_KEYS = new Set(['config', 'x', 'y', 'width', 'height', 'name', 'parent_id'])

const UNSAFE_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const PLUGIN_IDENTITY = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i

const STABLE_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

const SHA_256_BASE64URL = /^[A-Za-z0-9_-]{43}$/

const APP_BUNDLE_SHA_256 = /^app-bundle-sha256:[A-Za-z0-9_-]{43}$/

const MAX_JSON_DEPTH = 16

const MAX_JSON_VALUES = 4_096

const MAX_CATALOG_REVISION_LENGTH = 256

const MAX_PACKAGE_DIGEST_LENGTH = 128

const MAX_PLUGIN_VERSION_LENGTH = 64

interface PluginMCPRequestRecord {
  [key: string]: unknown
}

function exactRecord(
  value: unknown,
  label: string,
  allowedKeys: ReadonlySet<string>
): PluginMCPRequestRecord {
  if (!isUnknownRecord(value)) throw new TypeError(`${label} must be an object`)
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain object`)
  }
  const keys = Reflect.ownKeys(value)
  if (keys.some((key) => typeof key !== 'string')) {
    throw new TypeError(`${label} must not contain symbol fields`)
  }
  const normalized = Object.create(null) as PluginMCPRequestRecord
  for (const key of keys as string[]) {
    if (!allowedKeys.has(key)) throw new TypeError(`${label} contains unsupported field: ${key}`)
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(`${label}.${key} must be an enumerable data field`)
    }
    normalized[key] = descriptor.value
  }
  return Object.freeze(normalized)
}

function boundedString(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string') throw new TypeError(`${label} must be a string`)
  const normalized = value.normalize('NFC').trim()
  if (normalized.length === 0 || normalized.length > maximum) {
    throw new TypeError(`${label} must contain between 1 and ${maximum} characters`)
  }
  for (const character of normalized) {
    const point = character.codePointAt(0) ?? 0
    if (point <= 31 || point === 127) throw new TypeError(`${label} contains control characters`)
  }
  return normalized
}

function boundedNumber(value: unknown, label: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new TypeError(`${label} must be between ${minimum} and ${maximum}`)
  }
  return value
}

function jsonValue(value: unknown, state: { count: number }, depth = 0): JSONValue {
  state.count += 1
  if (state.count > MAX_JSON_VALUES) throw new TypeError('Plugin MCP config is too complex')
  if (depth > MAX_JSON_DEPTH) throw new TypeError('Plugin MCP config is too deeply nested')
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Plugin MCP config numbers must be finite')
    return value
  }
  if (Array.isArray(value)) return value.map((entry) => jsonValue(entry, state, depth + 1))
  if (!isUnknownRecord(value)) throw new TypeError('Plugin MCP config must contain JSON values')
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError('Plugin MCP config must contain plain objects')
  }
  const result: JSONObject = {}
  for (const [key, nested] of Object.entries(value)) {
    if (UNSAFE_JSON_KEYS.has(key))
      throw new TypeError(`Plugin MCP config contains unsafe key: ${key}`)
    result[key] = jsonValue(nested, state, depth + 1)
  }
  return result
}

function boundedConfig(value: unknown): JSONObject {
  const normalized = jsonValue(value, { count: 0 })
  if (!isUnknownRecord(normalized)) throw new TypeError('Plugin MCP config must be an object')
  const canonical = canonicalManifestValue(normalized) as JSONObject
  const bytes = new TextEncoder().encode(JSON.stringify(canonical)).byteLength
  if (bytes > PLUGIN_MCP_LIMITS.maxConfigBytes) {
    throw new TypeError(
      `Plugin MCP config exceeds the ${PLUGIN_MCP_LIMITS.maxConfigBytes} byte limit`
    )
  }
  return canonical
}

export function moduleArguments(value: unknown): Record<string, unknown> {
  const args = exactRecord(value ?? {}, 'Plugin MCP module arguments', MODULE_ARGUMENT_KEYS)
  return {
    ...(args.config === undefined ? {} : { config: boundedConfig(args.config) }),
    ...(args.x === undefined
      ? {}
      : {
          x: boundedNumber(
            args.x,
            'Plugin MCP x',
            -PLUGIN_MCP_LIMITS.maxCoordinate,
            PLUGIN_MCP_LIMITS.maxCoordinate
          )
        }),
    ...(args.y === undefined
      ? {}
      : {
          y: boundedNumber(
            args.y,
            'Plugin MCP y',
            -PLUGIN_MCP_LIMITS.maxCoordinate,
            PLUGIN_MCP_LIMITS.maxCoordinate
          )
        }),
    ...(args.width === undefined
      ? {}
      : {
          width: boundedNumber(args.width, 'Plugin MCP width', 1, PLUGIN_MCP_LIMITS.maxDimension)
        }),
    ...(args.height === undefined
      ? {}
      : {
          height: boundedNumber(args.height, 'Plugin MCP height', 1, PLUGIN_MCP_LIMITS.maxDimension)
        }),
    ...(args.name === undefined
      ? {}
      : {
          name: boundedString(args.name, 'Plugin MCP layer name', PLUGIN_MCP_LIMITS.maxNameLength)
        }),
    ...(args.parent_id === undefined
      ? {}
      : {
          parent_id: boundedString(
            args.parent_id,
            'Plugin MCP parent id',
            PLUGIN_MCP_LIMITS.maxParentIdLength
          )
        })
  }
}

function emptyArguments(value: unknown): void {
  exactRecord(value ?? {}, 'Plugin MCP tool arguments', new Set())
}

export function contributionArguments(
  contribution: AppPluginCommandContribution | AppPluginExporterContribution,
  value: unknown
): JSONObject {
  if (!isV2Contribution(contribution)) {
    emptyArguments(value)
    return {}
  }
  return parsePluginObjectParameterValue(
    value,
    contribution.parameters.schema,
    contribution.parameters.maxBytes,
    'Plugin MCP contribution arguments'
  )
}

function isV2Contribution(
  contribution: AppPluginCommandContribution | AppPluginExporterContribution
): contribution is DeclarativeCommandContributionV2 | DeclarativeExporterContributionV2 {
  return Object.hasOwn(contribution, 'parameters')
}

function pluginIdentity(value: unknown, label: string): string {
  const parsed = boundedString(value, label, 128)
  if (!PLUGIN_IDENTITY.test(parsed)) throw new TypeError(`${label} is not a valid identity`)
  return parsed
}

function expectedAuthority(value: unknown): PluginMCPToolAuthority {
  const candidate = exactRecord(
    value,
    'Plugin MCP expected descriptor authority',
    EXPECTED_AUTHORITY_KEYS
  )
  const trustSource = candidate.trustSource
  if (trustSource !== 'app-bundle' && trustSource !== 'publisher-signature') {
    throw new TypeError('Plugin MCP expected descriptor authority trustSource is not supported')
  }
  const packageDigest = boundedString(
    candidate.packageDigest,
    'Plugin MCP expected descriptor package digest',
    MAX_PACKAGE_DIGEST_LENGTH
  )
  const digestPattern = trustSource === 'app-bundle' ? APP_BUNDLE_SHA_256 : SHA_256_BASE64URL
  if (!digestPattern.test(packageDigest)) {
    throw new TypeError('Plugin MCP expected descriptor package digest does not match trustSource')
  }
  const pluginVersion = boundedString(
    candidate.pluginVersion,
    'Plugin MCP expected descriptor plugin version',
    MAX_PLUGIN_VERSION_LENGTH
  )
  const versionMatch = STABLE_SEMVER.exec(pluginVersion)
  if (!versionMatch || !versionMatch.slice(1).every((part) => Number.isSafeInteger(Number(part)))) {
    throw new TypeError('Plugin MCP expected descriptor plugin version must be stable semver')
  }
  return Object.freeze({
    trustSource,
    packageDigest,
    pluginVersion,
    publisherId: pluginIdentity(
      candidate.publisherId,
      'Plugin MCP expected descriptor publisher id'
    ),
    publisherKeyId: pluginIdentity(
      candidate.publisherKeyId,
      'Plugin MCP expected descriptor publisher key id'
    ),
    adapterId: pluginIdentity(candidate.adapterId, 'Plugin MCP expected descriptor adapter id')
  })
}

function expectedCallDescriptor(value: unknown): PluginMCPToolCallDescriptor {
  const candidate = exactRecord(value, 'Plugin MCP expected descriptor', EXPECTED_DESCRIPTOR_KEYS)
  for (const required of ['name', 'pluginId', 'kind', 'contributionId', 'authority']) {
    if (!Object.hasOwn(candidate, required)) {
      throw new TypeError(`Plugin MCP expected descriptor.${required} is required`)
    }
  }
  const kind = candidate.kind
  if (kind !== 'module' && kind !== 'command' && kind !== 'exporter' && kind !== 'connector') {
    throw new TypeError('Plugin MCP expected descriptor kind is not supported')
  }
  return Object.freeze({
    name: boundedString(
      candidate.name,
      'Plugin MCP expected descriptor tool name',
      PLUGIN_MCP_LIMITS.maxToolNameLength
    ),
    ...(candidate.title === undefined
      ? {}
      : {
          title: boundedString(
            candidate.title,
            'Plugin MCP expected descriptor title',
            PLUGIN_MCP_LIMITS.maxTitleLength
          )
        }),
    pluginId: pluginIdentity(candidate.pluginId, 'Plugin MCP expected descriptor plugin id'),
    kind,
    contributionId: pluginIdentity(
      candidate.contributionId,
      'Plugin MCP expected descriptor contribution id'
    ),
    authority: expectedAuthority(candidate.authority)
  })
}

export type ParsedPluginMCPRequest = Readonly<
  Omit<PluginMCPToolCallRequest, 'expectedCatalogRevision' | 'expectedDescriptor'> & {
    expectedCatalogRevision?: string
    expectedDescriptor?: PluginMCPToolCallDescriptor
  }
>

export function request(value: unknown, requireExpectedAuthority: boolean): ParsedPluginMCPRequest {
  const candidate = exactRecord(value, 'Plugin MCP request', REQUEST_KEYS)
  const name = boundedString(
    candidate.name,
    'Plugin MCP tool name',
    PLUGIN_MCP_LIMITS.maxToolNameLength
  )
  const pluginId = pluginIdentity(candidate.pluginId, 'Plugin MCP plugin id')
  const hasRevision = candidate.expectedCatalogRevision !== undefined
  const hasDescriptor = candidate.expectedDescriptor !== undefined
  if (hasRevision !== hasDescriptor || (requireExpectedAuthority && !hasRevision)) {
    throw new TypeError(
      'Plugin MCP request must include expectedCatalogRevision and expectedDescriptor'
    )
  }
  const expectedCatalogRevision = hasRevision
    ? boundedString(
        candidate.expectedCatalogRevision,
        'Plugin MCP expected catalog revision',
        MAX_CATALOG_REVISION_LENGTH
      )
    : undefined
  const descriptor = hasDescriptor
    ? expectedCallDescriptor(candidate.expectedDescriptor)
    : undefined
  if (descriptor && (descriptor.name !== name || descriptor.pluginId !== pluginId)) {
    throw new TypeError('Plugin MCP expected descriptor does not match the requested tool identity')
  }
  return Object.freeze({
    name,
    pluginId,
    ...(expectedCatalogRevision === undefined
      ? {}
      : { expectedCatalogRevision, expectedDescriptor: descriptor }),
    args: candidate.args === undefined ? {} : candidate.args
  })
}
