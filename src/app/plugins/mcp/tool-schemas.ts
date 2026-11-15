import { compact } from 'es-toolkit/array'

import type { ModuleDefinition } from '@open-pencil/core/plugins'
import type {
  DeclarativeCommandContributionV2,
  DeclarativeExporterContributionV2,
  PluginConnectorOperationV1
} from '@open-pencil/plugin-contracts'
import type { JSONObject, JSONValue } from '@open-pencil/scene-graph/primitives'
import { canonicalManifestValue } from '@open-pencil/scene-graph/signed-manifest'

import type { AppPluginCommandContribution, AppPluginExporterContribution } from '../types'

export const PLUGIN_MCP_LIMITS = Object.freeze({
  maxTools: 256,
  maxConfigBytes: 64 * 1024,
  maxCoordinate: 100_000,
  maxDimension: 100_000,
  maxNameLength: 128,
  maxParentIdLength: 256,
  maxToolNameLength: 128,
  maxTitleLength: 160,
  maxDescriptionLength: 2_000,
  maxSchemaDescriptionLength: 4_096,
  maxDescriptorBytes: 32 * 1024,
  maxCatalogBytes: 512 * 1024
})

const EMPTY_INPUT_SCHEMA: JSONObject = Object.freeze({
  type: 'object',
  properties: Object.freeze({}),
  additionalProperties: false
})

export function contributionInputSchema(
  contribution: AppPluginCommandContribution | AppPluginExporterContribution
): JSONObject {
  if (!isV2Contribution(contribution)) return EMPTY_INPUT_SCHEMA
  return { ...structuredClone(contribution.parameters.schema) }
}

export function contributionOutputSchema(
  pluginId: string,
  kind: 'command' | 'exporter',
  contributionId: string,
  contribution: AppPluginCommandContribution | AppPluginExporterContribution
): JSONObject | undefined {
  if (!isV2Contribution(contribution)) return undefined
  const resultSchema = structuredClone(contribution.result.schema)
  const requiredResultProperties = Array.isArray(resultSchema.required)
    ? resultSchema.required.length
    : 0
  const dataRequired =
    requiredResultProperties > 0 ||
    (typeof resultSchema.minProperties === 'number' && resultSchema.minProperties > 0)
  const required = [
    'pluginId',
    'kind',
    'contributionId',
    'status',
    'message',
    ...(dataRequired ? ['data'] : [])
  ]
  return {
    type: 'object',
    properties: {
      pluginId: { type: 'string', enum: [pluginId] },
      kind: { type: 'string', enum: [kind] },
      contributionId: { type: 'string', enum: [contributionId] },
      status: { type: 'string', enum: ['completed', 'cancelled'] },
      message: {
        type: 'string',
        minLength: 1,
        maxLength: PLUGIN_MCP_LIMITS.maxDescriptionLength
      },
      data: resultSchema
    },
    required,
    additionalProperties: false,
    minProperties: required.length,
    maxProperties: 6
  }
}

export function connectorInputSchema(operation: PluginConnectorOperationV1): JSONObject {
  const schema = canonicalManifestValue(operation.parameters.schema)
  if (!isJSONObject(schema)) {
    throw new TypeError('Connector input schema must be an object')
  }
  return schema
}

function isJSONValue(value: unknown): value is JSONValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  ) {
    return true
  }
  if (Array.isArray(value)) return value.every(isJSONValue)
  return isJSONObject(value)
}

function isJSONObject(value: unknown): value is JSONObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.values(value).every(isJSONValue)
}

function isV2Contribution(
  contribution: AppPluginCommandContribution | AppPluginExporterContribution
): contribution is DeclarativeCommandContributionV2 | DeclarativeExporterContributionV2 {
  return Object.hasOwn(contribution, 'parameters')
}

function inputField(
  type: 'number' | 'string' | 'object',
  description: string,
  extra: JSONObject = {}
): JSONObject {
  return { type, description, ...extra }
}

function moduleConfigDescription(fields: ModuleDefinition['fields']): string {
  const fieldSummary = fields
    .map((field) => {
      const path = field.path.join('.')
      const bounds = compact([
        field.min === undefined ? '' : `min ${field.min}`,
        field.max === undefined ? '' : `max ${field.max}`,
        field.options?.length ? `options ${field.options.join('|')}` : ''
      ]).join(', ')
      return `${path} (${field.kind}${bounds ? `; ${bounds}` : ''})`
    })
    .join('; ')
  const description = fieldSummary
    ? `Configuration values validated by the trusted host adapter. Supported fields: ${fieldSummary}`
    : 'Configuration values validated by the trusted host adapter.'
  return description.slice(0, PLUGIN_MCP_LIMITS.maxSchemaDescriptionLength)
}

export function moduleInputSchema(definition: ModuleDefinition): JSONObject {
  return {
    type: 'object',
    properties: {
      config: inputField('object', moduleConfigDescription(definition.fields), {
        additionalProperties: true
      }),
      x: inputField('number', 'X position on the target page', {
        minimum: -PLUGIN_MCP_LIMITS.maxCoordinate,
        maximum: PLUGIN_MCP_LIMITS.maxCoordinate
      }),
      y: inputField('number', 'Y position on the target page', {
        minimum: -PLUGIN_MCP_LIMITS.maxCoordinate,
        maximum: PLUGIN_MCP_LIMITS.maxCoordinate
      }),
      width: inputField('number', 'Optional width override', {
        minimum: 1,
        maximum: PLUGIN_MCP_LIMITS.maxDimension
      }),
      height: inputField('number', 'Optional height override', {
        minimum: 1,
        maximum: PLUGIN_MCP_LIMITS.maxDimension
      }),
      name: inputField('string', 'Optional layer name', {
        minLength: 1,
        maxLength: PLUGIN_MCP_LIMITS.maxNameLength
      }),
      parent_id: inputField('string', 'Optional container node id', {
        minLength: 1,
        maxLength: PLUGIN_MCP_LIMITS.maxParentIdLength
      })
    },
    additionalProperties: false
  }
}
