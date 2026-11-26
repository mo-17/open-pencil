<script setup lang="ts">
import { computed } from 'vue'

import { validateStateName } from '@open-pencil/lowcode'
import type { DocumentStateDef, StateDef } from '@open-pencil/scene-graph'
import type { BackendResourceDataSource } from '@open-pencil/scene-graph/backend-client'
import type { JSONObject } from '@open-pencil/std/json'
import { useSceneComputed, useSelectionState } from '@open-pencil/vue'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { usePresenceTarget } from '@/app/editor/presence/use-presence-target'
import { useBackendBindingApplication } from '@/app/lowcode/backend/bindings/context'
import { useSectionUI } from '@/components/ui/section'

import BackendListSourceEditor from './BackendListSourceEditor.vue'

const editor = useEditorStore()
const sectionCls = useSectionUI()
const panels = useMessages('panels')
const { selectedNode } = useSelectionState()
const presence = usePresenceTarget('list', () => selectedNode.value?.id)

// Phase 2 §3: a LIST can iterate either a page-scoped array state
// (`stateRef`) or a document-level array Document State (`docStateRef`) —
// the latter is what an `apiCall` response writes into.
type DataSourceRef =
  | { kind: 'stateRef'; stateId: string }
  | { kind: 'docStateRef'; docStateName: string }
  | BackendResourceDataSource

interface ListInteractiveProps {
  dataSourceRef?: DataSourceRef | null
  itemName?: string
  indexName?: string
}

// The <select> value namespaces the two ref kinds so a page-state id and a
// docState name can't collide: `state:<id>` vs `doc:<name>`.
const backendApplication = useBackendBindingApplication()
const backendResources = computed(
  () =>
    backendApplication.value?.httpApi?.resources.filter((resource) =>
      resource.operations.includes('list')
    ) ?? []
)
const BACKEND_PREFIX = 'backend:'
const STATE_PREFIX = 'state:'
const DOC_PREFIX = 'doc:'

const arrayStates = useSceneComputed<StateDef[]>(() => {
  const page = editor.graph.getNode(editor.state.currentPageId)
  return (page?.state ?? []).filter((s) => s.type === 'array')
})

const arrayDocStates = useSceneComputed<DocumentStateDef[]>(() => {
  const root = editor.graph.getNode(editor.graph.rootId)
  return (root?.lowcodeDocumentState ?? []).filter((d) => d.type === 'array')
})

const ip = useSceneComputed<ListInteractiveProps>(
  () => (selectedNode.value?.interactiveProps ?? {}) as ListInteractiveProps
)

const selectedValue = computed(() => {
  const ref = ip.value.dataSourceRef
  if (ref?.kind === 'backendResource') return BACKEND_PREFIX + ref.resourceId
  if (ref?.kind === 'stateRef') return STATE_PREFIX + ref.stateId
  if (ref?.kind === 'docStateRef') return DOC_PREFIX + ref.docStateName
  return ''
})

const hasAnyArraySource = computed(
  () =>
    arrayStates.value.length > 0 ||
    arrayDocStates.value.length > 0 ||
    backendResources.value.length > 0
)
const itemName = computed(() => ip.value.itemName ?? 'item')
const indexName = computed(() => ip.value.indexName ?? 'index')

const itemNameError = computed(() => {
  const result = validateStateName(itemName.value)
  return result.ok ? undefined : (result.reason ?? 'invalid')
})

const indexNameError = computed(() => {
  if (indexName.value === itemName.value) return 'must differ from item name'
  const result = validateStateName(indexName.value)
  return result.ok ? undefined : (result.reason ?? 'invalid')
})

function commit(patch: Partial<ListInteractiveProps>): void {
  const node = selectedNode.value
  if (!node) return
  const merged: ListInteractiveProps = { ...ip.value, ...patch }
  editor.updateNodeWithUndo(
    node.id,
    { interactiveProps: merged as JSONObject },
    'Update list directive'
  )
}

function onSourceChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (value === '') {
    commit({ dataSourceRef: null })
  } else if (value.startsWith(BACKEND_PREFIX)) {
    commit({
      dataSourceRef: { kind: 'backendResource', resourceId: value.slice(BACKEND_PREFIX.length) }
    })
  } else if (value.startsWith(STATE_PREFIX)) {
    commit({ dataSourceRef: { kind: 'stateRef', stateId: value.slice(STATE_PREFIX.length) } })
  } else if (value.startsWith(DOC_PREFIX)) {
    commit({
      dataSourceRef: { kind: 'docStateRef', docStateName: value.slice(DOC_PREFIX.length) }
    })
  }
}

