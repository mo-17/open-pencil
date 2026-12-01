import { Buffer } from 'node:buffer'

import type { MotionAnimationEncoder } from '@open-pencil/core/io/motion-export'
import { hasErrorName } from '@open-pencil/std/errors'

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
import { withFileOutputHint, writeToolOutput } from '#mcp/tool/output'

export function failUnlessAborted(error: unknown, meta?: Record<string, unknown>) {
  if (error && typeof error === 'object' && 'name' in error && hasErrorName(error, 'AbortError')) {
    if (error instanceof Error) throw error
    const abort = new Error('MCP request cancelled', { cause: error })
    abort.name = 'AbortError'
    throw abort
  }
  return fail(error, meta)
}

interface PreparedMotionToolCall {
  readonly args: Record<string, unknown>
  readonly encoder?: MotionAnimationEncoder
}

export async function prepareMotionToolCall(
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
  consent?: (path: string) => Promise<void>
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

export function jsonBytes(value: unknown): number {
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

export async function completeToolCall(options: CompleteToolCallOptions): Promise<MCPResult> {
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
    const written = await writeToolOutput(toolName, result, requestedPath, resolvedRoot, signal, options.consent)
    if (written) return attachMeta(written, meta)
  }
  const image = result && imageToolResult(toolName, result)
  return image
    ? attachMeta(image, meta)
    : ok(withFileOutputHint(toolName, result, resolvedRoot !== null), toolName, meta)
}

/**
 * The id the agent gave a call in its own conversation, which an app chat shows it under: Codex
 * sends it as `callId`, Claude Code as `claudecode/toolUseId`.
 */
export function agentCallId(meta: Record<string, unknown> | undefined): string | undefined {
  const id = meta?.callId ?? meta?.['claudecode/toolUseId']
  return typeof id === 'string' && id.length > 0 && id.length <= 128 ? id : undefined
}
