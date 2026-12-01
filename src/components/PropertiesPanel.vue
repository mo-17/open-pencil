<script setup lang="ts">
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed, watchEffect, watch } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { errorMessage } from '@open-pencil/std/errors'
import { useMessages } from '@open-pencil/vue/i18n'

import { useAIChat } from '@/app/ai/chat/use'
import {
  aiPopoutBusy,
  aiPopoutOpen,
  focusActiveAIPopout,
  setAIPopoutDisabled
} from '@/app/ai/popout/session'
import { isVersionHistoryOpen } from '@/app/cloud/integration'
import { useEditorStore } from '@/app/editor/active-store'
import { countIssues } from '@/app/editor/design-check/issues'
import { appPluginStore, appPluginStoreSnapshot } from '@/app/plugins/app'
import { runInstalledPluginCommand } from '@/app/plugins/host'
import { AI_POPOUT_COMMAND, AI_POPOUT_PLUGIN_ID } from '@/app/plugins/host/ids'
import { toast } from '@/app/shell/ui'
import { isTauri } from '@/app/tauri/env'
import ChatPanel from '@/components/chat/ChatPanel.vue'
import { CloudVersionHistory } from '@/components/cloud/integration'
import propertiesTabsTheme from '@/theme/panel/properties-tabs'

import CodePanel from './CodePanel.vue'
import CommentsPanel from './comments/CommentsPanel.vue'
import DesignCheckPanel from './design-check/DesignCheckPanel.vue'
import DesignPanel from './DesignPanel.vue'
import ZoomDropdown from './editor/ZoomDropdown.vue'
import Tip from './ui/overlay/Tip.vue'
import AnimatePanel from './slides/animate/AnimatePanel.vue'

const propertiesTabs = tv(propertiesTabsTheme)

const { activeTab } = useAIChat()
const panels = useMessages('panels')
const checkMessages = useMessages('design-check')
const slideMessages = useMessages('slides')
const store = useEditorStore()
const dialogs = useMessages('dialogs')
const desktopAvailable = isTauri()
const aiPopoutCommand = computed(() => {
  void appPluginStoreSnapshot.value
  return appPluginStore.command(AI_POPOUT_PLUGIN_ID, AI_POPOUT_COMMAND.commandId)
})
const aiPopoutReady = computed(() => aiPopoutCommand.value !== null && !aiPopoutBusy.value)
const aiPopoutLabel = computed(() =>
  aiPopoutOpen.value ? dialogs.value.aiPopoutFocus : dialogs.value.aiPopoutOpen
)

async function openOrFocusAIPopout(): Promise<void> {
  const installed = aiPopoutCommand.value
  if (!installed || aiPopoutBusy.value) return
  try {
    if (aiPopoutOpen.value) {
      await focusActiveAIPopout()
      return
    }
    await runInstalledPluginCommand(store, installed.plugin, installed.contribution)
  } catch (cause) {
    toast.error(errorMessage(cause))
  }
}

watch(
  aiPopoutCommand,
  (command) => {
    void setAIPopoutDisabled(command === null)
  },
  { immediate: true }
)

const tabStyles = propertiesTabs()
/** The Comment tool turns the sidebar into the comments list, as in Figma; the tabs keep their state. */
const commenting = computed(() => store.state.activeTool === 'COMMENT')
/** Version history takes the sidebar while it is open, for the document and a version alike. */
const history = computed(() => isVersionHistoryOpen(store))

/** Whether the document has design lint: a board has none, as FigJam has none. */
const lints = computed(() => resolveEditorProfile(store.state).lint)
/** Whether the document is a deck, whose slides and layers animate. */
const animates = computed(() => resolveEditorProfile(store.state).filmstrip)
// A board opened on the Lint tab, or a design on the Animate tab, shows Design instead.
watchEffect(() => {
  if (!lints.value && activeTab.value === 'lint') activeTab.value = 'design'
  if (!animates.value && activeTab.value === 'animate') activeTab.value = 'design'
})

/** Errors and warnings on the current page; suggestions do not earn an indicator. */
const problemCount = computed(() => {
  const snapshot = store.designCheck.snapshot.value
  if (!snapshot || snapshot.pageId !== store.state.currentPageId) return null
  const counts = countIssues(snapshot.issues)
  return { total: counts.error + counts.warning, severity: counts.error > 0 ? 'error' : 'warning' }
})
</script>

