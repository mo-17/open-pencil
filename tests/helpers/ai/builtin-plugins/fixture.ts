import type { createAITools } from '@/app/ai/tools'
import type { createBuiltinPluginAITools } from '@/app/ai/tools/builtin'
import { createBundledPluginCatalog } from '@/app/plugins/catalog'
import type {
  AppPluginMCPToolCatalog,
  AppPluginMCPToolDescriptor,
  AppPluginMCPToolKind
} from '@/app/plugins/mcp'
import type {
  AppPluginCatalogItem,
  AppPluginStoreSnapshot,
  AppPluginTrustSource,
  InstalledAppPlugin
} from '@/app/plugins/types'

type ExecutableTool = {
  title?: string
  needsApproval?: unknown
  execute(
    input: unknown,
    execution?: {
      abortSignal?: AbortSignal
      context?: unknown
      messages?: readonly unknown[]
      toolCallId?: string
    }
  ): Promise<unknown>
}

const bundledCatalog = createBundledPluginCatalog()

function manifest(pluginId: string) {
  const entry = bundledCatalog.find((candidate) => candidate.manifest.plugin.id === pluginId)
  if (!entry) throw new Error(`Missing bundled plugin fixture: ${pluginId}`)
  return structuredClone(entry.manifest)
}

export function catalogItem(
  pluginId: string,
  trustSource: AppPluginTrustSource = 'app-bundle',
  installed = true
): AppPluginCatalogItem {
  return {
    package: {
      trustSource,
      manifest: manifest(pluginId),
      digest: `sha256-${pluginId}`
    },
    installed
  }
}

export function installedPlugin(
  item: AppPluginCatalogItem,
  enabled: boolean,
  blockedReason?: string
): InstalledAppPlugin {
  return {
    package: item.package,
    enabled,
    pinnedDigest: null,
    ...(blockedReason ? { blockedReason } : {})
  }
}

export function snapshot(
  catalog: readonly AppPluginCatalogItem[],
  installed: readonly InstalledAppPlugin[] = []
): AppPluginStoreSnapshot {
  return {
    ready: true,
    catalog,
    installed,
    pinnedDigestMismatches: [],
    recordIssues: [],
    error: null
  }
}

export function descriptor(
  pluginId: string,
  contributionId: string,
  kind: AppPluginMCPToolKind = 'module',
  text = 'Shared capability',
  authorityOverrides: Partial<AppPluginMCPToolDescriptor['authority']> = {}
): AppPluginMCPToolDescriptor {
  const pluginManifest = manifest(pluginId)
  return {
    name: `plugin__${pluginId.replaceAll(/[^a-z0-9]+/g, '_')}__${contributionId}`,
    title: text,
    description: text,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    pluginId,
    kind,
    contributionId,
    authority: {
      trustSource: 'app-bundle',
      packageDigest: `sha256-${pluginId}`,
      pluginVersion: pluginManifest.plugin.version,
      publisherId: pluginManifest.publisher.id,
      publisherKeyId: pluginManifest.publisher.keyId,
      adapterId: `test.${kind}.${contributionId}`,
      ...authorityOverrides
    }
  }
}

export function toolCatalog(
  tools: readonly AppPluginMCPToolDescriptor[],
  revision = 'plugin-test-revision'
): AppPluginMCPToolCatalog {
  return { revision, tools }
}

export function executable(
  tools: ReturnType<typeof createBuiltinPluginAITools> | ReturnType<typeof createAITools>,
  name: string
): ExecutableTool {
  const candidate = tools[name] as ExecutableTool | undefined
  if (!candidate?.execute) throw new Error(`Missing executable AI tool: ${name}`)
  return candidate
}

export function execute(tool: ExecutableTool, input: unknown): Promise<unknown> {
  return tool.execute(input, { messages: [], toolCallId: 'builtin-plugin-test' })
}

export function pluginUseInput(
  tool: AppPluginMCPToolDescriptor,
  revision: string,
  args: Record<string, unknown> = {}
) {
  return {
    pluginId: tool.pluginId,
    toolName: tool.name,
    revision,
    kind: tool.kind,
    contributionId: tool.contributionId,
    title: tool.title,
    ...tool.authority,
    args
  }
}
