import type { PluginMCPToolCallDescriptor } from '@open-pencil/mcp/plugin-contract'
import {
  parsePluginObjectParameterValue,
  type PluginConnectorOperationV1
} from '@open-pencil/plugin-contracts'
import type { JSONObject } from '@open-pencil/scene-graph/primitives'

import type { AutomationRequestContext } from '@/app/automation/bridge/request-context'
import { type AutomationTarget } from '@/app/automation/bridge/target'
import type { EditorStore } from '@/app/editor/active-store'
import type { ThirdPartyPluginAIContributionGrant } from '@/app/plugins/ai-authorization'
import {
  appPluginAIAuthorization,
  appPluginStore,
  checkpointAppPluginMarketplacePrivilegeClock,
  withAppPluginPublisherPrivilege
} from '@/app/plugins/app'
import {
  executeInstalledAppConnector,
  isAppConnectorMCPExposed,
  isAppConnectorMCPRefreshEligible,
  refreshAppConnectorCredentialReadiness
} from '@/app/plugins/connectors/app'
import type { ConnectorParameterObject } from '@/app/plugins/connectors/types'
import {
  runInstalledPluginCommand,
  runInstalledPluginExporter,
  type AppPluginHostExecutionResult
} from '@/app/plugins/host'
import {
  isAppPluginMCPConnectorCall,
  listAppPluginMCPTools,
  resolveAppPluginMCPTool,
  type AppPluginMCPOptions,
  type AppPluginMCPStore,
  type AppPluginMCPToolCatalog,
  type AppPluginMCPToolDescriptor,
  type ResolvedAppPluginMCPTool
} from '@/app/plugins/mcp'
import { inspectInstalledPluginModuleCompatibility } from '@/app/plugins/module/index'
import type {
  InstalledAppPlugin,
  InstalledPluginCommand,
  InstalledPluginConnector,
  InstalledPluginExporter
} from '@/app/plugins/types'

import {
  type ParsedPluginMCPRequest,
  moduleArguments,
  contributionArguments,
  request
} from './request/index'

type AutomationToolHandler = (
  target: AutomationTarget,
  args: unknown,
  context?: AutomationRequestContext
) => Promise<unknown>

export interface AutomationPluginMCPDependencies {
  store: AppPluginMCPStore
  mcpOptions?: AppPluginMCPOptions
  runCommand(
    editor: EditorStore,
    plugin: InstalledPluginCommand['plugin'],
    contribution: InstalledPluginCommand['contribution'],
    args: JSONObject,
    signal?: AbortSignal
  ): Promise<AppPluginHostExecutionResult>
  runExporter(
    editor: EditorStore,
    plugin: InstalledPluginExporter['plugin'],
    contribution: InstalledPluginExporter['contribution'],
    signal?: AbortSignal,
    args?: JSONObject
  ): Promise<AppPluginHostExecutionResult>
  runConnector?(
    connector: InstalledPluginConnector,
    operation: PluginConnectorOperationV1,
    args: ConnectorParameterObject,
    signal?: AbortSignal
  ): ReturnType<typeof executeInstalledAppConnector>
  publisherPrivilegeBoundary?<T>(operation: () => Promise<T>): Promise<T>
  checkpointPublisherTrust?(): Promise<unknown>
  /** Readiness-independent host authorization for deciding whether connector status may refresh. */
  connectorRefreshEligibility?: NonNullable<AppPluginMCPOptions['connectorExposure']>
  refreshConnectorCredentialReadiness?(): Promise<void>
  resolvePublisherAIGrant?(
    resolved: Extract<ResolvedAppPluginMCPTool, { kind: 'command' | 'connector' }>
  ): ThirdPartyPluginAIContributionGrant | null
}

export interface AutomationPluginMCPCallOptions {
  /** Require the catalog revision and executable authority on the cross-process MCP boundary. */
  requireExpectedAuthority?: boolean
  /** Synchronous host policy check after live resolution and immediately before dispatch. */
  beforeExecute?: (resolved: ResolvedAppPluginMCPTool) => void
  /** Optional approved AI mutation-lane executor for the normalized core create_module call. */
  executeModule?: (args: Record<string, unknown>) => Promise<unknown>
}

const runDefaultExporter: AutomationPluginMCPDependencies['runExporter'] = (
  editor,
  plugin,
  contribution,
  signal,
  args
) => runInstalledPluginExporter(editor, plugin, contribution, undefined, signal, args)

