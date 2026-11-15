import { validateModuleIdentity, validateModuleInstance } from '@open-pencil/scene-graph/module'
import type { JSONObject } from '@open-pencil/scene-graph/primitives'

export const PLUGIN_MANIFEST_LIMITS = Object.freeze({
  maxJsonBytes: 1024 * 1024,
  maxModules: 64,
  maxCommands: 64,
  maxExporters: 64,
  maxConnectors: 64,
  maxStorageProviders: 16,
  maxBackendProviders: 16,
  maxFieldsPerModule: 64,
  maxFieldPathDepth: 8,
  maxOptionsPerField: 128,
  maxNameLength: 128,
  maxDescriptionLength: 2_048,
  maxFileExtensionLength: 32,
  maxMimeTypeLength: 128,
  maxEngineRangeLength: 128,
  maxDimension: 100_000,
  maxPermissionsPerContribution: 4,
  maxOutputsPerExporter: 8,
  maxContributionInputBytes: 256 * 1024,
  maxContributionResultBytes: 512 * 1024
})

export const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export function identity(value: unknown, path: string): string {
  const reason = validateModuleIdentity(value, path)
  if (reason) throw new TypeError(reason)
  return value as string
}

export function containsControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0
    if (codePoint <= 31 || codePoint === 127) return true
  }
  return false
}

export function text(value: unknown, path: string, maximum: number, allowEmpty = false): string {
  if (typeof value !== 'string') throw new TypeError(`${path} must be a string`)
  if (value.length > maximum) {
    throw new TypeError(`${path} may not exceed ${maximum} characters`)
  }
  const normalized = value.normalize('NFC').trim()
  if ((!allowEmpty && normalized.length === 0) || normalized.length > maximum) {
    throw new TypeError(
      `${path} must contain between ${allowEmpty ? 0 : 1} and ${maximum} characters`
    )
  }
  if (containsControlCharacter(normalized)) {
    throw new TypeError(`${path} must not contain control characters`)
  }
  return normalized
}

export function finiteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${path} must be a finite number`)
  }
  return value
}

export function positiveInteger(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw new TypeError(`${path} must be a positive safe integer`)
  }
  return value as number
}

export function jsonConfig(value: unknown, path: string): JSONObject {
  const result = validateModuleInstance({
    version: 1,
    pluginId: 'manifest',
    moduleType: 'config',
    configVersion: 1,
    config: value
  })
  if (!result.ok) throw new TypeError(`${path} is invalid: ${result.reason}`)
  return result.value.config
}

export function contributionMetadata(source: Record<string, unknown>, path: string) {
  return {
    name: text(source.name, `${path}.name`, PLUGIN_MANIFEST_LIMITS.maxNameLength),
    description: text(
      source.description,
      `${path}.description`,
      PLUGIN_MANIFEST_LIMITS.maxDescriptionLength,
      true
    ),
    adapterId: identity(source.adapterId, `${path}.adapterId`)
  }
}
