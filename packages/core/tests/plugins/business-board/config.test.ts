import { describe, expect, test } from 'bun:test'

import {
  BUSINESS_BOARD_DEFAULT_CONFIG,
  businessBoardDays,
  businessBoardTotal,
  createBusinessBoardModuleInstance,
  createMarketplaceBusinessBoardModuleInstance,
  resolveMarketplaceBusinessBoardModule,
  parseBusinessBoardConfig,
  resolveBusinessBoardModule
} from '#core/plugins/business-board/index'

describe('Business workspace data contract', () => {
  test('keeps marketplace and bundled identities separate while validating the same bounded config', () => {
    const module = createMarketplaceBusinessBoardModuleInstance()
    expect(module.pluginId).toBe('marketplace.business-board')
    expect(resolveMarketplaceBusinessBoardModule(module)?.ok).toBe(true)
    expect(resolveBusinessBoardModule(module)).toBeNull()
    expect(resolveMarketplaceBusinessBoardModule(createBusinessBoardModuleInstance())).toBeNull()
    expect(
      resolveMarketplaceBusinessBoardModule({ ...module, pluginId: 'other.business-board' })
    ).toBeNull()
    expect(resolveMarketplaceBusinessBoardModule({ ...module, configVersion: 2 })?.ok).toBe(false)
  })
  test('isolates authored records and computes exact integer cents', () => {
    const module = createBusinessBoardModuleInstance()
    const resolved = resolveBusinessBoardModule(module)
    if (!resolved?.ok) throw new Error('Module did not resolve')
    expect(businessBoardTotal(resolved.config.records)).toBe(720000)
    const first = resolved.config.records[0]
    if (!first) throw new Error('Missing first record')
    first.title = 'Changed copy'
    expect(BUSINESS_BOARD_DEFAULT_CONFIG.records[0]?.title).toBe('Customer discovery')
  })
  test('uses calendar days across leap days and year boundaries', () => {
    expect(businessBoardDays('2028-02-27').slice(0, 4)).toEqual([
      '2028-02-27',
      '2028-02-28',
      '2028-02-29',
      '2028-03-01'
    ])
    expect(businessBoardDays('2026-12-30')[3]).toBe('2027-01-02')
  })
  test('rejects invalid dates, duplicate identities, fractional money and unsupported fields', () => {
    const base = structuredClone(BUSINESS_BOARD_DEFAULT_CONFIG)
    const first = base.records[0]
    if (!first) throw new Error('Missing first record')
    for (const record of [
      { ...first, start: '2026-02-30' },
      { ...first, end: '2026-10-01' },
      { ...first, quantity: -1 },
      { ...first, quantity: 1.2 },
      { ...first, unitPriceCents: 1.5 },
      { ...first, unitPriceCents: 100000001 },
      { ...first, title: '' },
      { ...first, script: 'alert(1)' }
    ])
      expect(parseBusinessBoardConfig({ ...base, records: [record] }).ok).toBe(false)
    expect(parseBusinessBoardConfig({ ...base, records: [first, first] }).ok).toBe(false)
    expect(
      parseBusinessBoardConfig({
        ...base,
        records: Array.from({ length: 65 }, (_, i) => ({ ...first, id: String(i) }))
      }).ok
    ).toBe(false)
    expect(parseBusinessBoardConfig({ ...base, records: [] }).ok).toBe(true)
  })
})
