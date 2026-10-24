import { isPlainJSONObject, validateModuleIdentity } from '@open-pencil/scene-graph/module'
import {
  compareStableSemver,
  parseBoundedManifestArray,
  parseStableSemver,
  stableSemverParts
} from '@open-pencil/scene-graph/signed-manifest'

export const PLUGIN_TRUST_TIMESTAMP_MAX_LENGTH = 32 as const

export interface SortedUniqueStringArrayOptions<Value extends string> {
  maximumEntries: number
  duplicateLabel: string
  parseEntry: (value: unknown, path: string) => Value
  requireNonEmptyLabel?: string
}

export interface PluginTrustValidityWindow {
  notBefore: string
  notAfter: string
}

interface MutablePluginConfigRecord {
  [key: string]: unknown
}

export function hasExactPluginKeys(
  value: Readonly<Record<string, unknown>>,
  allowed: ReadonlySet<string>
): boolean {
  const keys = Object.keys(value)
  return keys.length === allowed.size && keys.every((key) => allowed.has(key))
}

const CANONICAL_HEX_COLOR = /^#[\dA-F]{6}$/i

export function parseBoundedPluginText(
  value: unknown,
  path: string,
  minimumLength: number,
  maximumLength: number
): string {
  if (
    typeof value !== 'string' ||
    value.length < minimumLength ||
    value.length > maximumLength ||
    (minimumLength > 0 && value.trim().length === 0)
  ) {
    throw new TypeError(`${path} must contain ${minimumLength} to ${maximumLength} characters`)
  }
  return value
}

export function parseCanonicalPluginColor(value: unknown, path: string): string {
  if (typeof value !== 'string' || !CANONICAL_HEX_COLOR.test(value)) {
    throw new TypeError(`${path} must be a #RRGGBB value`)
  }
  return value.toUpperCase()
}

export function parsePluginBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') throw new TypeError(`${path} must be a boolean`)
  return value
}

export function parseBoundedPluginNumber(
  value: unknown,
  path: string,
  minimum: number,
  maximum: number
): number {
  if (typeof value !== 'number') {
    throw new TypeError(`${path} must be between ${minimum} and ${maximum}`)
  }
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new TypeError(`${path} must be between ${minimum} and ${maximum}`)
  }
  return value
}

export function parseBoundedPluginInteger(
  value: unknown,
  path: string,
  minimum: number,
  maximum: number
): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    throw new TypeError(`${path} must be an integer between ${minimum} and ${maximum}`)
  }
  return value as number
}

export function parsePluginStringEnum<Value extends string>(
  value: unknown,
  path: string,
  allowed: ReadonlySet<Value>,
  description: string
): Value {
  if (typeof value !== 'string' || !allowed.has(value as Value)) {
    throw new TypeError(`${path} must be ${description}`)
  }
  return value as Value
}

function containsPluginControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 31 || code === 127) return true
  }
  return false
}

function containsUnsafePluginHrefCharacter(value: string): boolean {
  return value.includes('\\') || containsPluginControlCharacter(value)
}

export function isSafePluginHref(
  value: unknown,
  path: string,
  maximumLength: number,
  allowEmpty: boolean
): value is string {
  if (allowEmpty && value === '') return true
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > maximumLength ||
    containsUnsafePluginHrefCharacter(value)
  ) {
    return false
  }
  if (value.startsWith('/') && !value.startsWith('//')) return true
  if (value.startsWith('#') && value.length > 1) return true
  try {
    parseCanonicalPublicHttpsURL(value, path, maximumLength)
    return true
  } catch {
    return false
  }
}

export function assertBoundedPluginConfigBytes(
  config: unknown,
  path: string,
  maximumBytes: number
): void {
  const bytes = new TextEncoder().encode(JSON.stringify(config)).byteLength
  if (bytes > maximumBytes) {
    throw new TypeError(`${path} must not exceed ${maximumBytes} encoded bytes`)
  }
}

const PLUGIN_CONFIG_CLONE_MAX_DEPTH = 64
const ARRAY_INDEX_KEY = /^(0|[1-9]\d*)$/

export function hasDensePluginArrayKeys(value: readonly unknown[]): boolean {
  const ownKeys = Reflect.ownKeys(value)
  return (
    ownKeys.length === value.length + 1 &&
    ownKeys.every(
      (key) => typeof key === 'string' && (key === 'length' || ARRAY_INDEX_KEY.test(key))
    )
  )
}