function onItemNameChange(event: Event): void {
  commit({ itemName: (event.target as HTMLInputElement).value })
}

function onIndexNameChange(event: Event): void {
  commit({ indexName: (event.target as HTMLInputElement).value })
}
</script>

<template>
  <div
    data-test-id="lowcode-list-section"
    :class="sectionCls.wrapper"
    @focusin="presence.onFocusIn"
    @focusout="presence.onFocusOut"
  >
    <label class="mb-1.5 block text-[0.6875rem] text-muted">{{ panels.lowcodeList }}</label>

    <div class="flex flex-col gap-1.5">
      <div class="flex flex-col gap-0.5">
        <label class="text-[0.625rem] text-muted">{{ panels.lowcodeListDataSource }}</label>
        <select
          :value="selectedValue"
          :aria-label="panels.lowcodeListDataSource"
          data-test-id="lowcode-list-datasource"
          class="w-full rounded border border-border bg-input px-2 py-1 text-xs text-surface outline-none focus:border-accent"
          @change="onSourceChange"
        >
          <option value="">{{ panels.lowcodeListDataSourcePlaceholder }}</option>
          <optgroup v-if="backendResources.length > 0" :label="panels.lowcodeBackendResource">
            <option
              v-for="resource in backendResources"
              :key="resource.id"
              :value="BACKEND_PREFIX + resource.id"
            >
              {{ resource.id }} · {{ resource.path }}
            </option>
          </optgroup>
          <optgroup v-if="arrayStates.length > 0" :label="panels.lowcodeState">
            <option v-for="s in arrayStates" :key="s.id" :value="STATE_PREFIX + s.id">
              {{ s.name }}
            </option>
          </optgroup>
          <optgroup v-if="arrayDocStates.length > 0" :label="panels.lowcodeDocumentState">
            <option v-for="d in arrayDocStates" :key="d.id" :value="DOC_PREFIX + d.name">
              {{ d.name }}
            </option>
          </optgroup>
        </select>
        <p
          v-if="!hasAnyArraySource"
          data-test-id="lowcode-list-no-arrays"
          class="ps-1 text-[0.625rem] text-warning"
        >
          {{ panels.lowcodeListNoArrayStates }}
        </p>
      </div>

      <BackendListSourceEditor
        v-if="ip.dataSourceRef?.kind === 'backendResource'"
        :source="ip.dataSourceRef"
        @update:source="commit({ dataSourceRef: $event })"
      />
      <div class="flex gap-1.5">
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <label class="text-[0.625rem] text-muted">{{ panels.lowcodeListItemName }}</label>
          <input
            :value="itemName"
            :aria-label="panels.lowcodeListItemName"
            :aria-invalid="itemNameError ? 'true' : undefined"
            data-test-id="lowcode-list-item-name"
            spellcheck="false"
            :class="[
              'w-full rounded border bg-input px-2 py-1 font-mono text-xs text-surface outline-none focus:border-accent',
              itemNameError ? 'border-error' : 'border-border'
            ]"
            @change="onItemNameChange"
          />
          <p
            v-if="itemNameError"
            data-test-id="lowcode-list-item-name-error"
            class="ps-1 text-[0.625rem] text-error"
          >
            {{ itemNameError }}
          </p>
        </div>

        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <label class="text-[0.625rem] text-muted">{{ panels.lowcodeListIndexName }}</label>
          <input
            :value="indexName"
            :aria-label="panels.lowcodeListIndexName"
            :aria-invalid="indexNameError ? 'true' : undefined"
            data-test-id="lowcode-list-index-name"
            spellcheck="false"
            :class="[
              'w-full rounded border bg-input px-2 py-1 font-mono text-xs text-surface outline-none focus:border-accent',
              indexNameError ? 'border-error' : 'border-border'
            ]"
            @change="onIndexNameChange"
          />
          <p
            v-if="indexNameError"
            data-test-id="lowcode-list-index-name-error"
            class="ps-1 text-[0.625rem] text-error"
          >
            {{ indexNameError }}
          </p>
        </div>
      </div>

      <p class="ps-1 text-[0.625rem] text-muted">{{ panels.lowcodeListTemplateHint }}</p>
    </div>
  </div>
</template>
