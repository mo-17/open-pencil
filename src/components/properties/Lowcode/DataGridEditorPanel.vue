<script setup lang="ts">
import { computed, ref } from 'vue'

import { DATA_GRID_MODULE_LIMITS, resolveDataGridModule } from '@open-pencil/core/plugins'
import type { SceneNode } from '@open-pencil/scene-graph'
import type { JSONObject } from '@open-pencil/std/json'
import { useRetainedActivity } from '@open-pencil/vue'
import { useLocale } from '@open-pencil/vue/i18n'

import { dataGridEditorCopy } from '@/app/lowcode/data-grid-editor/copy'
import { useDataGridEditor } from '@/app/lowcode/data-grid-editor/use'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

import DataGridCsvEditor from './DataGridCsvEditor.vue'

const { owner, config } = defineProps<{ owner?: SceneNode; config: JSONObject }>()
const { locale } = useLocale()
const copy = computed(() => dataGridEditorCopy(locale.value))
const tab = ref<'columns' | 'rows'>('columns')
const {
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
} = useDataGridEditor(
  () => owner,
  () => config,
  useRetainedActivity()
)
const column = computed(() =>
  draft.value.columns.find((entry) => entry.key === selectedColumn.value)
)
const columnIndex = computed(() =>
  draft.value.columns.findIndex((entry) => entry.key === selectedColumn.value)
)
const row = computed(() => draft.value.rows.find((entry) => entry.key === selectedRow.value))
const data = computed(() => {
  void config
  const resolved = resolveDataGridModule(owner?.interactiveProps?.module)
  return resolved?.ok ? resolved.config.data : undefined
})
</script>

