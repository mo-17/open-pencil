import type {
  DeclarativeCommandContributionV2,
  PluginHostPermissionV2
} from '@open-pencil/plugin-contracts'

import { APPLICATION_SECURITY_READINESS_HOST_CONTRACT } from '../application-security-readiness'
import {
  APP_BACKEND_PROVIDER_MCP_COMMANDS,
  SUPABASE_BACKEND_PROVIDER_PLUGIN_ID
} from '../backend-provider'
import { REVIEWED_DEPLOYMENT_PLUGINS } from '../deployment/contract'
import { EXAMPLE_DOCUMENT_SUMMARY_HOST_CONTRACT } from '../example/document-summary'
import { EXAMPLE_NODE_TYPE_COUNTER_HOST_CONTRACT } from '../example/node-type-counter'
import { EXAMPLE_STYLE_USAGE_HOST_CONTRACT } from '../example/style-usage'
import { EXAMPLE_VARIABLE_OVERVIEW_HOST_CONTRACT } from '../example/variable-overview'
import {
  AI_POPOUT_COMMAND,
  AI_POPOUT_PLUGIN_ID,
  CLIPBOARD_COMMANDS,
  CLIPBOARD_TOOLKIT_PLUGIN_ID,
  COMPILER_PREVIEW_POPOUT_COMMAND,
  COMPILER_PREVIEW_POPOUT_PLUGIN_ID,
  ACCESSIBILITY_AUDIT_COMMAND,
  ACCESSIBILITY_AUDIT_PLUGIN_ID,
  DESIGN_SYSTEM_AUDIT_COMMAND,
  DESIGN_SYSTEM_AUDIT_PLUGIN_ID
} from '../ids'

interface TrustedCommandAdapter {
  pluginId: string
  commandId: string
  schemaVersion: 1 | 2
  permissions?: readonly PluginHostPermissionV2[]
  parameters?: DeclarativeCommandContributionV2['parameters']
  result?: DeclarativeCommandContributionV2['result']
  mcpExposure: 'enabled' | 'disabled'
  mcpText?: Readonly<{ title: string; description: string }>
}

