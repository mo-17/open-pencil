import type { DocumentChange, Editor } from '@open-pencil/core'
import { isEmptyDocumentChange } from '@open-pencil/core'
import type { AppliedRenderPlacement } from '@open-pencil/core/design-jsx'
import {
  applyRenderPlacement,
  renderPlacementSiblings,
  renderTreeNode,
  resolveRenderPlacement
} from '@open-pencil/core/design-jsx'
import type { FigmaAPI } from '@open-pencil/core/figma-api'
import { computeAllLayoutsAsync } from '@open-pencil/core/layout'
import {
  ALL_TOOLS,
  isAtomicTool,
  isToolExposed,
  registerComponentCatalog,
  serializeToolMutation
} from '@open-pencil/core/tools'
import type { JSONObject } from '@open-pencil/std/json'
import { isRecord } from '@open-pencil/std/records'

import {
  AI_UNDO_PREFIX,
  agentReplyRun,
  aiUndoLabel,
  markRunChange,
  recordRunUndoEntry
} from '@/app/ai/reply/run'
import { recordToolChange } from '@/app/ai/tools/changes/capture'
import {
  agentFinished,
  agentStarted,
  readAgentSession,
  touchedNodeIds,
  withSubagent
} from '@/app/automation/agents'
import type { AutomationRequestContext } from '@/app/automation/bridge/request-context'
import { limitToSelection } from '@/app/automation/bridge/selection-scope'
import type { AutomationTarget } from '@/app/automation/bridge/target'
import {
  AUTOMATION_UNDO_LABEL,
  automationUndoLabel,
  executeAtomicEditorTool
} from '@/app/automation/execution/editor'
import { ensureGraphFonts } from '@/app/editor/fonts'
import { pageIdForNode, resolveEditorMutationScope } from '@/app/editor/mutation-scope'
import { useLibraryService } from '@/app/libraries'
import { canCreatePluginModule } from '@/app/plugins'

type ToolRequestContext = AutomationRequestContext & { undoLabel?: string; serialized?: boolean }

type FigmaFactory = (
  store: AutomationTarget['store'],
  pageId?: string,
  signal?: AbortSignal
) => FigmaAPI

/** Phase 3 §3.v2: tools that opt into editor-backed undo (push UndoEntry +
 *  participate in `runBatch`). All tools receive request cancellation /
 *  progress context, while only this allowlist receives the editor context. */
const EDITOR_UNDO_TOOLS = new Set<string>([
  'create_module',
  'update_module',
  'update_lowcode_node',
  'update_lowcode_nodes',
  'ensure_form_value_bindings',
  'update_page_route',
  'reparent_nodes',
  'set_doc_states',
  'set_supabase_config',
  'apply_motion_preset',
  'apply_motion_spec',
  'update_motion',
  'clear_motion'
])
const DOCUMENT_SCOPE_TOOLS = new Set([
  'eval',
  'create_page',
  'create_variable',
  'set_variable',
  'delete_variable',
  'bind_variable',
  'unbind_variable',
  'create_collection',
  'delete_collection'
])
const NON_GRAPH_MUTATION_TOOLS = new Set([
  'viewport_zoom_to_fit',
  'viewport_set',
  'select_nodes',
  'switch_page'
])
const MODULE_CREATION_POLICY_TOOLS = new Set(['list_modules', 'create_module'])
function editorToolContext(
  name: string,
  store: AutomationTarget['store'],
  canCreateModule: (pluginId: string, moduleType: string) => boolean,
  context?: ToolRequestContext
) {
  return {
    ...(EDITOR_UNDO_TOOLS.has(name) ? { editor: store } : {}),
    ...(MODULE_CREATION_POLICY_TOOLS.has(name) ? { canCreateModule } : {}),
    signal: context?.signal,
    onProgress: context?.onProgress,
    deferLayout: name === 'render'
  }
}

const COMPONENT_CATALOG_TOOLS = new Set([
  'get_components',
  'list_libraries',
  'insert_library_component'
])
type AutomationMutationSnapshot =
  | { scope: 'document'; snapshot: ReturnType<Editor['snapshotDocument']> }
  | { scope: 'page'; snapshot: ReturnType<Editor['snapshotPage']> }
function mutationSnapshotChanged(
  store: AutomationTarget['store'],
  before: AutomationMutationSnapshot | undefined,
  sceneVersion: number
): boolean {
  return (
    store.state.sceneVersion !== sceneVersion ||
    (before?.scope === 'document' && store.documentSnapshotChanged(before.snapshot))
  )
}

type AutomationRenderTree = Parameters<typeof renderTreeNode>[1]
type AutomationRenderResult = Awaited<ReturnType<typeof renderTreeNode>>
type AutomationRenderResults = [AutomationRenderResult, ...AutomationRenderResult[]]

