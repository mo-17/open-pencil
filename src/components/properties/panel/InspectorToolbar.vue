<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import { tv } from 'tailwind-variants'
import { nextTick, useTemplateRef, watch } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import Tip from '@/components/ui/overlay/Tip.vue'
import { inspectorToolbar as inspectorToolbarSlots } from '@/theme/panel/inspector'

import InspectorFilter from '../InspectorFilter.vue'
const inspectorToolbar = tv(inspectorToolbarSlots)

const { modelValue, sections } = defineProps<{
  modelValue: string
  sections: readonly { id: string; label: string }[]
}>()
const emit = defineEmits<{
  'update:modelValue': [value: string]
  resize: [height: number]
}>()
const panels = useMessages('panels')
const root = useTemplateRef<HTMLElement>('root')
const { height } = useElementSize(root, undefined, { box: 'border-box' })
watch(height, (value) => emit('resize', value), { immediate: true })
const styles = inspectorToolbar()

async function jumpToSection(id: string): Promise<void> {
  const toolbar = root.value
  const scroll = toolbar?.closest<HTMLElement>('[data-slot="inspector-scroll"]')
  const section =
    scroll &&
    Array.from(scroll.querySelectorAll<HTMLElement>('[data-slot="inspector-section"]')).find(
      (element) => element.dataset.sectionId === id
    )
  const trigger = section?.querySelector<HTMLButtonElement>(
    '[data-slot="inspector-section-trigger"]'
  )
  if (!toolbar || !scroll || !section || !trigger) return
  if (trigger.getAttribute('aria-expanded') === 'false') trigger.click()
  await nextTick()
  if (!section.isConnected || root.value !== toolbar) return
  scroll.scrollTo({
    top: Math.max(
      0,
      scroll.scrollTop +
        section.getBoundingClientRect().top -
        scroll.getBoundingClientRect().top -
        toolbar.getBoundingClientRect().height
    ),
    behavior: 'instant'
  })
  trigger.focus({ preventScroll: true })
}
</script>

<template>
  <div ref="root" data-slot="inspector-toolbar" :class="styles.root()">
    <InspectorFilter
      :model-value="modelValue"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <nav
      v-if="!modelValue.trim() && sections.length > 1"
      data-slot="inspector-navigation"
      :aria-label="panels.design"
      :class="styles.navigation()"
    >
      <Tip v-for="section in sections" :key="section.id" :label="section.label">
        <button type="button" :class="styles.shortcut()" @click="jumpToSection(section.id)">
          <span class="truncate">{{ section.label }}</span>
        </button>
      </Tip>
    </nav>
  </div>
</template>
