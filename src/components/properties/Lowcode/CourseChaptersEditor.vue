<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import {
  COURSE_PLAYER_LIMITS,
  parseCoursePlayerConfig,
  type CourseChapter
} from '@open-pencil/core/plugins'
import type { JSONObject } from '@open-pencil/scene-graph/primitives'
import { useI18n } from '@open-pencil/vue'

import AppButton from '@/components/ui/button/AppButton.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'

interface ChapterDraft {
  title: string
  seconds: string
}
const { config } = defineProps<{ config: JSONObject }>()
const emit = defineEmits<{ commit: [chapters: CourseChapter[]] }>()
const { locale } = useI18n()
const zh = computed(() => locale.value.startsWith('zh'))
const chapters = ref<ChapterDraft[]>([])
const selected = ref('0')
const error = ref('')
const dirty = ref(false)
const chapter = computed(() => chapters.value[Number(selected.value)])
watch(
  () => config,
  () => {
    if (dirty.value) return
    const parsed = parseCoursePlayerConfig(config)
    chapters.value = parsed.ok
      ? parsed.config.chapters.map((entry) => ({
          title: entry.title,
          seconds: String(entry.seconds)
        }))
      : []
  },
  { immediate: true }
)
function add(): void {
  if (chapters.value.length >= COURSE_PLAYER_LIMITS.chapters) return
  const seconds = (Number(chapters.value.at(-1)?.seconds) || 0) + 30
  chapters.value.push({ title: zh.value ? '新章节' : 'New chapter', seconds: String(seconds) })
  selected.value = String(chapters.value.length - 1)
  dirty.value = true
}
function remove(): void {
  if (chapters.value.length <= 1) return
  chapters.value.splice(Number(selected.value), 1)
  selected.value = String(Math.min(Number(selected.value), chapters.value.length - 1))
  dirty.value = true
}
function apply(): void {
  const result = parseCoursePlayerConfig({
    ...config,
    chapters: chapters.value.map((entry) => ({
      title: entry.title.trim(),
      seconds: entry.seconds.trim() ? Number(entry.seconds) : Number.NaN
    }))
  })
  if (!result.ok) {
    error.value = zh.value
      ? '第一章必须从 0 秒开始，后续时间递增；标题不能为空，时间需在 0–86400 秒内。'
      : 'Start at zero, use increasing times up to 86400 seconds, and give every chapter a title.'
    return
  }
  error.value = ''
  dirty.value = false
  emit('commit', result.config.chapters)
}
</script>

<template>
  <section
    class="flex flex-col gap-2 rounded border border-border p-2"
    :aria-label="zh ? '课程章节编辑器' : 'Course chapters editor'"
  >
    <p class="text-[0.625rem] leading-relaxed text-muted">
      {{
        zh
          ? '选择章节后修改标题和起点秒数，再点击应用。最多 48 章；运行时可直接跳转。'
          : 'Edit a chapter title and start time, then apply. Up to 48 chapters.'
      }}
    </p>
    <AppSelect
      v-model="selected"
      :label="zh ? '选择章节' : 'Select chapter'"
      :options="
        chapters.map((entry, index) => ({
          value: String(index),
          label: `${index + 1} · ${entry.title}`
        }))
      "
    />
    <template v-if="chapter">
      <label class="text-[0.625rem] text-muted"
        >{{ zh ? '章节标题' : 'Chapter title'
        }}<AppInput
          v-model="chapter.title"
          :aria-label="zh ? '章节标题' : 'Chapter title'"
          :maxlength="COURSE_PLAYER_LIMITS.chapterTitle"
          @update:model-value="dirty = true"
      /></label>
      <label class="text-[0.625rem] text-muted"
        >{{ zh ? '章节起点（秒）' : 'Chapter start (seconds)'
        }}<AppInput
          v-model="chapter.seconds"
          :aria-label="zh ? '章节起点（秒）' : 'Chapter start (seconds)'"
          inputmode="decimal"
          @update:model-value="dirty = true"
      /></label>
    </template>
    <AppAlert
      v-if="error"
      tone="error"
      :heading="zh ? '章节未应用' : 'Chapters not applied'"
      :description="error"
    />
    <div class="flex flex-wrap gap-2">
      <AppButton
        size="xs"
        variant="outline"
        :disabled="chapters.length >= COURSE_PLAYER_LIMITS.chapters"
        @click="add"
        >{{ zh ? '添加章节' : 'Add chapter' }}</AppButton
      >
      <AppButton size="xs" variant="outline" :disabled="chapters.length <= 1" @click="remove">{{
        zh ? '删除章节' : 'Remove chapter'
      }}</AppButton>
      <AppButton size="xs" @click="apply">{{ zh ? '应用课程章节' : 'Apply chapters' }}</AppButton>
    </div>
    <p class="text-[0.625rem] text-muted">
      {{ chapters.length }} / {{ COURSE_PLAYER_LIMITS.chapters
      }}{{ dirty ? (zh ? ' · 尚未应用' : ' · Unapplied') : '' }}
    </p>
  </section>
</template>
