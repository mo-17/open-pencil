import { withDefaults } from '@open-pencil/compiler'
import type { SceneGraph } from '@open-pencil/scene-graph'

import {
  createAppPluginStore,
  createBundledPluginCatalog,
  createMemoryAppPluginStateStorage
} from '@/app/plugins'
import { compileAppBackendProviderDocument } from '@/app/plugins/host/backend-provider'

const NESTJS_PROVIDER = 'open-pencil.nestjs-backend'
const MODULE_FIXTURES = ['open-pencil.vr-tour', 'open-pencil.video']

export function createNestJSFixtureStore(engineVersion = '0.15.0', includeModules = false) {
  const pluginIDs = includeModules ? [NESTJS_PROVIDER, ...MODULE_FIXTURES] : [NESTJS_PROVIDER]
  return createAppPluginStore({
    catalog: createBundledPluginCatalog().filter(({ manifest }) =>
      pluginIDs.includes(manifest.plugin.id)
    ),
    storage: createMemoryAppPluginStateStorage(),
    activationCompatibilityPolicy: () => ({ ok: true }),
    engineVersion
  })
}

export async function createNestJSModuleFixtureStore() {
  const store = createNestJSFixtureStore('0.15.0', true)
  await store.load()
  for (const pluginID of MODULE_FIXTURES) {
    await store.install(pluginID)
    await store.setEnabled(pluginID, true)
  }
  return store
}

export function compileNestJSFixtureRoutes(
  store: ReturnType<typeof createNestJSFixtureStore>,
  graph: SceneGraph,
  pageIds: string[],
  target: 'react' | 'vue'
) {
  return compileAppBackendProviderDocument(store, {
    graph,
    pageIds,
    options: withDefaults({
      target,
      router: target === 'vue' ? 'vue-router-v4' : 'react-router-v6',
      devMode: false
    })
  })
}