<template>
  <section
    :key="generation"
    :data-grid-generation="generation"
    :aria-label="copy.heading"
    class="mb-3 flex flex-col gap-2 rounded border border-border p-2"
    @pointerdown.capture="begin"
    @focusin="begin"
    @keydown.capture="begin"
  >
    <div class="flex flex-wrap items-center gap-1">
      <AppButton
        size="xs"
        :variant="tab === 'columns' ? 'solid' : 'ghost'"
        :aria-pressed="tab === 'columns'"
        @click="tab = 'columns'"
        >{{ copy.columns }} · {{ draft.columns.length }}</AppButton
      >
      <AppButton
        size="xs"
        :variant="tab === 'rows' ? 'solid' : 'ghost'"
        :aria-pressed="tab === 'rows'"
        @click="tab = 'rows'"
        >{{ copy.rows }} · {{ draft.rows.length }}</AppButton
      >
    </div>
    <p class="text-[0.625rem] leading-relaxed text-muted">{{ copy.hint }}</p>
    <p v-if="owner?.bindings?.rows" class="text-[0.625rem] leading-relaxed text-muted">
      {{ copy.bound }}
    </p>
    <template v-if="tab === 'columns'">
      <AppSelect
        v-model="selectedColumn"
        :label="copy.column"
        :options="
          draft.columns.map((entry, index) => ({
            value: entry.key,
            label: `${index + 1} · ${entry.label || entry.id}`
          }))
        "
      />
      <template v-if="column">
        <label class="text-[0.625rem] text-muted"
          >{{ copy.id
          }}<AppInput
            :model-value="column.id"
            :aria-label="copy.id"
            :maxlength="DATA_GRID_MODULE_LIMITS.id"
            @update:model-value="columnInput('id', $event)"
        /></label>
        <label class="text-[0.625rem] text-muted"
          >{{ copy.label
          }}<AppInput
            :model-value="column.label"
            :aria-label="copy.label"
            :maxlength="DATA_GRID_MODULE_LIMITS.label"
            @update:model-value="columnInput('label', $event)"
        /></label>
        <AppSelect
          :model-value="column.type"
          :label="copy.type"
          :options="
            (['text', 'number', 'date', 'boolean'] as const).map((value) => ({
              value,
              label: copy[value]
            }))
          "
          @update:model-value="columnInput('type', $event)"
        />
        <label class="text-[0.625rem] text-muted"
          >{{ copy.width }} · {{ DATA_GRID_MODULE_LIMITS.columnWidthMin }}–{{
            DATA_GRID_MODULE_LIMITS.columnWidthMax
          }}<AppInput
            :model-value="column.width"
            :aria-label="copy.width"
            inputmode="numeric"
            @update:model-value="columnInput('width', $event)"
        /></label>
        <AppSelect
          :model-value="column.align"
          :label="copy.align"
          :options="
            (['start', 'center', 'end'] as const).map((value) => ({ value, label: copy[value] }))
          "
          @update:model-value="columnInput('align', $event)"
        />
        <label class="flex min-h-8 items-center gap-2 text-xs"
          ><input
            type="checkbox"
            :checked="column.sortable"
            @change="columnInput('sortable', ($event.target as HTMLInputElement).checked)"
          />{{ copy.sortable }}</label
        >
        <label class="flex min-h-8 items-center gap-2 text-xs"
          ><input
            type="checkbox"
            :checked="column.filterable"
            @change="columnInput('filterable', ($event.target as HTMLInputElement).checked)"
          />{{ copy.filterable }}</label
        >
        <div class="flex flex-wrap gap-1">
          <AppButton
            variant="outline"
            size="xs"
            :disabled="columnIndex <= 0"
            @click="moveColumn(-1)"
            >{{ copy.previous }}</AppButton
          >
          <AppButton
            variant="outline"
            size="xs"
            :disabled="columnIndex >= draft.columns.length - 1"
            @click="moveColumn(1)"
            >{{ copy.next }}</AppButton
          >
          <AppButton
            variant="ghost"
            size="xs"
            :disabled="draft.columns.length <= 1"
            @click="removeColumn"
            >{{ copy.removeColumn }}</AppButton
          >
        </div>
      </template>
      <AppButton
        variant="outline"
        size="xs"
        :disabled="
          draft.columns.length >= DATA_GRID_MODULE_LIMITS.columns ||
          (draft.columns.length + 1) * draft.rows.length > DATA_GRID_MODULE_LIMITS.cells
        "
        @click="addColumn"
        >{{ copy.addColumn }}</AppButton
      >
    </template>
    <template v-else>
      <AppSelect
        v-if="draft.rows.length"
        v-model="selectedRow"
        :label="copy.row"
        :options="
          draft.rows.map((entry, index) => ({
            value: entry.key,
            label: `${index + 1} · ${entry.cells[draft.columns[0]?.key ?? ''] || entry.id}`
          }))
        "
      />
      <p v-else class="text-[0.625rem] text-muted">{{ copy.empty }}</p>
      <template v-if="row">
        <label v-for="entry in draft.columns" :key="entry.key" class="text-[0.625rem] text-muted">
          {{ entry.label }}<span v-if="entry.type === 'date'"> · YYYY-MM-DD</span>
          <AppSelect
            v-if="entry.type === 'boolean'"
            :model-value="row.cells[entry.key] || 'unset'"
            :label="entry.label"
            :options="[
              { value: 'unset', label: copy.unset },
              { value: 'true', label: copy.yes },
              { value: 'false', label: copy.no }
            ]"
            @update:model-value="cellInput(entry.key, $event === 'unset' ? '' : $event)"
          />
          <AppInput
            v-else
            :model-value="row.cells[entry.key] ?? ''"
            :aria-label="entry.label"
            :inputmode="entry.type === 'number' ? 'decimal' : undefined"
            :maxlength="DATA_GRID_MODULE_LIMITS.cellText"
            @update:model-value="cellInput(entry.key, $event)"
          />
        </label>
      </template>
      <div class="flex gap-1">
        <AppButton
          variant="outline"
          size="xs"
          :disabled="
            draft.rows.length >= DATA_GRID_MODULE_LIMITS.rows ||
            (draft.rows.length + 1) * draft.columns.length > DATA_GRID_MODULE_LIMITS.cells
          "
          @click="addRow"
          >{{ copy.addRow }}</AppButton
        >
        <AppButton variant="ghost" size="xs" :disabled="!row" @click="removeRow">{{
          copy.removeRow
        }}</AppButton>
      </div>
    </template>
    <AppAlert v-if="error" tone="warning" :heading="copy.error" :description="error" />
    <p v-if="dirty" role="status" class="text-[0.625rem] text-muted">{{ copy.pending }}</p>
    <p v-else-if="savedChange" role="status" class="text-[0.625rem] text-muted">{{ copy.saved }}</p>
    <div class="flex flex-wrap gap-1">
      <AppButton color="primary" size="xs" :disabled="!dirty" @click="apply">{{
        copy.apply
      }}</AppButton>
      <AppButton variant="ghost" size="xs" :disabled="!dirty" @click="cancel">{{
        copy.cancel
      }}</AppButton>
    </div>
    <p v-if="dirty" class="text-[0.625rem] text-muted">{{ copy.csv }}</p>
    <DataGridCsvEditor
      v-else-if="data"
      :model-value="data"
      :label="copy.rows"
      @commit="importData"
    />
  </section>
</template>
