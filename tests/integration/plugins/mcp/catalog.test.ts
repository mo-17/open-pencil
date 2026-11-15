import { afterEach, describe, expect, test } from 'bun:test'

import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'

import { createBundledPluginCatalog } from '@/app/plugins/catalog'
import { AIRTABLE_RECORDS_PLUGIN_ID } from '@/app/plugins/connectors/airtable-records'
import { SUPABASE_BACKEND_PROVIDER_PLUGIN_ID } from '@/app/plugins/host/backend-provider'
import { appPluginMCPToolName, listAppPluginMCPTools } from '@/app/plugins/mcp'
import { createMemoryAppPluginStateStorage } from '@/app/plugins/storage'
import { createAppPluginStore } from '@/app/plugins/store'

import {
  PLUGIN_MCP_CATALOG_LIMITS,
  createPluginMCPCatalog,
  createPluginMCPController,
  parsePluginMCPCatalogResponse,
  registerPluginMCPTools
} from '#mcp/tool/plugin/catalog'

import {
  response,
  descriptor,
  VIDEO_TOOL_NAME,
  SLIDE_MENU_TOOL_NAME,
  authority,
  commandDescriptor,
  exporterDescriptor,
  connectorDescriptor,
  AIRTABLE_TOOL_NAME,
  AUDIT_TOOL_NAME,
  TOKENS_TOOL_NAME,
  AIRTABLE_CONNECTOR_CONTRIBUTION_ID,
  expectedDescriptor,
  commandInputSchema,
  connectorInputSchema
} from '#tests/helpers/plugins/mcp/catalog'

