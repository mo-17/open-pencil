<script setup lang="ts">
import { computed, nextTick, useId } from 'vue'

import {
  DATA_GRID_MODULE_TYPE,
  DATA_GRID_PLUGIN_ID,
  UPLOAD_BUTTON_MODULE_TYPE,
  UPLOAD_BUTTON_PLUGIN_ID,
  type ModuleDefinition,
  type ModulePropertyField
} from '@open-pencil/core/plugins'
import type { JSONObject } from '@open-pencil/std/json'
import { useMessages } from '@open-pencil/vue/i18n'

import { valueControlNumberField } from '@/app/lowcode/value-controls/properties'
import NumberField from '@/components/inputs/NumberField.vue'

import { valueAtPath } from './module-props-panel-controller'

const { field, definition, config, label, optionLabel } = defineProps<{
  field: ModulePropertyField
  definition?: ModuleDefinition
  config: JSONObject
  label: string
  optionLabel: (field: ModulePropertyField, option: string) => string
}>()
const emit = defineEmits<{
  commit: [value: unknown]
  commitBoolean: [event: Event]
  commitJson: [source: string]
}>()
const panels = useMessages('panels')

const isUploadModule = computed(
  () =>
    definition?.pluginId === UPLOAD_BUTTON_PLUGIN_ID &&
    definition.moduleType === UPLOAD_BUTTON_MODULE_TYPE
)
const isUploadMaxFiles = computed(
  () => isUploadModule.value && field.path.length === 1 && field.path[0] === 'maxFiles'
)
const isDataGridCsvTools = computed(
  () =>
    definition?.pluginId === DATA_GRID_PLUGIN_ID &&
    definition.moduleType === DATA_GRID_MODULE_TYPE &&
    field.path.length === 1 &&
    field.path[0] === 'showCsvTools'
)
const csvToolsHintId = useId()
const isInlineBooleanField = computed(
  () => field.kind === 'boolean' && (isUploadModule.value || isDataGridCsvTools.value)
)
const isUploadNumberField = computed(() => isUploadModule.value && field.kind === 'number')
const uploadSingleFileMode = computed(() => isUploadMaxFiles.value && config.multiple !== true)
const numericField = computed(() => valueControlNumberField(definition?.pluginId, field, config))
const numberMin = computed(() =>
  isUploadMaxFiles.value && config.multiple === true
    ? Math.max(2, field.min ?? 2)
    : numericField.value.min
)
const uploadNumberFieldUI = { root: 'h-11 min-h-11' }

function commitSelection(event: Event): void {
  const input = event.currentTarget
  if (!(input instanceof HTMLSelectElement)) return
  emit('commit', input.value)
  if (definition?.pluginId !== 'open-pencil.chart' || field.path[0] !== 'chartType') return
  // A rejected circular chart conversion must keep the selector aligned with saved data.
  void nextTick(() => {
    if (input.isConnected) input.value = textValue()
  })
}

function currentValue(): unknown {
  return valueAtPath(config, field.path)
}

function numberValue(): number {
  const value = currentValue()
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function booleanValue(): boolean {
  return currentValue() === true
}

function textValue(): string {
  const value = currentValue()
  return typeof value === 'string' ? value : ''
}

function jsonValue(): string {
  return JSON.stringify(currentValue() ?? null, null, 2)
}
</script>

<template>
  <label v-if="!isInlineBooleanField" class="text-[0.625rem] text-muted">{{ label }}</label>
  <template v-if="field.kind === 'number'">
    <NumberField
      :model-value="numberValue()"
      :min="numberMin"
      :max="numericField.max"
      :step="numericField.step"
      :label="label"
      :disabled="uploadSingleFileMode"
      :ui="isUploadNumberField ? uploadNumberFieldUI : undefined"
      data-test-id="module-property-input"
      :data-module-path="field.path.map(String).join('.')"
      @commit="emit('commit', $event)"
    />
    <p v-if="field.min !== undefined || field.max !== undefined" class="text-[0.625rem] text-muted">
      {{ field.min ?? '−∞' }}–{{ field.max ?? '∞' }}
    </p>
    <p
      v-if="uploadSingleFileMode"
      data-test-id="upload-single-file-max-hint"
      class="text-[0.625rem] leading-relaxed text-muted"
    >
      {{ panels.lowcodeUploadSingleFileMaxHint }}
    </p>
  </template>

  <label
    v-else-if="isInlineBooleanField"
    data-test-id="upload-boolean-control"
    :data-module-path="field.path.map(String).join('.')"
    class="flex min-h-11 cursor-pointer items-center gap-2 rounded border border-border bg-input px-3 py-2 text-xs text-surface focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/40"
  >
    <input
      type="checkbox"
      :checked="booleanValue()"
      :aria-label="label"
      :aria-describedby="isDataGridCsvTools ? csvToolsHintId : undefined"
      data-test-id="module-property-input"
      :data-module-path="field.path.map(String).join('.')"
      class="size-4 shrink-0 accent-accent outline-none"
      @change="emit('commitBoolean', $event)"
    />
    <span>{{ label }}</span>
  </label>

  <input
    v-else-if="field.kind === 'boolean'"
    type="checkbox"
    :checked="booleanValue()"
    :aria-label="label"
    data-test-id="module-property-input"
    :data-module-path="field.path.map(String).join('.')"
    class="size-3.5 accent-accent"
    @change="emit('commitBoolean', $event)"
  />

  <select
    v-else-if="field.kind === 'select'"
    :value="textValue()"
    :aria-label="label"
    data-test-id="module-property-input"
    :data-module-path="field.path.map(String).join('.')"
    class="w-full rounded border border-border bg-input px-2 py-1 text-xs text-surface outline-none focus:border-accent"
    @change="commitSelection"
  >
    <option v-for="option in field.options" :key="option" :value="option">
      {{ optionLabel(field, option) }}
    </option>
  </select>

  <textarea
    v-else-if="field.kind === 'json'"
    :value="jsonValue()"
    :aria-label="label"
    data-test-id="module-property-input"
    :data-module-path="field.path.map(String).join('.')"
    rows="4"
    spellcheck="false"
    class="w-full resize-y rounded border border-border bg-input px-2 py-1 font-mono text-[0.625rem] leading-relaxed text-surface outline-none focus:border-accent"
    @change="emit('commitJson', ($event.target as HTMLTextAreaElement).value)"
  />

  <input
    v-else-if="field.kind === 'color'"
    type="color"
    :value="textValue()"
    :aria-label="label"
    data-test-id="module-property-input"
    :data-module-path="field.path.map(String).join('.')"
    class="h-7 w-full cursor-pointer rounded border border-border bg-input p-1"
    @change="emit('commit', ($event.target as HTMLInputElement).value)"
  />

  <input
    v-else
    type="text"
    :value="textValue()"
    :aria-label="label"
    data-test-id="module-property-input"
    :data-module-path="field.path.map(String).join('.')"
    spellcheck="false"
    class="w-full rounded border border-border bg-input px-2 py-1 text-xs text-surface outline-none focus:border-accent"
    @change="emit('commit', ($event.target as HTMLInputElement).value)"
  />

  <p
    v-if="isDataGridCsvTools"
    :id="csvToolsHintId"
    class="text-[0.625rem] leading-relaxed text-muted"
  >
    {{ panels.lowcodeModuleDataGridCsvToolsHint }}
  </p>
</template>
