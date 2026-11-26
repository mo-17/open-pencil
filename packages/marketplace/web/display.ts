const DISPLAY_CONFIG_FETCH_TIMEOUT_MS = 15_000

import { catalogDisplaySchema } from '#marketplace/accounts/schema'
import * as v from 'valibot'

import type { MarketplacePluginListingV1 } from '@open-pencil/plugin-contracts'

export type WebsiteMarketPlugin = MarketplacePluginListingV1 & {
  readonly presentationSource?: 'administrator'
}
/** Presentation changes cannot add identities, versions, URLs or package digests. */
export async function applyCatalogDisplay(
  plugins: readonly MarketplacePluginListingV1[],
  fetchImpl: typeof fetch
): Promise<readonly WebsiteMarketPlugin[]> {
  const response = await fetchImpl('/marketplace/api/accounts/catalog-display', {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(DISPLAY_CONFIG_FETCH_TIMEOUT_MS)
  })
  if (!response.ok) throw new Error(`插件展示资料暂时不可用（HTTP ${response.status}）。`)
  const data = v.parse(
    v.pipe(v.string(), v.parseJson(), catalogDisplaySchema),
    await response.text()
  )
  const entries = new Map(data.entries.map((entry) => [entry.pluginId, entry]))
  return plugins.map((plugin) => {
    const entry = entries.get(plugin.pluginId)
    return entry?.publisherId === plugin.publisherId
      ? {
          ...plugin,
          name: entry.name,
          summary: entry.summary,
          categories: entry.categories,
          presentationSource: 'administrator'
        }
      : plugin
  })
}
