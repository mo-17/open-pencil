import {
  AIRTABLE_LIST_RECORDS_OPERATION_ID,
  AIRTABLE_RECORDS_CONNECTOR_ID,
  AIRTABLE_RECORDS_PLUGIN_ID
} from '@/app/plugins/connectors/airtable-records'
import {
  appPluginMCPConnectorContributionId as appPluginMCPConnectorContributionID,
  appPluginMCPToolName
} from '@/app/plugins/mcp'

export const SLIDE_MENU_TOOL_NAME = appPluginMCPToolName(
  'open-pencil.slide-menu',
  'module',
  'slide-menu'
)

export const VIDEO_TOOL_NAME = appPluginMCPToolName('open-pencil.video', 'module', 'video')

export const AUDIT_TOOL_NAME = appPluginMCPToolName(
  'acme.analytics',
  'command',
  'accessibility-audit'
)

export const TOKENS_TOOL_NAME = appPluginMCPToolName('acme.analytics', 'exporter', 'design-tokens')

export const AIRTABLE_CONNECTOR_CONTRIBUTION_ID = appPluginMCPConnectorContributionID(
  AIRTABLE_RECORDS_CONNECTOR_ID,
  AIRTABLE_LIST_RECORDS_OPERATION_ID
)

export const AIRTABLE_TOOL_NAME = appPluginMCPToolName(
  AIRTABLE_RECORDS_PLUGIN_ID,
  'connector',
  AIRTABLE_CONNECTOR_CONTRIBUTION_ID
)

export function authority(overrides: Record<string, unknown> = {}) {
  return {
    trustSource: 'app-bundle',
    packageDigest: `app-bundle-sha256:${'A'.repeat(43)}`,
    pluginVersion: '1.0.0',
    publisherId: 'open-pencil',
    publisherKeyId: 'app-bundle-v1',
    adapterId: 'open-pencil.slide-menu',
    ...overrides
  }
}

export function descriptor(overrides: Record<string, unknown> = {}) {
  return {
    name: SLIDE_MENU_TOOL_NAME,
    title: 'Add Slide Menu',
    description: 'Insert an installed Slide Menu module into the current document.',
    inputSchema: {
      type: 'object',
      properties: {
        config: {
          type: 'object',
          description: 'Module configuration validated by the trusted host adapter.',
          additionalProperties: true
        },
        x: { type: 'number', minimum: -100_000, maximum: 100_000 },
        name: { type: 'string', minLength: 1, maxLength: 128 }
      },
      additionalProperties: false
    },
    pluginId: 'open-pencil.slide-menu',
    kind: 'module',
    contributionId: 'slide-menu',
    authority: authority(),
    ...overrides
  }
}

export function response(tools: readonly unknown[], revision = 'revision-1') {
  return { ok: true, result: { revision, tools } }
}

export function expectedDescriptor<
  T extends ReturnType<typeof descriptor> & { outputSchema?: unknown }
>(value: T): Omit<T, 'description' | 'inputSchema' | 'outputSchema'> {
  const {
    description: _description,
    inputSchema: _inputSchema,
    outputSchema: _outputSchema,
    ...expected
  } = value
  return expected
}

export function commandInputSchema(valueType: 'integer' | 'string' = 'string') {
  return {
    type: 'object',
    properties: {
      scope:
        valueType === 'string'
          ? { type: 'string', enum: ['document', 'selection'] }
          : { type: 'integer', minimum: 0, maximum: 10 }
    },
    required: ['scope'],
    additionalProperties: false
  }
}

export function executionOutputSchema(
  kind: 'command' | 'exporter',
  contributionId: string,
  dataSchema: Record<string, unknown> = {
    type: 'object',
    properties: { inserted: { type: 'boolean' } },
    required: ['inserted'],
    additionalProperties: false,
    minProperties: 1,
    maxProperties: 1
  }
) {
  const dataRequired =
    (Array.isArray(dataSchema.required) && dataSchema.required.length > 0) ||
    (typeof dataSchema.minProperties === 'number' && dataSchema.minProperties > 0)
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
      pluginId: { type: 'string', enum: ['acme.analytics'] },
      kind: { type: 'string', enum: [kind] },
      contributionId: { type: 'string', enum: [contributionId] },
      status: { type: 'string', enum: ['completed', 'cancelled'] },
      message: { type: 'string', minLength: 1, maxLength: 2_000 },
      data: dataSchema
    },
    required,
    additionalProperties: false,
    minProperties: required.length,
    maxProperties: 6
  }
}

