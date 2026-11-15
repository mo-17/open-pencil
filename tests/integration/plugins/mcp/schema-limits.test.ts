import { describe, expect, test } from 'bun:test'

import { appPluginMCPToolName } from '@/app/plugins/mcp'

import { PLUGIN_MCP_CATALOG_LIMITS, parsePluginMCPCatalogResponse } from '#mcp/tool/plugin/catalog'

import {
  response,
  descriptor,
  connectorDescriptor,
  connectorInputSchema,
  AIRTABLE_TOOL_NAME,
  commandInputSchema,
  commandDescriptor,
  nestedArraySchema,
  executionOutputSchema,
  maxDepthResultSchema,
  rawNodeBoundaryResultSchema
} from '#tests/helpers/plugins/mcp/catalog'

describe('Plugin MCP schema limits', () => {
  test('rejects duplicate names, static-name collisions, reserved targets, and unsafe schemas', () => {
    expect(() => parsePluginMCPCatalogResponse(response([descriptor(), descriptor()]))).toThrow(
      'names must be unique'
    )
    expect(() =>
      parsePluginMCPCatalogResponse(response([descriptor({ name: 'get_node' })]))
    ).toThrow('reserved plugin tool namespace')
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([descriptor({ pluginId: 'open-pencil.replacement-slide-menu' })])
      )
    ).toThrow('identity suffix does not match its canonical contribution')
    expect(() =>
      parsePluginMCPCatalogResponse(response([descriptor({ kind: 'command' })]))
    ).toThrow('name action does not match')
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([
          connectorDescriptor({
            ...connectorInputSchema(),
            additionalProperties: true
          })
        ])
      )
    ).toThrow()
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([
          connectorDescriptor({
            type: 'object',
            properties: { document_id: { type: 'string' } },
            additionalProperties: false
          })
        ])
      )
    ).toThrow('reserved automation target')
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([
          connectorDescriptor(connectorInputSchema(), {
            name: AIRTABLE_TOOL_NAME.replace('__query_', '__run_')
          })
        ])
      )
    ).toThrow('name action does not match')
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([
          descriptor({
            inputSchema: {
              type: 'object',
              properties: { document_id: { type: 'string' } },
              additionalProperties: false
            }
          })
        ])
      )
    ).toThrow('reserved automation target')
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([
          descriptor({
            inputSchema: {
              type: 'object',
              properties: { payload: { $ref: '#/$defs/payload' } }
            }
          })
        ])
      )
    ).toThrow('$ref is not supported')
  })

  test('fails the whole catalog when the dynamic tool count exceeds the bound', () => {
    const tools = Array.from({ length: PLUGIN_MCP_CATALOG_LIMITS.maxTools + 1 }, (_, index) =>
      descriptor({
        name: appPluginMCPToolName(`publisher-${index}`, 'module', `module-${index}`),
        pluginId: `publisher-${index}`,
        contributionId: `module-${index}`
      })
    )
    expect(() => parsePluginMCPCatalogResponse(response(tools))).toThrow(
      `at most ${PLUGIN_MCP_CATALOG_LIMITS.maxTools}`
    )
  })

  test('fails the whole catalog when bounded descriptors exceed the catalog byte limit', () => {
    const tools = Array.from({ length: PLUGIN_MCP_CATALOG_LIMITS.maxTools }, (_, index) =>
      descriptor({
        name: appPluginMCPToolName(`publisher-${index}`, 'module', `module-${index}`),
        description: 'x'.repeat(PLUGIN_MCP_CATALOG_LIMITS.maxDescriptionLength),
        pluginId: `publisher-${index}`,
        contributionId: `module-${index}`
      })
    )
    expect(() => parsePluginMCPCatalogResponse(response(tools))).toThrow('catalog byte limit')
  })

  test('fails closed for open, unknown, oversized, deep, or node-heavy v2 schemas', () => {
    for (const invalidSchema of [
      { ...commandInputSchema(), additionalProperties: true },
      { type: 'object', properties: { value: { type: 'string', pattern: '.*' } } },
      { type: 'object', properties: { value: { oneOf: [{ type: 'string' }] } } },
      { type: 'object', properties: { value: { $ref: '#/$defs/value' } } },
      { type: 'object', properties: { value: { type: 'unknown' } } },
      { type: 'object', properties: { document_id: { type: 'string' } } },
      { type: 'object', properties: { page_id: { type: 'string' } } }
    ]) {
      expect(() =>
        parsePluginMCPCatalogResponse(response([commandDescriptor(invalidSchema)]))
      ).toThrow()
    }

    expect(() =>
      parsePluginMCPCatalogResponse(
        response([
          commandDescriptor({
            type: 'object',
            description: 'x'.repeat(PLUGIN_MCP_CATALOG_LIMITS.maxSchemaBytes),
            properties: {},
            additionalProperties: false
          })
        ])
      )
    ).toThrow('byte limit')

    expect(() =>
      parsePluginMCPCatalogResponse(
        response([
          commandDescriptor({
            type: 'object',
            properties: {
              value: nestedArraySchema(PLUGIN_MCP_CATALOG_LIMITS.maxSchemaDepth + 1)
            },
            additionalProperties: false
          })
        ])
      )
    ).toThrow('depth limit')

    const nodeHeavyProperties = Object.fromEntries(
      Array.from({ length: 128 }, (_, index) => [
        `group${index}`,
        {
          type: 'object',
          properties: {
            a: { type: 'boolean' },
            b: { type: 'boolean' },
            c: { type: 'boolean' }
          },
          additionalProperties: false
        }
      ])
    )
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([
          commandDescriptor({
            type: 'object',
            properties: nodeHeavyProperties,
            additionalProperties: false
          })
        ])
      )
    ).toThrow('node limit')

    for (const invalidOutputSchema of [
      { ...executionOutputSchema('command', 'accessibility-audit'), additionalProperties: true },
      {
        type: 'object',
        properties: {
          result: nestedArraySchema(PLUGIN_MCP_CATALOG_LIMITS.maxSchemaDepth + 1)
        },
        additionalProperties: false
      }
    ]) {
      expect(() =>
        parsePluginMCPCatalogResponse(
          response([
            {
              ...commandDescriptor(),
              outputSchema: invalidOutputSchema
            }
          ])
        )
      ).toThrow()
    }
  })

  test('budgets a fixed execution envelope separately from its bounded result schema', () => {
    for (const dataSchema of [maxDepthResultSchema(11), rawNodeBoundaryResultSchema()]) {
      expect(
        parsePluginMCPCatalogResponse(
          response([
            descriptor(),
            {
              ...commandDescriptor(),
              outputSchema: executionOutputSchema('command', 'accessibility-audit', dataSchema)
            }
          ])
        ).tools
      ).toHaveLength(2)
    }

    for (const dataSchema of [maxDepthResultSchema(12), rawNodeBoundaryResultSchema(true)]) {
      expect(() =>
        parsePluginMCPCatalogResponse(
          response([
            {
              ...commandDescriptor(),
              outputSchema: executionOutputSchema('command', 'accessibility-audit', dataSchema)
            }
          ])
        )
      ).toThrow()
    }

    const valid = executionOutputSchema('command', 'accessibility-audit')
    const properties = valid.properties
    for (const outputSchema of [
      { ...valid, maxProperties: 7 },
      { ...valid, unexpected: true },
      { ...valid, properties: { ...properties, pluginId: { type: 'string', enum: ['wrong'] } } },
      { ...valid, properties: { ...properties, kind: { type: 'string', enum: ['exporter'] } } },
      {
        ...valid,
        properties: {
          ...properties,
          contributionId: { type: 'string', enum: ['wrong-contribution'] }
        }
      },
      { ...valid, required: ['pluginId'], minProperties: 1 }
    ]) {
      expect(() =>
        parsePluginMCPCatalogResponse(response([{ ...commandDescriptor(), outputSchema }]))
      ).toThrow()
    }

    expect(() =>
      parsePluginMCPCatalogResponse(
        response([
          descriptor({
            outputSchema: executionOutputSchema('command', 'slide-menu')
          })
        ])
      )
    ).toThrow('only for command and exporter')

    const nearLimitDataSchema = {
      type: 'object',
      properties: Object.fromEntries(
        Array.from({ length: 8 }, (_, index) => [
          `p${index}`,
          { type: 'string', description: 'x'.repeat(4_000) }
        ])
      ),
      additionalProperties: false
    }
    const oversizedWireSchema = executionOutputSchema(
      'command',
      'accessibility-audit',
      nearLimitDataSchema
    )
    expect(new TextEncoder().encode(JSON.stringify(nearLimitDataSchema)).byteLength).toBeLessThan(
      PLUGIN_MCP_CATALOG_LIMITS.maxSchemaBytes
    )
    expect(
      new TextEncoder().encode(JSON.stringify(oversizedWireSchema)).byteLength
    ).toBeGreaterThan(PLUGIN_MCP_CATALOG_LIMITS.maxSchemaBytes)
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([{ ...commandDescriptor(), outputSchema: oversizedWireSchema }])
      )
    ).toThrow('byte limit')
  })
})
