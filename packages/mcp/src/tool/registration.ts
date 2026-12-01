import { resolve } from 'node:path'

// eslint-disable-next-line open-pencil/no-mixed-case-acronym-identifiers -- Upstream export spelling.
import type { McpServer, ServerContext, StandardSchemaWithJSON } from '@modelcontextprotocol/server'
// oxlint-disable-next-line @open-pencil/structure/no-mixed-case-acronym-identifiers -- Vendor export spelling.
import { toStandardJsonSchema as toStandardJSONSchema } from '@valibot/to-json-schema'
import * as v from 'valibot'

import { CODEGEN_PROMPT, toolInputFor } from '@open-pencil/core/tools'
import { DOCUMENT_KINDS, type DocumentKind } from '@open-pencil/scene-graph'

import { askPath, type PathConsent } from '#mcp/consent'
import type { RPCJSONObject } from '#mcp/json'
import { fail, type MCPResult, ok } from '#mcp/result'
import { prepareRootScopedRPCRequest } from '#mcp/root/scoped-rpc'
import { readFileInput, withFileInput } from '#mcp/tool/input'
import { createDocumentKindTools } from '#mcp/tool/document-kinds'
import {
  createToolDescriptors,
  getMCPToolDefinitions,
  legacyDocumentToolName
} from '#mcp/tool/manifest'
import type { ToolPolicy } from '#mcp/tool/metadata'
import { resolveSafePath, withoutOutputPath, writesFileOutput } from '#mcp/tool/output'
import { isToolEnabled } from '#mcp/tool/policy'
import {
  automationTargetSchema,
  sendCommand,
  splitAutomationTarget,
  withTarget,
  type RPCSender
} from '#mcp/tool/rpc'
import { toolInputSchema } from '#mcp/tool/schema'
import { SELECTION_SCOPE_FILE_OUTPUT_ERROR } from '#mcp/tool/scope'

import {
  agentCallId,
  jsonBytes,
  prepareMotionToolCall,
  completeToolCall,
  failUnlessAborted
} from './registration/completion'
import {
  descriptorByName,
  type CallableTool,
  toolAnnotations,
  registerCallTool
} from './registration/descriptors'
import {
  type ToolRequestExtra,
  toolRequestExtra,
  motionProgressReporter,
  type RPCResponse
} from './registration/rpc'
export { type ToolRequestExtra, toolRequestExtra } from './registration/rpc'

/** The app's recent files; the server keeps only those `open_document` could reach. */
const recentFilesResultSchema = v.object({
  files: v.array(v.object({ path: v.string(), name: v.string(), updated_at: v.string() }))
})

export type MCPToolSettled = (context: ServerContext) => Promise<void>

// ToolDef outputs are intentionally heterogeneous today. Advertising an open
// object still lets the SDK validate that every successful call supplies
// structuredContent without pretending that a narrower per-tool contract exists.
const toolOutputSchema = toStandardJSONSchema(v.looseObject({}))

/** Who sends a session's tool calls: any MCP client, or an ACP or Pi harness chat in the app. */
export const MCP_AGENT_KINDS = ['mcp', 'acp', 'harness'] as const

export type MCPAgentKind = (typeof MCP_AGENT_KINDS)[number]

/** The session tool calls come from, so the app can show the client as an agent at work. */
export interface MCPAgentSession {
  id: string
  kind: MCPAgentKind
  /** The app chat the session belongs to, from its `x-openpencil-chat` header. */
  chat?: string
  /**
   * Whether the client loads tools only up to a total schema size, from its
   * `x-openpencil-defers-tools` header: the session gets `call_mcp_tool`, and tool schemas
   * leave out `document_id` and `page_id`, since its calls go to its chat's document.
   */
  defersTools?: boolean
}

export interface RegisterToolsOptions {
  policy: ToolPolicy
  mcpRoot?: string | null
  sendRPC: RPCSender
  agentSession?: MCPAgentSession
  /** Transport lifecycle cleanup after tool execution, including cancellation. */
  onToolSettled?: MCPToolSettled
  /** Asked before a tool reads or writes a file its caller named. */
  pathConsent?: PathConsent
}

