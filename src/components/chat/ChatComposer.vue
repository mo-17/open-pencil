<script setup lang="ts">
import type { CompletionSource } from '@codemirror/autocomplete'
import type { ChatStatus } from 'ai'
import { TooltipProvider } from 'reka-ui'
import { computed, useTemplateRef, watch } from 'vue'

import { formatShortcut } from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'

import { CHAT_COMPOSER_KEYS } from '@/components/chat/composer/keys'
import { useChatEditor } from '@/components/chat/composer/useChatEditor'
import IconButton from '@/components/ui/button/IconButton.vue'
import InputGroup from '@/components/ui/input/InputGroup.vue'

const {
  status,
  disabled = false,
  stopping = false,
  stopRetryAvailable = false,
  allowEmpty = false,
  completions = [],
  takeBack
} = defineProps<{
  status: ChatStatus
  disabled?: boolean
  stopping?: boolean
  stopRetryAvailable?: boolean
  allowEmpty?: boolean
  /** What `@` and `/` offer; read once, when the field mounts. */
  completions?: CompletionSource[]
  /** Messages waiting to be sent, taken back into the field by Up on its first line. */
  takeBack?: () => string | null
}>()
const emit = defineEmits<{
  /** `afterWork` asks, while the agent works, to wait until it has finished (Alt+Enter). */
  submit: [text: string, afterWork: boolean]
  settings: []
  stop: []
  /** Escape while the agent works: stop it and send what is waiting. */
  interrupt: []
  paste: [event: ClipboardEvent]
}>()
const ai = useMessages('ai')
/** The agent is replying; messages written now wait for it, so the field stays open. */
const working = computed(() => status === 'streaming' || status === 'submitted')
const host = useTemplateRef<HTMLDivElement>('host')
const editor = useChatEditor(host, {
  label: () => ai.value.describeChange,
  placeholder: () =>
    working.value
      ? ai.value.queueMessage({ shortcut: formatShortcut(CHAT_COMPOSER_KEYS.followUp) ?? '' })
      : ai.value.describeChange,
  editable: () => !disabled,
  attributes: { 'data-test-id': 'chat-input' },
  completions,
  onSubmit: submit,
  onCancel: () => {
    if (!working.value) return false
    emit('interrupt')
    return true
  },
  onTakeBack: () => takeBack?.() ?? null
})
const { text } = editor
const input = defineModel<string>({ default: '' })
watch(
  input,
  (value) => {
    if (value !== text.value) editor.setText(value)
  },
  { immediate: true, flush: 'sync' }
)
watch(
  text,
  (value) => {
    if (input.value !== value) input.value = value
  },
  { flush: 'sync' }
)
/** Stop while the agent works; once something is typed, Send queues it instead. */
const showStop = computed(() => disabled || (working.value && !text.value.trim()))

function submit(afterWork = false) {
  if (disabled) return
  const message = text.value.trim()
  if (!message && !allowEmpty) return
  emit('submit', message, afterWork)
  editor.setText('')
}

function handleSubmit(event: Event) {
  event.preventDefault()
  submit()
}

/**
 * Puts back a message that could not be sent, unless something new was typed meanwhile.
 * Returns whether it did.
 */
function restoreDraft(draft: string): boolean {
  if (text.value.trim()) return false
  editor.setText(draft)
  return true
}
defineExpose({
  restoreDraft,
  insert: editor.insert,
  focus: editor.focus
})
</script>
<template>
  <TooltipProvider>
    <!-- The message box rests on the panel as a card, its shadow parting it from the messages. -->
    <div class="shrink-0 px-2.5 pt-1 pb-2.5">
      <form class="relative" @submit="handleSubmit" @paste.stop="emit('paste', $event)">
        <InputGroup
          :disabled="disabled"
          :ui="{ root: 'shadow-[0_1px_2px_rgb(0_0_0/0.08),0_4px_14px_rgb(0_0_0/0.12)]' }"
        >
          <template v-if="$slots.attachment" #attachment><slot name="attachment" /></template>

          <div ref="host" class="min-w-0" @copy.stop @cut.stop />

          <template #leading><slot name="leading" /></template>

          <template #model><slot name="model" /></template>

          <template #actions>
            <IconButton
              :label="ai.providerSettings"
              size="sm"
              data-test-id="provider-settings-trigger"
              @click="emit('settings')"
            >
              <icon-lucide-settings class="size-3.5" />
            </IconButton>
            <IconButton
              v-if="showStop"
              :label="
                stopRetryAvailable ? 'Force stop' : stopping ? 'Stopping…' : ai.stopGenerating
              "
              :disabled="stopping"
              :aria-busy="stopping || undefined"
              size="sm"
              data-test-id="chat-stop-button"
              class="border border-border"
              @click="emit('stop')"
            >
              <icon-lucide-loader-circle
                v-if="stopping"
                class="size-3 animate-spin motion-reduce:animate-none"
              />
              <icon-lucide-octagon-alert v-else-if="stopRetryAvailable" class="size-3" />
              <icon-lucide-square v-else class="size-3" />
            </IconButton>
            <IconButton
              v-else
              :label="ai.sendMessage"
              size="sm"
              type="submit"
              data-test-id="chat-send-button"
              class="bg-accent text-on-accent hover:bg-accent/90 hover:text-on-accent"
              :disabled="disabled || (!text.trim() && !allowEmpty)"
            >
              <icon-lucide-send class="size-3.5" />
            </IconButton>
          </template>
        </InputGroup>
        <!-- Over the input while files are dragged onto the chat. -->
        <slot name="overlay" />
      </form>
    </div>
  </TooltipProvider>
</template>
