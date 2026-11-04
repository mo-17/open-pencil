import { parseDate } from '@internationalized/date'

import * as values from '@open-pencil/plugin-contracts/adapter-helpers'
import type { SceneNode } from '@open-pencil/scene-graph'
import type { ModuleInstanceV1 } from '@open-pencil/scene-graph/module'
import type { JSONObject } from '@open-pencil/scene-graph/primitives'

import * as contract from '#core/plugins/module-contract'
import { createModuleFrameOverrides } from '#core/plugins/module-frame'

export const BUSINESS_BOARD_PLUGIN_ID = 'open-pencil.business-board'
export const MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID = 'marketplace.business-board'
export const BUSINESS_BOARD_MODULE_TYPE = 'business-board'
export const BUSINESS_BOARD_RECORD_LIMIT = 64
export function isBusinessBoardPluginId(value: string | undefined): boolean {
  return value === BUSINESS_BOARD_PLUGIN_ID || value === MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID
}
export interface BusinessBoardRecord extends JSONObject {
  id: string
  title: string
  owner: string
  status: 'todo' | 'doing' | 'done'
  start: string
  end: string
  quantity: number
  unitPriceCents: number
}
export interface BusinessBoardConfig extends JSONObject {
  label: string
  view: 'table' | 'kanban' | 'calendar' | 'gantt'
  startDate: string
  currency: 'CNY' | 'USD'
  editable: boolean
  accentColor: string
  records: BusinessBoardRecord[]
}
export const BUSINESS_BOARD_DEFAULT_CONFIG: Readonly<BusinessBoardConfig> =
  Object.freeze<BusinessBoardConfig>({
    label: 'Business workspace',
    view: 'kanban',
    startDate: '2026-10-26',
    currency: 'CNY',
    editable: true,
    accentColor: '#1E40AF',
    records: [
      {
        id: 'discovery',
        title: 'Customer discovery',
        owner: 'Design',
        status: 'done',
        start: '2026-10-26',
        end: '2026-10-28',
        quantity: 1,
        unitPriceCents: 240000
      },
      {
        id: 'prototype',
        title: 'Interactive prototype',
        owner: 'Product',
        status: 'doing',
        start: '2026-10-28',
        end: '2026-11-03',
        quantity: 2,
        unitPriceCents: 180000
      },
      {
        id: 'delivery',
        title: 'Review and delivery',
        owner: 'Engineering',
        status: 'todo',
        start: '2026-11-04',
        end: '2026-11-09',
        quantity: 1,
        unitPriceCents: 120000
      }
    ]
  })
