import type { AutomationTarget } from '@/app/automation/bridge/target'
import { createEditorStore } from '@/app/editor/session'
import { createBundledPluginCatalog } from '@/app/plugins/catalog'
import type { AppPluginMCPToolCatalog, AppPluginMCPToolDescriptor } from '@/app/plugins/mcp'
import { createMemoryAppPluginStateStorage } from '@/app/plugins/storage'
import { createAppPluginStore } from '@/app/plugins/store'

export function createStore() {
  return createAppPluginStore({
    storage: createMemoryAppPluginStateStorage(),
    catalog: createBundledPluginCatalog(),
    activationCompatibilityPolicy: () => ({ ok: true }),
    engineVersion: '0.0.0'
  })
}

export function target(): AutomationTarget {
  const store = createEditorStore()
  const page = store.graph.getNode(store.state.currentPageId)
  if (!page) throw new Error('Expected current page')
  return {
    store,
    documentId: 'plugin-mcp-test',
    documentName: 'Plugin MCP test',
    pageId: page.id,
    pageName: page.name
  }
}

export function expectedDescriptor(descriptor: AppPluginMCPToolDescriptor) {
  return {
    name: descriptor.name,
    title: descriptor.title,
    pluginId: descriptor.pluginId,
    kind: descriptor.kind,
    contributionId: descriptor.contributionId,
    authority: descriptor.authority
  }
}

export function strictCall(
  catalog: AppPluginMCPToolCatalog,
  descriptor: AppPluginMCPToolDescriptor,
  args: unknown = {}
) {
  return {
    name: descriptor.name,
    pluginId: descriptor.pluginId,
    expectedCatalogRevision: catalog.revision,
    expectedDescriptor: expectedDescriptor(descriptor),
    args
  }
}
