import type { McpServer as MCPServer, RegisteredTool } from '@modelcontextprotocol/server'
import { z } from 'zod'

import { hasErrorName } from '@open-pencil/std/errors'

import { fail, getDomainFailure, ok } from '#mcp/result'
import type { MCPResult } from '#mcp/result'
import { unrefTimer } from '#mcp/timers'
import {
  PLUGIN_MCP_CATALOG_LIMITS,
  type PluginMCPCatalogSnapshot,
  type PluginMCPToolCallDescriptor,
  type PluginMCPToolCallRequest,
  type PluginMCPToolDescriptor
} from '#mcp/tool/plugin/contract'
import type { RPCSender, ToolRequestExtra } from '#mcp/tool/registration'

import { parsePluginMCPCatalogResponse, record } from './catalog/validation'
export { parsePluginMCPCatalogResponse } from './catalog/validation'

export { PLUGIN_MCP_CATALOG_LIMITS }

export type {
  PluginMCPCatalogSnapshot,
  PluginMCPToolAuthority,
  PluginMCPToolCallDescriptor,
  PluginMCPToolCallRequest,
  PluginMCPToolDescriptor,
  PluginMCPToolKind
} from '#mcp/tool/plugin/contract'

type CatalogListener = (snapshot: PluginMCPCatalogSnapshot) => void

const EMPTY_SNAPSHOT: PluginMCPCatalogSnapshot = Object.freeze({
  revision: '',
  tools: Object.freeze([])
})

const AUTOMATION_TARGET_PROPERTIES = Object.freeze({
  document_id: Object.freeze({
    type: 'string',
    description: 'Optional OpenPencil document/tab ID to target',
    minLength: 1,
    maxLength: PLUGIN_MCP_CATALOG_LIMITS.maxIdentityLength
  }),
  page_id: Object.freeze({
    type: 'string',
    description: 'Optional page ID to target within the document',
    minLength: 1,
    maxLength: PLUGIN_MCP_CATALOG_LIMITS.maxIdentityLength
  })
})

function snapshotFingerprint(snapshot: PluginMCPCatalogSnapshot): string {
  return JSON.stringify(snapshot)
}

export function createPluginMCPCatalog() {
  let snapshot = EMPTY_SNAPSHOT
  let fingerprint = snapshotFingerprint(snapshot)
  const listeners = new Set<CatalogListener>()

  function current(): PluginMCPCatalogSnapshot {
    return snapshot
  }

  function replace(value: unknown): boolean {
    const next = parsePluginMCPCatalogResponse(value)
    const nextFingerprint = snapshotFingerprint(next)
    if (nextFingerprint === fingerprint) return false
    snapshot = next
    fingerprint = nextFingerprint
    for (const listener of listeners) listener(snapshot)
    return true
  }

  function clear(): boolean {
    if (snapshot.tools.length === 0 && snapshot.revision === '') return false
    snapshot = EMPTY_SNAPSHOT
    fingerprint = snapshotFingerprint(snapshot)
    for (const listener of listeners) listener(snapshot)
    return true
  }

  function get(name: string): PluginMCPToolDescriptor | undefined {
    return snapshot.tools.find((tool) => tool.name === name)
  }

  function subscribe(listener: CatalogListener): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  return { clear, current, get, replace, subscribe }
}

export type PluginMCPCatalog = ReturnType<typeof createPluginMCPCatalog>

