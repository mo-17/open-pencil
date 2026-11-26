<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import type {
  LowcodeHeadLink,
  LowcodeHeadLinkCrossOrigin,
  LowcodeHeadMeta,
  LowcodeHeadMetaKind,
  LowcodeHeadMetadata
} from '@open-pencil/scene-graph'
import { useSceneComputed } from '@open-pencil/vue'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import {
  analyzeCustomCodeCspRisks,
  buildCustomCodePatch,
  draftFromCustomCode,
  emptyHeadLink,
  emptyHeadMeta,
  hasIncompleteCustomCodeRows,
  hasUnsafeCustomCodeUrls,
  LOWCODE_HEAD_LINK_CROSS_ORIGINS,
  LOWCODE_HEAD_META_KINDS,
  type CustomCodeCspRisk
} from '@/app/lowcode/custom-code-panel-state'
import { useSectionUI } from '@/components/ui/section'

const editor = useEditorStore()
const sectionCls = useSectionUI()
const panels = useMessages('panels')

const headMetadata = useSceneComputed<LowcodeHeadMetadata | undefined>(() => {
  const root = editor.graph.getNode(editor.graph.rootId)
  return root?.lowcodeHeadMetadata
})

const customCSS = useSceneComputed<string | undefined>(() => {
  const root = editor.graph.getNode(editor.graph.rootId)
  return root?.lowcodeCustomCss
})

const metaRows = ref<LowcodeHeadMeta[]>([])
const linkRows = ref<LowcodeHeadLink[]>([])
const stylesText = ref('')
const customCSSText = ref('')

const cspRisks = computed(() =>
  analyzeCustomCodeCspRisks({
    meta: metaRows.value,
    link: linkRows.value,
    stylesText: stylesText.value,
    customCss: customCSSText.value
  })
)
const localizedCspRisks = computed(() => cspRisks.value.map(localizeCspRisk))

function localizeCspRisk(risk: CustomCodeCspRisk): CustomCodeCspRisk {
  const url = risk.url ?? ''
  switch (risk.kind) {
    case 'inlineHeadStyle':
      return {
        ...risk,
        title: panels.value.lowcodeCustomCodeCspInlineStyleTitle,
        detail: panels.value.lowcodeCustomCodeCspInlineStyleDetail
      }
    case 'headStyleUnsafeUrl':
      return {
        ...risk,
        title: panels.value.lowcodeCustomCodeCspHeadStyleUnsafeTitle,
        detail: panels.value.lowcodeCustomCodeCspHeadStyleUnsafeDetail({ url })
      }
    case 'metaRefreshUnsafeUrl':
      return {
        ...risk,
        title: panels.value.lowcodeCustomCodeCspMetaRefreshUnsafeTitle,
        detail: panels.value.lowcodeCustomCodeCspMetaRefreshUnsafeDetail({ url })
      }
    case 'externalStylesheet':
      return {
        ...risk,
        title: panels.value.lowcodeCustomCodeCspExternalStylesheetTitle,
        detail: panels.value.lowcodeCustomCodeCspExternalStylesheetDetail({ url })
      }
    case 'externalLink': {
      const directive = risk.directive ?? ''
      return {
        ...risk,
        title: panels.value.lowcodeCustomCodeCspExternalLinkTitle({
          rel: risk.rel ?? '',
          directive
        }),
        detail: panels.value.lowcodeCustomCodeCspExternalLinkDetail({ url, directive })
      }
    }
    case 'customCssExternalResource':
      return {
        ...risk,
        title: panels.value.lowcodeCustomCodeCspExternalResourceTitle,
        detail: panels.value.lowcodeCustomCodeCspExternalResourceDetail({ url })
      }
    case 'customCssUnsafeUrl':
      return {
        ...risk,
        title: panels.value.lowcodeCustomCodeCspCustomCssUnsafeTitle,
        detail: panels.value.lowcodeCustomCodeCspCustomCssUnsafeDetail({ url })
      }
  }
}

