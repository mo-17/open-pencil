import { Buffer } from 'node:buffer'
import { resolve } from 'node:path'

// eslint-disable-next-line open-pencil/no-mixed-case-acronym-identifiers -- Upstream export spelling.
import type {
  CallToolResult,
  InputRequiredResult,
  McpServer,
  ServerContext,
  ServerNotification,
  StandardSchemaWithJSON,
  ToolAnnotations
} from '@modelcontextprotocol/server'
// oxlint-disable-next-line @open-pencil/structure/no-mixed-case-acronym-identifiers -- Vendor export spelling.
import { toStandardJsonSchema as toStandardJSONSchema } from '@valibot/to-json-schema'
import * as v from 'valibot'

import type {
  MotionAnimationEncoder,
  MotionExportProgress
} from '@open-pencil/core/io/motion-export'
import { CODEGEN_PROMPT } from '@open-pencil/core/tools'

import type { RPCJSONObject } from '#mcp/json'
import {
  discoverFfmpegMotionEncoders,
  encodeMotionPNGSequenceToolResult
} from '#mcp/motion-export/index'
import {
  fail,
  getDomainFailure,
  MAX_RESULT_BYTES,
  type MCPResult,
  ok,
  resultTooLargeMessage
} from '#mcp/result'
import { prepareRootScopedRPCRequest, type RootScopedRPCSender } from '#mcp/root/scoped-rpc'
import { readFileInput, withFileInput } from '#mcp/tool/input'
import {
  createToolDescriptors,
  getMCPToolDefinitions,
  legacyDocumentToolName
} from '#mcp/tool/manifest'
import type { ToolDescriptor, ToolEffect, ToolPolicy } from '#mcp/tool/metadata'
import { resolveSafePath, writesFileOutput, writeToolOutput } from '#mcp/tool/output'
import { isToolEnabled } from '#mcp/tool/policy'
import { toolInputSchema } from '#mcp/tool/schema'
import { SELECTION_SCOPE_FILE_OUTPUT_ERROR } from '#mcp/tool/scope'

export type RPCSender = RootScopedRPCSender

export interface ToolRequestExtra {
  signal?: AbortSignal
  _meta?: { progressToken?: string | number; [key: string]: unknown }
  sendNotification?: (notification: ServerNotification) => Promise<void>
}

/** SDK v2 request context is nested; retain the host's bounded request facade. */
export function toolRequestExtra(
  context?: ServerContext | ToolRequestExtra
): ToolRequestExtra | undefined {
  if (!context || !('mcpReq' in context)) return context
  return {
    signal: context.mcpReq.signal,
    _meta: context.mcpReq._meta,
    sendNotification: (notification) => context.mcpReq.notify(notification)
  }
}

function failUnlessAborted(error: unknown, meta?: Record<string, unknown>) {
  if (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError') {
    if (error instanceof Error) throw error
    const abort = new Error('MCP request cancelled', { cause: error })
    abort.name = 'AbortError'
    throw abort
  }
  return fail(error, meta)
}

function isMotionExportProgress(value: unknown): value is MotionExportProgress {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return (
    'phase' in value &&
    typeof value.phase === 'string' &&
    'completed' in value &&
    typeof value.completed === 'number' &&
    'total' in value &&
    typeof value.total === 'number'
  )
}

function motionProgressReporter(
  extra: ToolRequestExtra | undefined
): ((progress: unknown) => void) | undefined {
  const token = extra?._meta?.progressToken
  const sendNotification = extra?.sendNotification
  if (token === undefined || !sendNotification) return undefined
  return (value) => {
    if (!isMotionExportProgress(value)) return
    void sendNotification({
      method: 'notifications/progress',
      params: {
        progressToken: token,
        progress: value.completed,
        total: value.total,
        message: `Motion export ${value.phase}`
      }
    }).catch(() => undefined)
  }
}
export type MCPToolSettled = (context: ServerContext) => Promise<void>

/**
 * The document and page a call targets when not the active ones. Every document tool takes them,
 * so they carry no description: their names say it, and list_documents gives the IDs.
 */
const automationTargetSchema = {
  document_id: v.optional(v.string()),
  page_id: v.optional(v.string())
}

