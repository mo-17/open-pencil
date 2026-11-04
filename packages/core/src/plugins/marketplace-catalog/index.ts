import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import * as contract from '#core/plugins/module-contract'
import { createModuleFrameOverrides } from '#core/plugins/module-frame'

import { marketplaceCatalogConfigSchema } from './schema'

export type MarketplaceCatalogConfig = v.InferOutput<typeof marketplaceCatalogConfigSchema>
export const MARKETPLACE_CATALOG_PLUGIN_ID = 'open-pencil.marketplace-catalog'
export const REMOTE_MARKETPLACE_CATALOG_PLUGIN_ID = 'marketplace.plugin-catalog'
export const MARKETPLACE_CATALOG_MODULE_TYPE = 'marketplace-catalog'
export const MARKETPLACE_CATALOG_DEFAULT_CONFIG: Readonly<MarketplaceCatalogConfig> = Object.freeze(
  {
    title: '发现适合你的插件',
    sourceUrl: 'https://kushui.shop/v1/plugins',
    marketplaceUrl: 'https://kushui.shop/marketplace/',
    accentColor: '#17695B',
    pageSize: 9
  }
)
export function parseMarketplaceCatalogConfig(value: unknown) {
  const result = v.safeParse(marketplaceCatalogConfigSchema, value)
  return result.success
    ? { ok: true as const, config: result.output }
    : { ok: false as const, reason: result.issues[0].message }
}
const CONTRACT: contract.ModuleContract<MarketplaceCatalogConfig> = {
  pluginId: MARKETPLACE_CATALOG_PLUGIN_ID,
  moduleType: MARKETPLACE_CATALOG_MODULE_TYPE,
  configVersion: 1,
  displayName: 'Marketplace catalog',
  defaultConfig: MARKETPLACE_CATALOG_DEFAULT_CONFIG,
  parseConfig: parseMarketplaceCatalogConfig
}
export function createMarketplaceCatalogModuleInstance(config?: unknown) {
  return contract.createContractModuleInstance(CONTRACT, config)
}
export function resolveMarketplaceCatalogModule(value: unknown) {
  return contract.resolveContractModule(value, CONTRACT)
}
export function createMarketplaceCatalogModuleFrameOverrides(config?: unknown): Partial<SceneNode> {
  return createModuleFrameOverrides({
    name: 'Marketplace catalog',
    defaultSize: { width: 1120, height: 740 },
    fillColor: { r: 1, g: 1, b: 1, a: 1 },
    strokeColor: { r: 0.86, g: 0.89, b: 0.87, a: 1 },
    module: createMarketplaceCatalogModuleInstance(config)
  })
}
export const MARKETPLACE_CATALOG_MODULE_DEFINITION = contract.createContractModuleDefinition(
  CONTRACT,
  {
    name: 'Marketplace catalog',
    description:
      'Search, category filters and details for a bounded public plugin listing. Installation and signature checks remain in the editor.',
    i18nNameKey: 'marketplaceCatalogName',
    i18nDescriptionKey: 'marketplaceCatalogDescription',
    defaultSize: { width: 1120, height: 740 },
    fields: [
      { path: ['title'], kind: 'text', label: '目录标题' },
      { path: ['sourceUrl'], kind: 'text', label: '公开目录 URL' },
      { path: ['marketplaceUrl'], kind: 'text', label: '市场详情页 URL' },
      { path: ['pageSize'], kind: 'number', label: '每页插件数量', min: 3, max: 24, step: 1 },
      { path: ['accentColor'], kind: 'color', label: '主题色' }
    ],
    createInstance: createMarketplaceCatalogModuleInstance,
    createFrameOverrides: createMarketplaceCatalogModuleFrameOverrides,
    resolve: resolveMarketplaceCatalogModule
  }
)
export const MARKETPLACE_CATALOG_PLUGIN = contract.createSingleModulePlugin(
  MARKETPLACE_CATALOG_PLUGIN_ID,
  'OpenPencil Marketplace catalog',
  MARKETPLACE_CATALOG_MODULE_DEFINITION
)

const REMOTE_CONTRACT: contract.ModuleContract<MarketplaceCatalogConfig> = {
  ...CONTRACT,
  pluginId: REMOTE_MARKETPLACE_CATALOG_PLUGIN_ID
}
export function createRemoteMarketplaceCatalogModuleInstance(config?: unknown) {
  return contract.createContractModuleInstance(REMOTE_CONTRACT, config)
}
export function resolveRemoteMarketplaceCatalogModule(value: unknown) {
  return contract.resolveContractModule(value, REMOTE_CONTRACT)
}
export function createRemoteMarketplaceCatalogModuleFrameOverrides(
  config?: unknown
): Partial<SceneNode> {
  return {
    ...createMarketplaceCatalogModuleFrameOverrides(config),
    interactiveProps: { module: createRemoteMarketplaceCatalogModuleInstance(config) }
  }
}
export const REMOTE_MARKETPLACE_CATALOG_MODULE_DEFINITION = contract.createContractModuleDefinition(
  REMOTE_CONTRACT,
  {
    ...MARKETPLACE_CATALOG_MODULE_DEFINITION,
    i18nNameKey: 'marketplaceCatalogName',
    i18nDescriptionKey: 'marketplaceCatalogDescription',
    createInstance: createRemoteMarketplaceCatalogModuleInstance,
    createFrameOverrides: createRemoteMarketplaceCatalogModuleFrameOverrides,
    resolve: resolveRemoteMarketplaceCatalogModule
  }
)
export const REMOTE_MARKETPLACE_CATALOG_PLUGIN = contract.createSingleModulePlugin(
  REMOTE_MARKETPLACE_CATALOG_PLUGIN_ID,
  'OpenPencil Marketplace catalog (Marketplace)',
  REMOTE_MARKETPLACE_CATALOG_MODULE_DEFINITION
)
