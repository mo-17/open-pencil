import { runStaticAccessibilityAudit } from '@/app/plugins/host/accessibility-audit'
import { TRUSTED_COMMAND_ADAPTERS } from './commands'
import { TRUSTED_EXPORTER_ADAPTERS } from './exporters'
import {
  APPLICATION_SECURITY_READINESS_HOST_CONTRACT,
  runApplicationSecurityReadiness
} from '@/app/plugins/host/application-security-readiness'
import {
  APP_BACKEND_PROVIDER_MCP_COMMANDS,
  runAppBackendProviderMCPCommand
} from '@/app/plugins/host/backend-provider'
import { executeClipboardCommand } from '@/app/plugins/host/clipboard'
import { REVIEWED_DEPLOYMENT_PLUGINS } from '@/app/plugins/host/deployment/contract'
import { buildDeploymentPluginPlan } from '@/app/plugins/host/deployment/provider'
import { runStaticDesignSystemAudit } from '@/app/plugins/host/design-system-audit/index'
import {
  EXAMPLE_DOCUMENT_SUMMARY_HOST_CONTRACT,
  runExampleDocumentSummary
} from '@/app/plugins/host/example/document-summary'
import {
  EXAMPLE_NODE_TYPE_COUNTER_HOST_CONTRACT,
  runExampleNodeTypeCounter
} from '@/app/plugins/host/example/node-type-counter'
import { EXAMPLE_STYLE_USAGE_HOST_CONTRACT, runExampleStyleUsage } from '@/app/plugins/host/example/style-usage'
import {
  EXAMPLE_VARIABLE_OVERVIEW_HOST_CONTRACT,
  runExampleVariableOverview
} from '@/app/plugins/host/example/variable-overview'
import {
  AI_POPOUT_COMMAND,
  COMPILER_PREVIEW_POPOUT_COMMAND,
  ACCESSIBILITY_AUDIT_COMMAND,
  DESIGN_SYSTEM_AUDIT_COMMAND
} from '@/app/plugins/host/ids'
import type {
  AppPluginExporterExecutor,
  AppPluginCommandExecutor,
  AppPluginHostExecutors
} from '@/app/plugins/host/index'
import { createMarketplacePluginManifests, MARKETPLACE_HOST_PLUGIN_ALIASES } from '@/app/plugins/host/marketplace'
export { TRUSTED_COMMAND_ADAPTERS } from './commands'
export { TRUSTED_EXPORTER_ADAPTERS } from './exporters'

function registerMarketplaceHostAdapters(): void {
  const manifests = createMarketplacePluginManifests()
  for (const alias of MARKETPLACE_HOST_PLUGIN_ALIASES) {
    const manifest = manifests.find((entry) => entry.plugin.id === alias.newPluginId)
    if (!manifest) throw new Error(`Marketplace host manifest is unavailable: ${alias.newPluginId}`)
    if (alias.kind === 'command') {
      const original = TRUSTED_COMMAND_ADAPTERS.get(alias.originalAdapterId)
      if (
        !original ||
        original.pluginId !== alias.originalPluginId ||
        manifest.schemaVersion !== 2
      ) {
        throw new Error(`Marketplace command source is unavailable: ${alias.originalAdapterId}`)
      }
      const contribution = manifest.contributions.commands?.find(
        (entry) => entry.adapterId === alias.newAdapterId
      )
      if (!contribution || contribution.commandId !== original.commandId) {
        throw new Error(`Marketplace command identity is unavailable: ${alias.newAdapterId}`)
      }
      TRUSTED_COMMAND_ADAPTERS.set(alias.newAdapterId, {
        ...original,
        pluginId: alias.newPluginId,
        schemaVersion: manifest.schemaVersion,
        permissions: contribution.permissions,
        parameters: contribution.parameters,
        result: contribution.result
      })
      continue
    }
    const original = TRUSTED_EXPORTER_ADAPTERS.get(alias.originalAdapterId)
    if (
      !original ||
      original.pluginId !== alias.originalPluginId ||
      manifest.schemaVersion !== original.schemaVersion
    ) {
      throw new Error(`Marketplace exporter source is unavailable: ${alias.originalAdapterId}`)
    }
    if (manifest.schemaVersion === 2) {
      const contribution = manifest.contributions.exporters?.find(
        (entry) => entry.adapterId === alias.newAdapterId
      )
      if (!contribution || contribution.exporterId !== original.exporterId) {
        throw new Error(`Marketplace exporter identity is unavailable: ${alias.newAdapterId}`)
      }
      TRUSTED_EXPORTER_ADAPTERS.set(alias.newAdapterId, {
        ...original,
        pluginId: alias.newPluginId,
        permissions: contribution.permissions,
        parameters: contribution.parameters,
        result: contribution.result,
        outputs: contribution.outputs
      })
    } else {
      const contribution = manifest.contributions.exporters?.find(
        (entry) => entry.adapterId === alias.newAdapterId
      )
      if (!contribution || contribution.exporterId !== original.exporterId) {
        throw new Error(`Marketplace exporter identity is unavailable: ${alias.newAdapterId}`)
      }
      TRUSTED_EXPORTER_ADAPTERS.set(alias.newAdapterId, {
        ...original,
        pluginId: alias.newPluginId,
        fileExtension: contribution.fileExtension
      })
    }
  }
}