export function createPluginMCPController(options: {
  sendRPC: RPCSender
  pollIntervalMs?: number
}) {
  const catalog = createPluginMCPCatalog()
  const pollIntervalMs = options.pollIntervalMs ?? 2_000
  let refreshGeneration = 0
  let inFlight: Promise<boolean> | null = null
  let refreshPending = false
  let pollTimer: ReturnType<typeof setInterval> | undefined
  let closed = false

  function refresh(): Promise<boolean> {
    if (closed) return Promise.resolve(false)
    if (inFlight) {
      refreshPending = true
      const current = inFlight
      return current.then(() => {
        const queued = inFlight
        return queued && queued !== current ? queued : false
      })
    }
    const generation = ++refreshGeneration
    const task = options
      .sendRPC({ command: 'plugin_mcp_tools', args: {} })
      .then((response) => {
        if (generation !== refreshGeneration) return false
        return catalog.replace(response)
      })
      .catch(() => {
        if (generation !== refreshGeneration) return false
        return catalog.clear()
      })
      .finally(() => {
        if (inFlight !== task) return
        inFlight = null
        if (refreshPending && !closed) {
          refreshPending = false
          void refresh()
        }
      })
    inFlight = task
    return inFlight
  }

  function clear(): boolean {
    refreshGeneration += 1
    refreshPending = false
    inFlight = null
    return catalog.clear()
  }

  function startPolling(): void {
    if (closed || pollTimer) return
    pollTimer = setInterval(() => {
      void refresh()
    }, pollIntervalMs)
    unrefTimer(pollTimer)
  }

  function stopPolling(): void {
    clearInterval(pollTimer)
    pollTimer = undefined
  }

  function close(): void {
    closed = true
    stopPolling()
    clear()
  }

  return { catalog, clear, close, refresh, startPolling, stopPolling }
}

function toolInputSchema(descriptor: PluginMCPToolDescriptor): z.ZodType {
  const properties = record(
    descriptor.inputSchema.properties ?? {},
    'pluginTool.inputSchema.properties'
  )
  return z.fromJSONSchema({
    ...descriptor.inputSchema,
    properties: {
      ...properties,
      ...AUTOMATION_TARGET_PROPERTIES
    }
  })
}

function toolOutputSchema(descriptor: PluginMCPToolDescriptor): z.ZodType {
  return descriptor.outputSchema ? z.fromJSONSchema(descriptor.outputSchema) : z.looseObject({})
}

function splitAutomationTarget(args: Record<string, unknown>): {
  target: { document_id?: string; page_id?: string }
  args: Record<string, unknown>
} {
  const { document_id, page_id, ...rest } = args
  return {
    target: {
      ...(typeof document_id === 'string' ? { document_id } : {}),
      ...(typeof page_id === 'string' ? { page_id } : {})
    },
    args: rest
  }
}

function pluginCallMeta(
  descriptor: PluginMCPToolDescriptor,
  target: { document_id?: string; page_id?: string }
): Record<string, unknown> {
  return {
    openpencil: {
      tool: descriptor.name,
      pluginId: descriptor.pluginId,
      contributionId: descriptor.contributionId,
      kind: descriptor.kind,
      authority: descriptor.authority,
      requestedTarget: target
    }
  }
}

function callDescriptor(descriptor: PluginMCPToolDescriptor): PluginMCPToolCallDescriptor {
  return Object.freeze({
    name: descriptor.name,
    ...(descriptor.title === undefined ? {} : { title: descriptor.title }),
    pluginId: descriptor.pluginId,
    kind: descriptor.kind,
    contributionId: descriptor.contributionId,
    authority: descriptor.authority
  })
}

function sameCallDescriptor(
  left: PluginMCPToolCallDescriptor,
  right: PluginMCPToolCallDescriptor
): boolean {
  return (
    left.name === right.name &&
    left.title === right.title &&
    left.pluginId === right.pluginId &&
    left.kind === right.kind &&
    left.contributionId === right.contributionId &&
    left.authority.trustSource === right.authority.trustSource &&
    left.authority.packageDigest === right.authority.packageDigest &&
    left.authority.pluginVersion === right.authority.pluginVersion &&
    left.authority.publisherId === right.authority.publisherId &&
    left.authority.publisherKeyId === right.authority.publisherKeyId &&
    left.authority.adapterId === right.authority.adapterId
  )
}