function clonePluginConfigValue(
  value: unknown,
  path: string,
  ancestors: WeakSet<object>,
  depth: number
): unknown {
  if (value === null || typeof value !== 'object') return value
  if (depth > PLUGIN_CONFIG_CLONE_MAX_DEPTH) {
    throw new TypeError(`${path} exceeds the maximum JSON depth`)
  }
  if (ancestors.has(value)) throw new TypeError(`${path} contains a circular reference`)
  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      const cloned: unknown[] = []
      cloned.length = value.length
      for (const key of Reflect.ownKeys(value)) {
        if (key === 'length') continue
        if (typeof key !== 'string' || !ARRAY_INDEX_KEY.test(key)) {
          throw new TypeError(`${path} must be a JSON array without custom or symbol keys`)
        }
        const descriptor = Object.getOwnPropertyDescriptor(value, key)
        if (!descriptor?.enumerable || !('value' in descriptor)) {
          throw new TypeError(`${path}[${key}] must be an enumerable data property`)
        }
        cloned[Number(key)] = clonePluginConfigValue(
          descriptor.value,
          `${path}[${key}]`,
          ancestors,
          depth + 1
        )
      }
      return cloned
    }
    if (!isPlainJSONObject(value)) throw new TypeError(`${path} must be a plain JSON object`)
    const cloned = Object.create(Object.getPrototypeOf(value)) as MutablePluginConfigRecord
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== 'string') throw new TypeError(`${path} must not contain symbol keys`)
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (!descriptor?.enumerable || !('value' in descriptor)) {
        throw new TypeError(`${path}.${key} must be an enumerable data property`)
      }
      Object.defineProperty(cloned, key, {
        configurable: true,
        enumerable: true,
        value: clonePluginConfigValue(descriptor.value, `${path}.${key}`, ancestors, depth + 1),
        writable: true
      })
    }
    return cloned
  } finally {
    ancestors.delete(value)
  }
}

export function mergePluginConfigWithDefaults(
  defaults: Readonly<Record<string, unknown>>,
  config: unknown
): unknown {
  const merged = structuredClone(defaults)
  if (config === undefined) return merged
  if (!isPlainJSONObject(config)) return config
  const ancestors = new WeakSet<object>([config])
  for (const key of Reflect.ownKeys(config)) {
    if (typeof key !== 'string') {
      throw new TypeError('plugin config must not contain symbol keys')
    }
    const descriptor = Object.getOwnPropertyDescriptor(config, key)
    if (!descriptor?.enumerable || !('value' in descriptor)) {
      throw new TypeError(`plugin config.${key} must be an enumerable data property`)
    }
    Object.defineProperty(merged, key, {
      configurable: true,
      enumerable: true,
      value: clonePluginConfigValue(descriptor.value, `plugin config.${key}`, ancestors, 1),
      writable: true
    })
  }
  return merged
}

const CANONICAL_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const LOCAL_HOSTNAMES = new Set(['localhost', 'localdomain', 'home.arpa'])
const LOCAL_HOSTNAME_SUFFIXES = ['.localhost', '.local', '.localdomain', '.home.arpa']

function isLocalHostname(hostname: string): boolean {
  return (
    hostname.endsWith('.') ||
    LOCAL_HOSTNAMES.has(hostname) ||
    LOCAL_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  )
}

export function parseSortedUniqueStringArray<Value extends string>(
  value: unknown,
  path: string,
  options: SortedUniqueStringArrayOptions<Value>
): readonly Value[] {
  const parsed = parseBoundedManifestArray(value, path, options.maximumEntries).map(
    (entry, index) => options.parseEntry(entry, `${path}[${index}]`)
  )
  if (options.requireNonEmptyLabel && parsed.length === 0) {
    throw new TypeError(`${path} must contain at least one ${options.requireNonEmptyLabel}`)
  }
  if (new Set(parsed).size !== parsed.length) {
    throw new TypeError(`${path} must not contain duplicate ${options.duplicateLabel}`)
  }
  const sorted = [...parsed].sort()
  if (parsed.some((entry, index) => entry !== sorted[index])) {
    throw new TypeError(`${path} must be sorted in ascending order`)
  }
  return Object.freeze(parsed)
}

export function parsePluginTrustTimestamp(value: unknown, path: string): string {
  if (
    typeof value !== 'string' ||
    value.length > PLUGIN_TRUST_TIMESTAMP_MAX_LENGTH ||
    !CANONICAL_TIMESTAMP.test(value)
  ) {
    throw new TypeError(`${path} must be a canonical UTC timestamp`)
  }
  const milliseconds = Date.parse(value)
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) {
    throw new TypeError(`${path} must be a valid canonical UTC timestamp`)
  }
  return value
}

