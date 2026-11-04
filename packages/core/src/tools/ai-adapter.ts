/**
 * Adapter: tool definitions → Vercel AI SDK `tool()` objects.
 *
 * Converts ParamDef types to valibot schemas and wraps execute
 * functions with FigmaAPI instantiation.
 */

import type { valibotSchema as createValibotSchema } from '@ai-sdk/valibot'
// oxlint-disable-next-line open-pencil/no-mixed-case-acronym-identifiers -- Vendor export spelling.
import { toStandardJsonSchema as toStandardJSONSchema } from '@valibot/to-json-schema'
import type { JSONValue, tool as createTool, ToolResultPart, ToolSet } from 'ai'
import { isEmptyObject } from 'es-toolkit'
import type * as valibot from 'valibot'

import { abortError, isAbortError } from '#core/async-work'
import type { FigmaAPI } from '#core/figma-api'

// eslint-disable-next-line open-pencil/no-mixed-case-acronym-identifiers -- Upstream export spelling.
import { isAtomicTool, isToolExposed, type ToolCtx, type ToolDef } from './schema'

export interface ToolLogEntry {
  tool: string
  args: Record<string, unknown>
  result: unknown
  error?: string
  /** What the tool threw, kept for diagnostics; the model gets only `error`. */
  cause?: unknown
  timestamp: number
  durationMs: number
  mutates: boolean
  /** For mutating tools: snapshot of target node props before execution */
  nodeBefore?: Record<string, unknown>
  /** For mutating tools: snapshot of target node props after execution */
  nodeAfter?: Record<string, unknown>
  /** Props that didn't change despite the tool reporting success */
  unchangedProps?: string[]
  /** True when this exact tool+args combo was already called in the session */
  isDuplicate?: boolean
}

export interface ToolDebugLog {
  entries: ToolLogEntry[]
  /** Detect repeated tool calls with identical args */
  duplicates: Array<{
    tool: string
    args: Record<string, unknown>
    count: number
  }>
  /** Entries where mutating tool succeeded but node didn't change */
  noopMutations: ToolLogEntry[]
  /** Total bytes of tool results sent to model (rough token proxy) */
  totalResultBytes: number
}

export interface StepBudget {
  current: number
  max: number
}

export type AIAdapterExecutionStatus = 'success' | 'error' | 'aborted'

export interface AIAdapterExecutionContext {
  toolCallId?: string
  args: Record<string, unknown>
  signal?: AbortSignal
  status: AIAdapterExecutionStatus
  result?: unknown
  error?: unknown
}

export interface AIAdapterOptions {
  getFigma: () => FigmaAPI
  /** A host may finish a started call after Stop; queued calls still abort. Defaults to abort. */
  startedCallCancellation?: 'abort' | 'finish'
  /** Share this key across adapter instances that mutate the same SceneGraph. */
  mutationKey?: object
  getToolContext?: (def: ToolDef, args: Record<string, unknown>) => ToolCtx | undefined
  onBeforeExecute?: (
    def: ToolDef,
    context: Pick<AIAdapterExecutionContext, 'args' | 'signal' | 'toolCallId'>
  ) => void
  executeTool?: (
    def: ToolDef,
    figma: FigmaAPI,
    args: Record<string, unknown>,
    context?: ToolCtx
  ) => Promise<unknown>
  onAfterExecute?: (def: ToolDef, context: AIAdapterExecutionContext) => Promise<void> | void
  onFlashNodes?: (nodeIds: string[]) => void
  onToolLog?: (entry: ToolLogEntry) => void
  getStepBudget?: () => StepBudget
  /**
   * Encodes a tool's image again for the model, such as a PNG as WebP for a provider that takes
   * it. The result keeps the tool's own image, so another connection can still be sent that one.
   */
  encodeModelImage?: (image: ModelImage) => Promise<ModelImage>
}

export interface ModelImage {
  /** Base64. */
  data: string
  mediaType: string
}

const STEP_WARNING_THRESHOLD = 5
const TOOL_ABORT_MESSAGE = 'Tool execution cancelled'
const MUTATION_QUEUES = new WeakMap<object, Promise<void>>()

export function serializeToolMutation<T>(mutationKey: object, run: () => Promise<T>): Promise<T> {
  const previous = MUTATION_QUEUES.get(mutationKey) ?? Promise.resolve()
  const queued = previous.then(run, run)
  MUTATION_QUEUES.set(
    mutationKey,
    queued.then(
      () => undefined,
      () => undefined
    )
  )
  return queued
}