const runDefaultCommand: AutomationPluginMCPDependencies['runCommand'] = (
  editor,
  plugin,
  contribution,
  args,
  signal
) => runInstalledPluginCommand(editor, plugin, contribution, undefined, args, signal)

const runDefaultConnector: NonNullable<AutomationPluginMCPDependencies['runConnector']> = (
  connector,
  operation,
  args,
  signal
) => executeInstalledAppConnector(connector, operation.operationId, args, { signal })

function publisherAIGrant(
  plugin: InstalledAppPlugin,
  kind: 'command' | 'connector',
  contributionId: string,
  adapterId: string
): ThirdPartyPluginAIContributionGrant | null {
  const pluginPackage = plugin.package
  const pluginId = pluginPackage.manifest.plugin.id
  const publisherKeyId =
    pluginPackage.verifiedPackage?.verifiedKeyId ?? pluginPackage.manifest.publisher.keyId
  const grant = appPluginAIAuthorization
    .snapshot()
    .find(
      (candidate) =>
        candidate.pluginId === pluginId &&
        candidate.kind === kind &&
        candidate.contributionId === contributionId &&
        candidate.adapterId === adapterId &&
        candidate.packageDigest === pluginPackage.digest &&
        candidate.pluginVersion === pluginPackage.manifest.plugin.version &&
        candidate.publisherId === pluginPackage.manifest.publisher.id &&
        candidate.publisherKeyId === publisherKeyId
    )
  if (!grant) return null
  try {
    return appPluginAIAuthorization.requireGrant(grant, grant.grantId)
  } catch {
    return null
  }
}

const publisherContributionExposure: NonNullable<
  AppPluginMCPOptions['publisherContributionExposure']
> = (plugin, kind, contributionId, adapterId) =>
  publisherAIGrant(plugin, kind, contributionId, adapterId) !== null

function resolvedPublisherAIGrant(
  resolved: Extract<ResolvedAppPluginMCPTool, { kind: 'command' | 'connector' }>
): ThirdPartyPluginAIContributionGrant | null {
  return publisherAIGrant(
    resolved.value.plugin,
    resolved.kind,
    resolved.descriptor.contributionId,
    resolved.descriptor.authority.adapterId
  )
}

function publisherGrantIdForCall(
  resolved: ResolvedAppPluginMCPTool,
  dependencies: Pick<AutomationPluginMCPDependencies, 'resolvePublisherAIGrant'>
): string | null {
  const descriptor = resolved.descriptor
  if (descriptor.authority.trustSource !== 'publisher-signature') return null
  if (resolved.kind !== 'command' && resolved.kind !== 'connector') {
    throw new Error('Publisher plugin contribution kind is unavailable to MCP')
  }
  const grant = dependencies.resolvePublisherAIGrant?.(resolved)
  if (
    !grant ||
    grant.pluginId !== descriptor.pluginId ||
    grant.kind !== resolved.kind ||
    grant.contributionId !== descriptor.contributionId ||
    grant.adapterId !== descriptor.authority.adapterId ||
    grant.packageDigest !== descriptor.authority.packageDigest ||
    grant.pluginVersion !== descriptor.authority.pluginVersion ||
    grant.publisherId !== descriptor.authority.publisherId ||
    grant.publisherKeyId !== descriptor.authority.publisherKeyId
  ) {
    throw new Error('Third-party plugin AI grant authority changed; review and grant it again')
  }
  return grant.grantId
}

export const DEFAULT_APP_PLUGIN_MCP_OPTIONS: AppPluginMCPOptions = Object.freeze({
  connectorExposure: isAppConnectorMCPExposed,
  connectorNonGetReadOnlyExposure: isAppConnectorMCPExposed,
  publisherContributionExposure
})

const DEFAULT_DEPENDENCIES: AutomationPluginMCPDependencies = Object.freeze({
  store: appPluginStore,
  mcpOptions: DEFAULT_APP_PLUGIN_MCP_OPTIONS,
  runCommand: runDefaultCommand,
  runExporter: runDefaultExporter,
  runConnector: runDefaultConnector,
  publisherPrivilegeBoundary: withAppPluginPublisherPrivilege,
  checkpointPublisherTrust: checkpointAppPluginMarketplacePrivilegeClock,
  connectorRefreshEligibility: isAppConnectorMCPRefreshEligible,
  refreshConnectorCredentialReadiness: () =>
    refreshAppConnectorCredentialReadiness(appPluginStore.installedConnectors()).then(
      () => undefined
    ),
  resolvePublisherAIGrant: resolvedPublisherAIGrant
})