export const TRUSTED_COMMAND_ADAPTERS = new Map<string, TrustedCommandAdapter>([
  ...Object.values(CLIPBOARD_COMMANDS).map(
    ({ commandId, adapterId }) =>
      [
        adapterId,
        {
          pluginId: CLIPBOARD_TOOLKIT_PLUGIN_ID,
          commandId,
          schemaVersion: 1,
          mcpExposure: 'enabled'
        }
      ] as const
  ),
  [
    ACCESSIBILITY_AUDIT_COMMAND.adapterId,
    {
      pluginId: ACCESSIBILITY_AUDIT_PLUGIN_ID,
      commandId: ACCESSIBILITY_AUDIT_COMMAND.commandId,
      schemaVersion: 2,
      permissions: ACCESSIBILITY_AUDIT_COMMAND.permissions,
      mcpExposure: 'enabled'
    }
  ] as const,
  [
    DESIGN_SYSTEM_AUDIT_COMMAND.adapterId,
    {
      pluginId: DESIGN_SYSTEM_AUDIT_PLUGIN_ID,
      commandId: DESIGN_SYSTEM_AUDIT_COMMAND.commandId,
      schemaVersion: 2,
      permissions: DESIGN_SYSTEM_AUDIT_COMMAND.permissions,
      mcpExposure: 'enabled'
    }
  ] as const,
  [
    APPLICATION_SECURITY_READINESS_HOST_CONTRACT.command.adapterId,
    {
      pluginId: APPLICATION_SECURITY_READINESS_HOST_CONTRACT.pluginId,
      commandId: APPLICATION_SECURITY_READINESS_HOST_CONTRACT.command.commandId,
      schemaVersion: 2,
      permissions: APPLICATION_SECURITY_READINESS_HOST_CONTRACT.command.permissions,
      mcpExposure: 'enabled',
      mcpText: Object.freeze({
        title: 'Run application security readiness audit',
        description:
          'Run a bounded, local, read-only static production-readiness review. It does not modify the document or any remote system and does not return document content or secrets.'
      })
    }
  ] as const,
  ...Object.values(APP_BACKEND_PROVIDER_MCP_COMMANDS).map(
    (command) =>
      [
        command.adapterId,
        {
          pluginId: SUPABASE_BACKEND_PROVIDER_PLUGIN_ID,
          commandId: command.commandId,
          schemaVersion: 2 as const,
          permissions: command.permissions,
          parameters: command.parameters,
          result: command.result,
          mcpExposure: 'enabled' as const,
          mcpText: Object.freeze({ title: command.name, description: command.description })
        }
      ] as const
  ),
  [
    COMPILER_PREVIEW_POPOUT_COMMAND.adapterId,
    {
      pluginId: COMPILER_PREVIEW_POPOUT_PLUGIN_ID,
      commandId: COMPILER_PREVIEW_POPOUT_COMMAND.commandId,
      schemaVersion: 2,
      permissions: COMPILER_PREVIEW_POPOUT_COMMAND.permissions,
      mcpExposure: 'disabled'
    }
  ] as const,
  [
    AI_POPOUT_COMMAND.adapterId,
    {
      pluginId: AI_POPOUT_PLUGIN_ID,
      commandId: AI_POPOUT_COMMAND.commandId,
      schemaVersion: 2,
      permissions: AI_POPOUT_COMMAND.permissions,
      mcpExposure: 'disabled'
    }
  ] as const,
  [
    EXAMPLE_DOCUMENT_SUMMARY_HOST_CONTRACT.adapterId,
    {
      pluginId: EXAMPLE_DOCUMENT_SUMMARY_HOST_CONTRACT.pluginId,
      commandId: EXAMPLE_DOCUMENT_SUMMARY_HOST_CONTRACT.commandId,
      schemaVersion: 2,
      permissions: EXAMPLE_DOCUMENT_SUMMARY_HOST_CONTRACT.permissions,
      parameters: EXAMPLE_DOCUMENT_SUMMARY_HOST_CONTRACT.parameters,
      result: EXAMPLE_DOCUMENT_SUMMARY_HOST_CONTRACT.result,
      mcpExposure: 'enabled',
      mcpText: Object.freeze({
        title: 'Summarize document',
        description:
          'Return bounded aggregate page, node, and selection counts without document content.'
      })
    }
  ] as const,
  [
    EXAMPLE_NODE_TYPE_COUNTER_HOST_CONTRACT.adapterId,
    {
      pluginId: EXAMPLE_NODE_TYPE_COUNTER_HOST_CONTRACT.pluginId,
      commandId: EXAMPLE_NODE_TYPE_COUNTER_HOST_CONTRACT.commandId,
      schemaVersion: 2,
      permissions: EXAMPLE_NODE_TYPE_COUNTER_HOST_CONTRACT.permissions,
      parameters: EXAMPLE_NODE_TYPE_COUNTER_HOST_CONTRACT.parameters,
      result: EXAMPLE_NODE_TYPE_COUNTER_HOST_CONTRACT.result,
      mcpExposure: 'enabled',
      mcpText: Object.freeze({
        title: 'Count visible node types',
        description:
          'Return one bounded aggregate count for a reviewed node-type filter without document content.'
      })
    }
  ] as const,
  [
    EXAMPLE_STYLE_USAGE_HOST_CONTRACT.adapterId,
    {
      pluginId: EXAMPLE_STYLE_USAGE_HOST_CONTRACT.pluginId,
      commandId: EXAMPLE_STYLE_USAGE_HOST_CONTRACT.commandId,
      schemaVersion: 2,
      permissions: EXAMPLE_STYLE_USAGE_HOST_CONTRACT.permissions,
      parameters: EXAMPLE_STYLE_USAGE_HOST_CONTRACT.parameters,
      result: EXAMPLE_STYLE_USAGE_HOST_CONTRACT.result,
      mcpExposure: 'enabled',
      mcpText: Object.freeze({
        title: 'Summarize style usage',
        description:
          'Return bounded aggregate fill, stroke, and effect counts without document content.'
      })
    }
  ] as const,
  [
    EXAMPLE_VARIABLE_OVERVIEW_HOST_CONTRACT.adapterId,
    {
      pluginId: EXAMPLE_VARIABLE_OVERVIEW_HOST_CONTRACT.pluginId,
      commandId: EXAMPLE_VARIABLE_OVERVIEW_HOST_CONTRACT.commandId,
      schemaVersion: 2,
      permissions: EXAMPLE_VARIABLE_OVERVIEW_HOST_CONTRACT.permissions,
      parameters: EXAMPLE_VARIABLE_OVERVIEW_HOST_CONTRACT.parameters,
      result: EXAMPLE_VARIABLE_OVERVIEW_HOST_CONTRACT.result,
      mcpExposure: 'enabled',
      mcpText: Object.freeze({
        title: 'Summarize variables',
        description:
          'Return bounded aggregate collection, variable, mode, and publishing counts without names or values.'
      })
    }
  ] as const,
  ...REVIEWED_DEPLOYMENT_PLUGINS.map(
    (definition) =>
      [
        definition.mcpSafePlan.adapterId,
        {
          pluginId: definition.pluginId,
          commandId: definition.mcpSafePlan.commandId,
          schemaVersion: 2 as const,
          permissions: definition.mcpSafePlan.permissions,
          mcpExposure: 'enabled' as const,
          mcpText: Object.freeze({
            title: definition.mcpSafePlan.name,
            description: definition.mcpSafePlan.description
          })
        }
      ] as const
  )
])