function appendStepWarning(result: unknown, budget: StepBudget): unknown {
  const remaining = budget.max - budget.current
  if (remaining > STEP_WARNING_THRESHOLD) return result
  const warning = `⚠ ${remaining} steps remaining out of ${budget.max}. Wrap up: finish critical fixes, skip polish. User can send "continue" for more steps.`
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    return { ...result, _warning: warning }
  }
  return { result, _warning: warning }
}

function extractIdsFromArray(arr: unknown[]): string[] {
  const ids: string[] = []
  for (const item of arr) {
    if (item && typeof item === 'object' && 'id' in item && typeof item.id === 'string') {
      ids.push(item.id)
    }
  }
  return ids
}

function extractNodeIds(result: unknown): string[] {
  if (!result || typeof result !== 'object') return []
  if ('deleted' in result && typeof result.deleted === 'string') return []
  const ids: string[] = []
  if ('id' in result && typeof result.id === 'string') ids.push(result.id)
  if ('selection' in result && Array.isArray(result.selection))
    ids.push(...extractIdsFromArray(result.selection))
  if ('results' in result && Array.isArray(result.results))
    ids.push(...extractIdsFromArray(result.results))
  return ids
}

function captureNodeSnapshot(
  figma: FigmaAPI,
  args: Record<string, unknown>
): Record<string, unknown> | undefined {
  const targetId = args.id as string | undefined
  if (!targetId) return undefined
  const raw = figma.graph.getNode(targetId)
  if (!raw) return undefined
  return Object.fromEntries(Object.entries(structuredClone(raw)))
}

function emitToolLog(
  options: AIAdapterOptions,
  def: ToolDef,
  args: Record<string, unknown>,
  startTime: number,
  figma: FigmaAPI,
  nodeBefore: Record<string, unknown> | undefined,
  execResult: unknown,
  failure?: { error: string; cause: unknown }
): void {
  if (!options.onToolLog) return

  let nodeAfter: Record<string, unknown> | undefined
  let unchangedProps: string[] | undefined

  if (def.mutates && !failure) {
    nodeAfter = captureNodeSnapshot(figma, args)
    if (nodeBefore && nodeAfter) {
      unchangedProps = detectUnchangedProps(def.name, args, nodeBefore, nodeAfter)
    }
  }

  options.onToolLog({
    tool: def.name,
    args,
    result: execResult,
    error: failure?.error,
    cause: failure?.cause,
    timestamp: startTime,
    durationMs: Date.now() - startTime,
    mutates: !!def.mutates,
    nodeBefore,
    nodeAfter,
    unchangedProps: unchangedProps?.length ? unchangedProps : undefined
  })
}

function isRejectedToolResult(result: unknown): boolean {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false
  if ('ok' in result && result.ok === false) return true
  return !('ok' in result && result.ok === true) && 'error' in result && result.error != null
}

interface ToolExecutionOutcome {
  context: AIAdapterExecutionContext
  primaryError?: unknown
  result?: unknown
}

async function executeToolDefinition(
  def: ToolDef,
  options: AIAdapterOptions,
  figma: FigmaAPI,
  args: Record<string, unknown>,
  hostContext: ToolCtx | undefined,
  signal: AbortSignal | undefined
): Promise<ToolExecutionOutcome> {
  try {
    options.onBeforeExecute?.(def, {
      args,
      signal,
      toolCallId: hostContext?.toolCallId
    })
    if (signal?.aborted) throw abortError(TOOL_ABORT_MESSAGE)
    const toolContext = { ...hostContext, signal }
    const result = options.executeTool
      ? await options.executeTool(def, figma, args, toolContext)
      : await def.loadFonts(figma, args).then(() => def.execute(figma, args, toolContext))
    if (signal?.aborted && !isAtomicTool(def) && options.startedCallCancellation !== 'finish')
      throw abortError(TOOL_ABORT_MESSAGE)
    return {
      context: {
        args,
        signal,
        toolCallId: hostContext?.toolCallId,
        status: isRejectedToolResult(result) ? 'error' : 'success',
        result
      },
      result
    }
  } catch (error) {
    return {
      context: {
        args,
        signal,
        toolCallId: hostContext?.toolCallId,
        status: isAbortError(error, signal) ? 'aborted' : 'error',
        error
      },
      primaryError: error
    }
  }
}

async function executeAfterHook(
  def: ToolDef,
  options: AIAdapterOptions,
  context: AIAdapterExecutionContext
): Promise<unknown> {
  try {
    await options.onAfterExecute?.(def, context)
    return undefined
  } catch (error) {
    return error
  }
}

function throwIfToolCancelled(
  signal: AbortSignal | undefined,
  primaryError: unknown,
  afterError: unknown
): void {
  if (signal?.aborted || isAbortError(primaryError, signal) || isAbortError(afterError, signal)) {
    throw abortError(TOOL_ABORT_MESSAGE)
  }
}