function callDescriptor(descriptor: AppPluginMCPToolDescriptor): PluginMCPToolCallDescriptor {
  return Object.freeze({
    name: descriptor.name,
    title: descriptor.title,
    pluginId: descriptor.pluginId,
    kind: descriptor.kind,
    contributionId: descriptor.contributionId,
    authority: descriptor.authority
  })
}

function sameCallDescriptor(
  left: PluginMCPToolCallDescriptor,
  right: PluginMCPToolCallDescriptor
): boolean {
  return (
    left.name === right.name &&
    left.title === right.title &&
    left.pluginId === right.pluginId &&
    left.kind === right.kind &&
    left.contributionId === right.contributionId &&
    left.authority.trustSource === right.authority.trustSource &&
    left.authority.packageDigest === right.authority.packageDigest &&
    left.authority.pluginVersion === right.authority.pluginVersion &&
    left.authority.publisherId === right.authority.publisherId &&
    left.authority.publisherKeyId === right.authority.publisherKeyId &&
    left.authority.adapterId === right.authority.adapterId
  )
}

function validateExpectedAuthority(
  call: ParsedPluginMCPRequest,
  liveCatalog: AppPluginMCPToolCatalog,
  resolved: ResolvedAppPluginMCPTool
): void {
  if (!call.expectedCatalogRevision || !call.expectedDescriptor) return
  const liveDescriptor = liveCatalog.tools.find(({ name }) => name === call.name)
  const matchesLive =
    liveCatalog.revision === call.expectedCatalogRevision &&
    liveDescriptor !== undefined &&
    sameCallDescriptor(callDescriptor(liveDescriptor), call.expectedDescriptor)
  const matchesResolved = sameCallDescriptor(
    callDescriptor(resolved.descriptor),
    call.expectedDescriptor
  )
  if (!matchesLive || !matchesResolved) {
    throw new Error(
      `Plugin MCP tool "${call.name}" catalog authority changed; refresh tools/list before calling it`
    )
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  const error = new Error('Automation request cancelled')
  error.name = 'AbortError'
  throw error
}

export function createAutomationPluginMCPHandlers(
  handleAutomationTool: AutomationToolHandler,
  dependencies: AutomationPluginMCPDependencies = DEFAULT_DEPENDENCIES
) {
  function withPublisherPrivilege<T>(operation: () => Promise<T>): Promise<T> {
    if (dependencies.publisherPrivilegeBoundary) {
      return dependencies.publisherPrivilegeBoundary(operation)
    }
    return (async () => {
      await dependencies.checkpointPublisherTrust?.()
      return operation()
    })()
  }

  async function handleList(): Promise<{
    ok: true
    result: ReturnType<typeof listAppPluginMCPTools>
  }> {
    return withPublisherPrivilege(async () => {
      await dependencies.refreshConnectorCredentialReadiness?.()
      return {
        ok: true,
        result: listAppPluginMCPTools(dependencies.store, dependencies.mcpOptions)
      }
    })
  }

  type LiveCall = {
    liveCatalog: AppPluginMCPToolCatalog
    resolved: ResolvedAppPluginMCPTool
  }

  function resolveLiveCall(
    call: ParsedPluginMCPRequest,
    context?: AutomationRequestContext
  ): LiveCall | Promise<LiveCall> {
    const refreshEligibility = dependencies.connectorRefreshEligibility
    const classificationOptions = refreshEligibility
      ? {
          ...dependencies.mcpOptions,
          connectorExposure: refreshEligibility,
          connectorNonGetReadOnlyExposure: refreshEligibility
        }
      : dependencies.mcpOptions
    // Classify only the exact installed connector identity through a readiness-independent,
    // host-owned authorization gate. Non-connectors remain synchronous, and unauthorized
    // connectors cannot cause the credential manager to be inspected.
    const connectorCall = isAppPluginMCPConnectorCall(
      dependencies.store,
      call.name,
      call.pluginId,
      classificationOptions
    )
    if (!connectorCall) {
      const liveCatalog = listAppPluginMCPTools(dependencies.store, dependencies.mcpOptions)
      const resolved = resolveAppPluginMCPTool(
        dependencies.store,
        call.name,
        call.pluginId,
        dependencies.mcpOptions
      )
      if (resolved.kind === 'connector') {
        throw new Error('Plugin connector MCP refresh authorization is unavailable')
      }
      return { liveCatalog, resolved }
    }
    return (async () => {
      await dependencies.refreshConnectorCredentialReadiness?.()
      throwIfAborted(context?.signal)
      const refreshedCatalog = listAppPluginMCPTools(dependencies.store, dependencies.mcpOptions)
      const refreshed = resolveAppPluginMCPTool(
        dependencies.store,
        call.name,
        call.pluginId,
        dependencies.mcpOptions
      )
      if (refreshed.kind !== 'connector') {
        throw new Error('Plugin MCP connector authority changed during credential refresh')
      }
      return { liveCatalog: refreshedCatalog, resolved: refreshed }
    })()
  }

  async function executeResolvedCall(
    target: AutomationTarget,
    call: ParsedPluginMCPRequest,
    context: AutomationRequestContext | undefined,
    options: AutomationPluginMCPCallOptions,
    { liveCatalog, resolved }: LiveCall
  ): Promise<unknown> {
    throwIfAborted(context?.signal)
    // The stable tool name intentionally excludes package revision. Bind the cross-process call to
    // the exact catalog and executable authority after live resolution, immediately before policy
    // checks and dispatch, so a digest/key/version/adapter replacement fails closed.
    validateExpectedAuthority(call, liveCatalog, resolved)
    const resolvedDescriptor = callDescriptor(resolved.descriptor)
    const publisherGrantId = publisherGrantIdForCall(resolved, dependencies)
    context?.onPluginMCPResolved?.(resolvedDescriptor, publisherGrantId)
    options.beforeExecute?.(resolved)
    if (resolved.kind === 'module') {
      const args = moduleArguments(call.args)
      if (args.config !== undefined) {
        const compatibility = inspectInstalledPluginModuleCompatibility(resolved.value)
        if (!compatibility.ok) throw new Error(compatibility.reason)
        compatibility.definition.createInstance(args.config)
      }
      const createArgs = {
        ...args,
        plugin_id: resolved.descriptor.pluginId,
        module_type: resolved.descriptor.contributionId
      }
      return options.executeModule
        ? options.executeModule(createArgs)
        : handleAutomationTool(target, { name: 'create_module', args: createArgs }, context)
    }

    if (resolved.kind === 'connector') {
      if (!dependencies.runConnector) {
        throw new Error('Plugin connector MCP execution is unavailable')
      }
      const args = parsePluginObjectParameterValue(
        call.args,
        resolved.operation.parameters.schema,
        resolved.operation.parameters.maxBytes,
        'Plugin MCP connector arguments'
      )
      const execution = await dependencies.runConnector(
        resolved.value,
        resolved.operation,
        args,
        context?.signal
      )
      throwIfAborted(context?.signal)
      return {
        ok: true,
        result: {
          pluginId: resolved.descriptor.pluginId,
          kind: resolved.kind,
          contributionId: resolved.descriptor.contributionId,
          ...execution
        }
      }
    }

    const args = contributionArguments(resolved.value.contribution, call.args)
    const execution =
      resolved.kind === 'command'
        ? await dependencies.runCommand(
            target.store,
            resolved.value.plugin,
            resolved.value.contribution,
            args,
            context?.signal
          )
        : await dependencies.runExporter(
            target.store,
            resolved.value.plugin,
            resolved.value.contribution,
            context?.signal,
            args
          )
    // Exporters own the last cancellation check before their atomic/durable
    // write boundary. A generic post-write check could report failure after a
    // file was already committed. Commands have no such deferred side effect.
    if (resolved.kind === 'command') throwIfAborted(context?.signal)
    return {
      ok: true,
      result: {
        pluginId: resolved.descriptor.pluginId,
        kind: resolved.kind,
        contributionId: resolved.descriptor.contributionId,
        ...execution
      }
    }
  }

  async function handleCall(
    target: AutomationTarget,
    rawRequest: unknown,
    context?: AutomationRequestContext,
    options: AutomationPluginMCPCallOptions = {}
  ): Promise<unknown> {
    throwIfAborted(context?.signal)
    const call = request(rawRequest, options.requireExpectedAuthority === true)
    return withPublisherPrivilege(async () => {
      throwIfAborted(context?.signal)
      // Rebuild and resolve from current installed state for every invocation. A descriptor cached by
      // an MCP client cannot outlive disable/uninstall or a trust/compatibility change.
      const live = resolveLiveCall(call, context)
      return live instanceof Promise
        ? live.then((resolved) => executeResolvedCall(target, call, context, options, resolved))
        : executeResolvedCall(target, call, context, options, live)
    })
  }

  return { handleList, handleCall }
}
