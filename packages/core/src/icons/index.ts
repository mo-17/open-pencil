import { throwIfAborted } from '#core/async-work'

import { MATERIAL_SYMBOLS_PREFIXES } from './material-symbols/font'
import { createMaterialSymbolsProvider } from './material-symbols/provider'
import { createIconifyProvider, type IconProvider } from './provider'
import { createIconSetsProvider, type IconSetSource } from './sets'
import { type IconData, type IconSearchResult } from './types'

export { tintedIconPath } from './artwork'
export {
  createIconifyProvider,
  parseIconName,
  type IconProvider,
  type IconSearchOptions
} from './provider'
export {
  detachIcon,
  drawIcon,
  iconColor,
  placeIcon,
  recolorIcon,
  swapIcon,
  type PlaceIconOptions
} from './render'
export { iconOptionApplies, resolveIconOptions } from './options'
export type { IconCollection, IconData, IconOption, IconPath, IconSearchResult } from './types'
export { createMaterialSymbolsProvider } from './material-symbols/provider'
export { MATERIAL_SYMBOLS_PREFIXES } from './material-symbols/font'
export { createIconSetsProvider, type IconSetSource, type IconSetsOptions } from './sets'
export {
  createSFSymbolsProvider,
  SF_SYMBOLS_PREFIX,
  type SFSymbolsHost
} from './sf-symbols/provider'

/** The Iconify icons hosts use unless they pass a provider of their own. */
let defaultProvider = createIconifyProvider()
export const iconify: IconProvider = {
  icons: (...args) => defaultProvider.icons(...args),
  search: (...args) => defaultProvider.search(...args),
  previews: (...args) => defaultProvider.previews(...args),
  collections: () => defaultProvider.collections(),
  browse: (...args) => defaultProvider.browse(...args)
}

/** Clear the default provider for hosts switching credentials or tests. */
export function clearIconCache(): void {
  defaultProvider = createIconifyProvider()
}

export async function fetchIcons(
  names: string[],
  size = 24,
  signal?: AbortSignal
): Promise<Map<string, IconData>> {
  return iconify.icons(names, size, undefined, signal)
}

export async function fetchIcon(name: string, size = 24, signal?: AbortSignal): Promise<IconData> {
  throwIfAborted(signal, 'Icon fetch cancelled')
  const icon = (await fetchIcons([name], size, signal)).get(name)
  if (!icon)
    throw new Error(`Icon "${name}" not found. Check the name at https://icon-sets.iconify.design/`)
  return icon
}

export const searchIcons = (query: string, options?: { limit?: number; prefix?: string }) =>
  iconify.search(query, options)

export async function searchIconsBatch(
  queries: string[],
  options?: { limit?: number; prefix?: string }
): Promise<Map<string, IconSearchResult>> {
  return new Map(
    await Promise.all(
      queries.map(async (query) => [query, await iconify.search(query, options)] as const)
    )
  )
}
/** Iconify's copies of Material Symbols: one fixed weight each, without the fonts' axes. */
const ICONIFY_MATERIAL_SYMBOLS = ['material-symbols', 'material-symbols-light']

/**
 * Icons from Iconify, with Material Symbols drawn from Google's variable fonts at any of their
 * axes in place of Iconify's copies. `fetcher` reaches Google, as a host's web fonts do; `sources`
 * adds sets only some hosts draw, such as SF Symbols on a Mac.
 */
export function createIconProvider(
  fetcher: typeof globalThis.fetch = globalThis.fetch,
  sources: readonly IconSetSource[] = []
): IconProvider {
  return createIconSetsProvider({
    sources: [
      { prefixes: MATERIAL_SYMBOLS_PREFIXES, provider: createMaterialSymbolsProvider(fetcher) },
      ...sources
    ],
    fallback: iconify,
    replaced: ICONIFY_MATERIAL_SYMBOLS
  })
}

/** The icons hosts use unless they pass a provider of their own. */
export const defaultIcons: IconProvider = createIconProvider()
