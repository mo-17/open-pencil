import {
  createDataGridModuleInstance,
  resolveDataGridModule,
  type DataGridColumnV1,
  type DataGridDataV1,
  type DataGridModuleConfigV1
} from '@open-pencil/core/plugins'
import type { JSONObject } from '@open-pencil/scene-graph/primitives'

export interface GridColumnDraft {
  key: string
  id: string
  label: string
  type: DataGridColumnV1['type']
  align: DataGridColumnV1['align']
  width: string
  sortable: boolean
  filterable: boolean
}
export type GridColumnField =
  | 'id'
  | 'label'
  | 'type'
  | 'align'
  | 'width'
  | 'sortable'
  | 'filterable'
export interface GridRowDraft {
  key: string
  id: string
  cells: Record<string, string>
}
export interface GridDraft {
  columns: GridColumnDraft[]
  rows: GridRowDraft[]
}

export function gridDraft(config: JSONObject): GridDraft {
  const resolved = resolveDataGridModule(createDataGridModuleInstance(config))
  if (!resolved?.ok) throw new Error('Invalid data grid')
  const { columns, rows } = resolved.config.data
  return {
    columns: columns.map((column) => ({ ...column, key: column.id, width: String(column.width) })),
    rows: rows.map((row) => ({
      key: row.id,
      id: row.id,
      cells: Object.fromEntries(
        columns.map((column, index) => [
          column.id,
          row.cells[index] === null ? '' : String(row.cells[index])
        ])
      )
    }))
  }
}

function draftCell(value: string, type: DataGridColumnV1['type']) {
  if (type === 'text') return value
  if (value.trim() === '') return null
  if (type === 'date') return value
  if (type === 'boolean') {
    if (value === 'true') return true
    if (value === 'false') return false
    throw new Error('Boolean values must be true or false.')
  }
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))
    throw new Error('Numeric cells must contain a finite decimal number.')
  return Number(value)
}

/** Reconcile column identities without moving cells to a different customer field. */
export function gridDraftConfig(config: JSONObject, draft: GridDraft): DataGridModuleConfigV1 {
  const original = resolveDataGridModule(createDataGridModuleInstance(config))
  if (!original?.ok) throw new Error('Invalid data grid')
  const data: DataGridDataV1 = {
    columns: draft.columns.map(({ key: _key, width, ...column }) => ({
      ...column,
      width: Number(width)
    })),
    rows: draft.rows.map((row) => ({
      id: row.id,
      cells: draft.columns.map((column) => {
        const value = row.cells[column.key] ?? ''
        const previous = original.config.data.rows.find((entry) => entry.id === row.key)
        const index = original.config.data.columns.findIndex((entry) => entry.id === column.key)
        return value === '' && previous?.cells[index] === null
          ? null
          : draftCell(value, column.type)
      })
    }))
  }
  const column = (id: string) => draft.columns.find((entry) => entry.key === id)
  const sortColumn = original.config.initialSort && column(original.config.initialSort.columnId)
  const initialSort =
    original.config.initialSort && sortColumn?.sortable
      ? { ...original.config.initialSort, columnId: sortColumn.id }
      : null
  const filters = original.config.filters.flatMap((filter) => {
    const next = column(filter.columnId)
    const previous = original.config.data.columns.find((entry) => entry.id === filter.columnId)
    return next?.filterable && next.type === previous?.type
      ? [{ ...filter, columnId: next.id }]
      : []
  })
  const parsed = resolveDataGridModule(
    createDataGridModuleInstance({ ...config, data, initialSort, filters })
  )
  if (!parsed?.ok) throw new Error('Invalid data grid')
  return parsed.config
}

export function nextGridId(prefix: string, values: readonly string[]): string {
  let index = 1
  while (values.includes(`${prefix}_${index}`)) index++
  return `${prefix}_${index}`
}