function automationRenderRoots(tree: AutomationRenderTree): AutomationRenderTree[] {
  if (tree.type !== '' && tree.type !== 'fragment') return [tree]
  return tree.children.filter((child): child is AutomationRenderTree => typeof child !== 'string')
}

async function renderAutomationRoots(
  target: AutomationTarget,
  tree: AutomationRenderTree,
  parentId: string,
  toolArgs: Record<string, unknown>,
  context?: ToolRequestContext
): Promise<AutomationRenderResults> {
  const roots = automationRenderRoots(tree)
  if (roots.length === 0) throw new Error('Render tree must contain at least one root node')
  const results: AutomationRenderResult[] = []
  for (const root of roots) {
    results.push(
      await renderTreeNode(target.store.graph, root, {
        parentId,
        x: toolArgs.x as number | undefined,
        y: toolArgs.y as number | undefined,
        signal: context?.signal,
        layout: false
      })
    )
  }
  return results as AutomationRenderResults
}

function automationRenderResult(
  results: AutomationRenderResults,
  placement: AppliedRenderPlacement
): Record<string, unknown> {
  const result = results[0]
  const siblings = renderPlacementSiblings(results, placement)
  return {
    id: result.id,
    name: result.name,
    type: result.type,
    children: result.childIds,
    parent_id: placement.parentId,
    index: placement.index,
    ...(placement.replacedId ? { replaced_id: placement.replacedId } : {}),
    ...(siblings.length > 0 ? { siblings } : {})
  }
}

