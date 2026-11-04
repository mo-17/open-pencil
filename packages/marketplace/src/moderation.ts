import type { MarketplaceStateV1 } from './types'

/** Availability is an audited overlay; signed versions and artifacts remain immutable. */
export function suspendedMarketplaceReleaseKeys(state: MarketplaceStateV1): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const event of state.auditEvents) {
    if (event.action === 'release.suspended') keys.add(event.subject.slice('release:'.length))
    else if (event.action === 'release.restored')
      keys.delete(event.subject.slice('release:'.length))
  }
  return keys
}