export function parsePluginTrustValidityWindow(
  source: Readonly<Record<string, unknown>>,
  path: string
): PluginTrustValidityWindow {
  const notBefore = parsePluginTrustTimestamp(source.notBefore, `${path}.notBefore`)
  const notAfter = parsePluginTrustTimestamp(source.notAfter, `${path}.notAfter`)
  if (Date.parse(notAfter) <= Date.parse(notBefore)) {
    throw new TypeError(`${path}.notAfter must be later than notBefore`)
  }
  return { notBefore, notAfter }
}

export function parseCanonicalPublicHttpsURL(
  value: unknown,
  path: string,
  maximumLength: number
): string {
  if (typeof value !== 'string' || value.length > maximumLength) {
    throw new TypeError(`${path} must be a bounded HTTPS URL`)
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new TypeError(`${path} must be a valid HTTPS URL`)
  }
  const hostname = url.hostname.toLowerCase()
  const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname)
  const ipv6 = hostname.startsWith('[') && hostname.endsWith(']')
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.hash !== '' ||
    (url.port !== '' && url.port !== '443') ||
    isLocalHostname(hostname) ||
    ipv4 ||
    ipv6 ||
    url.href !== value
  ) {
    throw new TypeError(
      `${path} must be a canonical public HTTPS URL without credentials or fragments`
    )
  }
  return value
}

function decodedPathSegment(value: string, path: string): string {
  let decoded = value
  for (let pass = 0; pass < 4; pass += 1) {
    let next: string
    try {
      next = decodeURIComponent(decoded)
    } catch {
      throw new TypeError(`${path} must use valid percent encoding`)
    }
    if (next === decoded) return decoded
    decoded = next
  }
  if (decoded.includes('%')) {
    throw new TypeError(`${path} must not contain recursively encoded path segments`)
  }
  return decoded
}

function parseCanonicalRootRelativePath(value: string, path: string): string {
  if (
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('//') ||
    value.includes('\\') ||
    value.includes('#') ||
    containsPluginControlCharacter(value) ||
    /%(?:2f|5c|00|0[1-9a-f]|1[\da-f]|7f)/i.test(value)
  ) {
    throw new TypeError(`${path} must be a safe canonical root-relative path`)
  }
  const parsed = new URL(value, 'https://openpencil.invalid')
  if (`${parsed.pathname}${parsed.search}` !== value) {
    throw new TypeError(`${path} must be a canonical root-relative path`)
  }
  const pathOnly = value.split('?', 1)[0]
  for (const segment of pathOnly.split('/')) {
    const decoded = decodedPathSegment(segment, path)
    if (
      decoded.includes('/') ||
      decoded.includes('\\') ||
      containsPluginControlCharacter(decoded)
    ) {
      throw new TypeError(`${path} must not contain encoded separators or control characters`)
    }
    if (decoded === '.' || decoded === '..') {
      throw new TypeError(`${path} must not contain plain or encoded dot segments`)
    }
  }
  return value
}

export function parseSafePluginAssetSource(
  value: unknown,
  path: string,
  maximumLength: number,
  allowEmpty = true
): string {
  if (typeof value !== 'string' || value.length > maximumLength) {
    throw new TypeError(`${path} must be a bounded asset source`)
  }
  if (value === '') {
    if (allowEmpty) return ''
    throw new TypeError(`${path} must not be empty`)
  }
  if (value.startsWith('/')) return parseCanonicalRootRelativePath(value, path)
  return parseCanonicalPublicHttpsURL(value, path, maximumLength)
}

export function comparePluginVersionCoordinates(
  leftPluginId: string,
  leftVersion: string,
  rightPluginId: string,
  rightVersion: string
): number {
  if (leftPluginId !== rightPluginId) return leftPluginId < rightPluginId ? -1 : 1
  return -compareStableSemver(stableSemverParts(leftVersion), stableSemverParts(rightVersion))
}

export function parsePluginVersionCoordinate(
  source: Readonly<Record<string, unknown>>,
  path: string
): readonly [pluginId: string, version: string] {
  const pluginIdReason = validateModuleIdentity(source.pluginId, `${path}.pluginId`)
  if (pluginIdReason) throw new TypeError(pluginIdReason)
  return Object.freeze([
    source.pluginId as string,
    parseStableSemver(source.version, `${path}.version`)
  ])
}