<template>
  <aside
    data-test-id="properties-panel"
    class="flex min-w-0 flex-1 flex-col overflow-hidden border-s border-border bg-panel"
    style="contain: paint layout style"
  >
    <CloudVersionHistory v-if="history" />
    <CommentsPanel v-else-if="commenting" />
    <TabsRoot
      v-show="!commenting && !history"
      v-model="activeTab"
      class="flex min-h-0 flex-1 flex-col"
    >
      <TabsList :class="tabStyles.list()">
        <TabsTrigger
          value="design"
          data-test-id="properties-tab-design"
          :class="tabStyles.trigger()"
        >
          {{ panels.design }}
        </TabsTrigger>
        <TabsTrigger
          v-if="animates"
          value="animate"
          data-test-id="properties-tab-animate"
          :class="tabStyles.trigger()"
        >
          <icon-lucide-wand-sparkles :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ slideMessages.animate }}</span>
        </TabsTrigger>
        <TabsTrigger value="code" data-test-id="properties-tab-code" :class="tabStyles.trigger()">
          <icon-lucide-code :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ panels.code }}</span>
        </TabsTrigger>
        <TabsTrigger value="ai" data-test-id="properties-tab-ai" :class="tabStyles.trigger()">
          <icon-lucide-sparkles :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ panels.ai }}</span>
        </TabsTrigger>
        <TabsTrigger
          v-if="lints"
          value="lint"
          data-test-id="properties-tab-lint"
          :aria-label="
            problemCount?.total
              ? `${checkMessages.tab}, ${checkMessages.tabCount({ count: problemCount.total })}`
              : checkMessages.tab
          "
          :class="tabStyles.trigger()"
        >
          <!-- Errors and warnings tint the icon, which costs no room in a full row. -->
          <icon-lucide-list-checks
            :data-severity="problemCount?.total ? problemCount.severity : undefined"
            :class="tabStyles.icon()"
            aria-hidden="true"
          />
          <span :class="tabStyles.label()">{{ checkMessages.tab }}</span>
        </TabsTrigger>
        <ZoomDropdown v-if="activeTab === 'design'" />
        <Tip
          v-if="desktopAvailable && activeTab === 'ai' && aiPopoutCommand"
          :label="aiPopoutLabel"
        >
          <button
            type="button"
            data-test-id="ai-popout-toggle"
            :aria-label="aiPopoutLabel"
            :aria-pressed="aiPopoutOpen"
            class="ms-auto flex size-7 shrink-0 items-center justify-center rounded text-muted outline-none transition-colors hover:bg-hover hover:text-surface focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
            :class="aiPopoutOpen ? 'bg-hover text-surface' : undefined"
            :disabled="!aiPopoutReady"
            @click="openOrFocusAIPopout"
          >
            <icon-lucide-loader-circle v-if="aiPopoutBusy" class="size-3.5 animate-spin" />
            <icon-lucide-picture-in-picture-2 v-else class="size-3.5" />
          </button>
        </Tip>
      </TabsList>

      <TabsContent
        value="design"
        class="flex min-h-0 flex-1 flex-col"
        :force-mount="true"
        :hidden="activeTab !== 'design'"
      >
        <DesignPanel />
      </TabsContent>

      <TabsContent
        v-if="animates"
        value="animate"
        class="flex min-h-0 flex-1 flex-col"
        :hidden="activeTab !== 'animate'"
      >
        <AnimatePanel v-if="activeTab === 'animate'" />
      </TabsContent>

      <TabsContent
        value="code"
        class="flex min-h-0 flex-1 flex-col"
        :force-mount="true"
        :hidden="activeTab !== 'code'"
      >
        <CodePanel :active="activeTab === 'code'" />
      </TabsContent>

      <TabsContent
        value="lint"
        class="flex min-h-0 flex-1 flex-col"
        :force-mount="true"
        :hidden="activeTab !== 'lint'"
      >
        <DesignCheckPanel :active="activeTab === 'lint'" />
      </TabsContent>

      <TabsContent
        value="ai"
        class="flex min-h-0 flex-1 flex-col"
        :force-mount="true"
        :hidden="activeTab !== 'ai'"
      >
        <ChatPanel />
      </TabsContent>
    </TabsRoot>
  </aside>
</template>