function finishToolExecution(
  def: ToolDef,
  options: AIAdapterOptions,
  args: Record<string, unknown>,
  startTime: number,
  figma: FigmaAPI,
  nodeBefore: Record<string, unknown> | undefined,
  outcome: ToolExecutionOutcome,
  afterError: unknown
): unknown {
  const failure = outcome.primaryError ?? afterError
  if (failure !== undefined) {
    const errorMsg = toolFailureMessage(failure)
    emitToolLog(options, def, args, startTime, figma, nodeBefore, null, {
      error: errorMsg,
      cause: failure
    })
    return { error: errorMsg }
  }

  if (outcome.context.status === 'success' && def.mutates && options.onFlashNodes) {
    const ids = extractNodeIds(outcome.result)
    if (ids.length > 0) options.onFlashNodes(ids)
  }
  emitToolLog(
    options,
    def,
    args,
    startTime,
    figma,
    nodeBefore,
    outcome.result,
    outcome.context.status === 'error'
      ? {
          error: toolFailureMessage(
            outcome.result && typeof outcome.result === 'object' && 'error' in outcome.result
              ? outcome.result.error
              : outcome.result
          ),
          cause: undefined
        }
      : undefined
  )
  const budget = options.getStepBudget?.()
  return budget ? appendStepWarning(outcome.result, budget) : outcome.result
}

function toolFailureMessage(failure: unknown): string {
  if (failure instanceof Error) return failure.message
  if (typeof failure === 'string') return failure
  if (typeof failure === 'symbol') return failure.description ?? 'Tool execution failed'
  if (typeof failure === 'function') return failure.name || 'Tool execution failed'
  try {
    return JSON.stringify(failure)
  } catch {
    return 'Tool execution failed'
  }
}

async function executeAdapterTool(
  def: ToolDef,
  options: AIAdapterOptions,
  args: Record<string, unknown>,
  figma: FigmaAPI,
  hostContext: ToolCtx,
  signal: AbortSignal | undefined
): Promise<unknown> {
  const startTime = Date.now()
  if (signal?.aborted) throw abortError(TOOL_ABORT_MESSAGE)
  const nodeBefore = def.mutates && options.onToolLog ? captureNodeSnapshot(figma, args) : undefined
  const outcome = await executeToolDefinition(def, options, figma, args, hostContext, signal)
  const afterError = await executeAfterHook(def, options, outcome.context)

  // A successful synchronous property transaction is already committed before
  // asynchronous font work. Preserve its truthful result if cancellation arrives later.
  if (outcome.primaryError || afterError) {
    throwIfToolCancelled(signal, outcome.primaryError, afterError)
  } else if (!isAtomicTool(def) && options.startedCallCancellation !== 'finish') {
    throwIfToolCancelled(signal, undefined, undefined)
  }
  return finishToolExecution(def, options, args, startTime, figma, nodeBefore, outcome, afterError)
}

function isImageOutput(
  output: unknown
): output is { base64: string; mimeType: string; [key: string]: unknown } {
  return (
    typeof output === 'object' &&
    output !== null &&
    'base64' in output &&
    typeof output.base64 === 'string' &&
    'mimeType' in output &&
    typeof output.mimeType === 'string' &&
    output.mimeType.startsWith('image/')
  )
}

