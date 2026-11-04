import {
  BUSINESS_BOARD_PLUGIN_ID,
  MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID,
  BUSINESS_BOARD_MODULE_TYPE,
  businessBoardDays,
  resolveBusinessBoardModule,
  resolveMarketplaceBusinessBoardModule
} from '@open-pencil/core/plugins'

import { createContractModuleLowerer } from './contract-lowerer'

export const BUSINESS_BOARD_COMPILER_MODULE_LOWERER = createContractModuleLowerer({
  pluginId: BUSINESS_BOARD_PLUGIN_ID,
  moduleType: BUSINESS_BOARD_MODULE_TYPE,
  warningCodePrefix: 'business-board-module',
  displayName: 'Business workspace',
  resolve: resolveBusinessBoardModule,
  payload: (config) => ({ ...config, days: businessBoardDays(config.startDate) })
})
export const MARKETPLACE_BUSINESS_BOARD_COMPILER_MODULE_LOWERER = createContractModuleLowerer({
  pluginId: MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID,
  moduleType: BUSINESS_BOARD_MODULE_TYPE,
  warningCodePrefix: 'business-board-module',
  displayName: 'Business workspace (Marketplace)',
  resolve: resolveMarketplaceBusinessBoardModule,
  payload: (config) => ({ ...config, days: businessBoardDays(config.startDate) })
})
