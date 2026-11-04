import { describe, expect, test } from 'bun:test'

import {
  DATA_GRID_MODULE_DEFAULT_CONFIG,
  type DataGridModuleConfigV1
} from '@open-pencil/core/plugins'

import { gridDraft, gridDraftConfig, nextGridId } from '@/app/lowcode/data-grid-editor/model'

function fixture(): DataGridModuleConfigV1 {
  return {
    ...structuredClone(DATA_GRID_MODULE_DEFAULT_CONFIG),
    data: {
      columns: [
        {
          id: 'company',
          label: '客户',
          type: 'text',
          align: 'start',
          width: 200,
          sortable: true,
          filterable: true
        },
        {
          id: 'contacts',
          label: '联系人数量',
          type: 'number',
          align: 'end',
          width: 120,
          sortable: true,
          filterable: true
        }
      ],
      rows: [{ id: 'customer_1', cells: ['云帆科技', 3] }]
    },
    initialSort: { columnId: 'contacts', direction: 'descending' },
    filters: [{ columnId: 'company', operator: 'contains', value: '云帆' }]
  }
}

describe('data grid visual editing', () => {
  test('reordering columns retains each cell and renaming IDs reconciles filters and sort', () => {
    const config = fixture()
    const draft = gridDraft(config)
    const company = draft.columns[0]
    const contacts = draft.columns[1]
    if (!company || !contacts) throw new Error('Missing fixture columns')
    company.id = 'customer'
    company.label = '公司名称'
    contacts.id = 'people'
    draft.columns = [contacts, company]
    const updated = gridDraftConfig(config, draft)
    expect(updated.data.rows).toEqual([{ id: 'customer_1', cells: [3, '云帆科技'] }])
    expect(updated.filters).toEqual([{ columnId: 'customer', operator: 'contains', value: '云帆' }])
    expect(updated.initialSort).toEqual({ columnId: 'people', direction: 'descending' })
    expect(config.data.rows[0]?.cells).toEqual(['云帆科技', 3])
  })

  test('removing a column drops only its data and associated query state', () => {
    const config = fixture()
    const draft = gridDraft(config)
    draft.columns = draft.columns.filter((column) => column.id !== 'company')
    const updated = gridDraftConfig(config, draft)
    expect(updated.data.rows[0]?.cells).toEqual([3])
    expect(updated.filters).toEqual([])
    expect(updated.initialSort?.columnId).toBe('contacts')
  })

  test('invalid numeric cells and duplicate column IDs do not become saved data', () => {
    const config = fixture()
    const draft = gridDraft(config)
    const row = draft.rows[0]
    if (!row) throw new Error('Missing fixture row')
    row.cells.contacts = 'three'
    expect(() => gridDraftConfig(config, draft)).toThrow()
    row.cells.contacts = '4.5'
    expect(gridDraftConfig(config, draft).data.rows[0]?.cells).toEqual(['云帆科技', 4.5])
    const contacts = draft.columns[1]
    if (!contacts) throw new Error('Missing fixture column')
    contacts.id = 'company'
    expect(() => gridDraftConfig(config, draft)).toThrow()
  })

  test('changing types validates data and removes incompatible configured filters', () => {
    const config = fixture()
    const draft = gridDraft(config)
    const company = draft.columns[0]
    const row = draft.rows[0]
    if (!company || !row) throw new Error('Missing fixture data')
    company.type = 'date'
    expect(() => gridDraftConfig(config, draft)).toThrow()
    row.cells.company = '2026-10-28'
    expect(gridDraftConfig(config, draft).filters).toEqual([])
    row.cells.company = '2026-02-30'
    expect(() => gridDraftConfig(config, draft)).toThrow()
  })

  test('new identities can reserve removed rows and columns', () => {
    expect(nextGridId('column', ['column_1', 'column_3'])).toBe('column_2')
  })

  test('editing another cell preserves existing null text values', () => {
    const config = fixture()
    config.data.rows = [{ id: 'customer_1', cells: [null, 3] }]
    const draft = gridDraft(config)
    const row = draft.rows[0]
    if (!row) throw new Error('Missing fixture row')
    row.cells.contacts = '4'
    expect(gridDraftConfig(config, draft).data.rows[0]?.cells).toEqual([null, 4])
  })
})