export function toolsToAI(
  tools: ToolDef[],
  options: AIAdapterOptions,
  deps: {
    v?: typeof valibot
    valibotSchema?: typeof createValibotSchema
    tool: typeof createTool
  }
): ToolSet {
  const { tool } = deps
  const result: ToolSet = {}
  // Vercel AI may execute tool calls from the same model step concurrently.
  // SceneGraph mutations and their host-side after hooks (layout, fonts, undo)
  // form one transaction, so keep them in a single lane. Read-only tools can
  // still run concurrently.
  const mutationKey = options.mutationKey ?? {}
  // Every request sends the whole conversation, so each image is encoded once, not per request.
  const encodedImages = new Map<string, Promise<ModelImage>>()
  const modelImage = (toolCallId: string, image: ModelImage): Promise<ModelImage> => {
    const { encodeModelImage } = options
    if (!encodeModelImage) return Promise.resolve(image)
    let encoded = encodedImages.get(toolCallId)
    if (!encoded) {
      encoded = encodeModelImage(image).catch((error: unknown) => {
        console.warn('[AI] Sending a tool image as the tool returned it:', error)
        return image
      })
      encodedImages.set(toolCallId, encoded)
    }
    return encoded
  }

  for (const def of tools) {
    if (!isToolExposed(def, 'ai')) continue

    const toolOpts: Record<string, unknown> = {
      description: def.description,
      inputSchema: toStandardJSONSchema(def.input),
      execute: (
        args: Record<string, unknown>,
        execution?: { abortSignal?: AbortSignal; toolCallId?: string }
      ) => {
        // Capture the originating host session before waiting for another mutation's hooks.
        const figma = options.getFigma()
        const hostContext = {
          ...options.getToolContext?.(def, args),
          toolCallId: execution?.toolCallId
        }
        const signal = execution?.abortSignal ?? hostContext.signal
        const run = () => executeAdapterTool(def, options, args, figma, hostContext, signal)

        return def.mutates ? serializeToolMutation(mutationKey, run) : run()
      }
    }

    // Image results reach the model as files, with their metadata as text. Typed against the
    // SDK, because a shape it does not know fails the next step's prompt validation.
    toolOpts.toModelOutput = async ({
      toolCallId,
      output
    }: {
      toolCallId: string
      output: unknown
    }): Promise<ToolResultPart['output']> => {
      if (isImageOutput(output)) {
        const { base64, mimeType, ...metadata } = output
        const { data, mediaType } = await modelImage(toolCallId, {
          data: base64,
          mediaType: mimeType
        })
        const image = {
          type: 'file' as const,
          mediaType,
          data: { type: 'data' as const, data }
        }
        return !isEmptyObject(metadata)
          ? {
              type: 'content',
              value: [{ type: 'text', text: JSON.stringify(metadata) }, image]
            }
          : { type: 'content', value: [image] }
      }
      return { type: 'json', value: output as JSONValue }
    }

    result[def.name] = tool(toolOpts as never)
  }

  return result
}

/**
 * Map from tool arg names to the SceneNode property they affect.
 * Only needed where the arg name differs from the node prop name.
 */
const ARG_TO_NODE_PROP: Record<string, string> = {
  color: 'fills',
  corner_radius: 'cornerRadius',
  font_size: 'fontSize',
  font_weight: 'fontWeight',
  text: 'text',
  visible: 'visible',
  opacity: 'opacity',
  direction: 'layoutMode',
  spacing: 'itemSpacing',
  name: 'name',
  rotation: 'rotation',
  value: 'opacity',
  mode: 'blendMode'
}

/** Args that are parameters to the tool, not node properties to track */
const SKIP_ARGS: Partial<Record<string, Set<string>>> = {
  set_effects: new Set(['type', 'color', 'offset_x', 'offset_y', 'radius', 'spread']),
  set_fill: new Set(['type', 'color']),
  set_stroke: new Set(['type', 'color']),
  set_layout: new Set([
    'align',
    'counter_align',
    'padding',
    'padding_horizontal',
    'padding_vertical'
  ])
}

function detectUnchangedProps(
  toolName: string,
  args: Record<string, unknown>,
  before: Record<string, unknown>,
  after: Record<string, unknown>
): string[] {
  const skipSet = SKIP_ARGS[toolName]
  const unchanged: string[] = []
  for (const [argKey, argVal] of Object.entries(args)) {
    if (argKey === 'id' || argVal === undefined) continue
    if (skipSet?.has(argKey)) continue
    const nodeProp = ARG_TO_NODE_PROP[argKey] ?? argKey
    const beforeVal = before[nodeProp]
    const afterVal = after[nodeProp]
    if (beforeVal !== undefined && afterVal !== undefined) {
      const bStr = JSON.stringify(beforeVal)
      const aStr = JSON.stringify(afterVal)
      if (bStr === aStr) {
        unchanged.push(nodeProp)
      }
    }
  }
  return unchanged
}

export function buildDebugLog(entries: ToolLogEntry[]): ToolDebugLog {
  const callCounts = new Map<
    string,
    { args: Record<string, unknown>; count: number; mutates: boolean }
  >()
  const noopMutations: ToolLogEntry[] = []
  let totalResultBytes = 0

  for (const entry of entries) {
    totalResultBytes += JSON.stringify(entry.result ?? '').length

    const key = `${entry.tool}:${JSON.stringify(entry.args)}`
    const existing = callCounts.get(key)
    if (existing) {
      existing.count++
      if (entry.mutates) entry.isDuplicate = true
    } else {
      callCounts.set(key, {
        args: entry.args,
        count: 1,
        mutates: entry.mutates
      })
    }

    if (entry.mutates && !entry.error && entry.unchangedProps?.length) {
      noopMutations.push(entry)
    }
  }

  const duplicates: ToolDebugLog['duplicates'] = []
  for (const [key, { args, count, mutates }] of callCounts) {
    if (count > 1 && mutates) {
      const tool = key.split(':')[0]
      duplicates.push({ tool, args, count })
    }
  }

  return { entries, duplicates, noopMutations, totalResultBytes }
}
