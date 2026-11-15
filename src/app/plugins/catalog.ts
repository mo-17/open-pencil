import { bundledModuleEntries } from './catalog/modules'
import { bundledServiceEntries } from './catalog/services'
import { bundledUtilityEntries } from './catalog/utilities'
import type { AppPluginCatalogEntry } from './types'

export function createBundledPluginCatalog(): readonly AppPluginCatalogEntry[] {
  return Object.freeze([
    ...bundledModuleEntries(),
    ...bundledUtilityEntries(),
    ...bundledServiceEntries()
  ])
}
