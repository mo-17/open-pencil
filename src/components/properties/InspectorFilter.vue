<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { useTemplateRef } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { inspectorFilter as inspectorFilterSlots } from '@/theme/panel/inspector'
const inspectorFilter = tv(inspectorFilterSlots)

const panels = useMessages('panels')
const { modelValue } = defineProps<{ modelValue: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const input = useTemplateRef<HTMLInputElement>('input')
const styles = inspectorFilter()

function updateValue(event: Event) {
  if (event.target instanceof HTMLInputElement) emit('update:modelValue', event.target.value)
}

function clearFilter() {
  emit('update:modelValue', '')
  input.value?.focus()
}

function dismissFilter() {
  if (modelValue) clearFilter()
  else input.value?.blur()
}
</script>

<template>
  <div data-test-id="inspector-filter" :class="styles.root()">
    <label :class="styles.field()">
      <icon-lucide-search :class="styles.icon()" aria-hidden="true" />
      <input
        ref="input"
        :value="modelValue"
        :aria-label="panels.inspectorFilterProperties"
        data-test-id="inspector-filter-input"
        :class="styles.input()"
        :placeholder="panels.inspectorFilterProperties"
        type="text"
        role="searchbox"
        @input="updateValue"
        @keydown.esc.stop.prevent="dismissFilter"
      />
      <button
        v-if="modelValue"
        :aria-label="panels.inspectorClearFilter"
        :class="styles.clear()"
        data-test-id="inspector-filter-clear"
        type="button"
        @click="clearFilter"
      >
        <icon-lucide-x :class="styles.icon()" aria-hidden="true" />
      </button>
    </label>
  </div>
</template>