export function registerTools(mcpServer: McpServer, options: RegisterToolsOptions): void {
  const { policy, sendRPC, agentSession } = options
  // Sent with each tool call: the session, the client's name once it has introduced itself,
  // and for an app chat's agent, the chat and the call's id in it.
  const agent = (meta: Record<string, unknown> | undefined) => {
    if (!agentSession) return undefined
    const session = {
      session: agentSession.id,
      kind: agentSession.kind,
      client: mcpServer.server.getClientVersion()?.name
    }
    if (!agentSession.chat) return session
    return { ...session, chat: agentSession.chat, call: agentCallId(meta) }
  }
  const resolvedRoot = options.mcpRoot ? resolve(options.mcpRoot) : null
  const consent = askPath(options.pathConsent, () => mcpServer.server.getClientVersion()?.name)
  const descriptors = descriptorByName(createToolDescriptors(resolvedRoot !== null))
  const callable = new Map<string, CallableTool>()
  const register = <Args>(
    name: string,
    toolOptions: {
      description?: string
      inputSchema: v.GenericSchema<unknown, Args>
      advertised?: v.GenericSchema
      outputSchema?: typeof toolOutputSchema
    },
    handler: (args: Args, extra: ToolRequestExtra | undefined) => MCPResult | Promise<MCPResult>
  ) => {
    const descriptor = descriptors.get(name)
    if (!descriptor) throw new Error(`Missing MCP tool descriptor for "${name}"`)
    if (!isToolEnabled(descriptor, policy)) return
    const inputSchema = toolOptions.inputSchema
    const tool: CallableTool = {
      run: async (args, context) => {
        const parsed = v.safeParse(inputSchema, args)
        if (!parsed.success) {
          return fail(
            new Error(`Invalid arguments for ${name}:
${v.summarize(parsed.issues)}`)
          )
        }
        return handler(parsed.output, toolRequestExtra(context))
      }
    }
    const legacyName = legacyDocumentToolName(name)
    const names = legacyName ? [name, legacyName] : [name]
    for (const registeredName of names) {
      callable.set(registeredName, tool)
      const registered = mcpServer.registerTool<typeof toolOutputSchema, StandardSchemaWithJSON<unknown, Args>>(
        registeredName,
        {
          description: toolOptions.description ?? descriptor.description,
          inputSchema: toolInputSchema(inputSchema, toolOptions.advertised),
          outputSchema: toolOutputSchema,
          annotations: toolAnnotations(descriptor.effect),
          _meta: { 'openpencil/capabilities': descriptor.capabilities }
        },
        async (args, context) => {
          try {
            return await handler(args, toolRequestExtra(context))
          } finally {
            await options.onToolSettled?.(context)
          }
        }
      )
      if (descriptor.documentKinds) kindTools.add(registered, descriptor.documentKinds)
    }
  }

  const kindTools = createDocumentKindTools(sendRPC)
  for (const def of getMCPToolDefinitions()) {
    const input = toolInputFor(def, 'mcp')
    const entries = resolvedRoot ? withFileInput(def.name, input.entries) : input.entries
    register(
      def.name,
      {
        description: def.description,
        inputSchema: v.strictObject({ ...entries, ...automationTargetSchema }),
        // Still accepted, but every byte counts for a client that loads tools up to a size.
        advertised: agentSession?.defersTools ? v.strictObject(entries) : undefined
      },
      async (args: Record<string, unknown>, extra?: ToolRequestExtra) => {
        const startedAt = Date.now()
        let requestBytes = jsonBytes(args)
        let target: { document_id?: string; page_id?: string } = {}
        try {
          const split = splitAutomationTarget(args)
          target = split.target
          const toolArgs = split.args
          if (
            policy.scope === 'selection' &&
            writesFileOutput(def.name) &&
            toolArgs.path !== undefined
          )
            return fail(new Error(SELECTION_SCOPE_FILE_OUTPUT_ERROR))
          const requestedPath =
            writesFileOutput(def.name) && typeof toolArgs.path === 'string' ? toolArgs.path : null
          if (def.name === 'export_motion_animation' && requestedPath && !resolvedRoot) {
            return fail(
              new Error(
                'export_motion_animation requires OPENPENCIL_MCP_ROOT so output can be written safely'
              )
            )
          }
          const appArgs = resolvedRoot
            ? await readFileInput(def.name, toolArgs, resolvedRoot, consent(def.name, 'read'))
            : withoutOutputPath(def.name, toolArgs)
          const prepared = await prepareMotionToolCall(def.name, appArgs)
          requestBytes = jsonBytes({ target, args: prepared.args })
          const onProgress =
            def.name === 'export_motion_animation' ? motionProgressReporter(extra) : undefined
          const result = await sendRPC(
            {
              command: 'tool',
              args: {
                ...target,
                name: def.name,
                args: prepared.args,
                agent: agent(extra?._meta),
                ...(policy.scope === 'selection' ? { scope: policy.scope } : {})
              }
            },
            { signal: extra?.signal, onProgress }
          )
          return await completeToolCall({
            toolName: def.name,
            requestedPath,
            resolvedRoot,
            consent: consent(def.name, 'write'),
            prepared,
            response: result,
            signal: extra?.signal,
            onProgress,
            target,
            startedAt,
            requestBytes
          })
        } catch (e) {
          return failUnlessAborted(e, {
            openpencil: {
              tool: def.name,
              durationMs: Date.now() - startedAt,
              requestBytes,
              requestedTarget: target
            }
          })
        }
      }
    )
  }

  register(
    'list_documents',
    {
      description:
        'List open documents with their IDs, kinds (design, board, slides), paths, and pages; ' +
        'tools for a kind, such as the slide tools for decks, are listed while one is open.',
      inputSchema: v.strictObject({})
    },
    async (_args: Record<string, never>, extra?: ToolRequestExtra) => {
      try {
        const result = await sendRPC(
          { command: 'list_documents', args: {} },
          { signal: extra?.signal }
        )
        const res = result as {
          ok?: boolean
          result?: unknown
          error?: string
        }
        if (res.ok === false) return fail(res.error ?? 'OpenPencil RPC failed')
        kindTools.follow(res.result)
        return ok(res.result ?? {})
      } catch (e) {
        return failUnlessAborted(e)
      }
    }
  )

  register(
    'save_document',
    {
      description: resolvedRoot
        ? 'Save the current document to a .fig file, a .jam file for a board, or a .deck file for slides. If path is provided, it must be inside the configured MCP root.'
        : 'Save the current document to a .fig file, a .jam file for a board, or a .deck file for slides. Saves to the file the document is open from, and fails when it has none.',
      inputSchema: resolvedRoot
        ? v.strictObject({
            path: v.optional(
              v.pipe(
                v.string(),
                v.minLength(1),
                v.description(
                  'Path for the .fig file, .jam for a board, or .deck for slides, absolute or relative to the MCP root'
                )
              )
            ),
            ...automationTargetSchema
          })
        : v.strictObject({ ...automationTargetSchema })
    },
    async (
      args: { path?: string; document_id?: string; page_id?: string },
      extra?: ToolRequestExtra
    ) => {
      try {
        const { target } = splitAutomationTarget(args)
        const preparedSave = await prepareRootScopedRPCRequest(
          {
            command: 'save_file',
            args: {
              ...target,
              agent: agent(extra?._meta),
              ...(args.path === undefined ? {} : { path: args.path })
            }
          },
          resolvedRoot,
          sendRPC,
          { signal: extra?.signal },
          { markPathlessSaveForRevalidation: true }
        )
        if (preparedSave.safePath) await consent('save_document', 'write')(preparedSave.safePath.realPath)
        const result = await sendRPC(preparedSave.body, {
          signal: extra?.signal
        })
        const res = result as {
          ok?: boolean
          result?: unknown
          target?: unknown
          error?: string
        }
        if (res.ok === false) return fail(res.error ?? 'OpenPencil RPC failed')
        const response: { saved: true; path?: string; target?: unknown } = {
          saved: true
        }
        if (preparedSave.safePath) response.path = preparedSave.safePath.resolved
        if (res.target) response.target = res.target
        return ok(response)
      } catch (e) {
        return failUnlessAborted(e)
      }
    }
  )

  if (resolvedRoot) {
    register(
      'open_document',
      {
        inputSchema: v.strictObject({
          path: v.pipe(
            v.string(),
            v.minLength(1),
            v.description('Path to the design file, absolute or relative to the MCP root')
          ),
          ...automationTargetSchema
        }),
        outputSchema: toolOutputSchema
      },
      async (
        args: { path: string; document_id?: string; page_id?: string },
        extra?: ToolRequestExtra
      ) => {
        try {
          const safe = await resolveSafePath(args.path, resolvedRoot)
          // The app reads the file, and saves to it later, so opening asks to write it too.
          await consent('open_document', 'write')(safe.realPath)
          const { target } = splitAutomationTarget(args)
          const result = await sendRPC(
            {
              command: 'open_file',
              args: { ...target, path: safe.realPath, agent: agent(extra?._meta) }
            },
            { signal: extra?.signal }
          )
          const res = result as {
            ok?: boolean
            result?: unknown
            target?: unknown
            error?: string
          }
          if (res.ok === false) return fail(res.error ?? 'OpenPencil RPC failed')
          void kindTools.refresh()
          const response: { opened: true; target?: unknown } = { opened: true }
          if (res.target) response.target = res.target
          return ok(response)
        } catch (e) {
          return failUnlessAborted(e)
        }
      }
    )

    register('list_recent_documents', { inputSchema: v.strictObject({}) }, async () => {
      try {
        const res = await sendCommand(sendRPC, 'list_recent_documents', {})
        const { files } = v.parse(recentFilesResultSchema, res.result)
        const insideRoot = await Promise.all(
          files.map((file) =>
            resolveSafePath(file.path, resolvedRoot).then(
              () => true,
              () => false
            )
          )
        )
        return ok({ files: files.filter((_, index) => insideRoot[index]) })
      } catch (e) {
        return fail(e)
      }
    })

    register(
      'create_document',
      {
        inputSchema: v.strictObject({
          path: v.optional(
            v.pipe(
              v.string(),
              v.minLength(1),
              v.description(
                'Path for the new .fig file, .jam for a board, or .deck for slides, absolute or relative to the MCP root'
              )
            )
          ),
          kind: v.optional(
            v.pipe(
              v.picklist(DOCUMENT_KINDS),
              v.description(
                'A design, a board, or a slide deck; by default the kind path saves as, or else a design'
              )
            )
          ),
          ...automationTargetSchema
        }),
        outputSchema: toolOutputSchema
      },
      async (
        args: { path?: string; kind?: DocumentKind; document_id?: string; page_id?: string },
        extra?: ToolRequestExtra
      ) => {
        try {
          const safePath =
            args.path !== undefined ? await resolveSafePath(args.path, resolvedRoot) : undefined
          if (safePath) await consent('create_document', 'write')(safePath.realPath)
          const { target } = splitAutomationTarget(args)
          const result = await sendRPC(
            {
              command: 'new_document',
              args: { ...target, path: safePath?.realPath, kind: args.kind, agent: agent(extra?._meta) }
            },
            { signal: extra?.signal }
          )
          const res = result as {
            ok?: boolean
            result?: unknown
            target?: unknown
            error?: string
          }
          if (res.ok === false) return fail(res.error ?? 'OpenPencil RPC failed')
          void kindTools.refresh()
          const response: { created: true; target?: unknown } = {
            created: true
          }
          if (res.target) response.target = res.target
          return ok(response)
        } catch (e) {
          return failUnlessAborted(e)
        }
      }
    )
  }

  const closeEntries = {
    unsaved: v.optional(
      v.pipe(
        v.picklist(['error', 'save', 'discard']),
        v.description(
          'What to do with unsaved changes: "error" (default) fails, "save" saves first, "discard" drops them'
        )
      )
    ),
    ...automationTargetSchema
  }

  register(
    'close_document',
    {
      inputSchema: resolvedRoot
        ? v.strictObject({
            ...closeEntries,
            path: v.optional(
              v.pipe(
                v.string(),
                v.minLength(1),
                v.description(
                  'With unsaved "save": .fig path for a document never saved, inside the MCP root'
                )
              )
            )
          })
        : v.strictObject(closeEntries)
    },
    async (
      args: {
        unsaved?: 'error' | 'save' | 'discard'
        path?: string
        document_id?: string
        page_id?: string
      },
      extra
    ) => {
      try {
        const { target } = splitAutomationTarget(args)
        // An app chat's agent closes the chat's document unless it names another.
        const rpcArgs: Record<string, unknown> = { ...target, agent: agent(extra?._meta) }
        if (args.unsaved) rpcArgs.unsaved = args.unsaved
        if (args.path !== undefined) rpcArgs.path = args.path
        const prepared = await prepareRootScopedRPCRequest(
          { command: 'close_document', args: rpcArgs },
          resolvedRoot,
          sendRPC,
          { signal: extra?.signal }
        )
        if (prepared.safePath) await consent('close_document', 'write')(prepared.safePath.realPath)
        const res = (await sendRPC(prepared.body, { signal: extra?.signal })) as RPCResponse
        if (res.ok === false) throw new Error(res.error)
        const closed = (res.result as { closed?: boolean } | undefined)?.closed === true
        return ok(withTarget({ closed }, res))
      } catch (e) {
        return fail(e)
      }
    }
  )

  register(
    'activate_document',
    {
      inputSchema: v.strictObject({
        document_id: v.pipe(v.string(), v.description('Document/tab ID from list_documents')),
        page_id: automationTargetSchema.page_id
      })
    },
    async (args: { document_id: string; page_id?: string }, extra) => {
      try {
        const { target } = splitAutomationTarget(args)
        const res = await sendCommand(sendRPC, 'activate_document', {
          ...target,
          agent: agent(extra?._meta)
        })
        return ok(withTarget({ activated: true }, res))
      } catch (e) {
        return fail(e)
      }
    }
  )

  for (const command of ['undo', 'redo'] as const) {
    register(
      command,
      { inputSchema: v.strictObject({ ...automationTargetSchema }) },
      async (args, extra) => {
        try {
          const { target } = splitAutomationTarget(args)
          const res = await sendCommand(sendRPC, command, {
            ...target,
            agent: agent(extra?._meta)
          })
          return ok(withTarget({ ...(res.result as RPCJSONObject | undefined) }, res))
        } catch (e) {
          return fail(e)
        }
      }
    )
  }

  register('get_settings', { inputSchema: v.strictObject({}) }, async () => {
    try {
      const res = await sendCommand(sendRPC, 'get_settings', {})
      return ok(res.result ?? {})
    } catch (e) {
      return fail(e)
    }
  })

  register(
    'update_settings',
    {
      inputSchema: v.strictObject({
        settings: v.pipe(
          v.record(v.string(), v.unknown()),
          v.description(
            'Partial settings, e.g. {"appearance":{"theme":"light"},"editing":{"snapping":{"pixelGrid":false}}}. Unknown keys and invalid values are rejected.'
          )
        )
      })
    },
    async (args: { settings: Record<string, unknown> }) => {
      try {
        // Echo only the applied patch: with get_settings disabled, writing must not read.
        await sendCommand(sendRPC, 'update_settings', {
          settings: args.settings
        })
        return ok({ updated: args.settings })
      } catch (e) {
        return fail(e)
      }
    }
  )

  register(
    'get_codegen_prompt',
    {
      description:
        'Get design-to-code generation guidelines. Call before generating frontend code.',
      inputSchema: v.strictObject({})
    },
    async () => ok({ prompt: CODEGEN_PROMPT })
  )

  if (agentSession?.defersTools) registerCallTool(mcpServer, callable, options.onToolSettled)
  // A session starts with the tools for the kinds of document the app has open.
  void kindTools.refresh()
}
