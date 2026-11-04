import {
  COURSE_PLAYER_PLUGIN_ID,
  REMOTE_COURSE_PLAYER_PLUGIN_ID,
  resolveRemoteCoursePlayerModule,
  COURSE_PLAYER_MODULE_TYPE,
  resolveCoursePlayerModule,
  MARKETPLACE_CATALOG_PLUGIN_ID,
  REMOTE_MARKETPLACE_CATALOG_PLUGIN_ID,
  resolveRemoteMarketplaceCatalogModule,
  MARKETPLACE_CATALOG_MODULE_TYPE,
  resolveMarketplaceCatalogModule
} from '@open-pencil/core/plugins'

import { createContractModuleLowerer } from './contract-lowerer'

export const MARKETPLACE_CATALOG_COMPILER_MODULE_LOWERER = createContractModuleLowerer({
  pluginId: MARKETPLACE_CATALOG_PLUGIN_ID,
  moduleType: MARKETPLACE_CATALOG_MODULE_TYPE,
  warningCodePrefix: 'marketplace-catalog-module',
  displayName: 'Marketplace catalog',
  resolve: resolveMarketplaceCatalogModule,
  payload: (config) => ({ ...config })
})
export const COURSE_PLAYER_COMPILER_MODULE_LOWERER = createContractModuleLowerer({
  pluginId: COURSE_PLAYER_PLUGIN_ID,
  moduleType: COURSE_PLAYER_MODULE_TYPE,
  warningCodePrefix: 'course-player-module',
  displayName: 'Course player',
  resolve: resolveCoursePlayerModule,
  payload: (config) => ({ ...config })
})

export const REMOTE_COURSE_PLAYER_COMPILER_MODULE_LOWERER = createContractModuleLowerer({
  pluginId: REMOTE_COURSE_PLAYER_PLUGIN_ID,
  moduleType: COURSE_PLAYER_MODULE_TYPE,
  warningCodePrefix: 'course-player-module',
  displayName: 'Course player (Marketplace)',
  resolve: resolveRemoteCoursePlayerModule,
  payload: (config) => ({ ...config })
})

export const REMOTE_MARKETPLACE_CATALOG_COMPILER_MODULE_LOWERER = createContractModuleLowerer({
  pluginId: REMOTE_MARKETPLACE_CATALOG_PLUGIN_ID,
  moduleType: MARKETPLACE_CATALOG_MODULE_TYPE,
  warningCodePrefix: 'marketplace-catalog-module',
  displayName: 'Marketplace catalog (Marketplace)',
  resolve: resolveRemoteMarketplaceCatalogModule,
  payload: (config) => ({ ...config })
})