watch(
  [() => headMetadata.value, () => customCSS.value],
  ([head, css]) => {
    const draft = draftFromCustomCode(head, css)
    metaRows.value = draft.meta
    linkRows.value = draft.link
    stylesText.value = draft.stylesText
    customCSSText.value = draft.customCss
  },
  { immediate: true }
)

function commitDraft(): void {
  const draft = {
    meta: metaRows.value,
    link: linkRows.value,
    stylesText: stylesText.value,
    customCss: customCSSText.value
  }
  if (hasIncompleteCustomCodeRows(draft) || hasUnsafeCustomCodeUrls(draft)) return
  const patch = buildCustomCodePatch(draft)
  editor.updateNodeWithUndo(editor.graph.rootId, patch, 'Update custom code')
}

function addMeta(): void {
  metaRows.value = [...metaRows.value, emptyHeadMeta()]
}

function updateMeta(index: number, patch: Partial<LowcodeHeadMeta>): void {
  metaRows.value = metaRows.value.map((entry, i) => (i === index ? { ...entry, ...patch } : entry))
  commitDraft()
}

function removeMeta(index: number): void {
  metaRows.value = metaRows.value.filter((_, i) => i !== index)
  commitDraft()
}

function addLink(): void {
  linkRows.value = [...linkRows.value, emptyHeadLink()]
}

function updateLink(index: number, patch: Partial<LowcodeHeadLink>): void {
  linkRows.value = linkRows.value.map((entry, i) => (i === index ? { ...entry, ...patch } : entry))
  commitDraft()
}

function removeLink(index: number): void {
  linkRows.value = linkRows.value.filter((_, i) => i !== index)
  commitDraft()
}

function updateStyles(value: string): void {
  stylesText.value = value
  commitDraft()
}

function updateCustomCSS(value: string): void {
  customCSSText.value = value
  commitDraft()
}

function clearAll(): void {
  metaRows.value = []
  linkRows.value = []
  stylesText.value = ''
  customCSSText.value = ''
  commitDraft()
}
</script>

