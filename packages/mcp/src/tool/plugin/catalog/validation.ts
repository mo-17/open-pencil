import { createHash } from 'node:crypto'

import {
  PLUGIN_MCP_CATALOG_LIMITS,
  type PluginMCPCatalogSnapshot,
  type PluginMCPToolAuthority,
  type PluginMCPToolDescriptor,
  type PluginMCPToolKind
} from '#mcp/tool/plugin/contract'
import { parsePluginMCPInputSchema, parsePluginMCPOutputSchema } from '#mcp/tool/plugin/schema'

interface CatalogRecord {
  [key: string]: unknown
}

const DESCRIPTOR_REQUIRED_KEYS = Object.freeze([
  'name',
  'description',
  'inputSchema',
  'pluginId',
  'kind',
  'contributionId',
  'authority'
])

const DESCRIPTOR_OPTIONAL_KEYS = Object.freeze(['title', 'outputSchema'])

const AUTHORITY_KEYS = Object.freeze([
  'trustSource',
  'packageDigest',
  'pluginVersion',
  'publisherId',
  'publisherKeyId',
  'adapterId'
])

const PLUGIN_TOOL_NAME = /^plugin__[a-z0-9_]+__(add|run|export|query)_[a-z0-9_]+_([a-f0-9]{64})$/

const IDENTITY = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i

const STABLE_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

const SHA_256_BASE64URL = /^[A-Za-z0-9_-]{43}$/

const APP_BUNDLE_SHA_256 = /^app-bundle-sha256:[A-Za-z0-9_-]{43}$/

function JSONBytes(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

export function record(value: unknown, path: string): CatalogRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${path} must be an object`)
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${path} must be a plain object`)
  }
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') {
      throw new TypeError(`${path} must not contain symbol properties`)
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor?.enumerable || !('value' in descriptor)) {
      throw new TypeError(`${path}.${key} must be an enumerable data property`)
    }
  }
  return value as CatalogRecord
}

function boundedArray(value: unknown, path: string, maximumLength: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximumLength) {
    throw new TypeError(`${path} must be an array with at most ${maximumLength} entries`)
  }
  const keys = Reflect.ownKeys(value)
  if (
    keys.length !== value.length + 1 ||
    keys.some((key) => typeof key !== 'string' || (key !== 'length' && !/^(0|[1-9]\d*)$/.test(key)))
  ) {
    throw new TypeError(`${path} must be a dense array without custom properties`)
  }
  return Object.freeze(
    Array.from({ length: value.length }, (_, index) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (!descriptor?.enumerable || !('value' in descriptor)) {
        throw new TypeError(`${path}[${index}] must be an enumerable data property`)
      }
      return descriptor.value
    })
  )
}

function exactRecord(
  value: unknown,
  path: string,
  requiredKeys: readonly string[],
  optionalKeys: readonly string[] = []
): CatalogRecord {
  const source = record(value, path)
  const allowed = new Set([...requiredKeys, ...optionalKeys])
  for (const key of Object.keys(source)) {
    if (!allowed.has(key)) throw new TypeError(`${path}.${key} is not supported`)
  }
  for (const key of requiredKeys) {
    if (!Object.hasOwn(source, key)) throw new TypeError(`${path}.${key} is required`)
  }
  return source
}

function boundedString(value: unknown, path: string, maximumLength: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximumLength) {
    throw new TypeError(`${path} must be a non-empty string of at most ${maximumLength} characters`)
  }
  let hasControlCharacter = false
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code <= 31 || code === 127) {
      hasControlCharacter = true
      break
    }
  }
  if (value.trim() !== value || hasControlCharacter) {
    throw new TypeError(`${path} must not contain surrounding whitespace or control characters`)
  }
  return value
}

function identity(value: unknown, path: string): string {
  const parsed = boundedString(value, path, PLUGIN_MCP_CATALOG_LIMITS.maxIdentityLength)
  if (!IDENTITY.test(parsed)) throw new TypeError(`${path} is not a valid identity`)
  return parsed
}

function parseAuthority(value: unknown, path: string): PluginMCPToolAuthority {
  const source = exactRecord(value, path, AUTHORITY_KEYS)
  const trustSource = source.trustSource
  if (trustSource !== 'app-bundle' && trustSource !== 'publisher-signature') {
    throw new TypeError(`${path}.trustSource is not supported`)
  }
  const packageDigest = boundedString(
    source.packageDigest,
    `${path}.packageDigest`,
    PLUGIN_MCP_CATALOG_LIMITS.maxPackageDigestLength
  )
  const digestPattern = trustSource === 'app-bundle' ? APP_BUNDLE_SHA_256 : SHA_256_BASE64URL
  if (!digestPattern.test(packageDigest)) {
    throw new TypeError(`${path}.packageDigest does not match ${path}.trustSource`)
  }
  const pluginVersion = boundedString(
    source.pluginVersion,
    `${path}.pluginVersion`,
    PLUGIN_MCP_CATALOG_LIMITS.maxPluginVersionLength
  )
  const versionMatch = STABLE_SEMVER.exec(pluginVersion)
  if (!versionMatch || !versionMatch.slice(1).every((part) => Number.isSafeInteger(Number(part)))) {
    throw new TypeError(`${path}.pluginVersion must be a stable semantic version`)
  }
  return Object.freeze({
    trustSource,
    packageDigest,
    pluginVersion,
    publisherId: identity(source.publisherId, `${path}.publisherId`),
    publisherKeyId: identity(source.publisherKeyId, `${path}.publisherKeyId`),
    adapterId: identity(source.adapterId, `${path}.adapterId`)
  })
}