describe('plugin MCP catalog validation', () => {
  test('does not transfer a previous stable name to a sequential slug-colliding plugin', () => {
    const catalog = createPluginMCPCatalog()
    const firstName = appPluginMCPToolName('foo-bar', 'module', 'panel')
    const replacementName = appPluginMCPToolName('foo_bar', 'module', 'panel')
    catalog.replace(
      response(
        [descriptor({ name: firstName, pluginId: 'foo-bar', contributionId: 'panel' })],
        'first'
      )
    )
    expect(catalog.get(firstName)?.pluginId).toBe('foo-bar')

    catalog.replace(
      response(
        [
          descriptor({
            name: replacementName,
            pluginId: 'foo_bar',
            contributionId: 'panel'
          })
        ],
        'replacement'
      )
    )
    expect(catalog.get(firstName)).toBeUndefined()
    expect(catalog.get(replacementName)?.pluginId).toBe('foo_bar')
  })

  test('accepts the bounded host schema and sorts stable plugin tool names', () => {
    const parsed = parsePluginMCPCatalogResponse(
      response([
        descriptor({
          name: VIDEO_TOOL_NAME,
          pluginId: 'open-pencil.video',
          contributionId: 'video'
        }),
        descriptor()
      ])
    )

    expect(parsed.tools.map((tool) => tool.name)).toEqual([SLIDE_MENU_TOOL_NAME, VIDEO_TOOL_NAME])
    expect(parsed.tools[0]?.inputSchema).toEqual(descriptor().inputSchema)
    expect(parsed.tools[0]?.inputSchema).toMatchObject({
      properties: { config: { additionalProperties: true } }
    })
    expect<unknown>(parsed.tools[0]?.authority).toEqual(authority())
  })

  test('requires exact bounded package authority and rejects forged records', () => {
    const signedAuthority = authority({
      trustSource: 'publisher-signature',
      packageDigest: 'B'.repeat(43),
      publisherId: 'acme',
      publisherKeyId: 'acme-release-v1'
    })
    expect<unknown>(
      parsePluginMCPCatalogResponse(response([descriptor({ authority: signedAuthority })])).tools[0]
        ?.authority
    ).toEqual(signedAuthority)

    const legacy = descriptor()
    Reflect.deleteProperty(legacy, 'authority')
    expect(() => parsePluginMCPCatalogResponse(response([legacy]))).toThrow('authority is required')

    expect(() =>
      parsePluginMCPCatalogResponse(
        response([descriptor({ authority: authority({ extraAuthority: true }) })])
      )
    ).toThrow('extraAuthority is not supported')
    expect(() =>
      parsePluginMCPCatalogResponse({ ...response([descriptor()]), error: 'forged success' })
    ).toThrow('error is not supported on a successful response')
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([descriptor({ authority: authority({ trustSource: 'local-directory' }) })])
      )
    ).toThrow('trustSource is not supported')
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([
          descriptor({
            authority: authority({
              trustSource: 'publisher-signature',
              packageDigest: `app-bundle-sha256:${'A'.repeat(43)}`
            })
          })
        ])
      )
    ).toThrow('packageDigest does not match')
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([descriptor({ authority: authority({ pluginVersion: '1.0.0-beta.1' }) })])
      )
    ).toThrow('stable semantic version')
    expect(() =>
      parsePluginMCPCatalogResponse(
        response([
          descriptor({
            authority: authority({
              packageDigest: 'A'.repeat(PLUGIN_MCP_CATALOG_LIMITS.maxPackageDigestLength + 1)
            })
          })
        ])
      )
    ).toThrow(`at most ${PLUGIN_MCP_CATALOG_LIMITS.maxPackageDigestLength}`)

    let getterInvoked = false
    const forgedAuthority = authority()
    Object.defineProperty(forgedAuthority, 'publisherKeyId', {
      enumerable: true,
      get() {
        getterInvoked = true
        return 'forged-key'
      }
    })
    expect(() =>
      parsePluginMCPCatalogResponse(response([descriptor({ authority: forgedAuthority })]))
    ).toThrow('enumerable data property')
    expect(getterInvoked).toBe(false)
  })

  test('accepts strict bounded v2 command, exporter, and connector parameter schemas', () => {
    const parsed = parsePluginMCPCatalogResponse(
      response([commandDescriptor(), exporterDescriptor(), connectorDescriptor()])
    )

    expect(
      parsed.tools.map(({ name }) => name).sort((left, right) => left.localeCompare(right))
    ).toEqual(
      [AIRTABLE_TOOL_NAME, AUDIT_TOOL_NAME, TOKENS_TOOL_NAME].sort((left, right) =>
        left.localeCompare(right)
      )
    )
    for (const tool of parsed.tools.filter(({ kind }) => kind !== 'connector')) {
      expect(tool.inputSchema).toMatchObject({
        type: 'object',
        required: ['scope'],
        additionalProperties: false
      })
      expect(tool.outputSchema).toMatchObject({
        type: 'object',
        additionalProperties: false,
        properties: {
          data: { type: 'object', additionalProperties: false }
        }
      })
    }
    expect(parsed.tools.find(({ kind }) => kind === 'connector')).toMatchObject({
      name: AIRTABLE_TOOL_NAME,
      pluginId: AIRTABLE_RECORDS_PLUGIN_ID,
      contributionId: AIRTABLE_CONNECTOR_CONTRIBUTION_ID,
      inputSchema: {
        type: 'object',
        required: ['baseId', 'tableId'],
        additionalProperties: false
      }
    })
  })

  test('accepts the live app catalog for an authorized connector without clearing other tools', async () => {
    const store = createAppPluginStore({
      storage: createMemoryAppPluginStateStorage(),
      catalog: createBundledPluginCatalog(),
      activationCompatibilityPolicy: () => ({ ok: true }),
      engineVersion: '0.0.0'
    })
    await store.load()
    await store.install(AIRTABLE_RECORDS_PLUGIN_ID)
    await store.setEnabled(AIRTABLE_RECORDS_PLUGIN_ID, true)

    const live = listAppPluginMCPTools(store, { connectorExposure: () => true })
    const parsed = parsePluginMCPCatalogResponse(response(live.tools, live.revision))
    expect(parsed.tools.some(({ kind }) => kind === 'module')).toBe(true)
    expect(
      parsed.tools.filter(({ pluginId }) => pluginId === SUPABASE_BACKEND_PROVIDER_PLUGIN_ID)
    ).toHaveLength(2)
    for (const tool of parsed.tools.filter(
      ({ pluginId }) => pluginId === SUPABASE_BACKEND_PROVIDER_PLUGIN_ID
    )) {
      expect(tool.outputSchema).toMatchObject({
        type: 'object',
        additionalProperties: false,
        properties: {
          pluginId: { type: 'string', enum: [SUPABASE_BACKEND_PROVIDER_PLUGIN_ID] },
          kind: { type: 'string', enum: ['command'] },
          contributionId: { type: 'string', enum: [tool.contributionId] },
          status: { type: 'string', enum: ['completed', 'cancelled'] },
          data: {
            type: 'object',
            additionalProperties: false,
            properties: {
              safety: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  credentialResolution: { type: 'string', enum: ['forbidden'] },
                  sideEffects: { type: 'string', enum: ['none'] },
                  applyAvailable: { type: 'boolean', enum: [false] }
                }
              }
            }
          }
        }
      })
      expect(tool.outputSchema?.required).toContain('data')
    }
    expect(parsed.tools.find(({ kind }) => kind === 'connector')).toMatchObject({
      pluginId: AIRTABLE_RECORDS_PLUGIN_ID,
      contributionId: AIRTABLE_CONNECTOR_CONTRIBUTION_ID
    })
  })
})

