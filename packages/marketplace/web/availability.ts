const AVAILABILITY_FETCH_TIMEOUT_MS = 15_000

import * as v from 'valibot'

import type { MarketplacePluginListingV1 } from '@open-pencil/plugin-contracts'

const availabilitySchema = v.strictObject({
  schemaVersion: v.literal(1),
  unavailable: v.pipe(
    v.array(
      v.strictObject({
        pluginId: v.pipe(v.string(), v.maxLength(128)),
        version: v.pipe(v.string(), v.maxLength(100)),
        channel: v.picklist(['stable', 'beta'])
      })
    ),
    v.maxLength(16384)
  )
})

/** Only removes releases from an already verified snapshot; never trusts unsigned metadata. */
export async function applyLiveAvailability(
  plugins: readonly MarketplacePluginListingV1[],
  fetchImpl: typeof fetch
): Promise<readonly MarketplacePluginListingV1[]> {
  const response = await fetchImpl('/v1/plugins?view=availability', {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(AVAILABILITY_FETCH_TIMEOUT_MS)
  })
  if (!response.ok) throw new Error(`市场上架状态暂时不可用（HTTP ${response.status}）。`)
  const state = v.parse(
    v.pipe(v.string(), v.parseJson(), availabilitySchema),
    await response.text()
  )
  const unavailable = new Set(
    state.unavailable.map((entry) => `${entry.pluginId}@${entry.version}#${entry.channel}`)
  )
  return plugins.flatMap((plugin) => {
    const releases = plugin.releases.filter(
      (release) => !unavailable.has(`${plugin.pluginId}@${release.version}#${release.channel}`)
    )
    return releases.length ? [{ ...plugin, releases }] : []
  })
}
