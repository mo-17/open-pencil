import { describe, expect, test } from 'bun:test'

import * as v from 'valibot'

import { defineTool, type ParamDef, toolNumber } from '@open-pencil/core/tools'

import { toolInputSchema } from '#mcp/tool/schema'

describe('MCP numeric input coercion', () => {
  const schema = v.object({
    x: v.pipe(toolNumber(), v.minValue(0), v.maxValue(100))
  })

  test('accepts numeric strings through Standard Schema validation', async () => {
    expect(await schema['~standard'].validate({ x: '42' })).toMatchObject({
      value: { x: 42 }
    })
    expect(await schema['~standard'].validate({ x: 42 })).toMatchObject({
      value: { x: 42 }
    })
    expect(await schema['~standard'].validate({ x: '3.14' })).toMatchObject({
      value: { x: 3.14 }
    })
  })

  test('rejects non-numeric strings', async () => {
    expect((await schema['~standard'].validate({ x: 'abc' })).issues).toBeDefined()
  })

  test('respects min/max after coercion', async () => {
    expect(await schema['~standard'].validate({ x: '50' })).toMatchObject({
      value: { x: 50 }
    })
    expect((await schema['~standard'].validate({ x: '200' })).issues).toBeDefined()
    expect((await schema['~standard'].validate({ x: '-1' })).issues).toBeDefined()
  })

  function legacyToolSchema(param: ParamDef) {
    return toolInputSchema(
      defineTool({
        name: 'legacy_fixture',
        description: 'Legacy parameter schema fixture',
        params: { input: param },
        execute: () => null
      }).input
    )
  }

  test('object params accept JSON objects and reject non-JSON values', async () => {
    const schema = legacyToolSchema({
      type: 'object',
      description: 'patch',
      required: true
    })
    const value = { input: { events: { onClick: [] }, enabled: true } }
    expect(await schema['~standard'].validate(value)).toMatchObject({ value })
    expect((await schema['~standard'].validate({ input: [] })).issues).toBeDefined()
    expect((await schema['~standard'].validate({ input: { invalid: 1n } })).issues).toBeDefined()
  })

  test('structured object and array params enforce their nested schemas', async () => {
    const schema = legacyToolSchema({
      type: 'array',
      description: 'operations',
      required: true,
      minItems: 1,
      maxItems: 2,
      items: {
        type: 'object',
        description: 'operation',
        properties: {
          id: { type: 'string', description: 'node id', required: true },
          value: { type: 'number', description: 'value', required: true }
        }
      }
    })

    expect(
      await schema['~standard'].validate({ input: [{ id: '1:2', value: '3' }] })
    ).toMatchObject({
      value: { input: [{ id: '1:2', value: 3 }] }
    })
    expect((await schema['~standard'].validate({ input: [] })).issues).toBeDefined()
    expect(
      (await schema['~standard'].validate({ input: [{ id: '1:2', value: 3, unknown: true }] }))
        .issues
    ).toBeDefined()
  })
})