<template>
  <div data-test-id="lowcode-custom-code-section" :class="sectionCls.wrapper">
    <div class="mb-1.5 flex items-center justify-between">
      <label class="text-[0.6875rem] text-muted">{{ panels.lowcodeCustomCode }}</label>
      <button
        v-if="headMetadata || customCSS"
        type="button"
        data-test-id="lowcode-custom-code-clear"
        class="rounded px-1.5 py-0.5 text-[0.6875rem] text-muted hover:bg-hover hover:text-surface"
        @click="clearAll"
      >
        {{ panels.lowcodeCustomCodeClear }}
      </button>
    </div>

    <div class="mb-2 flex items-center justify-between">
      <span class="text-[0.625rem] uppercase tracking-normal text-muted">
        {{ panels.lowcodeCustomCodeMeta }}
      </span>
      <button
        type="button"
        data-test-id="lowcode-custom-head-meta-add"
        class="rounded px-1.5 py-0.5 text-[0.6875rem] text-muted hover:bg-hover hover:text-surface"
        @click="addMeta"
      >
        + {{ panels.lowcodeCustomCodeAddMeta }}
      </button>
    </div>
    <p v-if="metaRows.length === 0" class="mb-2 text-[0.6875rem] text-muted">
      {{ panels.lowcodeCustomCodeMetaEmpty }}
    </p>
    <div v-for="(entry, index) in metaRows" :key="index" class="mb-2 flex flex-col gap-1">
      <div class="flex gap-1">
        <select
          :value="entry.kind"
          :aria-label="panels.lowcodeCustomCodeMetaKind"
          data-test-id="lowcode-custom-head-meta-kind"
          class="w-[5.5rem] rounded border border-border bg-input px-1 py-1 text-[0.6875rem] text-surface outline-none focus:border-accent"
          @change="
            updateMeta(index, {
              kind: ($event.target as HTMLSelectElement).value as LowcodeHeadMetaKind
            })
          "
        >
          <option v-for="kind in LOWCODE_HEAD_META_KINDS" :key="kind" :value="kind">
            {{ kind }}
          </option>
        </select>
        <input
          :value="entry.key"
          :aria-label="panels.lowcodeCustomCodeMetaKey"
          data-test-id="lowcode-custom-head-meta-key"
          placeholder="viewport"
          spellcheck="false"
          class="min-w-0 flex-1 rounded border border-border bg-input px-2 py-1 font-mono text-[0.6875rem] text-surface outline-none focus:border-accent"
          @change="updateMeta(index, { key: ($event.target as HTMLInputElement).value })"
        />
        <button
          type="button"
          :aria-label="panels.lowcodeCustomCodeRemoveMeta"
          data-test-id="lowcode-custom-head-meta-remove"
          class="w-7 rounded text-[0.6875rem] text-muted hover:bg-hover hover:text-surface"
          @click="removeMeta(index)"
        >
          x
        </button>
      </div>
      <input
        :value="entry.content"
        :aria-label="panels.lowcodeCustomCodeMetaContent"
        data-test-id="lowcode-custom-head-meta-content"
        placeholder="width=device-width, initial-scale=1"
        spellcheck="false"
        class="min-w-0 rounded border border-border bg-input px-2 py-1 font-mono text-[0.6875rem] text-surface outline-none focus:border-accent"
        @change="updateMeta(index, { content: ($event.target as HTMLInputElement).value })"
      />
    </div>

    <div class="mb-2 mt-3 flex items-center justify-between">
      <span class="text-[0.625rem] uppercase tracking-normal text-muted">
        {{ panels.lowcodeCustomCodeLinks }}
      </span>
      <button
        type="button"
        data-test-id="lowcode-custom-head-link-add"
        class="rounded px-1.5 py-0.5 text-[0.6875rem] text-muted hover:bg-hover hover:text-surface"
        @click="addLink"
      >
        + {{ panels.lowcodeCustomCodeAddLink }}
      </button>
    </div>
    <p v-if="linkRows.length === 0" class="mb-2 text-[0.6875rem] text-muted">
      {{ panels.lowcodeCustomCodeLinkEmpty }}
    </p>
    <div v-for="(entry, index) in linkRows" :key="index" class="mb-2 flex flex-col gap-1">
      <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_1.75rem] gap-1">
        <input
          :value="entry.rel"
          :aria-label="panels.lowcodeCustomCodeLinkRel"
          data-test-id="lowcode-custom-head-link-rel"
          placeholder="stylesheet"
          spellcheck="false"
          class="min-w-0 rounded border border-border bg-input px-2 py-1 font-mono text-[0.6875rem] text-surface outline-none focus:border-accent"
          @change="updateLink(index, { rel: ($event.target as HTMLInputElement).value })"
        />
        <input
          :value="entry.href"
          :aria-label="panels.lowcodeCustomCodeLinkHref"
          data-test-id="lowcode-custom-head-link-href"
          placeholder="https://..."
          spellcheck="false"
          class="min-w-0 rounded border border-border bg-input px-2 py-1 font-mono text-[0.6875rem] text-surface outline-none focus:border-accent"
          @change="updateLink(index, { href: ($event.target as HTMLInputElement).value })"
        />
        <button
          type="button"
          :aria-label="panels.lowcodeCustomCodeRemoveLink"
          data-test-id="lowcode-custom-head-link-remove"
          class="rounded text-[0.6875rem] text-muted hover:bg-hover hover:text-surface"
          @click="removeLink(index)"
        >
          x
        </button>
      </div>
      <div class="grid grid-cols-2 gap-1">
        <input
          :value="entry.as ?? ''"
          :aria-label="panels.lowcodeCustomCodeLinkAs"
          data-test-id="lowcode-custom-head-link-as"
          placeholder="as"
          spellcheck="false"
          class="min-w-0 rounded border border-border bg-input px-2 py-1 font-mono text-[0.6875rem] text-surface outline-none focus:border-accent"
          @change="updateLink(index, { as: ($event.target as HTMLInputElement).value })"
        />
        <input
          :value="entry.type ?? ''"
          :aria-label="panels.lowcodeCustomCodeLinkType"
          data-test-id="lowcode-custom-head-link-type"
          placeholder="type"
          spellcheck="false"
          class="min-w-0 rounded border border-border bg-input px-2 py-1 font-mono text-[0.6875rem] text-surface outline-none focus:border-accent"
          @change="updateLink(index, { type: ($event.target as HTMLInputElement).value })"
        />
        <input
          :value="entry.media ?? ''"
          :aria-label="panels.lowcodeCustomCodeLinkMedia"
          data-test-id="lowcode-custom-head-link-media"
          placeholder="media"
          spellcheck="false"
          class="min-w-0 rounded border border-border bg-input px-2 py-1 font-mono text-[0.6875rem] text-surface outline-none focus:border-accent"
          @change="updateLink(index, { media: ($event.target as HTMLInputElement).value })"
        />
        <select
          :value="entry.crossorigin ?? ''"
          :aria-label="panels.lowcodeCustomCodeLinkCrossorigin"
          data-test-id="lowcode-custom-head-link-crossorigin"
          class="min-w-0 rounded border border-border bg-input px-1 py-1 text-[0.6875rem] text-surface outline-none focus:border-accent"
          @change="
            updateLink(index, {
              crossorigin: (($event.target as HTMLSelectElement).value || undefined) as
                LowcodeHeadLinkCrossOrigin | undefined
            })
          "
        >
          <option value="">{{ panels.lowcodeCustomCodeNoCors }}</option>
          <option
            v-for="crossorigin in LOWCODE_HEAD_LINK_CROSS_ORIGINS"
            :key="crossorigin"
            :value="crossorigin"
          >
            {{ crossorigin }}
          </option>
        </select>
      </div>
    </div>

    <label class="mb-1 mt-3 block text-[0.625rem] uppercase tracking-normal text-muted">
      {{ panels.lowcodeCustomCodeHeadStyles }}
    </label>
    <textarea
      :value="stylesText"
      :aria-label="panels.lowcodeCustomCodeHeadStyles"
      data-test-id="lowcode-custom-head-styles"
      spellcheck="false"
      placeholder=":root { color-scheme: light; }"
      class="min-h-20 w-full resize-y rounded border border-border bg-input px-2 py-1 font-mono text-[0.6875rem] text-surface outline-none focus:border-accent"
      @change="updateStyles(($event.target as HTMLTextAreaElement).value)"
    />

    <label class="mb-1 mt-3 block text-[0.625rem] uppercase tracking-normal text-muted">
      {{ panels.lowcodeCustomCodeAppCss }}
    </label>
    <textarea
      :value="customCSSText"
      :aria-label="panels.lowcodeCustomCodeAppCss"
      data-test-id="lowcode-custom-css"
      spellcheck="false"
      placeholder=".app-shell { scroll-behavior: smooth; }"
      class="min-h-24 w-full resize-y rounded border border-border bg-input px-2 py-1 font-mono text-[0.6875rem] text-surface outline-none focus:border-accent"
      @change="updateCustomCSS(($event.target as HTMLTextAreaElement).value)"
    />

    <div
      v-if="cspRisks.length > 0"
      data-test-id="lowcode-custom-code-csp-risks"
      class="mt-2 rounded border border-border bg-hover/40 px-2 py-1.5 text-[0.625rem] text-muted"
    >
      <div class="mb-1 font-medium text-surface">
        {{ panels.lowcodeCustomCodeDeployCspChecks }}
      </div>
      <ul class="list-disc space-y-1 ps-4">
        <li v-for="risk in localizedCspRisks" :key="risk.id">
          <span class="font-medium text-surface">{{ risk.title }}</span>
          <span class="block">{{ risk.detail }}</span>
        </li>
      </ul>
    </div>

    <p data-test-id="lowcode-custom-code-note" class="mt-1.5 text-[0.625rem] text-muted">
      {{ panels.lowcodeCustomCodeNote }}
    </p>
  </div>
</template>