export function commandDescriptor(inputSchema: unknown = commandInputSchema()) {
  return descriptor({
    name: AUDIT_TOOL_NAME,
    title: 'Run Accessibility Audit',
    description: 'Run the installed accessibility audit command.',
    inputSchema,
    outputSchema: executionOutputSchema('command', 'accessibility-audit'),
    pluginId: 'acme.analytics',
    kind: 'command',
    contributionId: 'accessibility-audit',
    authority: authority({
      publisherId: 'acme',
      publisherKeyId: 'acme-v1',
      adapterId: 'acme.accessibility-audit'
    })
  })
}

export function exporterDescriptor(inputSchema: unknown = commandInputSchema()) {
  return descriptor({
    name: TOKENS_TOOL_NAME,
    title: 'Export Design Tokens',
    description: 'Run the installed design tokens exporter.',
    inputSchema,
    outputSchema: executionOutputSchema('exporter', 'design-tokens'),
    pluginId: 'acme.analytics',
    kind: 'exporter',
    contributionId: 'design-tokens',
    authority: authority({
      publisherId: 'acme',
      publisherKeyId: 'acme-v1',
      adapterId: 'acme.design-tokens'
    })
  })
}

export function connectorInputSchema(pageSizeType: 'integer' | 'string' = 'integer') {
  return {
    type: 'object',
    properties: {
      baseId: { type: 'string', minLength: 4, maxLength: 64 },
      tableId: { type: 'string', minLength: 4, maxLength: 64 },
      pageSize:
        pageSizeType === 'integer'
          ? { type: 'integer', minimum: 1, maximum: 100 }
          : { type: 'string', minLength: 1, maxLength: 3 }
    },
    required: ['baseId', 'tableId'],
    additionalProperties: false
  }
}

export function connectorDescriptor(
  inputSchema: unknown = connectorInputSchema(),
  overrides: Record<string, unknown> = {}
) {
  return descriptor({
    name: AIRTABLE_TOOL_NAME,
    title: 'Query Airtable Records',
    description: 'Query bounded records through the installed Airtable connector.',
    inputSchema,
    pluginId: AIRTABLE_RECORDS_PLUGIN_ID,
    kind: 'connector',
    contributionId: AIRTABLE_CONNECTOR_CONTRIBUTION_ID,
    authority: authority({ adapterId: 'open-pencil.connector.airtable-records' }),
    ...overrides
  })
}

export function nestedArraySchema(depth: number): Record<string, unknown> {
  if (depth === 0) return { type: 'boolean' }
  return { type: 'array', items: nestedArraySchema(depth - 1) }
}

export function maxDepthResultSchema(arrayCount: number): Record<string, unknown> {
  let value: Record<string, unknown> = { type: 'boolean' }
  for (let index = 0; index < arrayCount; index += 1) {
    value = { type: 'array', items: value, maxItems: 1 }
  }
  return {
    type: 'object',
    properties: { value },
    required: ['value'],
    additionalProperties: false
  }
}

export function rawNodeBoundaryResultSchema(extraNode = false): Record<string, unknown> {
  return {
    type: 'object',
    title: 't',
    description: 'd',
    properties: Object.fromEntries(
      Array.from({ length: 84 }, (_, index) => [
        `g${index}`,
        {
          type: 'object',
          properties: {
            value: {
              type: 'boolean',
              ...(extraNode && index === 0 ? { title: 'x' } : {})
            }
          },
          additionalProperties: false
        }
      ])
    ),
    additionalProperties: false,
    minProperties: 0,
    maxProperties: 84
  }
}
