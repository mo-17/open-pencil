import { createBundledPluginCatalog } from '@/app/plugins'

export const ENGINE_VERSION = '0.13.2'

export function bundledManifest(pluginId: string) {
  const manifest = createBundledPluginCatalog().find(
    (entry) => entry.manifest.plugin.id === pluginId
  )?.manifest
  if (!manifest) throw new Error(`Missing bundled plugin: ${pluginId}`)
  return manifest
}
