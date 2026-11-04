import { tool, type ToolExecutionOptions, type ToolSet } from 'ai'
import { isPlainObject } from 'es-toolkit/predicate'

import { graphFromPageSnapshot } from '@open-pencil/core'
import {
  type AIAdapterOptions,
  isAtomicTool,
  registerComponentCatalog,
  toolsToAI,
  type ToolLogEntry
} from '@open-pencil/core/tools'

import {
  currentRun,
  endRun,
  getRunState,
  markRunWork,
  recordStep as recordRunStep,
  resetRunState,
  type Run,
  runAgentId,
  runBaseline,
  runPageId,
  stepBudget,
  takeRunUndoNote
} from '@/app/ai/reply/run'
import { DEFAULT_AGENT_STEPS } from '@/app/ai/reply/step-limit'
import { makeFigmaFromStore } from '@/app/automation/bridge/figma-factory'
import { createCodePenAITools, getCodePenAIManager } from '@/app/codepen/ai/tools'
import { type AIDiagnosticContext, recordToolCompleted } from '@/app/diagnostics/events/ai'
import { saveMotionAnimationResult } from '@/app/document/export/motion/use-motion-animation-export'
import { getActiveEditorStore, type EditorStore } from '@/app/editor/active-store'
import { useLibraryService } from '@/app/libraries'
import { canCreatePluginModule } from '@/app/plugins'

import { createPluginAITools } from './builtin'
import { type BusinessAIToolOptions, createBusinessAITools } from './business'
import { aiToolDefinitions } from './catalog'
import { runEditorTool } from './runner'

export { endRun, runAgentId, runPageId }
export { currentRun, didHitStepLimit, markRunPreview, runUndoEntries } from '@/app/ai/reply/run'
import { createVisualInspectionTool } from '@/app/ai/tools/vision/inspect'

import { type CommerceAIToolOptions, createCommerceAITools } from './commerce'
import { createPersonalNotesAITools, type PersonalNotesAIToolOptions } from './personal-notes'
import { createSingleSkuShopAITools, type SingleSkuShopAIToolOptions } from './single-sku-shop'

export const MAX_AGENT_STEPS = DEFAULT_AGENT_STEPS
const MODULE_CREATION_POLICY_TOOLS = new Set(['list_modules', 'create_module'])
interface ExecutableAITool {
  execute(args: Record<string, unknown>, execution: ToolExecutionOptions<unknown>): unknown
}

function executableAITool(value: unknown): ExecutableAITool | null {
  if (value === null || typeof value !== 'object') return null
  const execute = Reflect.get(value, 'execute')
  return typeof execute === 'function' ? { execute: execute.bind(value) } : null
}

const COMPONENT_CATALOG_TOOL_NAMES = new Set([
  'get_components',
  'list_libraries',
  'insert_library_component'
])
export function getToolLogEntries(store?: EditorStore): ToolLogEntry[] {
  return getRunState(store).toolLog
}

export function recordStep(store?: EditorStore): void {
  recordRunStep(store)
}

export function resetRunSteps(store?: EditorStore, maxSteps = DEFAULT_AGENT_STEPS): void {
  resetRunState(store ?? getActiveEditorStore(), maxSteps)
}

export function clearToolLogEntries(store?: EditorStore): void {
  getRunState(store).clearToolLog()
}

export interface CreateAIToolsOptions {
  readonly diagnosticContext?: AIDiagnosticContext
  /** Direct chat Stop lets the already-started call settle into its reply. */
  readonly startedCallCancellation?: 'abort' | 'finish'
  readonly commerce?: CommerceAIToolOptions
  readonly business?: BusinessAIToolOptions
  readonly personalNotes?: PersonalNotesAIToolOptions
  readonly singleSkuShop?: SingleSkuShopAIToolOptions
}

export { startRun } from '@/app/ai/reply/run'

function isDiagnosticContext(
  input: CreateAIToolsOptions | AIDiagnosticContext
): input is AIDiagnosticContext {
  return 'sessionId' in input || 'runId' in input
}