export function createAutomationToolHandler(
  makeFigma: FigmaFactory,
  canCreateModule: (pluginId: string, moduleType: string) => boolean = canCreatePluginModule
) {
  async function handleToolRender(
    target: AutomationTarget,
    toolArgs: Record<string, unknown>,
    context?: ToolRequestContext
  ): Promise<unknown> {
    throwIfAborted(context?.signal)
    const store = target.store
    const targetPage = store.graph.getNode(target.pageId)
    if (targetPage?.type !== 'CANVAS') throw new Error('Automation target page is no longer open')
    const sceneVersionBefore = store.state.sceneVersion
    const tree = toolArgs.tree as Parameters<typeof renderTreeNode>[1]
    const placement = resolveRenderPlacement(
      store.graph,
      {
        parent_id: toolArgs.parent_id as string | undefined,
        replace_id: toolArgs.replace_id as string | undefined,
        insert_index: toolArgs.insert_index as number | undefined
      },
      target.pageId
    )
    const parentId = placement.parentId
    if (!store.graph.getNode(parentId)) throw new Error(`Automation parent "${parentId}" not found`)
    const parentPageId = pageIdForNode(store, parentId)
    if (!parentPageId) {
      throw new Error(`Automation parent "${parentId}" does not belong to a page`)
    }
    const before = store.snapshotPage(parentPageId)
    return store.recordEditAsync(
      { label: automationUndoLabel('render'), pageId: parentPageId },
      async () => {
        try {
          const results = await renderAutomationRoots(target, tree, parentId, toolArgs, context)
          const rootIds = results.map((node) => node.id)
          const appliedPlacement = applyRenderPlacement(store.graph, rootIds, placement)
          throwIfAborted(context?.signal)
          await ensureGraphFonts(store.graph, rootIds, store.renderer, context?.signal)
          throwIfAborted(context?.signal)
          await yieldToHost()
          throwIfAborted(context?.signal)
          await computeAllLayoutsAsync(store.graph, parentPageId, context?.signal)
          await yieldToHost()
          throwIfAborted(context?.signal)
          store.requestRender()
          store.flashNodes(rootIds)
          return {
            ok: true,
            result: automationRenderResult(results, appliedPlacement),
            meta: {
              sceneVersionBefore,
              sceneVersionAfter: store.state.sceneVersion,
              mutationScope: 'page',
              targetPageId: parentPageId,
              mutatedIds: rootIds,
              ...(appliedPlacement.replacedId ? { deletedIds: [appliedPlacement.replacedId] } : {})
            }
          }
        } catch (error) {
          store.restorePageFromSnapshot(before, parentPageId)
          throw error
        }
      }
    )
  }

  const handleTool = async function runTool(
    target: AutomationTarget,
    args: unknown,
    context?: ToolRequestContext
  ): Promise<unknown> {
    const toolName = (args as { name?: string }).name
    const toolArgs = (args as { args?: Record<string, unknown> }).args ?? {}
    if (!toolName) throw new Error('Missing "name" in args')
    throwIfAborted(context?.signal)

    if (toolName === 'render' && toolArgs.tree) {
      return context?.serialized
        ? handleToolRender(target, toolArgs, context)
        : serializeToolMutation(target.store, () => handleToolRender(target, toolArgs, context))
    }

    const def = ALL_TOOLS.find((t) => t.name === toolName && isToolExposed(t, 'mcp'))
    if (!def) throw new Error(`Unknown tool: ${toolName}`)
    const store = target.store
    if (COMPONENT_CATALOG_TOOLS.has(def.name)) {
      const libraryService = useLibraryService()
      libraryService.bindEditor(store)
      registerComponentCatalog(store.graph, libraryService)
    }
    const execute = async () => {
      throwIfAborted(context?.signal)
      const targetPage = store.graph.getNode(target.pageId)
      if (targetPage?.type !== 'CANVAS') throw new Error('Automation target page is no longer open')
      const figma = makeFigma(store, target.pageId, context?.signal)
      const { pageId, scope } = resolveEditorMutationScope(store, toolArgs, {
        forceDocument: DOCUMENT_SCOPE_TOOLS.has(def.name) || def.name === 'batch_update'
      })
      const sceneVersionBefore = store.state.sceneVersion
      if (isAtomicTool(def)) {
        const result = await executeAtomicEditorTool(store, figma, def, toolArgs, {
          signal: context?.signal,
          label: context?.undoLabel ? AI_UNDO_PREFIX : AUTOMATION_UNDO_LABEL,
          context: { signal: context?.signal, onProgress: context?.onProgress }
        })
        return {
          ok: true,
          result,
          meta: {
            sceneVersionBefore,
            sceneVersionAfter: store.state.sceneVersion,
            mutationScope: 'document',
            targetPageId: target.pageId,
            mutatedIds: extractNodeIds(result)
          }
        }
      }
      const tracksGraph = def.mutates && !NON_GRAPH_MUTATION_TOOLS.has(def.name)
      const before = tracksGraph ? snapshotMutationScope(store, pageId, scope) : undefined
      try {
        return await runWithUndoBatch(
          store,
          def.name,
          async () => {
            const result = await def.execute(
              figma,
              toolArgs,
              editorToolContext(def.name, store, canCreateModule, context)
            )
            throwIfAborted(context?.signal)
            if (tracksGraph && store.state.sceneVersion !== sceneVersionBefore) {
              const pageNode = store.graph.getNode(pageId)
              if (pageNode) {
                await ensureGraphFonts(
                  store.graph,
                  pageNode.childIds,
                  store.renderer,
                  context?.signal
                )
              }
              throwIfAborted(context?.signal)
              await yieldToHost()
              throwIfAborted(context?.signal)
              await computeAllLayoutsAsync(store.graph, pageId, context?.signal)
              await yieldToHost()
              throwIfAborted(context?.signal)
              store.requestRender()
              store.flashNodes(extractNodeIds(result))
            }
            return {
              ok: true,
              result,
              meta: {
                sceneVersionBefore,
                sceneVersionAfter: store.state.sceneVersion,
                mutationScope: scope,
                targetPageId: pageId,
                ...(def.mutates ? { mutatedIds: extractNodeIds(result) } : {})
              }
            }
          },
          context?.signal,
          pageId,
          tracksGraph,
          context?.undoLabel
        )
      } catch (error) {
        const mutationChanged = mutationSnapshotChanged(store, before, sceneVersionBefore)
        if (before && mutationChanged) {
          if (before.scope === 'document') store.restoreDocumentFromSnapshot(before.snapshot)
          else store.restorePageFromSnapshot(before.snapshot, pageId)
        }
        throw error
      }
    }

    return def.mutates && !context?.serialized ? serializeToolMutation(store, execute) : execute()
  }
  return async (
    target: AutomationTarget,
    args: unknown,
    context?: ToolRequestContext
  ): Promise<unknown> => {
    const { source, toolName, toolArgs } = readToolInvocation(target, args)
    const caller = readAgentSession(source.agent)
    const session = caller ? withSubagent(caller) : null
    const reply = session ? agentStarted(target.store, session, target.pageId) : 0
    const definition = ALL_TOOLS.find((item) => item.name === toolName)
    const callId = session?.call
    const run =
      session?.kind === 'acp' && session.chat && callId
        ? agentReplyRun(target.store, session.chat)
        : null
    const reviewed = run && callId && definition?.mutates ? { run, callId } : null
    const executeReviewed = async () => {
      const review = reviewed ? { ...reviewed, undoBefore: target.store.undo.peekUndo() } : null
      review?.run.beginTool()
      let succeeded = false
      let recorded: DocumentChange | undefined
      try {
        const execute = () =>
          handleTool(
            target,
            { ...source, args: toolArgs },
            review ? { ...context, serialized: true, undoLabel: aiUndoLabel(toolName) } : context
          )
        const result = review
          ? await target.store.recordEditAsync(
              {
                label: aiUndoLabel(toolName),
                pageId: target.pageId,
                push: false,
                onRecorded: (change) => {
                  recorded = change
                }
              },
              execute
            )
          : await execute()
        succeeded = true
        return result
      } finally {
        if (review) {
          try {
            const change = recorded
            if (succeeded && change) {
              if (!isEmptyDocumentChange(change)) review.run.changedCalls.add(review.callId)
              recordRunUndoEntry(
                target.store,
                review.run,
                { tool: toolName, toolCallId: review.callId },
                review.undoBefore
              )
              recordToolChange(target.store, review.callId, change)
              markRunChange(target.store, change)
            }
          } finally {
            review.run.endTool()
          }
        }
      }
    }
    const response = reviewed
      ? await serializeToolMutation(target.store, executeReviewed)
      : await executeReviewed()
    if (session) {
      const result =
        response && typeof response === 'object' && 'result' in response
          ? response.result
          : response
      agentFinished(target.store, session, {
        reply,
        pageId: target.pageId,
        nodeIds: touchedNodeIds(target.store, toolArgs, result),
        edited: definition?.mutates === true
      })
    }
    return response
  }
}