const KEYS = new Set(Object.keys(BUSINESS_BOARD_DEFAULT_CONFIG))
const RECORD_KEYS = ['id', 'title', 'owner', 'status', 'start', 'end', 'quantity', 'unitPriceCents']
function day(value: unknown, label: string): string {
  const text = values.parseBoundedPluginText(value, label, 10, 10)
  const parsed = parseDate(text)
  if (parsed.year < 1900 || parsed.year > 2100 || parsed.toString() !== text)
    throw new TypeError(`${label} must be a calendar date from 1900 to 2100`)
  return text
}
function integer(value: unknown, label: string, max: number): number {
  const number = values.parseBoundedPluginNumber(value, label, 0, max)
  if (!Number.isInteger(number)) throw new TypeError(`${label} must be an integer`)
  return number
}
export function parseBusinessBoardConfig(value: unknown) {
  return contract.parseExactModuleConfig(
    value,
    KEYS,
    'Unsupported business workspace configuration',
    (source): BusinessBoardConfig => {
      const records = contract.parseBoundedModuleObjectArray(
        source.records,
        0,
        BUSINESS_BOARD_RECORD_LIMIT,
        'Records must contain 0–64 items',
        (index) => `Record ${index + 1} must be a plain object`,
        (row): BusinessBoardRecord => {
          if (
            Object.keys(row).length !== RECORD_KEYS.length ||
            RECORD_KEYS.some((key) => !(key in row))
          )
            throw new TypeError('Unsupported record fields')
          const start = day(row.start, 'start')
          const end = day(row.end, 'end')
          if (end < start) throw new TypeError('End date must be on or after start date')
          return {
            id: values.parseBoundedPluginText(row.id, 'id', 1, 64),
            title: values.parseBoundedPluginText(row.title, 'title', 1, 120),
            owner: values.parseBoundedPluginText(row.owner, 'owner', 0, 80),
            status: values.parsePluginStringEnum(
              row.status,
              'status',
              new Set(['todo', 'doing', 'done'] as const),
              'todo, doing or done'
            ),
            start,
            end,
            quantity: integer(row.quantity, 'quantity', 10000),
            unitPriceCents: integer(row.unitPriceCents, 'unit price in cents', 100000000)
          }
        }
      )
      const ids = new Set<string>()
      for (const row of records) {
        if (ids.has(row.id)) throw new TypeError('Record identifiers must be unique')
        ids.add(row.id)
      }
      const config: BusinessBoardConfig = {
        label: values.parseBoundedPluginText(source.label, 'label', 1, 120),
        view: values.parsePluginStringEnum(
          source.view,
          'view',
          new Set(['table', 'kanban', 'calendar', 'gantt'] as const),
          'table, kanban, calendar or gantt'
        ),
        startDate: day(source.startDate, 'start date'),
        currency: values.parsePluginStringEnum(
          source.currency,
          'currency',
          new Set(['CNY', 'USD'] as const),
          'CNY or USD'
        ),
        editable: values.parsePluginBoolean(source.editable, 'editable'),
        accentColor: values.parseCanonicalPluginColor(source.accentColor, 'accent color'),
        records
      }
      values.assertBoundedPluginConfigBytes(config, 'business workspace', 65536)
      return config
    }
  )
}
/** A rolling four-week calendar, shared by Canvas and both exported runtimes. */
export function businessBoardDays(startDate: string): string[] {
  const start = parseDate(startDate)
  return Array.from({ length: 28 }, (_, index) => start.add({ days: index }).toString())
}
export function businessBoardTotal(records: readonly BusinessBoardRecord[]): number {
  return records.reduce((sum, row) => sum + row.quantity * row.unitPriceCents, 0)
}
const CONTRACT: contract.ModuleContract<BusinessBoardConfig> = {
  pluginId: BUSINESS_BOARD_PLUGIN_ID,
  moduleType: BUSINESS_BOARD_MODULE_TYPE,
  configVersion: 1,
  displayName: 'Business workspace',
  defaultConfig: BUSINESS_BOARD_DEFAULT_CONFIG,
  parseConfig: parseBusinessBoardConfig
}
const MARKETPLACE_CONTRACT: contract.ModuleContract<BusinessBoardConfig> = {
  ...CONTRACT,
  pluginId: MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID
}
export function createBusinessBoardModuleInstance(config?: unknown) {
  return contract.createContractModuleInstance(CONTRACT, config)
}
export function resolveBusinessBoardModule(value: unknown) {
  return contract.resolveContractModule(value, CONTRACT)
}
export function createBusinessBoardModuleFrameOverrides(config?: unknown): Partial<SceneNode> {
  return businessBoardFrameOverrides(createBusinessBoardModuleInstance(config))
}
function businessBoardFrameOverrides(module: ModuleInstanceV1): Partial<SceneNode> {
  return createModuleFrameOverrides({
    name: 'Business workspace',
    defaultSize: { width: 1080, height: 560 },
    fillColor: { r: 1, g: 1, b: 1, a: 1 },
    strokeColor: { r: 0.89, g: 0.91, b: 0.94, a: 1 },
    module
  })
}
export const BUSINESS_BOARD_MODULE_DEFINITION = contract.createContractModuleDefinition(CONTRACT, {
  name: 'Business workspace',
  i18nNameKey: 'businessBoardName',
  i18nDescriptionKey: 'businessBoardDescription',
  description:
    'Editable local line items and project views. Runtime edits stay in this mounted instance; server submission requires a business integration.',
  defaultSize: { width: 1080, height: 560 },
  fields: [
    { path: ['label'], kind: 'text', label: 'Workspace title', i18nLabelKey: 'businessBoardLabel' },
    {
      path: ['view'],
      kind: 'select',
      label: 'Initial view',
      i18nLabelKey: 'businessBoardView',
      options: ['table', 'kanban', 'calendar', 'gantt']
    },
    {
      path: ['startDate'],
      kind: 'text',
      label: 'Schedule start (YYYY-MM-DD)',
      i18nLabelKey: 'businessBoardStart'
    },
    {
      path: ['currency'],
      kind: 'select',
      label: 'Currency',
      i18nLabelKey: 'businessBoardCurrency',
      options: ['CNY', 'USD']
    },
    {
      path: ['editable'],
      kind: 'boolean',
      label: 'Allow local editing',
      i18nLabelKey: 'businessBoardEditable'
    },
    {
      path: ['accentColor'],
      kind: 'color',
      label: 'Accent color',
      i18nLabelKey: 'businessBoardAccent'
    },
    { path: ['records'], kind: 'json', label: 'Records', i18nLabelKey: 'businessBoardRecords' }
  ],
  createInstance: createBusinessBoardModuleInstance,
  createFrameOverrides: createBusinessBoardModuleFrameOverrides,
  resolve: resolveBusinessBoardModule
})
export const BUSINESS_BOARD_PLUGIN = contract.createSingleModulePlugin(
  BUSINESS_BOARD_PLUGIN_ID,
  'OpenPencil Business workspace',
  BUSINESS_BOARD_MODULE_DEFINITION
)

/** A reviewed marketplace identity keeps existing bundled documents and installation pins intact. */
export function createMarketplaceBusinessBoardModuleInstance(config?: unknown): ModuleInstanceV1 {
  return contract.createContractModuleInstance(MARKETPLACE_CONTRACT, config)
}
export function resolveMarketplaceBusinessBoardModule(value: unknown) {
  return contract.resolveContractModule(value, MARKETPLACE_CONTRACT)
}
export function createMarketplaceBusinessBoardModuleFrameOverrides(
  config?: unknown
): Partial<SceneNode> {
  return businessBoardFrameOverrides(createMarketplaceBusinessBoardModuleInstance(config))
}
export const MARKETPLACE_BUSINESS_BOARD_MODULE_DEFINITION = contract.createContractModuleDefinition(
  MARKETPLACE_CONTRACT,
  {
    ...BUSINESS_BOARD_MODULE_DEFINITION,
    i18nNameKey: 'businessBoardName',
    i18nDescriptionKey: 'businessBoardDescription',
    createInstance: createMarketplaceBusinessBoardModuleInstance,
    createFrameOverrides: createMarketplaceBusinessBoardModuleFrameOverrides,
    resolve: resolveMarketplaceBusinessBoardModule
  }
)
export const MARKETPLACE_BUSINESS_BOARD_PLUGIN = contract.createSingleModulePlugin(
  MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID,
  'OpenPencil Business workspace (Marketplace)',
  MARKETPLACE_BUSINESS_BOARD_MODULE_DEFINITION
)