export function createAITools(
  store: EditorStore,
  input: CreateAIToolsOptions | AIDiagnosticContext = {},
  encodeModelImage?: AIAdapterOptions['encodeModelImage']
): ToolSet {
  const options: CreateAIToolsOptions = isDiagnosticContext(input)
    ? { diagnosticContext: input }
    : input
  const runState = getRunState(store)
  const callRuns = new Map<string, Run>()
  const finishesStartedCalls = options.startedCallCancellation === 'finish'
  // CodePen shadow tools require the full app EditorStore lifecycle. Keeping
  // them out of deliberately minimal headless/test stores also prevents a
  // failed optional tool setup from blocking disposal of the model runtime.
  const codePenToolsEnabled =
    typeof store.onSourceChanged === 'function' && typeof store.onEditorEvent === 'function'
  const codePenManager = codePenToolsEnabled ? getCodePenAIManager(store) : null
  const selfRecordingTools = new Set([
    ...createPersonalNotesAITools(store, options.personalNotes),
    ...createSingleSkuShopAITools(store, options.singleSkuShop),
    ...createCommerceAITools(store, options.commerce),
    ...createBusinessAITools(store, options.business)
  ])
  const toolDefinitions = [
    ...aiToolDefinitions,
    ...selfRecordingTools,
    ...(codePenToolsEnabled ? createCodePenAITools(store) : [])
  ]

  const runForCall = (toolCallId?: string) =>
    toolCallId ? (callRuns.get(toolCallId) ?? currentRun(store)) : currentRun(store)

  const applicationTools = toolsToAI(
    toolDefinitions,
    {
      mutationKey: store,
      startedCallCancellation: options.startedCallCancellation,
      executeTool: async (def, figma, args, context) => {
        const run = runForCall(context?.toolCallId)
        const toolContext = finishesStartedCalls ? { ...context, signal: undefined } : context
        if (def.mutates && !run.active)
          return { error: 'Stopped before this call ran; nothing was changed.' }
        const result = await runEditorTool({
          store,
          figma,
          def,
          args,
          reply: context?.toolCallId ? { run, toolCallId: context.toolCallId } : null,
          signal: toolContext?.signal,
          context: toolContext,
          recordsOwnUndo: selfRecordingTools.has(def)
        })
        const undoNote = takeRunUndoNote(store, run)
        if (!undoNote) return result
        return isPlainObject(result) ? { ...result, undoNote } : { result, undoNote }
      },
      getFigma: () => {
        const figma = makeFigmaFromStore(store, runPageId(store))
        figma.changeBaseline = (pageId) => {
          const baseline = runBaseline(store, pageId)
          return baseline ? graphFromPageSnapshot(store.graph, baseline) : null
        }
        return figma
      },
      getToolContext: (def) => {
        if (def.name === 'render') return { deferLayout: true }
        if (def.name === 'export_motion_animation') {
          return { saveMotionExport: saveMotionAnimationResult }
        }
        if (MODULE_CREATION_POLICY_TOOLS.has(def.name)) {
          return { canCreateModule: canCreatePluginModule }
        }
        return undefined
      },
      onBeforeExecute: (def, { toolCallId }) => {
        const run = runForCall(toolCallId)
        if (def.mutates && !run.active)
          throw new Error('Stopped before this call ran; nothing was changed.')
        if (COMPONENT_CATALOG_TOOL_NAMES.has(def.name)) {
          const libraryService = useLibraryService()
          libraryService.bindEditor(store)
          registerComponentCatalog(store.graph, libraryService)
        }
        if (def.mutates && codePenManager?.hasActiveReconstruction()) {
          throw new Error(
            'Live-document mutation tools are disabled while a CodePen shadow reconstruction is active. Seal, review, or discard the shadow draft first.'
          )
        }
      },
      onAfterExecute: (def, context) => {
        if (context.status === 'success' && def.mutates && !isAtomicTool(def)) store.requestRender()
      },
      onFlashNodes: (nodeIds) => {
        markRunWork(store, nodeIds)
        store.renderer?.aiClearActive()
        if (nodeIds.length > 0) {
          store.aiFlashDone(nodeIds)
        }
      },
      onToolLog: (entry) => {
        runState.recordTool(entry)
        recordToolCompleted(
          {
            tool: entry.tool,
            durationMs: entry.durationMs,
            mutates: entry.mutates,
            failed: Boolean(entry.error)
          },
          options.diagnosticContext,
          entry.cause
        )
      },
      getStepBudget: () => stepBudget(store),
      encodeModelImage
    },
    { tool }
  )
  for (const entry of Object.values(applicationTools)) {
    const execute = entry.execute
    if (!execute) continue
    entry.execute = (args, execution = { toolCallId: '', messages: [], context: undefined }) => {
      const id = execution.toolCallId
      if (id) callRuns.set(id, currentRun(store))
      return Promise.resolve(execute(args, execution)).finally(() => {
        if (id) callRuns.delete(id)
      })
    }
  }
  const { create_module: hiddenCreateModuleTool, ...publicApplicationTools } = applicationTools
  const createModuleExecutor = executableAITool(hiddenCreateModuleTool)
  if (!createModuleExecutor) {
    throw new Error('The reviewed built-in plugin module executor is unavailable')
  }

  const blockPluginModuleDuringShadowReconstruction = (kind: string) => {
    if (kind === 'module' && codePenManager?.hasActiveReconstruction()) {
      throw new Error(
        'Live-document mutation tools are disabled while a CodePen shadow reconstruction is active. Seal, review, or discard the shadow draft first.'
      )
    }
  }
  const pluginTools = createPluginAITools(store, {
    beforeUse: (_input, match) => blockPluginModuleDuringShadowReconstruction(match.kind),
    beforeDispatch: (_input, resolved) =>
      blockPluginModuleDuringShadowReconstruction(resolved.kind),
    executeModule: (args, execution) =>
      Promise.resolve(createModuleExecutor.execute(args, execution))
  })

  return {
    ...publicApplicationTools,
    ...pluginTools,
    inspect_visual: createVisualInspectionTool(store)
  }
}

export type AITools = ReturnType<typeof createAITools>