function readToolInvocation(target: AutomationTarget, args: unknown) {
  const source = isRecord(args) ? args : {}
  const toolName = typeof source.name === 'string' ? source.name : ''
  const requested = isRecord(source.args) ? source.args : {}
  const toolArgs =
    source.scope === 'selection' ? limitToSelection(target.store, toolName, requested) : requested
  return { source, toolName, toolArgs }
}

function snapshotMutationScope(
  store: Editor,
  pageId: string,
  scope: 'document' | 'page'
): AutomationMutationSnapshot {
  if (scope === 'document') {
    return { scope: 'document' as const, snapshot: store.snapshotDocument() }
  }
  return { scope: 'page' as const, snapshot: store.snapshotPage(pageId) }
}

/** Existing editor-backed tools keep their batch; other document edits get a precise change step. */
async function runWithUndoBatch<T>(
  store: Editor,
  toolName: string,
  fn: () => T | Promise<T>,
  signal: AbortSignal | undefined,
  pageId: string,
  tracksGraph: boolean,
  undoLabel = automationUndoLabel(toolName)
): Promise<T> {
  const batching = EDITOR_UNDO_TOOLS.has(toolName)
  const historyBefore = store.undo.revision
  if (batching) store.undo.beginBatch(undoLabel)
  try {
    const run = async () => {
      const result = await fn()
      throwIfAborted(signal)
      return result
    }
    const result = tracksGraph
      ? await store.recordEditAsync(
          {
            label: undoLabel,
            pageId,
            push: false,
            onRecorded: (change) => {
              if (!isEmptyDocumentChange(change) && store.undo.revision === historyBefore) {
                const entry = {
                  label: undoLabel,
                  forward: () => store.restoreDocumentChange(change, 'after'),
                  inverse: () => store.restoreDocumentChange(change, 'before')
                }
                if (batching) store.pushUndoEntry(entry)
                else store.pushUndoStep(entry)
              }
            }
          },
          run
        )
      : await run()
    if (batching) store.undo.commitBatch()
    return result
  } catch (error) {
    if (batching) store.undo.rollbackBatch()
    throw error
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  const error = new Error('Automation request cancelled')
  error.name = 'AbortError'
  throw error
}

function yieldToHost(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

function addResultItemIds(value: unknown, ids: Set<string>): void {
  if (!Array.isArray(value)) return
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const id = (item as JSONObject).id
    if (typeof id === 'string') ids.add(id)
  }
}

function extractNodeIds(result: unknown): string[] {
  if (!result || typeof result !== 'object') return []
  const obj = result as JSONObject
  if (obj.ok === false) return []
  if (typeof obj.deleted === 'string') return []
  const ids = new Set<string>()
  if (typeof obj.id === 'string') ids.add(obj.id)
  if (typeof obj.nodeId === 'string') ids.add(obj.nodeId)
  if (typeof obj.pageId === 'string') ids.add(obj.pageId)
  if (Array.isArray(obj.nodeIds)) {
    for (const nodeId of obj.nodeIds) if (typeof nodeId === 'string') ids.add(nodeId)
  }
  for (const key of ['results', 'moved'] as const) {
    addResultItemIds(obj[key], ids)
  }
  if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
    for (const nodeId of extractNodeIds(obj.data)) ids.add(nodeId)
  }
  return [...ids]
}
