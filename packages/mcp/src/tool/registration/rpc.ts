// eslint-disable-next-line open-pencil/no-mixed-case-acronym-identifiers -- Upstream export spelling.
import type { ServerContext, ServerNotification } from '@modelcontextprotocol/server'

import type { MotionExportProgress } from '@open-pencil/core/io/motion-export'

import { type RootScopedRPCSender } from '#mcp/root/scoped-rpc'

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

export function motionProgressReporter(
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

export function splitAutomationTarget(args: Record<string, unknown>): {
  target: { document_id?: string; page_id?: string }
  args: Record<string, unknown>
} {
  const { document_id, page_id, ...rest } = args
  const target: { document_id?: string; page_id?: string } = {}
  if (typeof document_id === 'string') target.document_id = document_id
  if (typeof page_id === 'string') target.page_id = page_id
  return { target, args: rest }
}

export type RPCResponse = {
  ok?: boolean
  result?: unknown
  target?: unknown
  error?: string
}

export async function sendCommand(
  sendRPC: RPCSender,
  command: string,
  args: Record<string, unknown>,
  signal?: AbortSignal
): Promise<RPCResponse> {
  const res = (await sendRPC({ command, args }, { signal })) as RPCResponse
  if (res.ok === false) throw new Error(res.error)
  return res
}

export function withTarget<T extends object>(body: T, res: RPCResponse): T & { target?: unknown } {
  return res.target ? { ...body, target: res.target } : body
}
