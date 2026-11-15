import { expect } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'

import {
  createAppPluginStore,
  createBundledPluginCatalog,
  createMemoryAppPluginStateStorage,
  type AppBundlePluginCatalogEntry,
  type InstalledPluginBackendProvider
} from '@/app/plugins'
import {
  APP_BACKEND_PROVIDER_REQUEST_FORMAT,
  SUPABASE_BACKEND_PROVIDER_ID,
  SUPABASE_BACKEND_PROVIDER_PLUGIN_ID,
  appBackendProviderDocumentValue,
  listAppBackendProviderDescriptors,
  type AppBackendProviderDescriptor,
  type AppBackendProviderHostStore
} from '@/app/plugins/host/backend-provider'

export const ENGINE_VERSION = '0.13.2'

export function stripeSecretCanary(suffix: string): string {
  return ['sk', 'live', suffix].join('_')
}

export function bundledBackendProvider(): AppBundlePluginCatalogEntry {
  const entry = createBundledPluginCatalog().find(
    ({ manifest }) => manifest.plugin.id === SUPABASE_BACKEND_PROVIDER_PLUGIN_ID
  )
  if (entry?.trustSource !== 'app-bundle') {
    throw new Error('Missing bundled Supabase backend provider')
  }
  return entry
}

export async function activeProvider() {
  const storage = createMemoryAppPluginStateStorage()
  const store = createAppPluginStore({
    storage,
    catalog: [bundledBackendProvider()],
    activationCompatibilityPolicy: () => ({ ok: true }),
    engineVersion: ENGINE_VERSION
  })
  const snapshot = await store.load()
  expect(snapshot.error).toBeNull()
  const installed = store.backendProvider(
    SUPABASE_BACKEND_PROVIDER_PLUGIN_ID,
    SUPABASE_BACKEND_PROVIDER_ID
  )
  if (!installed) throw new Error('Expected active Supabase backend provider')
  return { installed, storage, store }
}

export function changedInstalled(
  installed: InstalledPluginBackendProvider,
  change: (value: InstalledPluginBackendProvider) => void
): InstalledPluginBackendProvider {
  const value = structuredClone(installed)
  change(value)
  return value
}

export function hostStore(installed: InstalledPluginBackendProvider): AppBackendProviderHostStore {
  return { installedBackendProviders: () => [structuredClone(installed)] }
}

export function onlyDescriptor(store: AppBackendProviderHostStore) {
  const descriptors = listAppBackendProviderDescriptors(store)
  if (descriptors.length !== 1) throw new Error('Expected one reviewed backend provider descriptor')
  return descriptors[0]
}

export function changedDescriptor(
  descriptor: AppBackendProviderDescriptor,
  change: (value: AppBackendProviderDescriptor) => void
): AppBackendProviderDescriptor {
  const value = structuredClone(descriptor)
  change(value)
  return value
}

export function emptyBackendApplication() {
  return {
    format: 'openpencil.backend-application',
    version: 1,
    applicationId: 'host-boundary-test',
    dataModel: { version: 1, entities: [], enums: [], relations: [] },
    auth: {
      version: 1,
      identities: [],
      roles: [],
      ownership: [],
      tenants: [],
      rowAccess: []
    },
    workflows: { version: 1, workflows: [] },
    capabilities: [],
    secrets: []
  }
}

export function providerDocumentGraph(descriptor: AppBackendProviderDescriptor): SceneGraph {
  const graph = new SceneGraph()
  graph.updateNode(graph.rootId, {
    pluginData: [
      {
        pluginId: 'open-pencil',
        key: 'lowcode/backendProvider.v1',
        value: appBackendProviderDocumentValue({
          format: APP_BACKEND_PROVIDER_REQUEST_FORMAT,
          selection: descriptor,
          application: {
            ...emptyBackendApplication(),
            capabilities: [
              { capability: 'data.read', required: true },
              { capability: 'policy.row-level', required: true }
            ]
          }
        })
      }
    ]
  })
  return graph
}

export function thrownCode(operation: () => unknown): unknown {
  try {
    operation()
  } catch (cause) {
    return cause && typeof cause === 'object' ? Reflect.get(cause, 'code') : undefined
  }
  return undefined
}