async function callPluginTool(
  catalog: PluginMCPCatalog,
  sendRPC: RPCSender,
  expectedCatalogRevision: string,
  expectedDescriptor: PluginMCPToolCallDescriptor,
  hasOutputSchema: boolean,
  args: Record<string, unknown>,
  extra?: ToolRequestExtra
): Promise<MCPResult> {
  const snapshot = catalog.current()
  const descriptor = catalog.get(expectedDescriptor.name)
  if (
    snapshot.revision !== expectedCatalogRevision ||
    !descriptor ||
    !sameCallDescriptor(callDescriptor(descriptor), expectedDescriptor)
  ) {
    return pluginToolFailure(
      `Plugin tool "${expectedDescriptor.name}" catalog authority changed; refresh tools/list before calling it`,
      undefined,
      hasOutputSchema
    )
  }
  const { target, args: toolArgs } = splitAutomationTarget(args)
  const meta = pluginCallMeta(descriptor, target)
  try {
    // The app resolves the installed/enabled contribution again immediately before
    // execution. This closes the uninstall/disable race between tools/list and tools/call.
    const request: PluginMCPToolCallRequest<Record<string, unknown>> = {
      name: expectedDescriptor.name,
      pluginId: expectedDescriptor.pluginId,
      expectedCatalogRevision,
      expectedDescriptor,
      args: toolArgs
    }
    const response = (await sendRPC(
      {
        command: 'plugin_mcp_tool',
        args: {
          ...target,
          ...request
        }
      },
      { signal: extra?.signal }
    )) as { ok?: boolean; result?: unknown; error?: string }
    if (response.ok === false) {
      return pluginToolFailure(response.error ?? 'Plugin MCP tool failed', meta, hasOutputSchema)
    }
    const domainFailure = getDomainFailure(response.result)
    if (domainFailure) return pluginToolFailure(domainFailure.error, meta, hasOutputSchema)
    return ok(response.result, descriptor.name, meta)
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'name' in error &&
      hasErrorName(error, 'AbortError')
    ) {
      throw error
    }
    return pluginToolFailure(error, meta, hasOutputSchema)
  }
}

function pluginToolFailure(
  error: unknown,
  meta: Record<string, unknown> | undefined,
  hasOutputSchema: boolean
): MCPResult {
  const result = fail(error, meta)
  if (!hasOutputSchema) return result
  // The MCP SDK client validates structuredContent whenever it is present, even
  // for isError results. Do not feed its success-only output schema an error
  // envelope; the required text content and isError flag remain intact.
  const { structuredContent: _structuredContent, ...failure } = result
  return failure
}

export function registerPluginMCPTools(
  mcpServer: MCPServer,
  options: { catalog: PluginMCPCatalog; sendRPC: RPCSender }
): { dispose: () => void } {
  const registered = new Map<string, { fingerprint: string; tool: RegisteredTool }>()

  function reconcile(snapshot: PluginMCPCatalogSnapshot): void {
    const nextNames = new Set(snapshot.tools.map((tool) => tool.name))
    for (const [name, registration] of registered) {
      if (nextNames.has(name)) continue
      registration.tool.remove()
      registered.delete(name)
    }
    for (const descriptor of snapshot.tools) {
      const expectedDescriptor = callDescriptor(descriptor)
      const fingerprint = JSON.stringify([snapshot.revision, descriptor])
      const previous = registered.get(descriptor.name)
      if (previous?.fingerprint === fingerprint) continue
      if (previous) {
        // A catalog replacement may keep the stable tool name while changing its
        // schema or ownership metadata. Remove and re-register so no stale callback
        // or input validator survives the revision change.
        previous.tool.remove()
        registered.delete(descriptor.name)
      }
      const tool = mcpServer.registerTool(
        descriptor.name,
        {
          ...(descriptor.title ? { title: descriptor.title } : {}),
          description: descriptor.description,
          inputSchema: toolInputSchema(descriptor),
          outputSchema: toolOutputSchema(descriptor),
          _meta: {
            openpencil: {
              pluginId: descriptor.pluginId,
              contributionId: descriptor.contributionId,
              kind: descriptor.kind,
              authority: descriptor.authority,
              catalogRevision: snapshot.revision
            }
          }
        },
        (args, extra) =>
          callPluginTool(
            options.catalog,
            options.sendRPC,
            snapshot.revision,
            expectedDescriptor,
            descriptor.outputSchema !== undefined,
            record(args, `pluginTool.${descriptor.name}.args`),
            { signal: extra.mcpReq.signal }
          )
      )
      registered.set(descriptor.name, { fingerprint, tool })
    }
  }

  reconcile(options.catalog.current())
  const unsubscribe = options.catalog.subscribe(reconcile)
  return {
    dispose() {
      unsubscribe()
      for (const registration of registered.values()) registration.tool.remove()
      registered.clear()
    }
  }
}
