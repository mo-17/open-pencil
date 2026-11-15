import { describe, afterEach, beforeEach, expect, test } from 'bun:test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server'
import { z } from 'zod'

import { remoteMCPSettingsSnapshot, replaceRemoteMCPSettings } from '@/app/ai/mcp'
import { createRemoteMCPRuntime, namespacedRemoteMCPToolName } from '@/app/ai/mcp/runtime'
import { type RemoteMCPServer, type RemoteMCPSettings } from '@/app/ai/mcp/types'

import { executeAITool } from '#tests/helpers/ai/tools'

let originalSettings: RemoteMCPSettings

beforeEach(() => {
  originalSettings = remoteMCPSettingsSnapshot()
})

afterEach(() => {
  replaceRemoteMCPSettings(originalSettings)
})

describe('remote MCP HTTP runtime', () => {
  test('completes a real Streamable HTTP handshake and approved tool call over loopback', async () => {
    const protocolMethods: string[] = []
    const serverErrors: unknown[] = []
    let toolCalls = 0
    const serverTransport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      enableJsonResponse: true
    })
    const mcpServer = new McpServer({ name: 'open-pencil-loopback-test', version: '1' })
    mcpServer.registerTool(
      'echo.value',
      {
        description: 'Echo a value over the real MCP protocol',
        inputSchema: { value: z.string() }
      },
      ({ value }) => {
        toolCalls += 1
        return Promise.resolve({ content: [{ type: 'text' as const, text: `echo:${value}` }] })
      }
    )
    const httpServer = createServer((request, response) => {
      void (async () => {
        if (request.url !== '/mcp') {
          response.writeHead(404).end('Not found')
          return
        }
        const chunks: Uint8Array[] = []
        for await (const chunk of request) chunks.push(chunk)
        const body = Buffer.concat(chunks).toString('utf8')
        const parsedBody: unknown = body ? JSON.parse(body) : undefined
        if (
          parsedBody &&
          typeof parsedBody === 'object' &&
          'method' in parsedBody &&
          typeof parsedBody.method === 'string'
        )
          protocolMethods.push(parsedBody.method)
        const result = await serverTransport.handleRequest(
          new Request('http://127.0.0.1/mcp', {
            method: request.method,
            headers: Object.fromEntries(
              Object.entries(request.headers).flatMap(([key, value]) =>
                value === undefined ? [] : [[key, Array.isArray(value) ? value.join(', ') : value]]
              )
            ),
            ...(body ? { body } : {})
          })
        )
        response.writeHead(result.status, Object.fromEntries(result.headers.entries()))
        response.end(Buffer.from(await result.arrayBuffer()))
      })().catch((error: unknown) => {
        serverErrors.push(error)
        if (!response.headersSent) response.writeHead(500)
        response.end()
      })
    })
    let runtime: Awaited<ReturnType<typeof createRemoteMCPRuntime>> | undefined
    let executionError: unknown
    const cleanupErrors: unknown[] = []

    try {
      await mcpServer.connect(serverTransport)
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error) => reject(error)
        httpServer.once('error', onError)
        httpServer.listen(0, '127.0.0.1', () => {
          httpServer.off('error', onError)
          resolve()
        })
      })
      const address = httpServer.address() as AddressInfo
      const loopbackServer: RemoteMCPServer = {
        id: 'mcp-1111111111111111',
        name: 'Loopback protocol test',
        transport: {
          type: 'streamable-http',
          url: `http://127.0.0.1:${address.port}/mcp`
        },
        auth: { type: 'none' }
      }
      runtime = await createRemoteMCPRuntime([loopbackServer.id], {
        servers: [loopbackServer],
        resolveBearerToken: () => Promise.resolve(null)
      })
      const toolName = namespacedRemoteMCPToolName(loopbackServer.id, 'echo.value')
      const remoteTool = runtime.tools[toolName]

      expect(remoteTool.needsApproval).toBeTrue()
      expect(remoteTool.execute).toBeDefined()
      expect(protocolMethods).toContain('initialize')
      expect(protocolMethods).toContain('notifications/initialized')
      expect(protocolMethods).toContain('tools/list')

      const result = await executeAITool(
        remoteTool,
        { value: 'hello' },
        { toolCallId: 'tool-loopback', messages: [] }
      )

      expect(result).toEqual({ content: [{ type: 'text', text: 'echo:hello' }] })
      expect(protocolMethods).toContain('tools/call')
      expect(toolCalls).toBe(1)
      expect(serverErrors).toEqual([])
    } catch (error) {
      executionError = error
    } finally {
      try {
        await runtime?.dispose()
      } catch (error) {
        cleanupErrors.push(error)
      }
      try {
        await mcpServer.close()
      } catch (error) {
        cleanupErrors.push(error)
      }
      if (httpServer.listening) {
        try {
          await new Promise<void>((resolve, reject) => {
            httpServer.close((error) => {
              if (error) reject(error)
              else resolve()
            })
          })
        } catch (error) {
          cleanupErrors.push(error)
        }
      }
    }
    if (executionError !== undefined) {
      if (cleanupErrors.length > 0) {
        throw new AggregateError(
          [executionError, ...cleanupErrors],
          'Loopback MCP test failed and cleanup was incomplete'
        )
      }
      throw executionError
    }
    if (cleanupErrors.length > 0) {
      throw new AggregateError(cleanupErrors, 'Failed to clean up loopback MCP test server')
    }
  })
})
