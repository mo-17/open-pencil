import type { JSONObject } from '@open-pencil/scene-graph/primitives'
import {
  parseBoundedManifestArray as array,
  parseExactManifestRecord as record
} from '@open-pencil/scene-graph/signed-manifest'

import type {
  ModulePropertyFieldKind,
  DeclarativeModuleFieldV1,
  DeclarativeModuleContributionV1
} from '../manifest'
import {
  PLUGIN_MANIFEST_LIMITS,
  containsControlCharacter,
  UNSAFE_KEYS,
  text,
  finiteNumber,
  jsonConfig,
  identity,
  contributionMetadata,
  positiveInteger
} from './value'

const MODULE_KEYS = new Set([
  'moduleType',
  'name',
  'description',
  'adapterId',
  'configVersion',
  'defaultSize',
  'defaultConfig',
  'fields'
])

const SIZE_KEYS = new Set(['width', 'height'])

const FIELD_KEYS = new Set(['path', 'kind', 'label', 'min', 'max', 'step', 'options'])

const FIELD_KINDS = new Set<ModulePropertyFieldKind>([
  'number',
  'boolean',
  'select',
  'json',
  'text',
  'color'
])

function propertyPath(value: unknown, path: string): (string | number)[] {
  const segments = array(value, path, PLUGIN_MANIFEST_LIMITS.maxFieldPathDepth)
  if (segments.length === 0) throw new TypeError(`${path} must not be empty`)
  return segments.map((segment, index) => {
    if (typeof segment === 'number') {
      if (!Number.isSafeInteger(segment) || segment < 0) {
        throw new TypeError(`${path}[${index}] must be a non-negative safe integer`)
      }
      return segment
    }
    if (
      typeof segment !== 'string' ||
      segment.length === 0 ||
      segment.length > 256 ||
      segment.normalize('NFC') !== segment ||
      containsControlCharacter(segment) ||
      UNSAFE_KEYS.has(segment)
    ) {
      throw new TypeError(`${path}[${index}] must be a safe property key`)
    }
    return segment
  })
}

function field(value: unknown, path: string): DeclarativeModuleFieldV1 {
  const required = new Set(['path', 'kind', 'label'])
  const source = record(value, path, FIELD_KEYS, required)
  if (typeof source.kind !== 'string' || !FIELD_KINDS.has(source.kind as ModulePropertyFieldKind)) {
    throw new TypeError(`${path}.kind is not supported`)
  }
  const kind = source.kind as ModulePropertyFieldKind
  const parsed: DeclarativeModuleFieldV1 = {
    path: propertyPath(source.path, `${path}.path`),
    kind,
    label: text(source.label, `${path}.label`, PLUGIN_MANIFEST_LIMITS.maxNameLength)
  }
  for (const key of ['min', 'max', 'step'] as const) {
    if (Object.hasOwn(source, key)) parsed[key] = finiteNumber(source[key], `${path}.${key}`)
  }
  if (
    kind !== 'number' &&
    (parsed.min !== undefined || parsed.max !== undefined || parsed.step !== undefined)
  ) {
    throw new TypeError(`${path} numeric bounds are only valid for number fields`)
  }
  if (parsed.min !== undefined && parsed.max !== undefined && parsed.min > parsed.max) {
    throw new TypeError(`${path}.min may not exceed ${path}.max`)
  }
  if (parsed.step !== undefined && parsed.step <= 0) {
    throw new TypeError(`${path}.step must be greater than zero`)
  }
  if (Object.hasOwn(source, 'options')) {
    const options = array(
      source.options,
      `${path}.options`,
      PLUGIN_MANIFEST_LIMITS.maxOptionsPerField
    ).map((option, index) =>
      text(option, `${path}.options[${index}]`, PLUGIN_MANIFEST_LIMITS.maxNameLength)
    )
    if (kind !== 'select') throw new TypeError(`${path}.options are only valid for select fields`)
    if (options.length === 0 || new Set(options).size !== options.length) {
      throw new TypeError(`${path}.options must contain unique choices`)
    }
    parsed.options = options
  } else if (kind === 'select') {
    throw new TypeError(`${path}.options are required for select fields`)
  }
  return parsed
}

function resolvePath(config: JSONObject, path: readonly (string | number)[]): unknown {
  let current: unknown = config
  for (const segment of path) {
    if (typeof segment === 'number') {
      if (!Array.isArray(current) || !Object.hasOwn(current, segment)) return undefined
    } else if (
      current === null ||
      typeof current !== 'object' ||
      Array.isArray(current) ||
      !Object.hasOwn(current, segment)
    ) {
      return undefined
    }
    current = (current as Record<string | number, unknown>)[segment]
  }
  return current
}

function validateFieldDefault(
  value: unknown,
  parsedField: DeclarativeModuleFieldV1,
  path: string
): void {
  if (value === undefined) throw new TypeError(`${path}.path does not exist in defaultConfig`)
  if (parsedField.kind === 'number') {
    if (typeof value !== 'number') {
      throw new TypeError(`${path}.path must resolve to a number`)
    }
    if (
      (parsedField.min !== undefined && value < parsedField.min) ||
      (parsedField.max !== undefined && value > parsedField.max)
    ) {
      throw new TypeError(`${path}.path resolves to a number outside its declared bounds`)
    }
  }
  if (parsedField.kind === 'boolean' && typeof value !== 'boolean') {
    throw new TypeError(`${path}.path must resolve to a boolean`)
  }
  if ((parsedField.kind === 'text' || parsedField.kind === 'color') && typeof value !== 'string') {
    throw new TypeError(`${path}.path must resolve to a string`)
  }
  if (
    parsedField.kind === 'select' &&
    (typeof value !== 'string' || !parsedField.options?.includes(value))
  ) {
    throw new TypeError(`${path}.path must resolve to one of its declared options`)
  }
}

export function moduleContribution(value: unknown, index: number): DeclarativeModuleContributionV1 {
  const path = `manifest.contributions.modules[${index}]`
  const source = record(value, path, MODULE_KEYS)
  const size = record(source.defaultSize, `${path}.defaultSize`, SIZE_KEYS)
  const width = finiteNumber(size.width, `${path}.defaultSize.width`)
  const height = finiteNumber(size.height, `${path}.defaultSize.height`)
  if (
    width <= 0 ||
    height <= 0 ||
    width > PLUGIN_MANIFEST_LIMITS.maxDimension ||
    height > PLUGIN_MANIFEST_LIMITS.maxDimension
  ) {
    throw new TypeError(`${path}.defaultSize must contain positive bounded dimensions`)
  }
  const defaultConfig = jsonConfig(source.defaultConfig, `${path}.defaultConfig`)
  const fields = array(
    source.fields,
    `${path}.fields`,
    PLUGIN_MANIFEST_LIMITS.maxFieldsPerModule
  ).map((entry, fieldIndex) => field(entry, `${path}.fields[${fieldIndex}]`))
  const fieldKeys = fields.map((entry) => JSON.stringify(entry.path))
  if (new Set(fieldKeys).size !== fieldKeys.length) {
    throw new TypeError(`${path}.fields contains duplicate property paths`)
  }
  fields.forEach((entry, fieldIndex) =>
    validateFieldDefault(
      resolvePath(defaultConfig, entry.path),
      entry,
      `${path}.fields[${fieldIndex}]`
    )
  )
  return {
    moduleType: identity(source.moduleType, `${path}.moduleType`),
    ...contributionMetadata(source, path),
    configVersion: positiveInteger(source.configVersion, `${path}.configVersion`),
    defaultSize: { width, height },
    defaultConfig,
    fields
  }
}
