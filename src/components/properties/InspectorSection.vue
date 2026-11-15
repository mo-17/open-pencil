<script setup lang="ts">
import { CollapsibleContent, CollapsibleRoot, CollapsibleTrigger } from 'reka-ui'
import { computed, provide, ref, watch } from 'vue'

import { readLocalStorageText, writeLocalStorageText } from '@/app/cache'
import Tip from '@/components/ui/overlay/Tip.vue'
import { panelSectionHeadingKey } from '@/components/ui/panel/heading'

const {
  id,
  label,
  defaultOpen = true,
  highlighted = false,
  storageScope,
  forceOpen = false,
  hideable = false,
  hideLabel
} = defineProps<{
  id: string
  label: string
  defaultOpen?: boolean
  highlighted?: boolean
  storageScope?: string
  forceOpen?: boolean
  hideable?: boolean
  hideLabel?: string
}>()

const emit = defineEmits<{
  hide: []
}>()

provide(
  panelSectionHeadingKey,
  computed(() => label)
)

const STORAGE_PREFIX = 'open-pencil:inspector-section:'

function readOpen(storageKey: string, fallback: boolean): boolean {
  const saved = readLocalStorageText(storageKey)
  if (saved === 'open') return true
  if (saved === 'closed') return false
  return fallback
}

const storageKey = computed(() =>
  storageScope ? `${STORAGE_PREFIX}${storageScope}:${id}` : `${STORAGE_PREFIX}${id}`
)
const open = ref(readOpen(storageKey.value, defaultOpen))
const displayedOpen = computed({
  get: () => forceOpen || open.value,
  set: (next: boolean) => {
    if (!forceOpen) open.value = next
  }
})

watch(storageKey, (next) => {
  open.value = readOpen(next, defaultOpen)
})

watch(open, (next) => {
  writeLocalStorageText(storageKey.value, next ? 'open' : 'closed')
})
</script>

<template>
  <CollapsibleRoot
    v-model:open="displayedOpen"
    data-slot="inspector-section"
    :data-section-id="id"
    :data-test-id="`inspector-section-${id}`"
    class="border-b border-border"
  >
    <h3 v-if="!hideable">
      <CollapsibleTrigger
        :data-test-id="`inspector-section-trigger-${id}`"
        data-slot="inspector-section-trigger"
        class="flex h-8 w-full items-center gap-2 px-3 text-start text-[0.6875rem] font-medium text-muted hover:bg-hover hover:text-surface"
        :class="highlighted ? 'bg-accent/10 text-accent' : ''"
      >
        <icon-lucide-chevron-down
          class="size-3 transition-transform motion-reduce:transition-none [[data-state=closed]>&]:-rotate-90"
        />
        <span class="min-w-0 truncate">{{ label }}</span>
      </CollapsibleTrigger>
    </h3>
    <div v-else class="flex h-8 min-w-0 items-center" :class="highlighted ? 'bg-accent/10' : ''">
      <h3 class="min-w-0 flex-1">
        <CollapsibleTrigger
          :data-test-id="`inspector-section-trigger-${id}`"
          data-slot="inspector-section-trigger"
          class="flex h-8 w-full min-w-0 items-center gap-2 py-0 pe-1 ps-3 text-start text-[0.6875rem] font-medium text-muted hover:bg-hover hover:text-surface"
          :class="highlighted ? 'text-accent' : ''"
        >
          <icon-lucide-chevron-down
            class="size-3 shrink-0 transition-transform motion-reduce:transition-none [[data-state=closed]>&]:-rotate-90"
          />
          <span class="min-w-0 truncate">{{ label }}</span>
        </CollapsibleTrigger>
      </h3>
      <Tip :label="hideLabel" side="left">
        <button
          type="button"
          data-slot="inspector-section-action"
          data-command="hide-section"
          :data-section-id="id"
          :aria-label="hideLabel"
          class="flex size-8 shrink-0 touch-manipulation items-center justify-center text-muted outline-none hover:bg-hover hover:text-surface focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent"
          @click="emit('hide')"
        >
          <icon-lucide-eye-off class="size-3.5" aria-hidden="true" />
        </button>
      </Tip>
    </div>
    <CollapsibleContent
      :data-test-id="`inspector-section-content-${id}`"
      class="data-[state=closed]:collapsible-up data-[state=open]:collapsible-down overflow-hidden motion-reduce:animate-none"
    >
      <slot />
    </CollapsibleContent>
  </CollapsibleRoot>
</template>