// ToolDef outputs are intentionally heterogeneous today. Advertising an open
// object still lets the SDK validate that every successful call supplies
// structuredContent without pretending that a narrower per-tool contract exists.
const toolOutputSchema = toStandardJSONSchema(v.looseObject({}))

function splitAutomationTarget(args: Record<string, unknown>): {
  target: { document_id?: string; page_id?: string }
  args: Record<string, unknown>
} {
  const { document_id, page_id, ...rest } = args
  const target: { document_id?: string; page_id?: string } = {}
  if (typeof document_id === 'string') target.document_id = document_id
  if (typeof page_id === 'string') target.page_id = page_id
  return { target, args: rest }
}

type RPCResponse = {
  ok?: boolean
  result?: unknown
  target?: unknown
  error?: string
}

/** The app's recent files; the server keeps only those `open_document` could reach. */
const recentFilesResultSchema = v.object({
  files: v.array(v.object({ path: v.string(), name: v.string(), updated_at: v.string() }))
})

async function sendCommand(
  sendRPC: RPCSender,
  command: string,
  args: Record<string, unknown>,
  signal?: AbortSignal
): Promise<RPCResponse> {
  const res = (await sendRPC({ command, args }, { signal })) as RPCResponse
  if (res.ok === false) throw new Error(res.error)
  return res
}

function withTarget<T extends object>(body: T, res: RPCResponse): T & { target?: unknown } {
  return res.target ? { ...body, target: res.target } : body
}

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
}

interface PreparedMotionToolCall {
  readonly args: Record<string, unknown>
  readonly encoder?: MotionAnimationEncoder
}

async function prepareMotionToolCall(
  toolName: string,
  args: Record<string, unknown>
): Promise<PreparedMotionToolCall> {
  if (toolName !== 'export_motion_animation' || (args.format !== 'webm' && args.format !== 'mp4')) {
    return { args }
  }
  const format = args.format
  const ffmpeg = await discoverFfmpegMotionEncoders()
  const encoder = ffmpeg.encoders.find((candidate) => candidate.format === format)
  if (!encoder) {
    throw new Error(
      `Motion export format "${format}" is unavailable: ${
        ffmpeg.reason ?? `FFmpeg does not list a ${format} encoder`
      }`
    )
  }
  return { args: { ...args, format: 'png-sequence' }, encoder }
}

interface CompleteToolCallOptions {
  toolName: string
  requestedPath: string | null
  resolvedRoot: string | null
  prepared: PreparedMotionToolCall
  response: unknown
  signal?: AbortSignal
  onProgress?: (progress: unknown) => void
  target: { document_id?: string; page_id?: string }
  startedAt: number
  requestBytes: number
}

interface RPCToolResponse {
  ok?: boolean
  result?: unknown
  error?: string
  meta?: Record<string, unknown>
  target?: Record<string, unknown>
}

function stringifyJSON(value: unknown): string | undefined {
  return JSON.stringify(value)
}

function jsonBytes(value: unknown): number {
  try {
    return Buffer.byteLength(stringifyJSON(value) ?? '', 'utf8')
  } catch {
    return 0
  }
}

function callMeta(
  options: CompleteToolCallOptions,
  response: RPCToolResponse,
  result: unknown
): Record<string, unknown> {
  return {
    openpencil: {
      tool: options.toolName,
      durationMs: Date.now() - options.startedAt,
      requestBytes: options.requestBytes,
      resultBytes: jsonBytes(result),
      requestedTarget: options.target,
      ...(response.target ? { resolvedTarget: response.target } : {}),
      ...(response.meta ? { mutation: response.meta } : {})
    }
  }
}

function attachMeta(result: MCPResult, meta: Record<string, unknown>): MCPResult {
  return { ...result, _meta: { ...result._meta, ...meta } }
}

function imageToolResult(toolName: string, result: RPCJSONObject): MCPResult | undefined {
  if (!('base64' in result) || !('mimeType' in result)) return undefined
  if (typeof result.mimeType !== 'string' || !result.mimeType.startsWith('image/')) return undefined
  const base64 = String(result.base64)
  const bytes = Buffer.byteLength(base64, 'utf8')
  if (bytes > MAX_RESULT_BYTES) {
    return fail(
      new Error(
        resultTooLargeMessage(
          `Image from "${toolName}"`,
          bytes,
          'Export a smaller region or lower the scale/resolution.'
        )
      )
    )
  }
  return {
    content: [
      {
        type: 'image',
        data: base64,
        mimeType: result.mimeType
      }
    ],
    structuredContent: {
      mimeType: result.mimeType,
      byteLength: Buffer.byteLength(base64, 'base64')
    }
  }
}

