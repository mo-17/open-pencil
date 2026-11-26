import { isEqual } from 'es-toolkit'
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'

import {
  createDataGridModuleInstance,
  DATA_GRID_MODULE_LIMITS,
  type DataGridDataV1
} from '@open-pencil/core/plugins'
import type { SceneNode } from '@open-pencil/scene-graph'
import { errorMessage } from '@open-pencil/std/errors'
import type { JSONObject } from '@open-pencil/std/json'

import { useEditorStore } from '@/app/editor/active-store'
import { currentModuleEditorOwner } from '@/app/lowcode/module-editor/owner'

import {
  gridDraft,
  gridDraftConfig,
  nextGridId,
  type GridColumnField,
  type GridDraft
} from './model'

export function useDataGridEditor(
  owner: () => SceneNode | undefined,
  config: () => JSONObject,
  active?: Readonly<Ref<boolean>>
) {
  const editor = useEditorStore()
  const draft = shallowRef<GridDraft>({ columns: [], rows: [] })
  const saved = shallowRef<GridDraft>({ columns: [], rows: [] })
  const generation = ref(0)
  const selectedColumn = ref('')
  const selectedRow = ref('')
  const error = ref('')
  const savedChange = ref(false)
  let savedOwner: SceneNode | undefined
  let savedModule: unknown
  let snapshot = {
    owner: owner(),
    previousModule: structuredClone(owner()?.interactiveProps?.module)
  }
  let interaction: number | undefined
  let disposed = false
  const dirty = computed(() => !isEqual(draft.value, saved.value))

  function restore() {
    generation.value++
    interaction = undefined
    snapshot = {
      owner: owner(),
      previousModule: structuredClone(owner()?.interactiveProps?.module)
    }
    draft.value = owner() ? gridDraft(config()) : { columns: [], rows: [] }
    saved.value = structuredClone(draft.value)
    selectedColumn.value = draft.value.columns.some((column) => column.key === selectedColumn.value)
      ? selectedColumn.value
      : (draft.value.columns[0]?.key ?? '')
    selectedRow.value = draft.value.rows.some((row) => row.key === selectedRow.value)
      ? selectedRow.value
      : (draft.value.rows[0]?.key ?? '')
    error.value = ''
    savedChange.value =
      owner() === savedOwner && isEqual(owner()?.interactiveProps?.module, savedModule)
  }
  watch(() => [owner(), config(), active?.value], restore, { immediate: true, flush: 'sync' })
  onScopeDispose(() => {
    disposed = true
    interaction = undefined
  })
  function available(version: number) {
    return (
      !disposed &&
      active?.value !== false &&
      version === generation.value &&
      !!currentModuleEditorOwner(editor, snapshot)
    )
  }
  function begin(event: Event) {
    const target = event.target
    const version =
      target instanceof Element
        ? Number(
            target.closest('[data-grid-generation]')?.getAttribute('data-grid-generation') ?? -1
          )
        : -1
    interaction = available(version) ? version : undefined
  }
  function edit(change: (value: GridDraft) => void) {
    if (interaction === undefined || !available(interaction)) return
    const next = structuredClone(draft.value)
    change(next)
    draft.value = next
    error.value = ''
    savedChange.value = false
  }
  function columnInput(field: GridColumnField, value: string | number | boolean) {
    edit((next) => {
      const column = next.columns.find((entry) => entry.key === selectedColumn.value)
      if (column)
        Object.assign(column, { [field]: typeof value === 'boolean' ? value : String(value) })
    })
  }
  function cellInput(key: string, value: string | number) {
    edit((next) => {
      const row = next.rows.find((entry) => entry.key === selectedRow.value)
      if (row) row.cells[key] = String(value)
    })
  }
  function addColumn() {
    if (
      draft.value.columns.length >= DATA_GRID_MODULE_LIMITS.columns ||
      draft.value.rows.length * (draft.value.columns.length + 1) > DATA_GRID_MODULE_LIMITS.cells
    )
      return
    edit((next) => {
      const key = nextGridId(
        'column',
        [...next.columns, ...saved.value.columns].flatMap((column) => [column.key, column.id])
      )
      next.columns.push({
        key,
        id: key,
        label: key,
        type: 'text',
        align: 'start',
        width: '160',
        sortable: true,
        filterable: true
      })
      for (const row of next.rows) row.cells[key] = ''
      selectedColumn.value = key
    })
  }
  function removeColumn() {
    if (draft.value.columns.length <= 1) return
    edit((next) => {
      next.columns = next.columns.filter((column) => column.key !== selectedColumn.value)
      for (const row of next.rows) Reflect.deleteProperty(row.cells, selectedColumn.value)
      selectedColumn.value = next.columns[0]?.key ?? ''
    })
  }
  function moveColumn(offset: number) {
    edit((next) => {
      const index = next.columns.findIndex((column) => column.key === selectedColumn.value)
      const target = index + offset
      const column = next.columns.at(index)
      if (column && index !== -1 && target >= 0 && target < next.columns.length) {
        next.columns.splice(index, 1)
        next.columns.splice(target, 0, column)
      }
    })
  }
  function addRow() {
    if (
      draft.value.rows.length >= DATA_GRID_MODULE_LIMITS.rows ||
      (draft.value.rows.length + 1) * draft.value.columns.length > DATA_GRID_MODULE_LIMITS.cells
    )
      return
    edit((next) => {
      const id = nextGridId(
        'row',
        [...next.rows, ...saved.value.rows].flatMap((row) => [row.key, row.id])
      )
      next.rows.push({
        key: id,
        id,
        cells: Object.fromEntries(next.columns.map((column) => [column.key, '']))
      })
      selectedRow.value = id
    })
  }
  function removeRow() {
    edit((next) => {
      next.rows = next.rows.filter((row) => row.key !== selectedRow.value)
      selectedRow.value = next.rows[0]?.key ?? ''
    })
  }
  function apply() {
    if (interaction === undefined || !available(interaction) || !dirty.value) return
    try {
      const next = gridDraftConfig(config(), draft.value)
      const current = currentModuleEditorOwner(editor, snapshot)
      if (!current) return
      const module = createDataGridModuleInstance(next)
      savedOwner = current
      savedModule = module
      editor.updateNodeWithUndo(
        current.id,
        {
          interactiveProps: {
            ...current.interactiveProps,
            module
          }
        },
        'Edit data grid columns and rows'
      )
      savedChange.value = isEqual(current.interactiveProps?.module, module)
    } catch (cause) {
      error.value = errorMessage(cause)
    }
  }
  function importData(data: DataGridDataV1) {
    if (interaction === undefined || !available(interaction) || dirty.value) return
    const current = currentModuleEditorOwner(editor, snapshot)
    if (!current) return
    const module = createDataGridModuleInstance({ ...config(), data })
    savedOwner = current
    savedModule = module
    editor.updateNodeWithUndo(
      current.id,
      {
        interactiveProps: {
          ...current.interactiveProps,
          module
        }
      },
      'Import data grid CSV'
    )
    savedChange.value = isEqual(current.interactiveProps?.module, module)
  }
  function cancel() {
    if (interaction !== undefined && available(interaction)) restore()
  }
  return {
    draft,
    dirty,
    generation,
    selectedColumn,
    selectedRow,
    error,
    savedChange,
    begin,
    columnInput,
    cellInput,
    addColumn,
    removeColumn,
    moveColumn,
    addRow,
    removeRow,
    apply,
    importData,
    cancel
  }
}
