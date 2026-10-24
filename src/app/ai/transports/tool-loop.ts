import { useEventListener } from '@vueuse/core'
import {
  createUIMessageStream,
  DirectChatTransport,
  stepCountIs,
  ToolLoopAgent,
  type ChatTransport,
  type LanguageModel,
  type ToolExecutionOptions,
  type ToolLoopAgentSettings,
  type ToolSet,
  type UIMessage
} from 'ai'

import type { AIProviderID, ReasoningEffort } from '@open-pencil/core/constants'

import { resumableTransport } from '@/app/ai/chat/history/continuation'
import { maxAgentSteps } from '@/app/ai/chat/preferences'
import { designSystemPromptFor } from '@/app/ai/chat/prompt-policy'
import { chatThinkingLevel } from '@/app/ai/chat/thinking'
import type { RunRecorder, RunRecording } from '@/app/ai/chat/trace/recorder'
import {
  type AIProviderOptions,
  buildReasoningProviderOptions,
  reasoningCallSettings
} from '@/app/ai/models/reasoning/settings'
import type { ThinkingLevel } from '@/app/ai/models/types'
import { createRunPreview } from '@/app/ai/preview/run'
import { createAITools, currentRun, endRun, startRun } from '@/app/ai/tools'
import { aiToolDefinitions, enabledAIToolDefinitions } from '@/app/ai/tools/catalog'
import { aiToolOverrides } from '@/app/ai/tools/preferences'
import { recordModelStepCompleted } from '@/app/diagnostics/events'
import type { AIDiagnosticContext } from '@/app/diagnostics/events/ai'
import type { EditorStore } from '@/app/editor/active-store'
const ANTHROPIC_CACHE_CONTROL = { anthropic: { cacheControl: { type: 'ephemeral' } } } as const
const RESERVED_DIRECT_AI_TOOL_NAMES = new Set(['create_module'])
export type ToolLoopTransportOptions = {
  store: EditorStore
  providerID: AIProviderID
  model: LanguageModel
  effectiveModelID: string
  maxOutputTokens: number
  minReasoningEffort?: ReasoningEffort
  providerTools?: ToolSet
  providerOptions?: ToolLoopAgentSettings['providerOptions']
  reasoningEffort?: string
  /** Read per request; composer changes apply to the next message. */
  thinkingLevel?: () => ThinkingLevel
  onError?: (error: unknown) => void
  diagnosticContext?: AIDiagnosticContext
  recorder?: RunRecorder
}

function supportsAnthropicCaching(providerID: AIProviderID, modelID: string): boolean {
  return (
    providerID === 'anthropic' ||
    providerID === 'anthropic-compatible' ||
    (providerID === 'openrouter' && modelID.startsWith('anthropic/'))
  )
}

export function mergeAIToolSets(applicationTools: ToolSet, providerTools: ToolSet = {}): ToolSet {
  const conflicts = Object.keys(providerTools).filter(
    (name) => name in applicationTools || RESERVED_DIRECT_AI_TOOL_NAMES.has(name)
  )
  if (conflicts.length > 0) {
    throw new Error(
      `Provider tool name conflicts with an application tool: ${conflicts.join(', ')}`
    )
  }
  return { ...applicationTools, ...providerTools }
}

function mergeProviderOptions(
  runtimeOptions: ToolLoopAgentSettings['providerOptions'] | undefined,
  cacheOptions: typeof ANTHROPIC_CACHE_CONTROL | undefined,
  reasoningOptions: AIProviderOptions | undefined
): ToolLoopAgentSettings['providerOptions'] | undefined {
  if (!runtimeOptions && !cacheOptions && !reasoningOptions) return undefined
  const merged: NonNullable<ToolLoopAgentSettings['providerOptions']> = {}
  for (const options of [runtimeOptions, cacheOptions, reasoningOptions])
    for (const [provider, values] of Object.entries(options ?? {}))
      merged[provider] = { ...merged[provider], ...values }
  return merged
}

function callSettings(
  providerID: AIProviderID,
  runtimeOptions: ToolLoopAgentSettings['providerOptions'] | undefined,
  cacheOptions: typeof ANTHROPIC_CACHE_CONTROL | undefined,
  level: ThinkingLevel,
  legacyEffort: string,
  minReasoningEffort?: ReasoningEffort
) {
  const { reasoning, providerOptions } = reasoningCallSettings(
    providerID,
    level,
    minReasoningEffort
  )
  return {
    reasoning,
    providerOptions: mergeProviderOptions(
      runtimeOptions,
      cacheOptions,
      level === 'default'
        ? buildReasoningProviderOptions(providerID, legacyEffort)
        : providerOptions
    )
  }
}