function pluginToolIdentityDigest(
  pluginId: string,
  kind: PluginMCPToolKind,
  contributionId: string
): string {
  return createHash('sha256')
    .update(`${kind}\0${pluginId}\0${contributionId}`, 'utf8')
    .digest('hex')
}

function parseDescriptor(value: unknown, index: number): PluginMCPToolDescriptor {
  const path = `pluginMcpCatalog.tools[${index}]`
  const source = exactRecord(value, path, DESCRIPTOR_REQUIRED_KEYS, DESCRIPTOR_OPTIONAL_KEYS)
  const kind = source.kind
  if (kind !== 'module' && kind !== 'command' && kind !== 'exporter' && kind !== 'connector') {
    throw new TypeError(`${path}.kind is not supported`)
  }
  const pluginId = identity(source.pluginId, `${path}.pluginId`)
  const contributionId = identity(source.contributionId, `${path}.contributionId`)
  const name = boundedString(source.name, `${path}.name`, PLUGIN_MCP_CATALOG_LIMITS.maxNameLength)
  const nameMatch = PLUGIN_TOOL_NAME.exec(name)
  if (!nameMatch) {
    throw new TypeError(
      `${path}.name must use the reserved plugin tool namespace with a SHA-256 identity suffix`
    )
  }
  const expectedAction = {
    module: 'add',
    command: 'run',
    exporter: 'export',
    connector: 'query'
  }[kind]
  if (nameMatch[1] !== expectedAction) {
    throw new TypeError(`${path}.name action does not match ${path}.kind`)
  }
  if (nameMatch[2] !== pluginToolIdentityDigest(pluginId, kind, contributionId)) {
    throw new TypeError(`${path}.name identity suffix does not match its canonical contribution`)
  }
  const authority = parseAuthority(source.authority, `${path}.authority`)
  return Object.freeze({
    name,
    ...(source.title === undefined
      ? {}
      : {
          title: boundedString(
            source.title,
            `${path}.title`,
            PLUGIN_MCP_CATALOG_LIMITS.maxTitleLength
          )
        }),
    description: boundedString(
      source.description,
      `${path}.description`,
      PLUGIN_MCP_CATALOG_LIMITS.maxDescriptionLength
    ),
    inputSchema: parsePluginMCPInputSchema(source.inputSchema, `${path}.inputSchema`, kind),
    ...(source.outputSchema === undefined
      ? {}
      : {
          outputSchema: parsePluginMCPOutputSchema(source.outputSchema, `${path}.outputSchema`, {
            pluginId,
            kind,
            contributionId
          })
        }),
    pluginId,
    kind,
    contributionId,
    authority
  })
}

export function parsePluginMCPCatalogResponse(value: unknown): PluginMCPCatalogSnapshot {
  const envelope = exactRecord(value, 'pluginMcpCatalog', ['ok', 'result'], ['error'])
  if (envelope.ok !== true) {
    const message =
      typeof envelope.error === 'string' ? envelope.error : 'Plugin MCP catalog failed'
    throw new Error(message)
  }
  if (envelope.error !== undefined) {
    throw new TypeError('pluginMcpCatalog.error is not supported on a successful response')
  }
  const result = exactRecord(envelope.result, 'pluginMcpCatalog.result', ['revision', 'tools'])
  const revision = boundedString(
    result.revision,
    'pluginMcpCatalog.result.revision',
    PLUGIN_MCP_CATALOG_LIMITS.maxRevisionLength
  )
  const tools = boundedArray(
    result.tools,
    'pluginMcpCatalog.result.tools',
    PLUGIN_MCP_CATALOG_LIMITS.maxTools
  )
    .map(parseDescriptor)
    .sort((left, right) => left.name.localeCompare(right.name))
  if (new Set(tools.map((tool) => tool.name)).size !== tools.length) {
    throw new TypeError('pluginMcpCatalog.result.tools names must be unique')
  }
  const snapshot = Object.freeze({ revision, tools: Object.freeze(tools) })
  if (JSONBytes({ ok: true, result: snapshot }) > PLUGIN_MCP_CATALOG_LIMITS.maxCatalogBytes) {
    throw new TypeError('pluginMcpCatalog exceeds the catalog byte limit')
  }
  return snapshot
}
