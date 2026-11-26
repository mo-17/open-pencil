<script setup lang="ts">
import { computed } from 'vue'

import { validateExpression } from '@open-pencil/lowcode'
import { useSceneComputed, useSelectionState } from '@open-pencil/vue'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { usePresenceTarget } from '@/app/editor/presence/use-presence-target'
import { useSectionUI } from '@/components/ui/section'

const editor = useEditorStore()
const sectionCls = useSectionUI()
const panels = useMessages('panels')
const { selectedNode } = useSelectionState()
const presence = usePresenceTarget('renderCondition', () => selectedNode.value?.id)

const renderCondition = useSceneComputed<string>(() => selectedNode.value?.renderCondition ?? '')

// Mirror the IR collect-side §9.2 #8 check so the parse failure surfaces
// inline; identifier-vs-state validation stays on the IR side (the panel
// can't see the LIST inScope set the source node lives in).
const exprError = computed(() => {
  if (renderCondition.value === '') return undefined
  const result = validateExpression(renderCondition.value)
  return result.ok ? undefined : result.reason
})

function onChange(event: Event): void {
  const node = selectedNode.value
  if (!node) return
  const value = (event.target as HTMLInputElement).value
  editor.updateNodeWithUndo(
    node.id,
    { renderCondition: value === '' ? undefined : value },
    'Update render condition'
  )
}
</script>

<template>
  <div
    data-test-id="lowcode-render-condition"
    :class="sectionCls.wrapper"
    @focusin="presence.onFocusIn"
    @focusout="presence.onFocusOut"
  >
    <label class="mb-1.5 block text-[0.6875rem] text-muted">{{
      panels.lowcodeRenderCondition
    }}</label>
    <input
      :value="renderCondition"
      :aria-label="panels.lowcodeRenderCondition"
      :aria-invalid="exprError ? 'true' : undefined"
      data-test-id="lowcode-render-condition-input"
      spellcheck="false"
      :placeholder="panels.lowcodeRenderConditionPlaceholder"
      :class="[
        'w-full rounded border bg-input px-2 py-1 font-mono text-xs text-surface outline-none focus:border-accent',
        exprError ? 'border-error' : 'border-border'
      ]"
      @change="onChange"
    />
    <p
      v-if="exprError"
      data-test-id="lowcode-render-condition-error"
      class="mt-1 ps-1 text-[0.625rem] text-error"
    >
      {{ exprError }}
    </p>
    <p v-else class="mt-1 ps-1 text-[0.625rem] text-muted">
      {{ panels.lowcodeRenderConditionHint }}
    </p>
  </div>
</template>
