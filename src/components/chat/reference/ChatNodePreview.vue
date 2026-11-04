<script setup lang="ts">
import { useObjectUrl } from '@vueuse/core'
import { shallowRef, watch } from 'vue'

import type { Editor } from '@open-pencil/core'
import { renderNodesToImage } from '@open-pencil/core/io/formats/raster'

import type { ReferencedNode } from '@/app/ai/chat/context'

const { editor, node } = defineProps<{ editor: Editor; node: ReferencedNode }>()
const blob = shallowRef<Blob | null>(null)
const previewURL = useObjectUrl(blob)

watch(
  [() => editor.graph, () => editor.state.currentPageId, () => node.id],
  async (_, __, onCleanup) => {
    let current = true
    onCleanup(() => {
      current = false
    })
    blob.value = null
    const renderer = editor.renderer
    const graph = editor.graph
    const pageId = editor.state.currentPageId
    const liveNode = graph.getNode(node.id)
    if (!renderer || !liveNode) return
    try {
      const data = await renderNodesToImage(renderer.ck, renderer, graph, pageId, [node.id], {
        scale: 40 / Math.max(liveNode.width, liveNode.height, 1),
        format: 'PNG'
      })
      if (current)
        blob.value = data ? new Blob([new Uint8Array(data)], { type: 'image/png' }) : null
    } catch (error) {
      if (current) console.warn('[Chat] Node preview could not be rendered', error)
    }
  },
  { immediate: true }
)
</script>

<template>
  <img
    v-if="previewURL"
    :src="previewURL"
    alt=""
    class="size-10 shrink-0 rounded-md border border-border bg-canvas object-contain"
  />
  <div
    v-else
    class="flex size-10 shrink-0 items-center justify-center rounded-md border border-border bg-canvas"
  >
    <icon-lucide-box class="size-4 text-muted" aria-hidden="true" />
  </div>
</template>
