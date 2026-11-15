// eslint-disable-next-line open-pencil/no-mixed-case-acronym-identifiers -- Upstream export spelling.
import type {
  CallToolResult,
  InputRequiredResult,
  McpServer,
  ServerContext,
  ToolAnnotations
} from '@modelcontextprotocol/server'
import * as v from 'valibot'

import { fail } from '#mcp/result'
import type { ToolDescriptor, ToolEffect } from '#mcp/tool/metadata'
import type { MCPToolSettled } from '#mcp/tool/registration'
import { toolInputSchema } from '#mcp/tool/schema'

export function toolAnnotations(effect: ToolEffect): ToolAnnotations {
  return {
    readOnlyHint: effect === 'read',
    destructiveHint: effect === 'write'
  }
}

export function descriptorByName(
  descriptors: readonly ToolDescriptor[]
): Map<string, ToolDescriptor> {
  return new Map(descriptors.map((descriptor) => [descriptor.name, descriptor]))
}

/** A registered tool as `call_mcp_tool` runs it: its input, and its handler. */
export interface CallableTool {
  run: (args: unknown, context: ServerContext) => Promise<CallToolResult | InputRequiredResult>
}

const callToolInputSchema = v.strictObject({
  toolName: v.pipe(v.string(), v.description('The OpenPencil tool, such as create_shape')),
  arguments: v.optional(
    v.pipe(v.record(v.string(), v.unknown()), v.description('The arguments its schema describes'))
  )
})

/**
 * Antigravity CLI holds back the tools past its schema budget and tells its model to call them
 * through `call_mcp_tool`, which it does not provide over ACP; this is that tool. It runs only the
 * tools this session registered, after checking the arguments as a direct call would.
 */
export function registerCallTool(
  mcpServer: McpServer,
  callable: ReadonlyMap<string, CallableTool>,
  onToolSettled: MCPToolSettled | undefined
): void {
  mcpServer.registerTool(
    'call_mcp_tool',
    {
      description:
        'Call an OpenPencil tool by name, with the arguments its schema describes. Use it for the OpenPencil tools that are not loaded as functions.',
      inputSchema: toolInputSchema(callToolInputSchema),
      annotations: toolAnnotations('write')
    },
    async ({ toolName, arguments: args = {} }, context) => {
      try {
        const tool = callable.get(toolName)
        if (!tool) return fail(new Error(`No OpenPencil tool named "${toolName}"`))
        return await tool.run(args, context)
      } finally {
        await onToolSettled?.(context)
      }
    }
  )
}