describe('dynamic plugin MCP registration', () => {
  const closeTasks: Array<() => Promise<void>> = []

  afterEach(async () => {
    await Promise.allSettled(closeTasks.splice(0).map((close) => close()))
  })

  test('changes tools/list, emits list_changed, and revalidates calls through the app', async () => {
    const catalog = createPluginMCPCatalog()
    const rpcCalls: Record<string, unknown>[] = []
    let commandFailure: 'domain' | 'rpc' | 'throw' | null = null
    const server = new McpServer({ name: 'plugin-test-server', version: '0.0.0' })
    server.registerTool('static_tool', { inputSchema: z.object({}) }, async () => ({
      content: [{ type: 'text', text: '{}' }]
    }))
    const registration = registerPluginMCPTools(server, {
      catalog,
      async sendRPC(body) {
        rpcCalls.push(body)
        const args = body.args as { pluginId?: unknown }
        if (args.pluginId === 'acme.analytics') {
          if (commandFailure === 'rpc') return { ok: false, error: 'RPC command denied' }
          if (commandFailure === 'domain') {
            return { ok: true, result: { ok: false, error: 'Domain command denied' } }
          }
          if (commandFailure === 'throw') throw new Error('Command transport failed')
          return {
            ok: true,
            result: {
              pluginId: 'acme.analytics',
              kind: 'command',
              contributionId: 'accessibility-audit',
              status: 'completed',
              message: 'Audit completed',
              data: { inserted: true }
            }
          }
        }
        return { ok: true, result: { inserted: true } }
      }
    })
    const client = new Client({ name: 'plugin-test-client', version: '0.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    let listChanged = 0
    client.setNotificationHandler('notifications/tools/list_changed', () => {
      listChanged += 1
    })
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
    closeTasks.push(async () => {
      registration.dispose()
      await client.close()
      await server.close()
    })

    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['static_tool'])

    catalog.replace(response([descriptor()]))
    const listed = (await client.listTools()).tools
    expect(listed.map((tool) => tool.name).sort()).toEqual([SLIDE_MENU_TOOL_NAME, 'static_tool'])
    expect(listed.find((tool) => tool.name === SLIDE_MENU_TOOL_NAME)?.inputSchema).toMatchObject({
      type: 'object',
      properties: {
        document_id: { type: 'string', minLength: 1, maxLength: 128 },
        page_id: { type: 'string', minLength: 1, maxLength: 128 }
      }
    })
    expect(listed.find((tool) => tool.name === SLIDE_MENU_TOOL_NAME)?._meta).toMatchObject({
      openpencil: { authority: authority() }
    })

    const called = await client.callTool({
      name: SLIDE_MENU_TOOL_NAME,
      arguments: { x: 40, document_id: 'document-1', page_id: 'page-1' }
    })
    expect(called.structuredContent).toEqual({ inserted: true })
    expect(rpcCalls).toEqual([
      {
        command: 'plugin_mcp_tool',
        args: {
          document_id: 'document-1',
          page_id: 'page-1',
          name: SLIDE_MENU_TOOL_NAME,
          pluginId: 'open-pencil.slide-menu',
          expectedCatalogRevision: 'revision-1',
          expectedDescriptor: expectedDescriptor(descriptor()),
          args: { x: 40 }
        }
      }
    ])

    catalog.replace(response([commandDescriptor()], 'command-string'))
    const commandTools = (await client.listTools()).tools
    expect(commandTools.map(({ name }) => name).sort()).toEqual([AUDIT_TOOL_NAME, 'static_tool'])
    expect(commandTools.find(({ name }) => name === AUDIT_TOOL_NAME)?.outputSchema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: { data: { type: 'object', additionalProperties: false } }
    })
    const commandCall = await client.callTool({
      name: AUDIT_TOOL_NAME,
      arguments: { scope: 'selection', document_id: 'document-2' }
    })
    expect(commandCall.structuredContent).toMatchObject({
      pluginId: 'acme.analytics',
      kind: 'command',
      contributionId: 'accessibility-audit',
      data: { inserted: true }
    })
    for (const [failure, message] of [
      ['rpc', 'RPC command denied'],
      ['domain', 'Domain command denied'],
      ['throw', 'Command transport failed']
    ] as const) {
      commandFailure = failure
      const failed = await client.callTool({
        name: AUDIT_TOOL_NAME,
        arguments: { scope: 'selection', document_id: 'document-2' }
      })
      expect(failed.isError).toBe(true)
      expect(failed.structuredContent).toBeUndefined()
      expect(JSON.stringify(failed.content)).toContain(message)
    }
    commandFailure = null
    expect(rpcCalls.at(-1)).toEqual({
      command: 'plugin_mcp_tool',
      args: {
        document_id: 'document-2',
        name: AUDIT_TOOL_NAME,
        pluginId: 'acme.analytics',
        expectedCatalogRevision: 'command-string',
        expectedDescriptor: expectedDescriptor(commandDescriptor()),
        args: { scope: 'selection' }
      }
    })

    catalog.replace(response([commandDescriptor(commandInputSchema('integer'))], 'command-integer'))
    const callsBeforeStaleValidation = rpcCalls.length
    const staleCall = await client.callTool({
      name: AUDIT_TOOL_NAME,
      arguments: { scope: 'selection' }
    })
    expect(staleCall.isError).toBe(true)
    expect(JSON.stringify(staleCall.content)).toContain('Input validation error')
    expect(rpcCalls).toHaveLength(callsBeforeStaleValidation)
    await client.callTool({ name: AUDIT_TOOL_NAME, arguments: { scope: 4 } })
    expect(rpcCalls.at(-1)).toMatchObject({
      command: 'plugin_mcp_tool',
      args: { args: { scope: 4 } }
    })

    catalog.replace(response([connectorDescriptor()], 'connector-integer'))
    expect(
      (await client.listTools()).tools
        .map(({ name }) => name)
        .sort((left, right) => left.localeCompare(right))
    ).toEqual([AIRTABLE_TOOL_NAME, 'static_tool'])
    await client.callTool({
      name: AIRTABLE_TOOL_NAME,
      arguments: {
        baseId: 'appBase123',
        tableId: 'tblTable123',
        pageSize: 25,
        document_id: 'document-3'
      }
    })
    expect(rpcCalls.at(-1)).toEqual({
      command: 'plugin_mcp_tool',
      args: {
        document_id: 'document-3',
        name: AIRTABLE_TOOL_NAME,
        pluginId: AIRTABLE_RECORDS_PLUGIN_ID,
        expectedCatalogRevision: 'connector-integer',
        expectedDescriptor: expectedDescriptor(connectorDescriptor()),
        args: { baseId: 'appBase123', tableId: 'tblTable123', pageSize: 25 }
      }
    })

    catalog.replace(
      response([connectorDescriptor(connectorInputSchema('string'))], 'connector-string')
    )
    const callsBeforeConnectorStaleValidation = rpcCalls.length
    const staleConnectorCall = await client.callTool({
      name: AIRTABLE_TOOL_NAME,
      arguments: { baseId: 'appBase123', tableId: 'tblTable123', pageSize: 25 }
    })
    expect(staleConnectorCall.isError).toBe(true)
    expect(JSON.stringify(staleConnectorCall.content)).toContain('Input validation error')
    expect(rpcCalls).toHaveLength(callsBeforeConnectorStaleValidation)
    await client.callTool({
      name: AIRTABLE_TOOL_NAME,
      arguments: { baseId: 'appBase123', tableId: 'tblTable123', pageSize: '25' }
    })
    expect(rpcCalls.at(-1)).toMatchObject({
      command: 'plugin_mcp_tool',
      args: { args: { baseId: 'appBase123', tableId: 'tblTable123', pageSize: '25' } }
    })

    catalog.clear()
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['static_tool'])
    const callsBeforeRemoval = rpcCalls.length
    await expect(
      client.callTool({
        name: AIRTABLE_TOOL_NAME,
        arguments: { baseId: 'appBase123', tableId: 'tblTable123', pageSize: '25' }
      })
    ).rejects.toMatchObject({ code: -32602 })
    expect(rpcCalls).toHaveLength(callsBeforeRemoval)
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
    expect(listChanged).toBeGreaterThanOrEqual(2)
  })

  test('keeps the last verified list only on success and clears it on refresh failure', async () => {
    let responseMode: 'disconnected' | 'invalid' | 'valid' = 'valid'
    const controller = createPluginMCPController({
      async sendRPC(body) {
        expect(body).toEqual({ command: 'plugin_mcp_tools', args: {} })
        if (responseMode === 'disconnected') throw new Error('app disconnected')
        if (responseMode === 'invalid') {
          return response(
            [
              commandDescriptor({
                ...commandInputSchema(),
                additionalProperties: true
              })
            ],
            'invalid-schema'
          )
        }
        return response([descriptor()])
      }
    })
    closeTasks.push(async () => controller.close())

    await controller.refresh()
    expect(controller.catalog.current().tools).toHaveLength(1)
    responseMode = 'invalid'
    await controller.refresh()
    expect(controller.catalog.current()).toEqual({ revision: '', tools: [] })
    responseMode = 'valid'
    await controller.refresh()
    expect(controller.catalog.current().tools).toHaveLength(1)
    responseMode = 'disconnected'
    await controller.refresh()
    expect(controller.catalog.current()).toEqual({ revision: '', tools: [] })
  })

  test('queues an invalidation received while an older catalog request is in flight', async () => {
    let resolveFirst: (value: unknown) => void = () => undefined
    const firstResponse = new Promise<unknown>((resolve) => {
      resolveFirst = resolve
    })
    let calls = 0
    const controller = createPluginMCPController({
      sendRPC() {
        calls += 1
        if (calls === 1) return firstResponse
        return Promise.resolve(
          response(
            [
              descriptor({
                name: VIDEO_TOOL_NAME,
                pluginId: 'open-pencil.video',
                contributionId: 'video'
              })
            ],
            'revision-b'
          )
        )
      }
    })
    closeTasks.push(async () => controller.close())

    const first = controller.refresh()
    const invalidation = controller.refresh()
    expect(calls).toBe(1)
    resolveFirst(response([descriptor()], 'revision-a'))
    await Promise.all([first, invalidation])

    expect(calls).toBe(2)
    expect(controller.catalog.current()).toMatchObject({
      revision: 'revision-b',
      tools: [{ name: VIDEO_TOOL_NAME }]
    })
  })
})