async function completeToolCall(options: CompleteToolCallOptions): Promise<MCPResult> {
  const { toolName, requestedPath, resolvedRoot, prepared, signal, onProgress } = options
  const response = options.response as RPCToolResponse
  if (response.ok === false) {
    return fail(
      response.error ?? 'OpenPencil RPC failed',
      callMeta(options, response, response.result)
    )
  }
  const domainFailure = getDomainFailure(response.result)
  if (domainFailure) {
    return fail(domainFailure.error, callMeta(options, response, response.result))
  }

  const result = prepared.encoder
    ? ((await encodeMotionPNGSequenceToolResult(
        response.result,
        prepared.encoder,
        signal,
        onProgress
      )) as RPCJSONObject)
    : (response.result as RPCJSONObject | undefined)
  const meta = callMeta(options, response, result)
  if (result && requestedPath && resolvedRoot) {
    const written = await writeToolOutput(toolName, result, requestedPath, resolvedRoot, signal)
    if (written) return attachMeta(written, meta)
  }
  const image = result && imageToolResult(toolName, result)
  return image ? attachMeta(image, meta) : ok(result, toolName, meta)
}

function toolAnnotations(effect: ToolEffect): ToolAnnotations {
  return {
    readOnlyHint: effect === 'read',
    destructiveHint: effect === 'write'
  }
}

function descriptorByName(descriptors: readonly ToolDescriptor[]): Map<string, ToolDescriptor> {
  return new Map(descriptors.map((descriptor) => [descriptor.name, descriptor]))
}

/**
 * The id the agent gave a call in its own conversation, which an app chat shows it under: Codex
 * sends it as `callId`, Claude Code as `claudecode/toolUseId`.
 */
function agentCallId(meta: Record<string, unknown> | undefined): string | undefined {
  const id = meta?.callId ?? meta?.['claudecode/toolUseId']
  return typeof id === 'string' && id.length > 0 && id.length <= 128 ? id : undefined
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
      mcpServer.registerTool<typeof toolOutputSchema, StandardSchemaWithJSON<unknown, Args>>(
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
    }
  }

  for (const def of getMCPToolDefinitions()) {
    const entries = resolvedRoot ? withFileInput(def.name, def.input.entries) : def.input.entries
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
            ? await readFileInput(def.name, toolArgs, resolvedRoot)
            : toolArgs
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
        'List open OpenPencil documents/tabs with their IDs, file paths, current pages, and pages.',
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
        ? 'Save the current document to a .fig file, or a .jam file for a board. If path is provided, it must be inside the configured MCP root.'
        : 'Save the current document to a .fig file, or a .jam file for a board. Saves to the file the document is open from, and fails when it has none.',
      inputSchema: resolvedRoot
        ? v.strictObject({
            path: v.optional(
              v.pipe(
                v.string(),
                v.minLength(1),
                v.description(
                  'Path for the .fig file, or .jam for a board, absolute or relative to the MCP root'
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
        description: 'Open a .fig or .pen file from inside the configured MCP root.',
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
        description:
          'Create a new empty document with an optional save path inside the configured MCP root.',
        inputSchema: v.strictObject({
          path: v.optional(
            v.pipe(
              v.string(),
              v.minLength(1),
              v.description('Path for the new file, absolute or relative to the MCP root')
            )
          ),
          ...automationTargetSchema
        }),
        outputSchema: toolOutputSchema
      },
      async (
        args: { path?: string; document_id?: string; page_id?: string },
        extra?: ToolRequestExtra
      ) => {
        try {
          const safePath =
            args.path !== undefined ? await resolveSafePath(args.path, resolvedRoot) : undefined
          const { target } = splitAutomationTarget(args)
          const result = await sendRPC(
            {
              command: 'new_document',
              args: { ...target, path: safePath?.realPath, agent: agent(extra?._meta) }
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
}

/** A registered tool as `call_mcp_tool` runs it: its input, and its handler. */
interface CallableTool {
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
function registerCallTool(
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
