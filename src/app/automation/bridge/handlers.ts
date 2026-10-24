import type { FigmaAPI } from '@open-pencil/core/figma-api'

import { agentSessionOpened, endAgentSession } from '@/app/automation/agents'
import {
  handleActivateDocument,
  handleGetSettings,
  handleListRecentFiles,
  handleRedo,
  handleUndo,
  handleUpdateSettings
} from '@/app/automation/bridge/app-handlers'
import { createAutomationEvalHandler } from '@/app/automation/bridge/eval-handler'
import { handleExport, handleExportJSX } from '@/app/automation/bridge/export-handlers'
import { type AutomationFiles, createFileHandlers } from '@/app/automation/bridge/file-handlers'
import { createAutomationPluginMCPHandlers } from '@/app/automation/bridge/plugin-mcp-handler'
import type { AutomationRequestContext } from '@/app/automation/bridge/request-context'
import { handleRPCFallback } from '@/app/automation/bridge/rpc-handler'
import { handleSelection } from '@/app/automation/bridge/selection-handler'
import {
  type AutomationTarget,
  isUnknownRecord,
  listAutomationDocuments,
  resolveAutomationTarget,
  responseWithTarget,
  stripAutomationTargetArgs,
  type UnknownRecord
} from '@/app/automation/bridge/target'
import { createAutomationToolHandler } from '@/app/automation/bridge/tool-handlers'
import type { EditorStore } from '@/app/editor/active-store'

type FigmaFactory = (store: EditorStore, pageId?: string) => FigmaAPI

type CommandHandler = (
  target: ReturnType<typeof resolveAutomationTarget>,
  args: unknown,
  context?: AutomationRequestContext
) => Promise<unknown>

export function createAutomationCommandHandlers(makeFigma: FigmaFactory, files?: AutomationFiles) {
  const handleEval = createAutomationEvalHandler(makeFigma)
  const handleTool = createAutomationToolHandler(makeFigma)
  const { handleList: handlePluginMCPTools, handleCall: handlePluginMCPTool } =
    createAutomationPluginMCPHandlers(handleTool)
  const handlePluginMCPToolFromRPC: CommandHandler = (target, args, context) =>
    handlePluginMCPTool(target, args, context, { requireExpectedAuthority: true })
  const { handleSaveFile, handleCloseFile, handleNewDocument, handleOpenFile } =
    createFileHandlers(files)

  const commandHandlers: Partial<Record<string, CommandHandler>> = {
    eval: handleEval,
    tool: handleTool,
    plugin_mcp_tool: handlePluginMCPToolFromRPC,
    export: handleExport,
    export_jsx: handleExportJSX,
    selection: handleSelection,
    save_file: handleSaveFile,
    close_file: handleCloseFile,
    new_document: handleNewDocument,
    open_file: handleOpenFile,
    activate_document: handleActivateDocument,
    undo: handleUndo,
    redo: handleRedo
  }

  /** Runs a command on a resolved document page, loading the page first if it was never shown. */
  async function handleTargetCommand(
    target: AutomationTarget,
    command: string,
    args: UnknownRecord
  ): Promise<unknown> {
    if (!(await target.store.preparePageNodes(target.pageId))) {
      throw new Error(`Page "${target.pageId}" was closed before it finished loading`)
    }
    const handler = commandHandlers[command]
    const result = handler
      ? await handler(target, args)
      : await handleRPCFallback(target, command, args)
    return responseWithTarget(result, target)
  }

  async function handleRequest(
    store: EditorStore,
    command: string,
    args: unknown,
    context?: AutomationRequestContext
  ): Promise<unknown> {
    if (command === 'list_documents') {
      return { ok: true, result: { documents: listAutomationDocuments(store) } }
    }
    if (command === 'list_recent_files') return handleListRecentFiles()
    if (command === 'agent_session_opened') {
      agentSessionOpened(args)
      return { ok: true, result: null }
    }
    if (command === 'agent_session_closed') {
      const session = isUnknownRecord(args) ? args.session : undefined
      if (typeof session === 'string') endAgentSession(session)
      return { ok: true, result: null }
    }
    if (command === 'get_settings') return handleGetSettings()
    if (command === 'update_settings') return handleUpdateSettings(args)

    // Plugin tool discovery is document-independent. Calls still flow through the normal target
    // resolver below so document_id/page_id remain host-owned and cannot be supplied by a plugin.
    if (command === 'plugin_mcp_tools') return handlePluginMCPTools()

    if (command === 'open_file' || command === 'new_document') {
      const handler = commandHandlers[command]
      if (handler) return handler(resolveAutomationTarget(store, undefined), args, context)
    }

    const rawArgs = isUnknownRecord(args) ? args : {}
    const target = resolveAutomationTarget(store, rawArgs)
    const targetArgs = stripAutomationTargetArgs(rawArgs)
    const handler = commandHandlers[command]
    const result = handler
      ? await handler(target, targetArgs, context)
      : await handleRPCFallback(target, command, targetArgs)
    return responseWithTarget(result, target)
  }

  return { handleRequest, handleTargetCommand }
}