registerMarketplaceHostAdapters()

function resolveTrustedPluginCommandExecutor(
  adapterId: string
): AppPluginCommandExecutor | undefined {
  const alias = MARKETPLACE_HOST_PLUGIN_ALIASES.find(
    (entry) => entry.kind === 'command' && entry.newAdapterId === adapterId
  )
  if (alias) return resolveTrustedPluginCommandExecutor(alias.originalAdapterId)
  if (adapterId === ACCESSIBILITY_AUDIT_COMMAND.adapterId) {
    return (editor) => {
      const data = runStaticAccessibilityAudit(editor)
      const evaluated = data.errorCount + data.warningCount + data.infoCount
      return {
        status: 'completed',
        message: `Static accessibility audit found ${evaluated} issue(s): ${data.errorCount} error(s), ${data.warningCount} warning(s), and ${data.infoCount} info message(s).`,
        data
      }
    }
  }
  if (adapterId === DESIGN_SYSTEM_AUDIT_COMMAND.adapterId) {
    return async (editor, _args, signal) => {
      const data = await runStaticDesignSystemAudit(editor, { signal })
      return {
        status: 'completed',
        message: `Static design-system audit found ${data.issueCount} issue(s): ${data.warningCount} warning(s) and ${data.infoCount} info message(s).`,
        data
      }
    }
  }
  if (adapterId === APPLICATION_SECURITY_READINESS_HOST_CONTRACT.command.adapterId) {
    return async (editor, _args, signal) => {
      const data = await runApplicationSecurityReadiness(editor, { signal })
      return {
        status: 'completed',
        message: `Application security readiness: ${data.status}; ${data.errorCount} error(s) and ${data.warningCount} warning(s).`,
        data
      }
    }
  }
  const backendProviderCommand = Object.entries(APP_BACKEND_PROVIDER_MCP_COMMANDS).find(
    ([, command]) => command.adapterId === adapterId
  )
  if (backendProviderCommand) {
    const operation = backendProviderCommand[0] as keyof typeof APP_BACKEND_PROVIDER_MCP_COMMANDS
    return (editor, args, signal, plugin) => {
      if (!plugin) throw new Error('Backend Provider MCP command package authority is unavailable')
      if (signal?.aborted) {
        const error = new Error('Backend Provider MCP command was cancelled')
        error.name = 'AbortError'
        throw error
      }
      return {
        status: 'completed',
        message: `Backend Provider ${operation} is ready; no credential, artifact emission, Apply, or remote operation was performed.`,
        data: runAppBackendProviderMCPCommand(plugin, editor.graph, operation, args)
      }
    }
  }
  if (adapterId === COMPILER_PREVIEW_POPOUT_COMMAND.adapterId) {
    return async () => {
      const { openActiveCompilerPreviewPopout } =
        await import('@/app/lowcode/preview-pane/popout/session')
      await openActiveCompilerPreviewPopout()
      return {
        status: 'completed',
        message: 'Opened the active compiler preview in a separate window.'
      }
    }
  }
  if (adapterId === AI_POPOUT_COMMAND.adapterId) {
    return async () => {
      const { openActiveAIPopout } = await import('@/app/ai/popout/session')
      await openActiveAIPopout()
      return {
        status: 'completed',
        message: 'Opened the active AI chat in a separate window.'
      }
    }
  }
  if (adapterId === EXAMPLE_DOCUMENT_SUMMARY_HOST_CONTRACT.adapterId) {
    return (editor, _args, signal) => runExampleDocumentSummary(editor, signal)
  }
  if (adapterId === EXAMPLE_NODE_TYPE_COUNTER_HOST_CONTRACT.adapterId) {
    return (editor, args, signal) => runExampleNodeTypeCounter(editor, args, signal)
  }
  if (adapterId === EXAMPLE_STYLE_USAGE_HOST_CONTRACT.adapterId) {
    return (editor, _args, signal) => runExampleStyleUsage(editor, signal)
  }
  if (adapterId === EXAMPLE_VARIABLE_OVERVIEW_HOST_CONTRACT.adapterId) {
    return (editor, _args, signal) => runExampleVariableOverview(editor, signal)
  }
  const deployment = REVIEWED_DEPLOYMENT_PLUGINS.find(
    (definition) => definition.mcpSafePlan.adapterId === adapterId
  )
  if (deployment) {
    return (editor, args) => ({
      status: 'completed',
      message: `${deployment.name} plan is ready for review; no build, credential read, or remote deployment was performed.`,
      data: buildDeploymentPluginPlan(editor, deployment, args)
    })
  }
  return undefined
}

export function resolveTrustedPluginExporterExecutor(
  adapterId: string
): AppPluginExporterExecutor | undefined {
  return TRUSTED_EXPORTER_ADAPTERS.get(adapterId)?.execute
}

export const DEFAULT_EXECUTORS: AppPluginHostExecutors = Object.freeze({
  clipboard: executeClipboardCommand,
  resolveCommand: resolveTrustedPluginCommandExecutor,
  resolveExporter: resolveTrustedPluginExporterExecutor
})
