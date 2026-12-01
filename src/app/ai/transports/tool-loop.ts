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

import type { ContextLimits } from '@/app/ai/chat/compaction/limits'
import { messagesSinceCompaction } from '@/app/ai/chat/compaction/marker'
import { createStepCompaction } from '@/app/ai/chat/compaction/steps'
import { resumableTransport } from '@/app/ai/chat/history/continuation'
import type { ReplyUsage } from '@/app/ai/chat/metadata'
import { maxAgentSteps } from '@/app/ai/chat/preferences'
import { designSystemPromptFor } from '@/app/ai/chat/prompt-policy'
import { chatThinkingLevel } from '@/app/ai/chat/thinking'
import type { RunRecorder, RunRecording } from '@/app/ai/chat/trace/recorder'
import { promptCachingOptions } from '@/app/ai/models/caching'
import {
  type AIProviderOptions,
  buildReasoningProviderOptions,
  reasoningCallSettings
} from '@/app/ai/models/reasoning/settings'
import type { ThinkingLevel } from '@/app/ai/models/types'
import { createRunPreview } from '@/app/ai/preview/run'
import { providerTakesWebPImages } from '@/app/ai/providers/tool-images'
import { skillCatalog } from '@/app/ai/skills/catalog'
import { appSkillLibrary, type SkillLibrary } from '@/app/ai/skills/library'
import { createSkillTools, SKILL_TOOL_NAMES } from '@/app/ai/skills/tools'
import { createAITools, currentRun, endRun, startRun } from '@/app/ai/tools'
import { aiToolDefinitions, enabledAIToolDefinitions } from '@/app/ai/tools/catalog'
import { encodeWebPModelImage } from '@/app/ai/tools/model-image'
import { aiToolOverrides } from '@/app/ai/tools/preferences'
import { recordModelStepCompleted } from '@/app/diagnostics/events'
import type { AIDiagnosticContext } from '@/app/diagnostics/events/ai'
import type { EditorStore } from '@/app/editor/active-store'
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
  skills?: SkillLibrary
  /**
   * Whether the person has a message waiting to go in mid-turn. The run then ends once the
   * current step's tool calls finish, and the chat sends that message next.
   */
  yieldWhen?: () => boolean
  /** The model's context limits, for compacting between steps; the Design model's by default. */
  contextLimits?: () => Promise<ContextLimits | null>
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
  cacheOptions: AIProviderOptions | undefined,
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
  cacheOptions: AIProviderOptions | undefined,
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
  recorder,
  skills = appSkillLibrary,
  yieldWhen = () => false,
  contextLimits
}: ToolLoopTransportOptions) {
  const tools = mergeAIToolSets(
    {
      ...createAITools(
        store,
        { diagnosticContext, startedCallCancellation: 'finish' },
        providerTakesWebPImages(providerID) ? encodeWebPModelImage : undefined
      ),
      ...createSkillTools(() => offeredSkills)
    },
    providerTools
  )
  const modelSkills = () => skills.enabled().filter((skill) => skill.modelInvocable)
  let offeredSkills = modelSkills()
  let instructions = designSystemPromptFor('direct')
  const stepCompaction = createStepCompaction(model, contextLimits)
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
  const cacheProviderOptions = promptCachingOptions(providerID, effectiveModelID)
  function createTransport(
    run: ReturnType<typeof currentRun>,
    recording: RunRecording | undefined
  ) {
    let lastStep: { inputTokens: number; outputTokens: number } | null = null
    let firstRequestTokens: number | undefined
    const agent = new ToolLoopAgent({
      model,
      instructions,
      prepareStep: (step) => stepCompaction.prepareStep(step),
      tools,
      // The SDK omits request messages unless retained for the trace fingerprint.
      include: recorder ? { requestMessages: true } : undefined,
      maxOutputTokens,
      prepareCall: (options) => {
        const stepLimit = run.maxSteps
        const enabledNames = new Set(
          enabledAIToolDefinitions(aiToolOverrides.value, store.state.documentKind).map((tool) => tool.name)
        )
        if (offeredSkills.length > 0) for (const name of SKILL_TOOL_NAMES) enabledNames.add(name)
        if (currentRun(store) === run) preview.clear()
        const offered = Object.fromEntries(
          Object.entries(tools).filter(([name]) =>
            SKILL_TOOL_NAMES.includes(name)
              ? offeredSkills.length > 0
              : !aiToolDefinitions.some((definition) => definition.name === name) ||
                enabledNames.has(name)
          )
        )
        recording?.offer(offered)
        return {
          ...options,
          instructions,
          stopWhen: [stepCountIs(stepLimit), () => yieldWhen()],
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
        if (usage.inputTokens !== undefined) {
          lastStep = { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens ?? 0 }
          firstRequestTokens ??= usage.inputTokens
        }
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
      onError: handleError,
      messageMetadata: ({ part }) => {
        const compacted = stepCompaction.metadataFor(part)
        if (compacted) return compacted
        if (part.type !== 'finish' || !lastStep) return undefined
        const usage: ReplyUsage = {
          contextTokens: lastStep.inputTokens + lastStep.outputTokens,
          firstRequestTokens,
          inputTokens: part.totalUsage.inputTokens ?? 0,
          outputTokens: part.totalUsage.outputTokens ?? 0,
          cacheReadTokens: part.totalUsage.inputTokenDetails.cacheReadTokens ?? null
        }
        return { usage }
      }
    }) as ChatTransport<UIMessage>
    return { transport, handleError }
  }
  let latestTransport: ChatTransport<UIMessage> | undefined
  return resumableTransport({
    reconnectToStream: (options) =>
      latestTransport?.reconnectToStream(options) ?? Promise.resolve(null),
    async sendMessages(sent) {
      const options = { ...sent, messages: messagesSinceCompaction(sent.messages) }
      await stepCompaction.begin(options.messages, options.abortSignal)
      await skills.refresh()
      offeredSkills = modelSkills()
      const catalog = skillCatalog(offeredSkills)
      const prompt = designSystemPromptFor('direct')
      instructions = catalog ? `${prompt}\n\n${catalog}` : prompt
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
              instructions,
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