export function createToolLoopTransport({
  store,
  providerID,
  model,
  effectiveModelID,
  maxOutputTokens,
  providerTools,
  providerOptions: runtimeProviderOptions,
  reasoningEffort = '',
  minReasoningEffort,
  thinkingLevel = () => chatThinkingLevel.value,
  onError,
  diagnosticContext = {},
  recorder
}: ToolLoopTransportOptions) {
  const tools = mergeAIToolSets(
    createAITools(store, { diagnosticContext, startedCallCancellation: 'finish' }),
    providerTools
  )
  const preview = createRunPreview(store)
  const renderTool = tools.render
  {
    renderTool.onInputStart = ({ toolCallId, abortSignal }) =>
      preview.start(toolCallId, abortSignal)
    renderTool.onInputDelta = ({ toolCallId, inputTextDelta }) =>
      preview.delta(toolCallId, inputTextDelta)
    renderTool.onInputAvailable = ({ toolCallId }: ToolExecutionOptions<unknown>) =>
      preview.finish(toolCallId)
  }
  const cacheProviderOptions = supportsAnthropicCaching(providerID, effectiveModelID)
    ? ANTHROPIC_CACHE_CONTROL
    : undefined
  function createTransport(
    run: ReturnType<typeof currentRun>,
    recording: RunRecording | undefined
  ) {
    const agent = new ToolLoopAgent({
      model,
      instructions: designSystemPromptFor('direct'),
      tools,
      // The SDK omits request messages unless retained for the trace fingerprint.
      include: recorder ? { requestMessages: true } : undefined,
      maxOutputTokens,
      prepareCall: (options) => {
        const stepLimit = run.maxSteps
        const enabledNames = new Set(
          enabledAIToolDefinitions(aiToolOverrides.value).map((tool) => tool.name)
        )
        if (currentRun(store) === run) preview.clear()
        const offered = Object.fromEntries(
          Object.entries(tools).filter(
            ([name]) =>
              !aiToolDefinitions.some((definition) => definition.name === name) ||
              enabledNames.has(name)
          )
        )
        recording?.offer(offered)
        return {
          ...options,
          stopWhen: stepCountIs(stepLimit),
          tools: offered,
          maxOutputTokens,
          ...callSettings(
            providerID,
            runtimeProviderOptions,
            cacheProviderOptions,
            thinkingLevel(),
            reasoningEffort,
            minReasoningEffort
          )
        }
      },
      onFinish: () => {
        if (currentRun(store) === run) preview.clear()
        endRun(store, run)
        recording?.end('completed')
      },
      onStepFinish: (step) => {
        const { usage } = step
        if (currentRun(store) === run) preview.clear()
        run.currentSteps++
        recording?.step(step)
        recordModelStepCompleted(
          {
            provider: providerID,
            model: effectiveModelID,
            inputTokens: usage.inputTokens ?? null,
            outputTokens: usage.outputTokens ?? null,
            cacheReadTokens: usage.inputTokenDetails.cacheReadTokens ?? null,
            cacheWriteTokens: usage.inputTokenDetails.cacheWriteTokens ?? null
          },
          diagnosticContext
        )
      }
    })

    function handleError(error: unknown): string {
      if (currentRun(store) === run) preview.clear()
      endRun(store, run)
      recording?.fail(error)
      if (currentRun(store) === run) onError?.(error)
      return 'The provider rejected the request.'
    }
    const transport = new DirectChatTransport({
      agent,
      onError: handleError
    }) as ChatTransport<UIMessage>
    return { transport, handleError }
  }
  let latestTransport: ChatTransport<UIMessage> | undefined
  return resumableTransport({
    reconnectToStream: (options) =>
      latestTransport?.reconnectToStream(options) ?? Promise.resolve(null),
    async sendMessages(options) {
      startRun(store, maxAgentSteps.value, effectiveModelID)
      const run = currentRun(store)
      const startedRun = run
      const { sessionId, runId } = diagnosticContext
      const recording =
        sessionId && runId
          ? recorder?.start({
              conversationId: sessionId,
              runId,
              model: { provider: providerID, id: effectiveModelID },
              settings: {
                maxOutputTokens,
                maxSteps: run.maxSteps,
                thinking: thinkingLevel(),
                cache: cacheProviderOptions !== undefined
              },
              instructions: designSystemPromptFor('direct'),
              messages: options.messages
            })
          : undefined
      const startedRecording = recording
      const { transport, handleError } = createTransport(run, recording)
      latestTransport = transport
      const stop = () => {
        endRun(store, startedRun)
        startedRecording?.end('stopped')
      }
      if (options.abortSignal?.aborted) stop()
      else if (options.abortSignal) useEventListener(options.abortSignal, 'abort', stop)
      // DirectChatTransport handles error chunks, but not a rejected underlying stream.
      return createUIMessageStream<UIMessage>({
        execute: async ({ writer }) => {
          writer.merge(await transport.sendMessages(options))
        },
        onError: handleError
      })
    }
  })
}
